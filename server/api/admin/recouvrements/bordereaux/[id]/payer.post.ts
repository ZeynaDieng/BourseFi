import { z } from 'zod'
import { requireRole } from '../../../../../utils/auth'
import { prisma } from '../../../../../utils/prisma'
import { writeAuditLog } from '../../../../../utils/audit'

const bodySchema = z.object({
  paidAt: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Date invalide'),
  paymentMethod: z.enum(['VIREMENT', 'CHEQUE', 'WAVE', 'ORANGE_MONEY', 'ESPECES', 'AUTRE']),
  paymentRef: z.string().trim().max(120).optional(),
})

/** Enregistre le règlement d'un bordereau (en une seule fois) : ses élèves passent en commission payée. */
export default defineEventHandler(async (event) => {
  const admin = await requireRole(event, ['ADMIN'])
  const id = getRouterParam(event, 'id')
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null))
  if (!id || !parsed.success) throw createError({ statusCode: 400, statusMessage: 'Date et mode de paiement requis.' })
  const paidAt = new Date(parsed.data.paidAt)

  const bordereau = await prisma.$transaction(async (tx) => {
    const { count } = await tx.bordereau.updateMany({
      where: { id, status: 'EMIS' },
      data: { status: 'PAYE', paidAt, paymentMethod: parsed.data.paymentMethod, paymentRef: parsed.data.paymentRef || null },
    })
    if (count !== 1) throw createError({ statusCode: 409, statusMessage: 'Seul un bordereau émis (non payé, non annulé) peut être réglé.' })
    await tx.candidature.updateMany({
      where: { bordereauId: id },
      data: { commissionStatus: 'VALIDE', commissionPaidAt: paidAt },
    })
    return tx.bordereau.findUniqueOrThrow({ where: { id }, select: { id: true, numero: true, montantTotal: true } })
  })

  await writeAuditLog({
    actorId: admin.id,
    actorRole: admin.role,
    action: 'BORDEREAU_PAYE',
    entityType: 'Bordereau',
    entityId: id,
    metadata: { numero: bordereau.numero, montant: bordereau.montantTotal, ...parsed.data },
  })
  return { ok: true }
})
