import { timingSafeEqual } from 'node:crypto'

/**
 * Passerelle Bictorys (Wave, Orange Money, Free Money, Maxit, carte…).
 * Utilisée en secours quand PayTech ne répond pas : voir server/utils/payment-gateway.ts.
 * Doc : https://docs.bictorys.com (création de paiement POST /pay/v1/charges, webhook X-Secret-Key).
 */

export type BictorysConfig = {
  apiKey: string
  webhookSecret: string
  env: 'test' | 'prod'
  baseUrl: string
}

export function getBictorysConfig(): BictorysConfig {
  const apiKey = String(process.env.BICTORYS_API_KEY || '').trim()
  const webhookSecret = String(process.env.BICTORYS_WEBHOOK_SECRET || '').trim()
  // Une clé « test_… » ne fonctionne que sur l'environnement de test : on suit la clé par défaut.
  const envRaw = String(process.env.BICTORYS_ENV || (apiKey.startsWith('test_') ? 'test' : 'prod'))
  const env = envRaw === 'prod' ? 'prod' : 'test'
  const baseUrl = env === 'prod' ? 'https://api.bictorys.com' : 'https://api.test.bictorys.com'
  return { apiKey, webhookSecret, env, baseUrl }
}

/** Les deux clés sont nécessaires : sans secret de webhook, un paiement ne pourrait jamais être validé. */
export function isBictorysConfigured(): boolean {
  const { apiKey, webhookSecret } = getBictorysConfig()
  return apiKey.length > 0 && webhookSecret.length > 0
}

/** Moyen choisi sur le site -> payment_type Bictorys (vide = page Bictorys avec tous les moyens). */
export function mapMethodToBictorysType(method: string): string | undefined {
  switch (method.trim().toLowerCase()) {
    case 'wave':
      return 'wave_money'
    case 'orange money':
    case 'orange':
      return 'orange_money'
    case 'free money':
    case 'free':
      return 'free_money'
    case 'carte bancaire':
    case 'carte':
      return 'card'
    default:
      return undefined
  }
}

/** pspName du webhook -> libellé affiché dans l'admin. */
export function bictorysMethodLabel(pspName: unknown): string {
  const labels: Record<string, string> = {
    wave_money: 'Wave',
    orange_money: 'Orange Money',
    free_money: 'Free Money',
    maxit: 'Maxit',
    card: 'Carte Bancaire',
    mtn_money: 'MTN Money',
    moov: 'Moov Money',
  }
  const key = typeof pspName === 'string' ? pspName.trim().toLowerCase() : ''
  return labels[key] || 'Bictorys'
}

type CreateChargeInput = {
  amount: number
  reference: string
  successUrl: string
  errorUrl: string
  paymentType?: string
  customer: { name: string; phone?: string; email?: string }
}

type CreateChargeResult = {
  success: boolean
  link?: string
  chargeId?: string
  message?: string
}

/** Téléphone au format international attendu par Bictorys (+221…), sinon rien. */
function internationalPhone(phone: string | undefined): string | undefined {
  const digits = (phone || '').replace(/[^\d+]/g, '')
  if (/^\+\d{8,15}$/.test(digits)) return digits
  if (/^\d{9}$/.test(digits)) return `+221${digits}`
  if (/^00\d{8,15}$/.test(digits)) return `+${digits.slice(2)}`
  return undefined
}

export async function createCharge(input: CreateChargeInput, timeoutMs = 10_000): Promise<CreateChargeResult> {
  const { apiKey, baseUrl, env } = getBictorysConfig()
  const phone = internationalPhone(input.customer.phone)
  const email = input.customer.email?.trim() || undefined

  const body = {
    amount: input.amount,
    currency: 'XOF',
    country: 'SN',
    paymentReference: input.reference,
    merchantReference: input.reference,
    successRedirectUrl: input.successUrl,
    errorRedirectUrl: input.errorUrl,
    customerObject: {
      name: input.customer.name || 'Étudiant BourseFi',
      ...(phone ? { phone } : {}),
      ...(email ? { email } : {}),
      country: 'SN',
      locale: 'fr-FR',
    },
  }

  console.log('[bictorys] POST charges', { reference: input.reference, amount: input.amount, env })

  let json: Record<string, unknown>
  try {
    json = await $fetch<Record<string, unknown>>(`${baseUrl}/pay/v1/charges`, {
      method: 'POST',
      query: input.paymentType ? { payment_type: input.paymentType } : undefined,
      headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
      timeout: timeoutMs,
    })
  } catch (error) {
    const data = (error as { data?: Record<string, unknown> })?.data
    const message =
      (typeof data?.details === 'string' && data.details) ||
      (error instanceof Error ? error.message : 'Erreur réseau Bictorys')
    console.error('[bictorys] création du paiement refusée', { reference: input.reference, message })
    return { success: false, message }
  }

  const link = typeof json?.link === 'string' ? json.link : ''
  const chargeId = typeof json?.chargeId === 'string' ? json.chargeId : ''
  if (!link.startsWith('https://')) {
    console.error('[bictorys] réponse sans lien de paiement', { reference: input.reference, type: json?.type })
    return { success: false, message: 'Bictorys n’a pas renvoyé de lien de paiement.' }
  }
  return { success: true, link, chargeId }
}

/** Bictorys authentifie ses webhooks par l'en-tête X-Secret-Key (secret choisi dans le tableau de bord). */
export function verifyWebhookSecret(received: string | undefined | null): boolean {
  const { webhookSecret } = getBictorysConfig()
  if (!webhookSecret || !received) return false
  const a = Buffer.from(received)
  const b = Buffer.from(webhookSecret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Statuts de webhook qui valent paiement encaissé / échoué (casse variable selon la doc). */
export function bictorysStatus(raw: unknown): 'paid' | 'failed' | 'other' {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (s === 'succeeded' || s === 'successful' || s === 'success' || s === 'completed' || s === 'paid') return 'paid'
  if (s === 'failed' || s === 'cancelled' || s === 'canceled' || s === 'declined' || s === 'expired') return 'failed'
  return 'other'
}
