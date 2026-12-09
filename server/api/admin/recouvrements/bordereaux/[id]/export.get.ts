import { requireRole } from '../../../../../utils/auth'
import { prisma } from '../../../../../utils/prisma'

/** Lignes d'un bordereau en CSV (Excel), pour le service comptable de l'école. */
export default defineEventHandler(async (event) => {
  await requireRole(event, ['ADMIN'])
  const id = getRouterParam(event, 'id')
  const b = id
    ? await prisma.bordereau.findUnique({
        where: { id },
        include: { lignes: { orderBy: { ordre: 'asc' } }, etablissement: { select: { slug: true } } },
      })
    : null
  if (!b) throw createError({ statusCode: 404, statusMessage: 'Bordereau introuvable.' })

  // Une cellule qui commence par = + - @ serait exécutée comme formule par Excel : on la neutralise
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v)
    if (/^[=+\-@]/.test(s)) s = `'${s}`
    return `"${s.replace(/"/g, '""')}"`
  }
  const d = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : '')
  const header = ['N°', 'Étudiant', 'Téléphone', 'Email', 'Formation', 'Niveau', 'N° attestation', 'Date paiement', 'Inscription confirmée', 'Type', 'Valeur', 'Base de calcul', 'Commission (FCFA)']
  const rows = b.lignes.map((l) => [
    l.ordre, l.eleveNom, l.telephone, l.email, l.formation, l.niveau, l.attestationNumber, d(l.datePaiement), d(l.dateInscription),
    l.commissionType, l.commissionValue, l.baseCalcul, l.montant,
  ])
  rows.push(['', 'TOTAL', '', '', '', '', '', '', '', '', '', '', b.montantTotal])

  const csv = '﻿' + [header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')
  setResponseHeaders(event, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${b.numero}_${b.etablissement.slug}.csv"`,
    'Cache-Control': 'no-store',
  })
  return csv
})
