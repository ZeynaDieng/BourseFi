import { z } from 'zod'
import { requireRole } from '../../../../../utils/auth'
import { prisma } from '../../../../../utils/prisma'
import { writeAuditLog } from '../../../../../utils/audit'

const bodySchema = z.object({ motif: z.string().trim().min(3).max(500) })

/**
 * Annule un bordereau émis (erreur, élève à retirer…) : ses élèves redeviennent « à facturer ».
 * Le bordereau reste consultable avec la mention ANNULÉ ; son numéro n'est jamais réutilisé.
 */
export default defineEventHandler(async (event) => {
  const admin = await requireRole(event, ['ADMIN'])
  const id = getRouterParam(event, 'id')
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null))
  if (!id || !parsed.success) throw createError({ statusCode: 400, statusMessage: 'Indiquez le motif de l’annulation.' })

  const bordereau = await prisma.$transaction(async (tx) => {
    const { count } = await tx.bordereau.updateMany({
      where: { id, status: 'EMIS' },
      data: { status: 'ANNULE', cancelledAt: new Date(), cancelReason: parsed.data.motif },
    })
    if (count !== 1) throw createError({ statusCode: 409, statusMessage: 'Seul un bordereau émis et non payé peut être annulé.' })
    await tx.candidature.updateMany({
      where: { bordereauId: id },
      data: { bordereauId: null, commissionStatus: 'EN_ATTENTE', commissionAmount: 0, commissionRef: null },
    })
    return tx.bordereau.findUniqueOrThrow({ where: { id }, select: { numero: true } })
  })

  await writeAuditLog({
    actorId: admin.id,
    actorRole: admin.role,
    action: 'BORDEREAU_ANNULE',
    entityType: 'Bordereau',
    entityId: id,
    metadata: { numero: bordereau.numero, motif: parsed.data.motif },
  })
  return { ok: true }
})
