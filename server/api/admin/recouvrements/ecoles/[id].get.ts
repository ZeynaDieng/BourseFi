import { requireRole } from '../../../../utils/auth'
import { prisma } from '../../../../utils/prisma'
import { elevesRecouvrement } from '../../../../utils/recouvrement-data'

/** Détail d'une école : réglage de commission, élèves payés avec leur état, bordereaux émis. */
export default defineEventHandler(async (event) => {
  await requireRole(event, ['ADMIN'])
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'École manquante.' })

  const ecole = await prisma.etablissement.findUnique({
    where: { id },
    select: {
      id: true, nom: true, ville: true, adresse: true, phone: true, email: true,
      isDirectPartner: true, commissionType: true, commissionValue: true,
    },
  })
  if (!ecole) throw createError({ statusCode: 404, statusMessage: 'École introuvable.' })

  const [eleves, bordereaux] = await Promise.all([
    elevesRecouvrement({ programme: { etablissementId: id } }),
    prisma.bordereau.findMany({
      where: { etablissementId: id },
      orderBy: { dateEmission: 'desc' },
      select: {
        id: true, numero: true, status: true, nbEleves: true, montantTotal: true, dateEmission: true,
        dateEcheance: true, paidAt: true, paymentMethod: true, paymentRef: true, cancelledAt: true, cancelReason: true,
      },
    }),
  ])

  return { ecole, eleves, bordereaux }
})
