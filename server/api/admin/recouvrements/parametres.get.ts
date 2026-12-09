import { requireRole } from '../../../utils/auth'
import { recouvrementSettings } from '../../../utils/recouvrement-data'

/** Mentions de BourseFi imprimées sur les bordereaux (NINEA, RCCM, modalités de paiement…). */
export default defineEventHandler(async (event) => {
  await requireRole(event, ['ADMIN'])
  return recouvrementSettings()
})
