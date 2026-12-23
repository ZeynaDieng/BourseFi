import { isBictorysConfigured } from '../../utils/bictorys'
import { getPasserelle } from '../../utils/payment-gateway'

/**
 * Indique à la page de paiement si le bouton « Payer avec un autre moyen » (Bictorys) peut être proposé.
 * Rien de sensible : seulement un booléen.
 */
export default defineEventHandler(async () => {
  const autreMoyen = isBictorysConfigured() && (await getPasserelle()) !== 'PAYTECH'
  return { autreMoyen }
})
