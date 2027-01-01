import { useSyncExternalStore } from 'react'

import type { Pendiente } from './cola-calc'

const CLAVE = 'ao:cola'
const oyentes = new Set<() => void>()
let cola: Pendiente[] | null = null

function leer(): Pendiente[] {
  try { return JSON.parse(localStorage.getItem(CLAVE) ?? '[]') as Pendiente[] } catch { return [] }
}
export const pendientes = () => (cola ??= leer())

/** Devuelve false si el móvil no ha podido guardarlo: entonces no se puede dar por apuntado. */
function poner(nueva: Pendiente[]): boolean {
  try { localStorage.setItem(CLAVE, JSON.stringify(nueva)) } catch { return false }
  cola = nueva
  oyentes.forEach((f) => f())
  return true
}
export const encolar = (p: Pendiente) => poner([...leer().filter((x) => x.id !== p.id || x.usuario !== p.usuario), p])
/** Solo quita lo que se envió: si entretanto se cambió, lo nuevo sigue pendiente. */
export const quitar = (p: Pendiente) => poner(leer().filter((x) => x.id !== p.id || x.usuario !== p.usuario || x.cuando !== p.cuando))
export const marcarFallo = (p: Pendiente, fallo: string) => poner(leer().map((x) => (x.id === p.id && x.usuario === p.usuario && x.cuando === p.cuando ? { ...x, fallo } : x)))

/** Sin red falla al momento; con mala cobertura, como mucho en 20 s (renovar la sesión también cuenta). Repetirlo luego no duplica nada. */
export function conRed<T>(f: (corte: AbortSignal) => PromiseLike<T>, ms = 20_000): Promise<T> {
  if (!navigator.onLine) return Promise.reject(new Error('Sin conexión'))
  const corte = AbortSignal.timeout(ms)
  return Promise.race([f(corte), new Promise<never>((_, no) => corte.addEventListener('abort', () => no(new Error('Sin conexión'))))])
}

if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === CLAVE) { cola = null; oyentes.forEach((f) => f()) } })
const suscribir = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f) } }
export const usePendientes = () => useSyncExternalStore(suscribir, pendientes)

const suscribirRed = (f: () => void) => {
  window.addEventListener('online', f); window.addEventListener('offline', f)
  return () => { window.removeEventListener('online', f); window.removeEventListener('offline', f) }
}
export const useEnLinea = () => useSyncExternalStore(suscribirRed, () => navigator.onLine)
