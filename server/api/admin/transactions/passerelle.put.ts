import { z } from 'zod'
import { requireRole } from '../../../utils/auth'
import { prisma } from '../../../utils/prisma'
import { writeAuditLog } from '../../../utils/audit'
import { isBictorysConfigured } from '../../../utils/bictorys'
import { PASSERELLES } from '../../../utils/payment-gateway'

const bodySchema = z.object({ passerelle: z.enum(PASSERELLES) })

/** Change la passerelle utilisée : Automatique, PayTech seul ou Bictorys seul. */
export default defineEventHandler(async (event) => {
  const admin = await requireRole(event, ['ADMIN'])
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null))
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: 'Passerelle inconnue.' })
  }
  const { passerelle } = parsed.data
  if (passerelle === 'BICTORYS' && !isBictorysConfigured()) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Bictorys n’est pas configuré : ajoutez BICTORYS_API_KEY et BICTORYS_WEBHOOK_SECRET dans le .env du serveur.',
    })
  }

  await prisma.paiementSettings.upsert({
    where: { id: 'default' },
    update: { passerelle, updatedBy: admin.id },
    create: { id: 'default', passerelle, updatedBy: admin.id },
  })
  await writeAuditLog({
    actorId: admin.id,
    actorRole: admin.role,
    action: 'PASSERELLE_PAIEMENT_MODIFIEE',
    entityType: 'PaiementSettings',
    entityId: 'default',
    metadata: { passerelle },
  })
  console.log('[paiement] passerelle changée', { passerelle, par: admin.id })
  return { ok: true, passerelle }
})
