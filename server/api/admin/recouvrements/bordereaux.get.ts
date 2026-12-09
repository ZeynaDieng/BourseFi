import { requireRole } from '../../../utils/auth'
import { prisma } from '../../../utils/prisma'

/** Liste des bordereaux, du plus récent au plus ancien (filtres : statut, école). */
export default defineEventHandler(async (event) => {
  await requireRole(event, ['ADMIN'])
  const q = getQuery(event)
  const status = typeof q.status === 'string' && ['EMIS', 'PAYE', 'ANNULE'].includes(q.status) ? q.status : undefined
  const etablissementId = typeof q.ecole === 'string' && q.ecole ? q.ecole : undefined

  const rows = await prisma.bordereau.findMany({
    where: { ...(status ? { status } : {}), ...(etablissementId ? { etablissementId } : {}) },
    orderBy: { dateEmission: 'desc' },
    select: {
      id: true, numero: true, status: true, nbEleves: true, montantTotal: true, dateEmission: true, dateEcheance: true,
      paidAt: true, paymentMethod: true, paymentRef: true, cancelledAt: true, cancelReason: true, emisParNom: true,
      etablissement: { select: { id: true, nom: true } },
    },
  })
  const now = Date.now()
  return rows.map((b) => ({ ...b, enRetard: b.status === 'EMIS' && b.dateEcheance.getTime() < now }))
})
