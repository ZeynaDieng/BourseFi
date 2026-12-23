import { prisma } from './prisma'

/**
 * Choix de la passerelle de paiement : PayTech d'abord, Bictorys en secours.
 *
 * Disjoncteur : après FAILURE_THRESHOLD pannes PayTech en moins de FAILURE_WINDOW_MS,
 * PayTech est mis de côté pendant COOLDOWN_MS (les étudiants vont directement sur Bictorys
 * au lieu d'attendre le délai d'expiration de PayTech à chaque fois). Ensuite PayTech est réessayé.
 * État en mémoire : suffisant pour un seul processus (PM2 fork), remis à zéro au redémarrage.
 *
 * Réglage admin (Admin → Paiements) :
 *   AUTO     PayTech, Bictorys en secours (disjoncteur actif)
 *   PAYTECH  PayTech seul (Bictorys seulement si PayTech n'est pas configuré)
 *   BICTORYS Bictorys d'abord, PayTech en secours (maintenance annoncée de PayTech)
 *   CONTACT  paiement en ligne suspendu : l'étudiant est invité à contacter le service commercial
 */

export const FAILURE_THRESHOLD = 3
export const FAILURE_WINDOW_MS = 10 * 60_000
export const COOLDOWN_MS = 15 * 60_000
/** Au-delà, PayTech est considéré en panne et l'étudiant part sur Bictorys. */
export const PAYTECH_TIMEOUT_MS = 8_000
/** Sans secours, on attend un peu plus avant de proposer le service commercial. */
export const PAYTECH_SOLO_TIMEOUT_MS = 15_000

export const PASSERELLES = ['AUTO', 'PAYTECH', 'BICTORYS', 'CONTACT'] as const
export type Passerelle = (typeof PASSERELLES)[number]
export type Gateway = 'paytech' | 'bictorys'

let failures: number[] = []
let trippedAt = 0
let trippedUntil = 0
let lastFailureAt = 0
let lastFailureMessage = ''

export function recordPaytechFailure(now = Date.now(), message = '') {
  lastFailureAt = now
  lastFailureMessage = message
  failures = failures.filter((t) => now - t < FAILURE_WINDOW_MS)
  failures.push(now)
  if (failures.length >= FAILURE_THRESHOLD && trippedUntil <= now) {
    trippedAt = now
    trippedUntil = now + COOLDOWN_MS
    failures = []
    console.warn(`[paiement] PayTech en panne (${FAILURE_THRESHOLD} échecs) -> Bictorys pendant ${COOLDOWN_MS / 60_000} min`)
  }
}

export function recordPaytechSuccess() {
  failures = []
  trippedAt = 0
  trippedUntil = 0
}

/** Vrai tant que le disjoncteur écarte PayTech. */
export function isPaytechTripped(now = Date.now()) {
  return trippedUntil > now
}

/** État affiché dans l'admin. */
export function paytechHealth(now = Date.now()) {
  const tripped = isPaytechTripped(now)
  return {
    tripped,
    trippedAt: tripped ? new Date(trippedAt).toISOString() : null,
    retryAt: tripped ? new Date(trippedUntil).toISOString() : null,
    recentFailures: failures.filter((t) => now - t < FAILURE_WINDOW_MS).length,
    lastFailureAt: lastFailureAt ? new Date(lastFailureAt).toISOString() : null,
    lastFailureMessage: lastFailureMessage || null,
  }
}

export function resetPaymentGateway() {
  failures = []
  trippedAt = 0
  trippedUntil = 0
  lastFailureAt = 0
  lastFailureMessage = ''
}

export async function getPasserelle(): Promise<Passerelle> {
  try {
    const row = await prisma.paiementSettings.findUnique({ where: { id: 'default' } })
    const value = row?.passerelle as Passerelle | undefined
    return value && PASSERELLES.includes(value) ? value : 'AUTO'
  } catch (err) {
    // Table absente (base pas encore migrée) : comportement par défaut
    console.warn('[paiement] réglage de passerelle illisible -> AUTO', err)
    return 'AUTO'
  }
}

/**
 * Ordre dans lequel essayer les passerelles pour un paiement.
 * `prefer` : l'étudiant a choisi « Payer avec un autre moyen » (Bictorys).
 */
export function gatewayOrder(opts: {
  passerelle: Passerelle
  paytechReady: boolean
  bictorysReady: boolean
  prefer?: Gateway
  now?: number
}): Gateway[] {
  const { passerelle, paytechReady, bictorysReady, prefer } = opts
  const ready = (g: Gateway) => (g === 'paytech' ? paytechReady : bictorysReady)

  let order: Gateway[]
  if (passerelle === 'CONTACT') {
    order = []
  } else if (passerelle === 'PAYTECH') {
    // PayTech seul : Bictorys uniquement si PayTech n'est pas configuré du tout
    order = paytechReady ? ['paytech'] : ['bictorys']
  } else if (passerelle === 'BICTORYS' || prefer === 'bictorys') {
    order = ['bictorys', 'paytech']
  } else if (bictorysReady && isPaytechTripped(opts.now)) {
    order = ['bictorys', 'paytech']
  } else {
    order = ['paytech', 'bictorys']
  }
  return order.filter(ready)
}
