/**
 * Recouvrement des commissions auprès des écoles partenaires : règles de calcul et de facturation.
 * Un élève est facturable quand il a obtenu son attestation de bourse ET que l'équipe a confirmé, en
 * l'appelant, son inscription à l'école. La commission suit le réglage de l'école (montant fixe par élève ou pourcentage de la
 * scolarité) et est figée dans le bordereau au moment de son émission.
 */

export type CommissionConfig = { commissionType: string; commissionValue: number }

type TarifLike = { status: string; isDefault: boolean; montant: number; montantBourse: number | null }

/** Scolarité réellement payée par l'élève : tarif actif par défaut, après bourse s'il y en a une. */
export function scolariteDeReference(tarifs: TarifLike[] | undefined | null): number | null {
  const actifs = (tarifs ?? []).filter((t) => t.status === 'ACTIVE')
  const tarif = actifs.find((t) => t.isDefault) ?? actifs[0]
  if (!tarif) return null
  const montant = tarif.montantBourse && tarif.montantBourse > 0 ? tarif.montantBourse : tarif.montant
  return montant > 0 ? montant : null
}

export type CommissionCalculee = {
  montant: number
  commissionType: string
  commissionValue: number
  baseCalcul: number | null
  /** Pourquoi la commission ne peut pas être calculée (montant 0) */
  probleme: string | null
}

export function calculerCommission(
  ecole: CommissionConfig,
  tarifs: TarifLike[] | undefined | null,
  montantManuel?: number | null,
): CommissionCalculee {
  const base = { commissionType: ecole.commissionType, commissionValue: ecole.commissionValue }
  // Montant saisi à la main sur le dossier : prioritaire
  if (montantManuel && montantManuel > 0) {
    return { ...base, commissionType: 'MANUEL', montant: montantManuel, baseCalcul: null, probleme: null }
  }
  if (!ecole.commissionValue || ecole.commissionValue <= 0) {
    return { ...base, montant: 0, baseCalcul: null, probleme: 'Commission de l’école non configurée' }
  }
  if (ecole.commissionType === 'PERCENTAGE') {
    const scolarite = scolariteDeReference(tarifs)
    if (!scolarite) {
      return { ...base, montant: 0, baseCalcul: null, probleme: 'Scolarité de la formation inconnue' }
    }
    return { ...base, montant: Math.round((scolarite * ecole.commissionValue) / 100), baseCalcul: scolarite, probleme: null }
  }
  return { ...base, montant: ecole.commissionValue, baseCalcul: null, probleme: null }
}

export type EtatRecouvrement = 'A_CONFIRMER' | 'NON_INSCRIT' | 'A_FACTURER' | 'FACTURE' | 'PAYE'

/** Où en est la commission d'un élève qui a obtenu son attestation. */
export function etatRecouvrement(c: {
  inscritEcoleAt: Date | string | null
  nonInscritAt?: Date | string | null
  commissionStatus: string
  bordereau: { status: string } | null
}): EtatRecouvrement {
  if (c.bordereau?.status === 'PAYE' || c.commissionStatus === 'VALIDE') return 'PAYE'
  if (c.bordereau?.status === 'EMIS') return 'FACTURE'
  if (c.inscritEcoleAt) return 'A_FACTURER'
  return c.nonInscritAt ? 'NON_INSCRIT' : 'A_CONFIRMER'
}

export function numeroBordereau(annee: number, sequence: number) {
  return `BRD-${annee}-${String(sequence).padStart(4, '0')}`
}

// ── Montant en lettres (« Arrêté le présent bordereau à la somme de … ») ───────────────────────────

const UNITES = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
  'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf']
const DIZAINES = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt']

/** 0–99, `final` : le nombre termine l'expression (« quatre-vingts » prend alors un s). */
function moinsDeCent(n: number, final: boolean): string {
  if (n < 20) return UNITES[n]!
  const d = Math.floor(n / 10)
  const u = n % 10
  if (d === 7 || d === 9) {
    // soixante-dix, soixante et onze, quatre-vingt-dix…
    const reste = 10 + u
    return `${DIZAINES[d]}${d === 7 && u === 1 ? ' et ' : '-'}${UNITES[reste]}`
  }
  if (u === 0) return d === 8 && final ? 'quatre-vingts' : DIZAINES[d]!
  if (u === 1 && d !== 8) return `${DIZAINES[d]} et un`
  return `${DIZAINES[d]}-${UNITES[u]}`
}

/** 0–999 */
function moinsDeMille(n: number, final: boolean): string {
  const c = Math.floor(n / 100)
  const r = n % 100
  if (c === 0) return moinsDeCent(r, final)
  const cents = c === 1 ? 'cent' : `${UNITES[c]} cent${r === 0 && final ? 's' : ''}`
  return r === 0 ? cents : `${cents} ${moinsDeCent(r, final)}`
}

export function nombreEnLettres(n: number): string {
  n = Math.round(Math.abs(n))
  if (n === 0) return 'zéro'
  const parts: string[] = []
  const milliards = Math.floor(n / 1_000_000_000)
  const millions = Math.floor((n % 1_000_000_000) / 1_000_000)
  const milliers = Math.floor((n % 1_000_000) / 1000)
  const reste = n % 1000
  if (milliards) parts.push(`${moinsDeMille(milliards, true)} milliard${milliards > 1 ? 's' : ''}`)
  if (millions) parts.push(`${moinsDeMille(millions, true)} million${millions > 1 ? 's' : ''}`)
  // « mille » est invariable, et « cent / vingt » restent au singulier devant lui
  if (milliers) parts.push(milliers === 1 ? 'mille' : `${moinsDeMille(milliers, false)} mille`)
  if (reste) parts.push(moinsDeMille(reste, true))
  return parts.join(' ')
}

export function montantEnLettres(montant: number) {
  const lettres = nombreEnLettres(montant)
  return `${lettres.charAt(0).toUpperCase()}${lettres.slice(1)} francs CFA`
}
