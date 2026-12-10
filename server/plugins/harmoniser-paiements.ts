import { prisma } from '../utils/prisma'

/**
 * Un paiement validé s'écrit « Valide ». Les règlements hors site et les attestations créées en agence
 * écrivaient « VALIDE » : ces paiements n'étaient pas comptés comme payés (tableau de bord, reçus…).
 * Conversion au démarrage, sans effet une fois faite ; à retirer quand elle aura tourné en production.
 */
export default defineNitroPlugin(() => {
  prisma.paiement
    .updateMany({ where: { status: 'VALIDE' }, data: { status: 'Valide' } })
    .then(({ count }) => {
      if (count) console.log(`[paiements] ${count} paiement(s) « VALIDE » convertis en « Valide »`)
    })
    .catch((err) => console.warn('[paiements] harmonisation des statuts impossible', err))
})
