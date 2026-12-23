/**
 * V12 — Bictorys en secours de PayTech.
 * - PayTech en panne -> l'étudiant part sur Bictorys sans voir d'erreur.
 * - Disjoncteur : après 3 pannes, PayTech n'est plus essayé pendant 15 min.
 * - Webhook Bictorys : secret obligatoire, référence / devise / montant contrôlés, jamais validé deux fois.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { call, createUser, db, resetEnv, sessionCookieFor } from '../helpers/server'
import { resetPaymentGateway } from '../../server/utils/payment-gateway'

const finalizeCalls: Array<{ id: string; method?: string }> = []
vi.mock('../../server/utils/paiement-finalize', () => ({
  finalizePaiement: async (id: string, opts: { method?: string } = {}) => {
    finalizeCalls.push({ id, method: opts.method })
    const p = (globalThis as any).__fakeDb.paiements.find((x: any) => x.id === id)
    const alreadyValid = p.status === 'Valide'
    p.status = 'Valide'
    return { alreadyValid, paiement: p }
  },
}))

type FetchCall = { url: string; opts: any }
let fetchCalls: FetchCall[] = []
let paytechBehaviour: 'ok' | 'down' | 'refuse' = 'ok'
let bictorysBehaviour: 'ok' | 'down' = 'ok'

const WEBHOOK_SECRET = 'secret-webhook-de-test-123'

beforeEach(() => {
  resetEnv()
  resetPaymentGateway()
  finalizeCalls.length = 0
  fetchCalls = []
  paytechBehaviour = 'ok'
  bictorysBehaviour = 'ok'
  process.env.PAYTECH_API_KEY = 'pk'
  process.env.PAYTECH_API_SECRET = 'ps'
  process.env.BICTORYS_API_KEY = 'test_public-cle'
  process.env.BICTORYS_WEBHOOK_SECRET = WEBHOOK_SECRET
  vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }))
  vi.stubGlobal('$fetch', async (url: string, opts: any) => {
    fetchCalls.push({ url, opts })
    if (url.includes('paytech.sn')) {
      if (paytechBehaviour === 'down') throw new Error('timeout')
      if (paytechBehaviour === 'refuse') return { success: 0, message: 'Service indisponible' }
      return { success: 1, token: 'tok_pt', redirect_url: 'https://paytech.sn/payment/checkout/tok_pt' }
    }
    if (url.includes('bictorys.com')) {
      if (bictorysBehaviour === 'down') throw new Error('bictorys down')
      return { type: 'CheckoutLinkObject', link: 'https://pay.test.bictorys.com/checkout?charge_id=ch_1', chargeId: 'ch_1' }
    }
    throw new Error(`URL inattendue ${url}`)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  for (const k of ['PAYTECH_API_KEY', 'PAYTECH_API_SECRET', 'BICTORYS_API_KEY', 'BICTORYS_WEBHOOK_SECRET']) delete process.env[k]
})

async function dossier() {
  const user = await createUser({ email: `etu-${Math.random().toString(36).slice(2)}@example.com` })
  const candidature = await db().prisma.candidature.create({
    data: {
      userId: user.id,
      status: 'EN_ATTENTE_PAIEMENT',
      montantFinal: 15000,
      firstName: 'Awa',
      lastName: 'Diop',
      fullName: 'Awa Diop',
      email: user.email,
      phone: '771234567',
      programme: {
        titre: 'Licence Informatique',
        devise: 'XOF',
        fraisDossier: 15000,
        etablissement: { isDirectPartner: false },
        partner: { partnerSharePercent: 0 },
      },
    },
  })
  return { user, candidature, cookie: await sessionCookieFor(user.id) }
}

const paytechCalls = () => fetchCalls.filter((c) => c.url.includes('paytech.sn'))
const bictorysCalls = () => fetchCalls.filter((c) => c.url.includes('bictorys.com'))

describe('V12 — initiation : PayTech puis Bictorys en secours', () => {
  it('PayTech répond : paiement PayTech, Bictorys pas sollicité', async () => {
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    expect(res.status).toBe(200)
    expect(res.body.provider).toBe('paytech')
    expect(bictorysCalls()).toHaveLength(0)
    // PayTech n'est pas attendu indéfiniment quand un secours existe
    expect(paytechCalls()[0].opts.timeout).toBe(8000)
  })

  it('PayTech en panne : l’étudiant part sur Bictorys, sans erreur', async () => {
    paytechBehaviour = 'down'
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    expect(res.status).toBe(200)
    expect(res.body.provider).toBe('bictorys')
    expect(res.body.redirectUrl).toMatch(/^https:\/\/pay\.test\.bictorys\.com\//)

    const p = db().paiements[0]
    expect(p).toMatchObject({ provider: 'bictorys', token: 'ch_1', status: 'EN_ATTENTE', amount: 15000 })

    const sent = bictorysCalls()[0]
    expect(sent.url).toBe('https://api.test.bictorys.com/pay/v1/charges')
    expect(sent.opts.headers['X-API-Key']).toBe('test_public-cle')
    expect(sent.opts.body).toMatchObject({
      amount: 15000,
      currency: 'XOF',
      merchantReference: p.refCommand,
      customerObject: { name: 'Awa Diop', phone: '+221771234567' },
    })
    expect(sent.opts.body.successRedirectUrl).toMatch(/^https:\/\/.*\/paiement\/retour\?candidatureId=.*status=success/)
    expect(sent.opts.body.errorRedirectUrl).toMatch(/^https:\/\/.*status=cancel/)
  })

  it('PayTech refuse la demande : même bascule', async () => {
    paytechBehaviour = 'refuse'
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    expect(res.body.provider).toBe('bictorys')
  })

  it('disjoncteur : après 3 pannes, PayTech n’est plus essayé', async () => {
    paytechBehaviour = 'down'
    for (let i = 0; i < 3; i++) {
      const { candidature, cookie } = await dossier()
      await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    }
    expect(paytechCalls()).toHaveLength(3)

    paytechBehaviour = 'ok'
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    expect(res.body.provider).toBe('bictorys')
    expect(paytechCalls()).toHaveLength(3)
  })

  it('sans Bictorys configuré, le disjoncteur n’écarte jamais PayTech', async () => {
    delete process.env.BICTORYS_WEBHOOK_SECRET
    paytechBehaviour = 'down'
    for (let i = 0; i < 4; i++) {
      const { candidature, cookie } = await dossier()
      const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
      expect(res.status).toBe(502)
    }
    expect(paytechCalls()).toHaveLength(4)
    // Sans secours : 15 s d'attente au plus, puis l'étudiant est orienté vers le service commercial
    expect(paytechCalls()[0].opts.timeout).toBe(15000)
    expect(bictorysCalls()).toHaveLength(0)
  })

  it('les deux passerelles en panne : erreur et paiement marqué Echec', async () => {
    paytechBehaviour = 'down'
    bictorysBehaviour = 'down'
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    expect(res.status).toBe(502)
    expect(db().paiements[0].status).toBe('Echec')
  })
})

describe('V12 — webhook Bictorys', () => {
  async function paiementBictorys() {
    paytechBehaviour = 'down'
    const { candidature, cookie } = await dossier()
    await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    return db().paiements[0]
  }

  const webhook = (body: Record<string, unknown>, secret: string | null = WEBHOOK_SECRET) =>
    call('POST', '/api/paiements/bictorys/webhook', {
      body,
      headers: secret === null ? {} : { 'x-secret-key': secret },
    })

  it('refuse une notification sans le bon secret', async () => {
    const p = await paiementBictorys()
    const body = { type: 'payment', status: 'succeeded', merchantReference: p.refCommand, amount: 15000, currency: 'XOF' }
    expect((await webhook(body, null)).status).toBe(401)
    expect((await webhook(body, 'mauvais-secret')).status).toBe(401)
    expect(finalizeCalls).toHaveLength(0)
    expect(p.status).toBe('EN_ATTENTE')
  })

  it('valide le paiement avec le moyen utilisé', async () => {
    const p = await paiementBictorys()
    const res = await webhook({
      id: 'tx_1',
      type: 'payment',
      status: 'SUCCEEDED',
      merchantReference: p.refCommand,
      amount: 15300, // frais client inclus
      currency: 'XOF',
      pspName: 'wave_money',
    })
    expect(res.status).toBe(200)
    expect(finalizeCalls).toEqual([{ id: p.id, method: 'Wave' }])
    expect(p.status).toBe('Valide')
  })

  it('ne valide pas un montant inférieur ou une autre devise', async () => {
    const p = await paiementBictorys()
    await webhook({ type: 'payment', status: 'succeeded', merchantReference: p.refCommand, amount: 100, currency: 'XOF' })
    await webhook({ type: 'payment', status: 'succeeded', merchantReference: p.refCommand, amount: 15000, currency: 'EUR' })
    expect(finalizeCalls).toHaveLength(0)
    expect(p.status).toBe('EN_ATTENTE')
  })

  it('ignore une référence PayTech (un paiement Bictorys ne valide que son propre dossier)', async () => {
    const { candidature, cookie } = await dossier()
    await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    const p = db().paiements[0]
    expect(p.provider).toBe('paytech')
    await webhook({ type: 'payment', status: 'succeeded', merchantReference: p.refCommand, amount: 15000, currency: 'XOF' })
    expect(finalizeCalls).toHaveLength(0)
  })

  it('une tentative échouée laisse le paiement en attente (l’étudiant peut réessayer)', async () => {
    const p = await paiementBictorys()
    await webhook({ type: 'payment', status: 'failed', merchantReference: p.refCommand, amount: 15000, currency: 'XOF' })
    expect(p.status).toBe('EN_ATTENTE')
    expect(finalizeCalls).toHaveLength(0)
  })
})

describe('V12 — choix de l’étudiant et réglage admin', () => {
  async function admin() {
    const u = await createUser({ email: `admin-${Math.random().toString(36).slice(2)}@example.com`, role: 'ADMIN' })
    return sessionCookieFor(u.id)
  }
  const setPasserelle = async (passerelle: string) =>
    call('PUT', '/api/admin/transactions/passerelle', { cookie: await admin(), body: { passerelle } })

  it('« Payer avec un autre moyen » : Bictorys directement, même si PayTech marche', async () => {
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', {
      cookie,
      body: { candidatureId: candidature.id, gateway: 'bictorys' },
    })
    expect(res.body.provider).toBe('bictorys')
    expect(paytechCalls()).toHaveLength(0)
  })

  it('« Payer avec un autre moyen » : si Bictorys échoue, PayTech prend le relais', async () => {
    bictorysBehaviour = 'down'
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', {
      cookie,
      body: { candidatureId: candidature.id, gateway: 'bictorys' },
    })
    expect(res.body.provider).toBe('paytech')
    expect(db().paiements[0].provider).toBe('paytech')
  })

  it('mode « Bictorys seul » : Bictorys en premier pour tout le monde', async () => {
    expect((await setPasserelle('BICTORYS')).status).toBe(200)
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    expect(res.body.provider).toBe('bictorys')
    expect(paytechCalls()).toHaveLength(0)
  })

  it('mode « PayTech seul » : pas de bascule, et le bouton n’est pas proposé', async () => {
    await setPasserelle('PAYTECH')
    paytechBehaviour = 'down'
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    expect(res.status).toBe(502)
    expect(bictorysCalls()).toHaveLength(0)
    expect((await call('GET', '/api/paiements/passerelles')).body).toEqual({ autreMoyen: false, enLigne: true })
  })

  it('le bouton est proposé en automatique, pas sans clés Bictorys', async () => {
    expect((await call('GET', '/api/paiements/passerelles')).body).toEqual({ autreMoyen: true, enLigne: true })
    delete process.env.BICTORYS_API_KEY
    expect((await call('GET', '/api/paiements/passerelles')).body).toEqual({ autreMoyen: false, enLigne: true })
  })

  it('mode « Contact commercial » : aucune passerelle appelée, l’étudiant est orienté', async () => {
    expect((await setPasserelle('CONTACT')).status).toBe(200)
    const { candidature, cookie } = await dossier()
    const res = await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: false, provider: 'contact' })
    expect(fetchCalls).toHaveLength(0)
    expect(db().paiements).toHaveLength(0)
    // même le bouton « autre moyen » ne contourne pas la suspension
    const forced = await call('POST', '/api/paiements/initier', {
      cookie,
      body: { candidatureId: candidature.id, gateway: 'bictorys' },
    })
    expect(forced.body.provider).toBe('contact')
    expect((await call('GET', '/api/paiements/passerelles')).body).toEqual({ autreMoyen: false, enLigne: false })
  })

  it('le mode « Contact commercial » ne demande pas les clés Bictorys', async () => {
    delete process.env.BICTORYS_API_KEY
    expect((await setPasserelle('CONTACT')).status).toBe(200)
  })

  it('« Bictorys seul » refusé tant que Bictorys n’est pas configuré', async () => {
    delete process.env.BICTORYS_WEBHOOK_SECRET
    const res = await setPasserelle('BICTORYS')
    expect(res.status).toBe(400)
    expect(db().paiementSettings).toHaveLength(0)
  })

  it('seul un admin peut voir ou changer la passerelle', async () => {
    const { cookie } = await dossier()
    expect((await call('GET', '/api/admin/transactions/passerelle', { cookie })).status).toBe(403)
    expect((await call('PUT', '/api/admin/transactions/passerelle', { cookie, body: { passerelle: 'BICTORYS' } })).status).toBe(403)
    expect((await call('PUT', '/api/admin/transactions/passerelle', { body: { passerelle: 'BICTORYS' } })).status).toBe(401)
    expect((await setPasserelle('N_IMPORTE_QUOI')).status).toBe(400)
  })

  it('l’admin voit la panne de PayTech et l’heure du prochain essai', async () => {
    paytechBehaviour = 'down'
    for (let i = 0; i < 3; i++) {
      const { candidature, cookie } = await dossier()
      await call('POST', '/api/paiements/initier', { cookie, body: { candidatureId: candidature.id } })
    }
    const res = await call('GET', '/api/admin/transactions/passerelle', { cookie: await admin() })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      passerelle: 'AUTO',
      paytech: { configured: true, tripped: true },
      bictorys: { configured: true },
      trenteJours: { paytech: 0, bictorys: 0 },
    })
    expect(new Date(res.body.paytech.retryAt).getTime() - new Date(res.body.paytech.trippedAt).getTime()).toBe(15 * 60_000)
  })
})
