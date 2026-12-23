import { prisma } from '../../../utils/prisma'
import { bictorysMethodLabel, bictorysStatus, verifyWebhookSecret } from '../../../utils/bictorys'
import { finalizePaiement } from '../../../utils/paiement-finalize'

/**
 * Notification de paiement Bictorys (à déclarer dans le tableau de bord Bictorys → Développeurs → Webhooks).
 * Bictorys n'envoie pas de signature : l'en-tête X-Secret-Key doit égaler BICTORYS_WEBHOOK_SECRET.
 * En plus, on ne valide que si la référence, la devise et le montant correspondent au paiement attendu.
 */
export default defineEventHandler(async (event) => {
  if (!verifyWebhookSecret(getHeader(event, 'x-secret-key'))) {
    console.warn('[bictorys][webhook] secret invalide -> rejet')
    setResponseStatus(event, 401)
    return { ok: false }
  }

  let body: Record<string, unknown> = {}
  try {
    body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  } catch {
    body = {}
  }

  const reference =
    (typeof body.merchantReference === 'string' && body.merchantReference) ||
    (typeof body.paymentReference === 'string' && body.paymentReference) ||
    ''
  const status = bictorysStatus(body.status)
  console.log('[bictorys][webhook] reçu', { reference, status: body.status, type: body.type, psp: body.pspName })

  // Les remboursements et autres évènements ne concernent pas la validation.
  if (!reference || (typeof body.type === 'string' && body.type.toLowerCase() !== 'payment')) {
    return { ok: true }
  }

  const paiement = await prisma.paiement.findUnique({ where: { refCommand: reference } })
  if (!paiement || paiement.provider !== 'bictorys') {
    console.warn('[bictorys][webhook] paiement introuvable', { reference })
    return { ok: true }
  }

  if (status === 'paid') {
    const currency = typeof body.currency === 'string' ? body.currency.toUpperCase() : ''
    const amount = Number(body.amount)
    // Le montant reçu peut inclure les frais payés par le client : jamais inférieur au montant dû.
    if (currency !== 'XOF' || !Number.isFinite(amount) || amount < paiement.amount) {
      console.error('[bictorys][webhook] montant ou devise incohérents -> non validé', {
        reference,
        attendu: paiement.amount,
        recu: body.amount,
        currency: body.currency
      })
      return { ok: true }
    }
    await finalizePaiement(paiement.id, {
      method: bictorysMethodLabel(body.pspName),
      token: typeof body.id === 'string' ? body.id : paiement.token ?? undefined,
      actorRole: 'SYSTEM'
    })
  } else if (status === 'failed') {
    // On laisse le paiement en attente : sur la page Bictorys l'étudiant peut réessayer
    // avec un autre moyen (ex. Wave refusé puis carte acceptée) pour la même référence.
    console.log('[bictorys][webhook] tentative échouée', { reference, psp: body.pspName })
  }

  return { ok: true }
})
