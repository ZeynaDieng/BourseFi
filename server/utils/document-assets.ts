/** Outils communs aux documents imprimables de l'admin (bordereaux, listes à confirmer). */

export const escHtml = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

/** Logo, signature et cachet embarqués (data URI) : document autonome, imprimable hors ligne. */
export async function documentImages() {
  let logo = ''
  let signature = ''
  let cachet = ''
  try {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const logoPath = path.resolve(process.cwd(), 'public/boursefi-logo.png')
    if (fs.existsSync(logoPath)) logo = `data:image/png;base64,${fs.readFileSync(logoPath).toString('base64')}`
  } catch { /* logo facultatif */ }
  try {
    // Signature et cachet : hors du dossier public, dans server/assets
    const assets = useStorage('assets:server')
    const png = async (key: string) => {
      const raw = await assets.getItemRaw(key)
      return raw ? `data:image/png;base64,${Buffer.from(raw).toString('base64')}` : ''
    }
    signature = await png('attestation:signature-officielle.png')
    cachet = await png('attestation:cachet-officiel.png')
  } catch (err) {
    console.warn('Document : signature/cachet introuvables dans server/assets', err)
  }
  return { logo, signature, cachet }
}
