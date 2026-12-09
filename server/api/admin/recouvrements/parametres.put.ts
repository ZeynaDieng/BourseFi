import { z } from 'zod'
import { requireRole } from '../../../utils/auth'
import { prisma } from '../../../utils/prisma'
import { writeAuditLog } from '../../../utils/audit'

const texte = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v || null)

const bodySchema = z.object({
  raisonSociale: z.string().trim().min(1).max(160),
  ninea: texte(60),
  rccm: texte(80),
  adresse: texte(300),
  telephone: texte(60),
  email: texte(160),
  modalitesPaiement: texte(1500),
  delaiPaiementJours: z.number().int().min(0).max(365),
  signataire: texte(160),
})

/** Enregistre les mentions des bordereaux. Les bordereaux déjà émis gardent celles de leur émission. */
export default defineEventHandler(async (event) => {
  const admin = await requireRole(event, ['ADMIN'])
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null))
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: parsed.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`).join(' | ') })
  }
  const settings = await prisma.recouvrementSettings.upsert({
    where: { id: 'default' },
    update: parsed.data,
    create: { id: 'default', ...parsed.data },
  })
  await writeAuditLog({
    actorId: admin.id,
    actorRole: admin.role,
    action: 'RECOUVREMENT_PARAMETRES_MODIFIES',
    entityType: 'RecouvrementSettings',
    entityId: 'default',
  })
  return settings
})
