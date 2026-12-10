import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { calculerCommission, etatRecouvrement } from './recouvrement'

/**
 * Élèves qui ont obtenu leur attestation de bourse : les seuls concernés par le recouvrement.
 * Même règle que le déblocage de l'attestation : paiement validé (« Valide » pour PayTech, « VALIDE »
 * pour un règlement hors site ou une attestation créée par l'admin), ou dossier émis / accepté.
 */
export const ELEVE_ATTESTATION: Prisma.CandidatureWhereInput = {
  OR: [
    { paiement: { status: { in: ['Valide', 'VALIDE'] } } },
    { status: { in: ['DOCUMENT_EMIS', 'ACCEPTE'] } },
  ],
}

const eleveInclude = {
  paiement: { select: { amount: true, createdAt: true } },
  bordereau: { select: { id: true, numero: true, status: true } },
  programme: {
    select: {
      titre: true,
      niveau: true,
      tarifs: { where: { status: 'ACTIVE' }, select: { status: true, isDefault: true, montant: true, montantBourse: true } },
      etablissement: { select: { id: true, nom: true, commissionType: true, commissionValue: true } },
    },
  },
} satisfies Prisma.CandidatureInclude

export type EleveRecouvrement = Awaited<ReturnType<typeof elevesRecouvrement>>[number]

export async function elevesRecouvrement(where: Prisma.CandidatureWhereInput) {
  const rows = await prisma.candidature.findMany({
    where: { AND: [ELEVE_ATTESTATION, where] },
    include: eleveInclude,
    orderBy: [{ inscritEcoleAt: 'asc' }, { createdAt: 'asc' }],
  })
  return rows.map((c) => {
    const etat = etatRecouvrement(c)
    // Facturé ou payé : le montant figé fait foi ; sinon, calcul selon le réglage actuel de l'école
    const calcul = calculerCommission(
      c.programme.etablissement,
      c.programme.tarifs,
      etat === 'FACTURE' || etat === 'PAYE' ? c.commissionAmount : null,
    )
    return {
      id: c.id,
      etablissementId: c.programme.etablissement.id,
      etablissementNom: c.programme.etablissement.nom,
      eleveNom: c.fullName || `${c.firstName} ${c.lastName}`.trim(),
      telephone: c.phone || null,
      email: c.email || null,
      formation: c.targetProgram || c.programme.titre,
      niveau: c.level && !/^non pr[eé]cis/i.test(c.level) ? c.level : c.programme.niveau || null,
      attestationNumber: c.attestationNumber || null,
      datePaiement: c.paiement?.createdAt ?? null,
      fraisDossier: c.paiement?.amount ?? 0,
      inscritEcoleAt: c.inscritEcoleAt,
      inscritEcoleParNom: c.inscritEcoleParNom,
      nonInscritAt: c.nonInscritAt,
      appelNote: c.appelNote,
      dernierAppelAt: c.dernierAppelAt,
      etat,
      bordereau: c.bordereau,
      commission: calcul,
    }
  })
}

/** Mentions imprimées sur les bordereaux (créées avec des valeurs vides au premier accès). */
export async function recouvrementSettings() {
  return prisma.recouvrementSettings.upsert({ where: { id: 'default' }, update: {}, create: { id: 'default' } })
}
