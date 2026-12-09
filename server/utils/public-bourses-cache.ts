import type { BourseCard } from './bourse-serialize'

/**
 * Listes publiques (bourses, écoles) : les mêmes pour tous les visiteurs, et coûteuses à calculer
 * (plusieurs secondes sur le serveur). Elles sont gardées en mémoire ; au-delà de 60 s, l'ancienne
 * version est servie tout de suite et recalculée en arrière-plan (aucun visiteur n'attend ce calcul,
 * sauf le tout premier après un redémarrage). Une modification dans l'admin apparaît en une à deux minutes.
 */
const FRESH_MS = 60 * 1000
const cache = new Map<string, { at: number; data: unknown }>()
const inFlight = new Map<string, Promise<unknown>>()

function refresh<T>(key: string, load: () => Promise<T>): Promise<T> {
  let pending = inFlight.get(key) as Promise<T> | undefined
  if (!pending) {
    pending = load()
      .then((data) => {
        cache.set(key, { at: Date.now(), data })
        return data
      })
      .finally(() => inFlight.delete(key))
    inFlight.set(key, pending)
  }
  return pending
}

export async function getPublicList<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (!hit) return refresh(key, load)
  if (Date.now() - hit.at >= FRESH_MS) {
    // Recalcul en arrière-plan ; une erreur garde simplement l'ancienne liste
    refresh(key, load).catch((err) => console.warn('[listes publiques] recalcul échoué', key, err))
  }
  return hit.data as T
}

export function getPublicBourses(key: string, load: () => Promise<BourseCard[]>) {
  return getPublicList(`bourses:${key}`, load)
}

export function clearPublicBourses() {
  cache.clear()
  inFlight.clear()
}
