import { requireRole } from '../../../../../utils/auth'
import { prisma } from '../../../../../utils/prisma'
import { montantEnLettres } from '../../../../../utils/recouvrement'

type Emetteur = {
  raisonSociale: string
  ninea?: string | null
  rccm?: string | null
  adresse?: string | null
  telephone?: string | null
  email?: string | null
  modalitesPaiement?: string | null
  signataire?: string | null
}
type Destinataire = { nom: string; ville?: string | null; adresse?: string | null; telephone?: string | null; email?: string | null }

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
// Séparateur de milliers en espace insécable classique : l'espace fine de toLocaleString ne s'affiche pas partout
const fcfa = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0FCFA`
const date = (d: Date | null | undefined) =>
  d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Africa/Dakar' }) : '—'
const dateCourte = (d: Date | null | undefined) =>
  d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Africa/Dakar' }) : '—'

const MODES: Record<string, string> = {
  VIREMENT: 'virement bancaire', CHEQUE: 'chèque', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', ESPECES: 'espèces', AUTRE: 'autre moyen',
}

function baseLigne(l: { commissionType: string; commissionValue: number; baseCalcul: number | null }) {
  if (l.commissionType === 'PERCENTAGE' && l.baseCalcul) return `${l.commissionValue} % × ${fcfa(l.baseCalcul)}`
  if (l.commissionType === 'MANUEL') return 'Montant convenu'
  return 'Forfait par étudiant'
}

/** Bordereau imprimable (A4) : « Enregistrer en PDF » depuis le navigateur, comme l'attestation. */
export default defineEventHandler(async (event) => {
  await requireRole(event, ['ADMIN'])
  const id = getRouterParam(event, 'id')
  const b = id
    ? await prisma.bordereau.findUnique({ where: { id }, include: { lignes: { orderBy: { ordre: 'asc' } } } })
    : null
  if (!b) throw createError({ statusCode: 404, statusMessage: 'Bordereau introuvable.' })

  const em = b.emetteur as Emetteur
  const de = b.destinataire as Destinataire

  // Logo, signature et cachet embarqués : document autonome, imprimable hors ligne
  let logo = ''
  let signature = ''
  let cachet = ''
  try {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const logoPath = path.resolve(process.cwd(), 'public/boursefi-logo.png')
    if (fs.existsSync(logoPath)) logo = `data:image/png;base64,${fs.readFileSync(logoPath).toString('base64')}`
  } catch { /* logo facultatif */ }
  try {
    const assets = useStorage('assets:server')
    const png = async (key: string) => {
      const raw = await assets.getItemRaw(key)
      return raw ? `data:image/png;base64,${Buffer.from(raw).toString('base64')}` : ''
    }
    signature = await png('attestation:signature-officielle.png')
    cachet = await png('attestation:cachet-officiel.png')
  } catch (err) {
    console.warn('Bordereau : signature/cachet introuvables dans server/assets', err)
  }

  const identite = [
    em.ninea ? `NINEA : ${esc(em.ninea)}` : '',
    em.rccm ? `RCCM : ${esc(em.rccm)}` : '',
  ].filter(Boolean).join(' · ')
  const contactEm = [em.adresse, em.telephone, em.email].filter(Boolean).map(esc).join(' · ')
  const contactDe = [de.adresse || de.ville, de.telephone, de.email].filter(Boolean).map(esc).join('<br>')

  const filigrane =
    b.status === 'PAYE' ? `<div class="filigrane paye">PAYÉ</div>`
      : b.status === 'ANNULE' ? `<div class="filigrane annule">ANNULÉ</div>` : ''

  const bandeauStatut =
    b.status === 'PAYE'
      ? `<div class="statut paye">Réglé le ${date(b.paidAt)} par ${esc(MODES[b.paymentMethod ?? ''] ?? b.paymentMethod)}${b.paymentRef ? ` — réf. ${esc(b.paymentRef)}` : ''}</div>`
      : b.status === 'ANNULE'
        ? `<div class="statut annule">Bordereau annulé le ${date(b.cancelledAt)}${b.cancelReason ? ` — ${esc(b.cancelReason)}` : ''}. Ce document n'est plus exigible.</div>`
        : ''

  const lignes = b.lignes.map((l) => `
      <tr>
        <td class="c">${l.ordre}</td>
        <td><strong>${esc(l.eleveNom)}</strong>${l.telephone ? `<br><span class="muted">${esc(l.telephone)}</span>` : ''}</td>
        <td>${esc(l.formation)}${l.niveau ? `<br><span class="muted">${esc(l.niveau)}</span>` : ''}</td>
        <td class="c">${esc(l.attestationNumber || '—')}</td>
        <td class="c">${dateCourte(l.dateInscription)}</td>
        <td class="muted small">${esc(baseLigne(l))}</td>
        <td class="r"><strong>${fcfa(l.montant)}</strong></td>
      </tr>`).join('')

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(b.numero)} — Bordereau de recouvrement — ${esc(de.nom)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm 16mm; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #e9edf2; color: #1e293b; font: 12px/1.45 "Helvetica Neue", Arial, sans-serif; }
  .page { position: relative; width: 210mm; min-height: 297mm; margin: 16px auto; padding: 14mm 12mm 16mm; background: #fff; box-shadow: 0 6px 30px rgba(15,23,42,.12); overflow: hidden; }
  .barre { display: flex; justify-content: space-between; align-items: center; max-width: 210mm; margin: 16px auto 0; font-size: 12px; color: #475569; }
  .barre button { background: #0b1b3a; color: #fff; border: 0; border-radius: 8px; padding: 9px 16px; font-weight: 700; cursor: pointer; }
  header { display: flex; justify-content: space-between; gap: 16px; padding-bottom: 12px; border-bottom: 3px solid #0b1b3a; }
  header img.logo { height: 64px; }
  .emetteur { text-align: right; font-size: 11px; color: #475569; }
  .emetteur strong { display: block; font-size: 14px; color: #0b1b3a; }
  h1 { margin: 18px 0 2px; font-size: 19px; letter-spacing: .04em; color: #0b1b3a; text-transform: uppercase; }
  .sous-titre { color: #b8860b; font-weight: 700; letter-spacing: .06em; font-size: 11px; text-transform: uppercase; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 14px 0; }
  .bloc { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; }
  .bloc .label { font-size: 10px; text-transform: uppercase; letter-spacing: .08em; color: #94a3b8; font-weight: 700; margin-bottom: 4px; }
  .bloc .nom { font-weight: 700; color: #0b1b3a; font-size: 13px; }
  .refs td { padding: 2px 0; }
  .refs td:first-child { color: #64748b; padding-right: 10px; }
  .objet { margin: 4px 0 12px; }
  table.lignes { width: 100%; border-collapse: collapse; }
  table.lignes thead { display: table-header-group; }
  table.lignes th { background: #0b1b3a; color: #fff; font-size: 10px; text-transform: uppercase; letter-spacing: .05em; padding: 7px 6px; text-align: left; }
  table.lignes td { border-bottom: 1px solid #e2e8f0; padding: 7px 6px; vertical-align: top; }
  table.lignes tr { page-break-inside: avoid; }
  table.lignes tbody tr:nth-child(even) td { background: #f8fafc; }
  .c { text-align: center; } .r { text-align: right; white-space: nowrap; }
  .muted { color: #64748b; } .small { font-size: 10.5px; }
  .total { display: flex; justify-content: flex-end; margin-top: 10px; }
  .total table td { padding: 5px 10px; }
  .total .grand td { background: #0b1b3a; color: #fff; font-weight: 800; font-size: 14px; }
  .lettres { margin: 12px 0; padding: 10px 12px; border-left: 4px solid #b8860b; background: #fdf8ec; }
  .modalites { margin-top: 10px; }
  .pre { white-space: pre-line; }
  .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 22px; page-break-inside: avoid; }
  .signatures .bloc { min-height: 140px; position: relative; }
  .visa { position: relative; height: 96px; }
  .visa img.cachet { position: absolute; left: 34px; top: 0; height: 96px; opacity: .92; }
  .visa img.signature { position: absolute; left: 0; top: 18px; height: 70px; }
  footer { position: absolute; left: 12mm; right: 12mm; bottom: 8mm; font-size: 9.5px; color: #94a3b8; display: flex; justify-content: space-between; border-top: 1px solid #e2e8f0; padding-top: 5px; }
  .statut { margin: 12px 0 0; padding: 8px 12px; border-radius: 8px; font-weight: 700; }
  .statut.paye { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
  .statut.annule { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
  .filigrane { position: absolute; top: 42%; left: 50%; transform: translate(-50%, -50%) rotate(-28deg); font-size: 120px; font-weight: 900; letter-spacing: .1em; opacity: .09; pointer-events: none; }
  .filigrane.paye { color: #047857; } .filigrane.annule { color: #b91c1c; }
  @media print {
    body { background: #fff; }
    .barre { display: none; }
    .page { margin: 0; width: auto; min-height: auto; padding: 0; box-shadow: none; overflow: visible; }
    footer { position: fixed; left: 0; right: 0; bottom: 0; }
  }
</style>
</head>
<body>
  <div class="barre">
    <span>Pour obtenir le PDF : « Enregistrer au format PDF » dans la fenêtre d'impression.</span>
    <button onclick="window.print()">Enregistrer en PDF / Imprimer</button>
  </div>
  <div class="page">
    ${filigrane}
    <header>
      <div>${logo ? `<img class="logo" src="${logo}" alt="">` : `<strong>${esc(em.raisonSociale)}</strong>`}</div>
      <div class="emetteur">
        <strong>${esc(em.raisonSociale)}</strong>
        ${identite ? `${identite}<br>` : ''}${contactEm}
      </div>
    </header>

    <h1>Bordereau de recouvrement</h1>
    <div class="sous-titre">Commissions sur étudiants orientés et inscrits</div>

    <div class="meta">
      <div class="bloc">
        <div class="label">Références</div>
        <table class="refs">
          <tr><td>N° de bordereau</td><td><strong>${esc(b.numero)}</strong></td></tr>
          <tr><td>Date d'émission</td><td>${date(b.dateEmission)}</td></tr>
          <tr><td>Date d'échéance</td><td><strong>${date(b.dateEcheance)}</strong></td></tr>
          <tr><td>Nombre d'étudiants</td><td>${b.nbEleves}</td></tr>
        </table>
      </div>
      <div class="bloc">
        <div class="label">Établissement destinataire</div>
        <div class="nom">${esc(de.nom)}</div>
        ${contactDe ? `<div class="muted">${contactDe}</div>` : ''}
      </div>
    </div>

    <p class="objet"><strong>Objet :</strong> commissions dues à ${esc(em.raisonSociale)} au titre des étudiants orientés par la plateforme
      et dont l'inscription dans votre établissement a été confirmée, conformément à notre accord de partenariat.</p>

    <table class="lignes">
      <thead>
        <tr>
          <th class="c" style="width:4%">N°</th><th style="width:21%">Étudiant</th><th style="width:25%">Formation</th>
          <th class="c" style="width:14%">N° attestation</th><th class="c" style="width:11%">Inscription</th>
          <th style="width:12%">Base de calcul</th><th class="r" style="width:13%">Commission</th>
        </tr>
      </thead>
      <tbody>${lignes}</tbody>
    </table>

    <div class="total">
      <table>
        <tr><td class="muted">Nombre d'étudiants</td><td class="r">${b.nbEleves}</td></tr>
        <tr class="grand"><td>TOTAL À RÉGLER</td><td class="r">${fcfa(b.montantTotal)}</td></tr>
      </table>
    </div>

    <div class="lettres">Arrêté le présent bordereau à la somme de : <strong>${esc(montantEnLettres(b.montantTotal))}</strong>.</div>

    ${bandeauStatut}

    <div class="bloc modalites">
      <div class="label">Modalités de règlement</div><div class="pre">${em.modalitesPaiement ? esc(em.modalitesPaiement) : 'À convenir avec BourseFi.'}</div>
      <div style="margin-top:6px">Merci de rappeler la référence <strong>${esc(b.numero)}</strong> lors du règlement, à effectuer au plus tard le <strong>${date(b.dateEcheance)}</strong>.</div>
    </div>
    ${b.notes ? `<div class="bloc modalites" style="margin-top:8px"><div class="label">Observations</div><div class="pre">${esc(b.notes)}</div></div>` : ''}

    <div class="signatures">
      <div class="bloc">
        <div class="label">Pour ${esc(em.raisonSociale)}</div>
        <div class="muted">${esc(em.signataire || 'La Direction')}</div>
        <div class="visa">
          ${cachet ? `<img class="cachet" src="${cachet}" alt="">` : ''}
          ${signature ? `<img class="signature" src="${signature}" alt="">` : ''}
        </div>
      </div>
      <div class="bloc">
        <div class="label">Pour l'établissement — bon pour accord</div>
        <div class="muted">Nom, date, signature et cachet</div>
      </div>
    </div>

    <footer>
      <span>${esc(em.raisonSociale)} — ${esc(b.numero)}</span>
      <span>Émis le ${dateCourte(b.dateEmission)}${b.emisParNom ? ` par ${esc(b.emisParNom)}` : ''}</span>
    </footer>
  </div>
</body>
</html>`

  setResponseHeader(event, 'Content-Type', 'text/html; charset=utf-8')
  // Document interne : jamais mis en cache ni indexé
  setResponseHeader(event, 'Cache-Control', 'no-store')
  setResponseHeader(event, 'X-Robots-Tag', 'noindex')
  return html
})
