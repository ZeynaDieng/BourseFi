import { requireRole } from '../../../utils/auth'
import { prisma } from '../../../utils/prisma'
import { isPaytechConfigured } from '../../../utils/paytech'
import { isBictorysConfigured } from '../../../utils/bictorys'
import { getPasserelle, paytechHealth } from '../../../utils/payment-gateway'

/** État des passerelles de paiement pour l'encadré « Passerelle de paiement » d'Admin → Paiements. */
export default defineEventHandler(async (event) => {
  await requireRole(event, ['ADMIN'])

  const depuis = new Date(Date.now() - 30 * 24 * 3600_000)
  const parProvider = await prisma.paiement.groupBy({
    by: ['provider'],
    where: { status: 'Valide', createdAt: { gte: depuis }, provider: { in: ['paytech', 'bictorys'] } },
    _count: { _all: true },
  })
  const compte = (p: string) => parProvider.find((r) => r.provider === p)?._count._all ?? 0

  return {
    passerelle: await getPasserelle(),
    paytech: { configured: isPaytechConfigured(), ...paytechHealth() },
    bictorys: { configured: isBictorysConfigured() },
    trenteJours: { paytech: compte('paytech'), bictorys: compte('bictorys') },
  }
})
