import { z } from 'zod'
import { requireRole } from '../../../utils/auth'
import { prisma } from '../../../utils/prisma'
import { writeAuditLog } from '../../../utils/audit'
import { ELEVE_PAYE } from '../../../utils/recouvrement-data'

const bodySchema = z.object({
  candidatureIds: z.array(z.string().min(1)).min(1).max(500),
  inscrit: z.boolean(),
})

/**
 * Confirme (ou retire) l'inscription d'élèves à leur école : condition pour facturer la commission.
 * Un élève déjà présent dans un bordereau émis ou payé ne peut pas être modifié (annuler le bordereau d'abord).
 */
export default defineEventHandler(async (event) => {
  const admin = await requireRole(event, ['ADMIN'])
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Sélection invalide.' })
  const { candidatureIds, inscrit } = parsed.data

  const result = await prisma.candidature.updateMany({
    where: {
      AND: [ELEVE_PAYE, { id: { in: candidatureIds } }],
      bordereauId: null,
      commissionStatus: { not: 'VALIDE' },
    },
    data: inscrit
      ? { inscritEcoleAt: new Date(), inscritEcoleParNom: admin.name || admin.email }
      : { inscritEcoleAt: null, inscritEcoleParNom: null },
  })

  await writeAuditLog({
    actorId: admin.id,
    actorRole: admin.role,
    action: inscrit ? 'INSCRIPTION_ECOLE_CONFIRMEE' : 'INSCRIPTION_ECOLE_RETIREE',
    entityType: 'Candidature',
    entityId: candidatureIds[0]!,
    metadata: { candidatureIds, modifies: result.count },
  })

  return { ok: true, modifies: result.count, ignores: candidatureIds.length - result.count }
})
