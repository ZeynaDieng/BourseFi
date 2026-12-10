import { requireRole } from '../../../utils/auth'
import { prisma } from '../../../utils/prisma'
import { elevesRecouvrement } from '../../../utils/recouvrement-data'

/**
 * Vue d'ensemble du recouvrement : pour chaque école ayant des élèves avec attestation, ceux à appeler,
 * à facturer, ce qui est facturé (bordereaux émis) et ce qui est encaissé.
 */
export default defineEventHandler(async (event) => {
  await requireRole(event, ['ADMIN'])

  const [eleves, bordereaux, ecoles] = await Promise.all([
    elevesRecouvrement({}),
    prisma.bordereau.findMany({
      where: { status: { in: ['EMIS', 'PAYE'] } },
      select: { etablissementId: true, status: true, montantTotal: true },
    }),
    prisma.etablissement.findMany({
      select: { id: true, nom: true, isDirectPartner: true, commissionType: true, commissionValue: true },
    }),
  ])

  type Ligne = {
    etablissementId: string
    nom: string
    isDirectPartner: boolean
    commissionType: string
    commissionValue: number
    aConfirmer: number
    nonInscrits: number
    aFacturer: number
    montantAFacturer: number
    nonCalculables: number
    facture: number
    paye: number
  }
  const parEcole = new Map<string, Ligne>()
  const ligne = (id: string) => {
    let l = parEcole.get(id)
    if (!l) {
      const e = ecoles.find((x) => x.id === id)
      l = {
        etablissementId: id,
        nom: e?.nom ?? '—',
        isDirectPartner: e?.isDirectPartner ?? false,
        commissionType: e?.commissionType ?? 'FIXED_AMOUNT',
        commissionValue: e?.commissionValue ?? 0,
        aConfirmer: 0,
        nonInscrits: 0,
        aFacturer: 0,
        montantAFacturer: 0,
        nonCalculables: 0,
        facture: 0,
        paye: 0,
      }
      parEcole.set(id, l)
    }
    return l
  }

  for (const e of eleves) {
    const l = ligne(e.etablissementId)
    if (e.etat === 'A_CONFIRMER') l.aConfirmer++
    if (e.etat === 'NON_INSCRIT') l.nonInscrits++
    if (e.etat === 'A_FACTURER') {
      l.aFacturer++
      l.montantAFacturer += e.commission.montant
      if (e.commission.montant <= 0) l.nonCalculables++
    }
  }
  // Facturé et encaissé : montants figés des bordereaux
  for (const b of bordereaux) {
    const l = ligne(b.etablissementId)
    if (b.status === 'EMIS') l.facture += b.montantTotal
    else l.paye += b.montantTotal
  }

  const lignes = [...parEcole.values()].sort((a, b) =>
    b.montantAFacturer + b.facture - (a.montantAFacturer + a.facture) || a.nom.localeCompare(b.nom),
  )
  return {
    totaux: {
      aConfirmer: lignes.reduce((s, l) => s + l.aConfirmer, 0),
      nonInscrits: lignes.reduce((s, l) => s + l.nonInscrits, 0),
      aFacturer: lignes.reduce((s, l) => s + l.aFacturer, 0),
      montantAFacturer: lignes.reduce((s, l) => s + l.montantAFacturer, 0),
      facture: lignes.reduce((s, l) => s + l.facture, 0),
      bordereauxEnAttente: bordereaux.filter((b) => b.status === 'EMIS').length,
      paye: lignes.reduce((s, l) => s + l.paye, 0),
    },
    ecoles: lignes,
  }
})
