import { z } from 'zod'
import { requireRole } from '../../../utils/auth'
import { prisma } from '../../../utils/prisma'
import { writeAuditLog } from '../../../utils/audit'
import { ELEVE_ATTESTATION } from '../../../utils/recouvrement-data'

const bodySchema = z
  .object({
    candidatureIds: z.array(z.string().min(1)).min(1).max(500),
    /** Résultat de l'appel : inscrit, pas inscrit, ou à rappeler (retour à « à appeler ») */
    decision: z.enum(['INSCRIT', 'NON_INSCRIT', 'A_APPELER']).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((b) => b.decision || b.note !== undefined, { message: 'Décision ou note requise.' })

/**
 * Suivi des appels de vérification : l'équipe appelle l'étudiant et note s'il est inscrit à l'école.
 * « Inscrit » le rend facturable ; « Pas inscrit » le retire des appels et de la facturation.
 * Un élève déjà présent dans un bordereau émis ou payé ne change pas (annuler le bordereau d'abord).
 */
export default defineEventHandler(async (event) => {
  const admin = await requireRole(event, ['ADMIN'])
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Sélection invalide.' })
  const { candidatureIds, decision, note } = parsed.data
  const qui = admin.name || admin.email
  const maintenant = new Date()

  const data: Record<string, unknown> = { dernierAppelAt: maintenant }
  if (note !== undefined) data.appelNote = note || null
  if (decision === 'INSCRIT') Object.assign(data, { inscritEcoleAt: maintenant, inscritEcoleParNom: qui, nonInscritAt: null })
  if (decision === 'NON_INSCRIT') Object.assign(data, { inscritEcoleAt: null, inscritEcoleParNom: null, nonInscritAt: maintenant })
  if (decision === 'A_APPELER') Object.assign(data, { inscritEcoleAt: null, inscritEcoleParNom: null, nonInscritAt: null })

  const result = await prisma.candidature.updateMany({
    where: {
      AND: [ELEVE_ATTESTATION, { id: { in: candidatureIds } }],
      bordereauId: null,
      commissionStatus: { not: 'VALIDE' },
    },
    data,
  })

  await writeAuditLog({
    actorId: admin.id,
    actorRole: admin.role,
    action: decision ? `RECOUVREMENT_APPEL_${decision}` : 'RECOUVREMENT_APPEL_NOTE',
    entityType: 'Candidature',
    entityId: candidatureIds[0]!,
    metadata: { candidatureIds, decision: decision ?? null, note: note ?? null, modifies: result.count },
  })

  return { ok: true, modifies: result.count, ignores: candidatureIds.length - result.count }
})
