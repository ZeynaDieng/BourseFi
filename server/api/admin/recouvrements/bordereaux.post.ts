import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { requireRole } from '../../../utils/auth'
import { prisma } from '../../../utils/prisma'
import { writeAuditLog } from '../../../utils/audit'
import { elevesRecouvrement, recouvrementSettings } from '../../../utils/recouvrement-data'
import { numeroBordereau } from '../../../utils/recouvrement'

const bodySchema = z.object({
  etablissementId: z.string().min(1),
  candidatureIds: z.array(z.string().min(1)).min(1).max(500),
  notes: z.string().trim().max(1000).optional(),
})

class Conflit extends Error {}

/**
 * Émet un bordereau pour une école : élèves avec attestation dont l'inscription est confirmée, pas encore facturés,
 * avec une commission calculable. Les lignes, montants et coordonnées sont figés à l'émission.
 */
export default defineEventHandler(async (event) => {
  const admin = await requireRole(event, ['ADMIN'])
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Sélection invalide.' })
  const { etablissementId, notes } = parsed.data
  const ids = [...new Set(parsed.data.candidatureIds)]

  const ecole = await prisma.etablissement.findUnique({
    where: { id: etablissementId },
    select: { id: true, nom: true, ville: true, adresse: true, phone: true, email: true },
  })
  if (!ecole) throw createError({ statusCode: 404, statusMessage: 'École introuvable.' })

  const eleves = await elevesRecouvrement({ id: { in: ids }, programme: { etablissementId } })
  const refus: string[] = []
  for (const id of ids) {
    const e = eleves.find((x) => x.id === id)
    if (!e) refus.push('un élève sélectionné n’appartient pas à cette école ou n’a pas d’attestation')
    else if (e.etat === 'A_CONFIRMER') refus.push(`${e.eleveNom} : inscription à l’école non confirmée`)
    else if (e.etat === 'NON_INSCRIT') refus.push(`${e.eleveNom} : indiqué « pas inscrit »`)
    else if (e.etat !== 'A_FACTURER') refus.push(`${e.eleveNom} : déjà facturé (${e.bordereau?.numero ?? 'payé'})`)
    else if (e.commission.montant <= 0) refus.push(`${e.eleveNom} : ${e.commission.probleme ?? 'commission nulle'}`)
  }
  if (refus.length) {
    throw createError({ statusCode: 409, statusMessage: `Bordereau non émis. ${refus.join(' ; ')}.` })
  }

  const settings = await recouvrementSettings()
  const emetteur = {
    raisonSociale: settings.raisonSociale,
    ninea: settings.ninea,
    rccm: settings.rccm,
    adresse: settings.adresse,
    telephone: settings.telephone,
    email: settings.email,
    modalitesPaiement: settings.modalitesPaiement,
    signataire: settings.signataire,
  }
  const destinataire = { nom: ecole.nom, ville: ecole.ville, adresse: ecole.adresse, telephone: ecole.phone, email: ecole.email }
  const montantTotal = eleves.reduce((s, e) => s + e.commission.montant, 0)
  const now = new Date()
  const dateEcheance = new Date(now.getTime() + settings.delaiPaiementJours * 24 * 60 * 60 * 1000)
  const annee = now.getFullYear()

  // Numéro séquentiel par année ; en cas d'émission simultanée (numéro déjà pris), on réessaie
  for (let essai = 0; essai < 3; essai++) {
    try {
      const bordereau = await prisma.$transaction(async (tx) => {
        const dernier = await tx.bordereau.findFirst({
          where: { numero: { startsWith: `BRD-${annee}-` } },
          orderBy: { numero: 'desc' },
          select: { numero: true },
        })
        const sequence = dernier ? Number(dernier.numero.split('-')[2]) + 1 : 1
        const created = await tx.bordereau.create({
          data: {
            numero: numeroBordereau(annee, sequence),
            etablissementId,
            nbEleves: eleves.length,
            montantTotal,
            dateEmission: now,
            dateEcheance,
            emisParNom: admin.name || admin.email,
            emetteur,
            destinataire,
            notes: notes || null,
            lignes: {
              create: eleves.map((e, i) => ({
                candidatureId: e.id,
                ordre: i + 1,
                eleveNom: e.eleveNom,
                telephone: e.telephone,
                email: e.email,
                formation: e.formation,
                niveau: e.niveau,
                attestationNumber: e.attestationNumber,
                datePaiement: e.datePaiement,
                dateInscription: e.inscritEcoleAt,
                baseCalcul: e.commission.baseCalcul,
                commissionType: e.commission.commissionType,
                commissionValue: e.commission.commissionValue,
                montant: e.commission.montant,
              })),
            },
          },
        })
        // Rattache chaque élève, seulement s'il n'a pas été facturé entre-temps
        for (const e of eleves) {
          const { count } = await tx.candidature.updateMany({
            where: { id: e.id, bordereauId: null, commissionStatus: { not: 'VALIDE' } },
            data: { bordereauId: created.id, commissionStatus: 'FACTURE', commissionAmount: e.commission.montant, commissionRef: created.numero },
          })
          if (count !== 1) throw new Conflit(`${e.eleveNom} vient d’être facturé dans un autre bordereau`)
        }
        return created
      })

      await writeAuditLog({
        actorId: admin.id,
        actorRole: admin.role,
        action: 'BORDEREAU_EMIS',
        entityType: 'Bordereau',
        entityId: bordereau.id,
        metadata: { numero: bordereau.numero, ecole: ecole.nom, nbEleves: eleves.length, montantTotal },
      })
      return { ok: true, bordereau: { id: bordereau.id, numero: bordereau.numero, montantTotal, nbEleves: eleves.length } }
    } catch (err) {
      if (err instanceof Conflit) throw createError({ statusCode: 409, statusMessage: `Bordereau non émis : ${err.message}.` })
      const numeroPris = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
      if (!numeroPris || essai === 2) throw err
    }
  }
  throw createError({ statusCode: 500, statusMessage: 'Bordereau non émis, réessayez.' })
})
