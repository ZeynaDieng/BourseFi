import { createApp, createRouter, toWebHandler } from 'h3'
import { createHmac, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { createFakeDb, type FakeDb } from './fake-db'
import type { SentEmail } from './setup-mocks'
import { clearPublicBourses } from '../../server/utils/public-bourses-cache'

import register from '../../server/api/auth/register.post'
import login from '../../server/api/auth/login.post'
import forgot from '../../server/api/auth/forgot-password.post'
import reset from '../../server/api/auth/reset-password.post'
import verifyEmail from '../../server/api/auth/verify-email.get'
import me from '../../server/api/auth/me.get'
import activer from '../../server/api/admin/candidatures/[id]/activer-compte.post'
import creerDirect from '../../server/api/admin/candidatures/creer-direct.post'
import adminUserCreate from '../../server/api/admin/users/index.post'
import adminUserPatch from '../../server/api/admin/users/[id].patch'
import bourses from '../../server/api/bourses.get'
import bourseBySlug from '../../server/api/bourses/[slug].get'
import brouillonGet from '../../server/api/candidatures/brouillon.get'
import userStatut from '../../server/api/admin/users/[id]/statut.post'
import brouillonPut from '../../server/api/candidatures/brouillon.put'
import etablissements from '../../server/api/etablissements.get'
import lienConnexion from '../../server/api/auth/lien-connexion.post'
import connexionCode from '../../server/api/auth/connexion-code.post'
import connexionCodeVerifier from '../../server/api/auth/connexion-code-verifier.post'
import attestationWhatsapp from '../../server/api/admin/candidatures/[id]/attestation-whatsapp.post'
import adminCandidaturePatch from '../../server/api/admin/candidatures/[id].patch'
import paiementInitier from '../../server/api/paiements/initier.post'
import bictorysWebhook from '../../server/api/paiements/bictorys/webhook.post'
import passerellesEtudiant from '../../server/api/paiements/passerelles.get'
import passerelleAdminGet from '../../server/api/admin/transactions/passerelle.get'
import passerelleAdminPut from '../../server/api/admin/transactions/passerelle.put'

const router = createRouter()
router.post('/api/auth/register', register)
router.post('/api/auth/login', login)
router.post('/api/auth/forgot-password', forgot)
router.post('/api/auth/reset-password', reset)
router.get('/api/auth/verify-email', verifyEmail)
router.get('/api/auth/me', me)
router.post('/api/admin/candidatures/:id/activer-compte', activer)
router.post('/api/admin/candidatures/creer-direct', creerDirect)
router.post('/api/admin/users', adminUserCreate)
router.patch('/api/admin/users/:id', adminUserPatch)
router.get('/api/bourses', bourses)
router.get('/api/bourses/:slug', bourseBySlug)
router.get('/api/candidatures/brouillon', brouillonGet)
router.post('/api/admin/users/:id/statut', userStatut)
router.put('/api/candidatures/brouillon', brouillonPut)
router.get('/api/etablissements', etablissements)
router.post('/api/auth/lien-connexion', lienConnexion)
router.post('/api/auth/connexion-code', connexionCode)
router.post('/api/auth/connexion-code-verifier', connexionCodeVerifier)
router.post('/api/admin/candidatures/:id/attestation-whatsapp', attestationWhatsapp)
router.patch('/api/admin/candidatures/:id', adminCandidaturePatch)
router.post('/api/paiements/initier', paiementInitier)
router.post('/api/paiements/bictorys/webhook', bictorysWebhook)
router.get('/api/paiements/passerelles', passerellesEtudiant)
router.get('/api/admin/transactions/passerelle', passerelleAdminGet)
router.put('/api/admin/transactions/passerelle', passerelleAdminPut)

const app = createApp()
app.use(router)
const web = toWebHandler(app)

let ipCounter = 1

export function db(): FakeDb {
  return (globalThis as any).__fakeDb
}

export function sentEmails(): SentEmail[] {
  return (globalThis as any).__sentEmails
}

export function setEmailFailure(fail: boolean) {
  ;(globalThis as any).__emailShouldFail = fail
}

export function resetEnv() {
  clearPublicBourses()
  ;(globalThis as any).__fakeDb = createFakeDb()
  ;(globalThis as any).__sentEmails = []
  ;(globalThis as any).__emailShouldFail = false
}

export function freshIp() {
  ipCounter++
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`
}

export async function createUser(opts: {
  email: string
  password?: string
  role?: 'STUDENT' | 'ADMIN' | 'PARTNER'
  emailVerified?: boolean
  name?: string
}) {
  const passwordHash = await bcrypt.hash(opts.password ?? 'Initial-Pass-2026', 4)
  return db().prisma.user.create({
    data: {
      name: opts.name ?? 'Test User',
      email: opts.email,
      passwordHash,
      role: opts.role ?? 'STUDENT',
      emailVerified: opts.emailVerified ?? true,
    },
  })
}

export async function sessionCookieFor(userId: string) {
  const token = randomBytes(24).toString('hex')
  await db().prisma.session.create({
    data: { token, userId, expiresAt: new Date(Date.now() + 3600_000) },
  })
  return `bf_session=${token}`
}

export function csrfToken() {
  const ts = Date.now()
  const rnd = randomBytes(16).toString('hex')
  const sig = createHmac('sha256', process.env.CSRF_SECRET || 'default-secret-change-in-production')
    .update(`${ts}:${rnd}`)
    .digest('base64url')
  return `${ts}:${rnd}:${sig}`
}

export type TestResponse = {
  status: number
  body: any
  rawBody: string
  headers: Headers
  setCookie: string[]
}

export async function call(
  method: string,
  path: string,
  opts: { body?: unknown; rawBody?: string; cookie?: string; ip?: string; csrf?: boolean; headers?: Record<string, string> } = {},
): Promise<TestResponse> {
  const headers: Record<string, string> = {
    'x-forwarded-for': opts.ip ?? freshIp(),
    ...(opts.headers ?? {}),
  }
  const cookies: string[] = []
  if (opts.cookie) cookies.push(opts.cookie)
  if (opts.csrf) {
    const t = csrfToken()
    cookies.push(`bf_csrf_token=${t}`)
    headers['x-csrf-token'] = t
  }
  if (cookies.length) headers.cookie = cookies.join('; ')
  let body: string | undefined
  if (opts.rawBody !== undefined) {
    body = opts.rawBody
    headers['content-type'] = 'application/json'
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body)
    headers['content-type'] = 'application/json'
  }
  const res = await web(new Request(`http://localhost${path}`, { method, headers, body }))
  const rawBody = await res.text()
  let parsed: any = rawBody
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    /* corps non JSON */
  }
  return {
    status: res.status,
    body: parsed,
    rawBody,
    headers: res.headers,
    setCookie: res.headers.getSetCookie?.() ?? [],
  }
}

/** Extrait le jeton d'un lien `?token=...` présent dans un email capturé. */
export function tokenFromEmail(mail: SentEmail | undefined): string | null {
  if (!mail) return null
  const m = mail.html.match(/token=([a-zA-Z0-9_-]+)/)
  return m ? m[1] : null
}

/** Vide la file des micro-tâches (emails envoyés en arrière-plan). */
export async function flush() {
  await new Promise((r) => setTimeout(r, 10))
}
