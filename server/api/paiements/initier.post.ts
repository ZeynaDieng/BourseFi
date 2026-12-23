import { randomBytes } from 'node:crypto'
import { getRequestHost, type H3Event } from 'h3'
import { z } from 'zod'
import { requireRole } from '../../utils/auth'
import { prisma } from '../../utils/prisma'
import {
  getPaytechConfig,
  isPaytechConfigured,
  mapMethodToTarget,
  requestPayment
} from '../../utils/paytech'
import { finalizePaiement } from '../../utils/paiement-finalize'
import { createCharge, isBictorysConfigured, mapMethodToBictorysType } from '../../utils/bictorys'
import {
  PAYTECH_SOLO_TIMEOUT_MS,
  PAYTECH_TIMEOUT_MS,
  gatewayOrder,
  getPasserelle,
  recordPaytechFailure,
  recordPaytechSuccess
} from '../../utils/payment-gateway'
import { createLoginLink, paymentReturnPath } from '../../utils/login-link'

const schema = z.object({
  candidatureId: z.string().min(1),
  // Optionnel : si fourni, cible une méthode précise sur PayTech (sinon toutes sont proposées).
  method: z.string().optional().default(''),
  // « Payer avec un autre moyen » après un échec : Bictorys en premier.
  gateway: z.enum(['bictorys']).optional()
})

function buildRefCommand() {
  return `BF_${Date.now()}_${randomBytes(4).toString('hex')}`
}

/** Domaine de la requête s'il s'agit du site (avec ou sans www), sinon l'URL publique configurée. */
function paymentReturnOrigin(event: H3Event, publicSiteUrl: string) {
  const site = new URL(publicSiteUrl)
  const apex = site.host.replace(/^www\./, '')
  const host = getRequestHost(event).toLowerCase()
  return host === apex || host === `www.${apex}` ? `${site.protocol}//${host}` : site.origin
}

export default defineEventHandler(async (event) => {
  const user = await requireRole(event, ['STUDENT', 'ADMIN'])
  const parsed = schema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: 'Informations de paiement invalides.' })
  }

  const candidature = await prisma.candidature.findUnique({
    where: { id: parsed.data.candidatureId },
    include: {
      programme: { include: { partner: true, etablissement: true } },
      paiement: true,
    },
  })

  if (!candidature) {
    throw createError({ statusCode: 404, statusMessage: 'Candidature introuvable.' })
  }
  if (candidature.userId !== user.id && user.role !== 'ADMIN') {
    throw createError({ statusCode: 403, statusMessage: 'Ce dossier ne vous appartient pas.' })
  }
  if (candidature.status !== 'EN_ATTENTE_PAIEMENT') {
    throw createError({
      statusCode: 400,
      statusMessage: 'Cette candidature ne necessite pas de paiement a ce stade.',
    })
  }
  if (candidature.paiement && candidature.paiement.status === 'Valide') {
    throw createError({ statusCode: 400, statusMessage: 'Un paiement existe deja pour ce dossier.' })
  }

  const effectiveFraisDossier =
    candidature.programme.etablissement?.isDirectPartner &&
    candidature.programme.etablissement?.fraisDossier !== undefined &&
    candidature.programme.etablissement?.fraisDossier !== null
      ? candidature.programme.etablissement.fraisDossier
      : candidature.programme.fraisDossier

  const total = (candidature.montantFinal !== null && candidature.montantFinal !== undefined)
    ? candidature.montantFinal
    : effectiveFraisDossier
  if (total === null || total <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Aucun frais de dossier a regler.' })
  }

  // Paiement en ligne suspendu par l'admin : l'étudiant est orienté vers le service commercial.
  const passerelle = await getPasserelle()
  if (passerelle === 'CONTACT') {
    console.log('[paiement] paiement en ligne suspendu -> service commercial', { candidatureId: candidature.id })
    return { ok: false, provider: 'contact' as const }
  }

  console.log('[paytech] initier', {
    candidatureId: candidature.id,
    userId: user.id,
    amount: total,
    devise: candidature.programme.devise,
    configured: isPaytechConfigured()
  })

  const etablissement = candidature.programme.etablissement
  let amountPlatform = 0
  let amountPartner = 0

  if (etablissement.isDirectPartner) {
    // Partenaire Direct : BourseFi perçoit sa commissionInterne (ou la totalité des frais réduits)
    const commission = etablissement.commissionInterne ?? total
    amountPlatform = Math.min(total, commission)
    amountPartner = total - amountPlatform
  } else {
    // Partenaire Standard : Répartition selon partnerSharePercent
    const pct = Math.min(100, Math.max(0, candidature.programme.partner.partnerSharePercent))
    amountPartner = Math.round((total * pct) / 100)
    amountPlatform = total - amountPartner
  }
  const refCommand = buildRefCommand()

  // Coordonnées récupérées depuis la candidature (déjà collectées).
  const fullName = candidature.fullName || `${candidature.firstName} ${candidature.lastName}`.trim()
  const email = candidature.email
  const phone = candidature.phone || ''
  const method = parsed.data.method.trim()

  const paiementData = {
    userId: user.id,
    fullName,
    email,
    phone,
    method: method || 'PayTech',
    amount: total,
    amountPartner,
    amountPlatform,
    currency: candidature.programme.devise,
    status: 'EN_ATTENTE',
    provider: 'paytech',
    refCommand,
    token: null as string | null
  }

  // Réutilise un paiement non validé existant (candidatureId est unique).
  const paiement = candidature.paiement
    ? await prisma.paiement.update({ where: { id: candidature.paiement.id }, data: paiementData })
    : await prisma.paiement.create({ data: { ...paiementData, candidatureId: candidature.id } })

  const paytechReady = isPaytechConfigured()
  const bictorysReady = isBictorysConfigured()

  // Repli dev : aucune passerelle configurée, on valide directement (comportement historique).
  if (!paytechReady && !bictorysReady) {
    console.warn('[paiement] aucune passerelle configurée -> repli dev (validation directe)', {
      candidatureId: candidature.id,
      paiementId: paiement.id
    })
    await finalizePaiement(paiement.id, {
      actorId: user.id,
      actorRole: user.role,
      method: method || 'PayTech'
    })
    return {
      ok: true,
      provider: 'dev',
      redirectUrl: `/paiement?candidatureId=${candidature.id}&status=success`
    }
  }

  const { siteUrl } = getPaytechConfig()
  const publicSiteUrl = (siteUrl && !siteUrl.includes('localhost') && !siteUrl.includes('127.0.0.1'))
    ? siteUrl
    : 'https://boursefi.sn'

  // Retour sur le domaine où l'étudiant est connecté (boursefi.sn ou www.boursefi.sn) :
  // le cookie de session est propre à chaque domaine, un retour sur l'autre le déconnecterait.
  const returnOrigin = paymentReturnOrigin(event, publicSiteUrl)
  const returnBase = `${returnOrigin}/paiement/retour?candidatureId=${candidature.id}`
  // Le retour peut s'ouvrir dans un autre navigateur (Facebook / Instagram puis Safari) : lien de reconnexion
  const returnToken = candidature.userId && candidature.userId === user.id && user.role === 'STUDENT'
    ? await createLoginLink({ userId: user.id, candidatureId: candidature.id, purpose: 'PAYMENT_RETURN' })
    : null
  const successUrl = `${returnOrigin}${paymentReturnPath(candidature.id, returnToken)}`
  const cancelUrl = `${returnBase}&status=cancel`

  const order = gatewayOrder({
    passerelle,
    paytechReady,
    bictorysReady,
    prefer: parsed.data.gateway
  })

  let lastMessage = ''
  for (const [index, gateway] of order.entries()) {
    const hasFallback = index < order.length - 1

    if (gateway === 'paytech') {
      const result = await requestPayment({
        itemName: `Frais de dossier - ${candidature.programme.titre}`,
        itemPrice: total,
        refCommand,
        commandName: `BourseFi - ${candidature.programme.titre}`,
        // Méthode vide => PayTech propose tous les moyens de paiement sur son écran.
        targetPayment: method ? mapMethodToTarget(method) : undefined,
        ipnUrl: `${publicSiteUrl}/api/paiements/ipn`,
        successUrl,
        cancelUrl,
        customField: { paiementId: paiement.id, candidatureId: candidature.id },
        customer: {
          phone,
          firstName: candidature.firstName,
          lastName: candidature.lastName
        },
        // Avec un secours disponible, on n'attend pas indéfiniment un PayTech en panne.
        timeoutMs: hasFallback ? PAYTECH_TIMEOUT_MS : PAYTECH_SOLO_TIMEOUT_MS
      })

      if (result.success && result.redirectUrl) {
        recordPaytechSuccess()
        await prisma.paiement.update({
          where: { id: paiement.id },
          data: { provider: 'paytech', token: result.token || null }
        })
        console.log('[paytech] initiation OK -> redirection', {
          candidatureId: candidature.id,
          paiementId: paiement.id,
          refCommand
        })
        return { ok: true, provider: 'paytech', redirectUrl: result.redirectUrl }
      }

      recordPaytechFailure(Date.now(), result.message || '')
      lastMessage = result.message || lastMessage
      console.error('[paytech] échec initiation', {
        candidatureId: candidature.id,
        paiementId: paiement.id,
        refCommand,
        message: result.message,
        secours: hasFallback ? order[index + 1] : 'aucun'
      })
      continue
    }

    // Bictorys exige des adresses de retour en https (en local, retour sur le site public).
    const bictorysOrigin = returnOrigin.startsWith('https://') ? returnOrigin : publicSiteUrl
    const charge = await createCharge({
      amount: total,
      reference: refCommand,
      successUrl: `${bictorysOrigin}${paymentReturnPath(candidature.id, returnToken)}`,
      errorUrl: `${bictorysOrigin}/paiement/retour?candidatureId=${candidature.id}&status=cancel`,
      paymentType: method ? mapMethodToBictorysType(method) : undefined,
      customer: { name: fullName, phone, email }
    })
    if (charge.success && charge.link) {
      await prisma.paiement.update({
        where: { id: paiement.id },
        data: { provider: 'bictorys', token: charge.chargeId || null, method: method || 'Bictorys' }
      })
      console.log('[bictorys] initiation OK -> redirection', {
        candidatureId: candidature.id,
        paiementId: paiement.id,
        refCommand,
        rang: index + 1,
        choixEtudiant: parsed.data.gateway === 'bictorys'
      })
      return { ok: true, provider: 'bictorys', redirectUrl: charge.link }
    }
    lastMessage = lastMessage || charge.message || ''
  }

  console.error('[paiement] aucune passerelle disponible -> paiement marqué Echec', {
    candidatureId: candidature.id,
    paiementId: paiement.id,
    refCommand
  })
  await prisma.paiement.update({ where: { id: paiement.id }, data: { status: 'Echec' } })
  throw createError({
    statusCode: 502,
    statusMessage: lastMessage || 'Impossible de joindre la passerelle de paiement.'
  })
})
