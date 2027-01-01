import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query'
import type { Session } from '@supabase/supabase-js'
import type { Profile } from '@/shared/types'

/** Lo del reparto se guarda en el móvil para poder abrirlo sin conexión. Nada más: ni cobros, ni Manager, ni costes. */
const GUARDAR = [['pedidos-wa', 'nave'], ['pedidos-wa', 'tareas-nave'], ['pedidos-wa', 'nave-catalogo'], ['turnos', 'empleados'], ['empleado-propio'], ['cierre-empleado'], ['cierre-prehecho']]
const COPIA = 'ao:copia'
const PERFIL = 'ao:perfil'
const A_MEDIAS = 'ao:pedido-a-medias'
const DIAS = 3 * 86_400_000

const json = <T,>(clave: string): T | null => { try { return JSON.parse(localStorage.getItem(clave) ?? 'null') as T | null } catch { return null } }

/** La sesión sigue en el móvil aunque no se pueda renovar sin conexión. Si deja de valer, Supabase la borra. */
export function sesionGuardada(): Session | null {
  const s = json<Session>('abocados-os-auth')
  return s?.user?.id ? s : null
}
export function perfilGuardado(userId: string): Profile | null {
  const p = json<Profile>(PERFIL)
  return p?.id === userId ? p : null
}
export function guardarPerfil(p: Profile | null) {
  try { if (p) localStorage.setItem(PERFIL, JSON.stringify(p)); else localStorage.removeItem(PERFIL) } catch { /* sin sitio */ }
}

export function activarCopia(qc: QueryClient) {
  for (const k of GUARDAR) qc.setQueryDefaults(k, { gcTime: 24 * 3_600_000 })
  const c = json<{ usuario: string; cuando: number; estado: unknown }>(COPIA)
  if (c && c.usuario === sesionGuardada()?.user.id && Date.now() - c.cuando < DIAS) {
    hydrate(qc, c.estado)
    // Se enseña al momento, pero con conexión se vuelve a pedir siempre.
    void qc.invalidateQueries({ refetchType: 'none' })
  }
  let espera: ReturnType<typeof setTimeout> | undefined
  const escribir = () => {
    clearTimeout(espera)
    espera = undefined
    const usuario = sesionGuardada()?.user.id
    if (!usuario) return
    const estado = dehydrate(qc, {
      shouldDehydrateMutation: () => false,
      shouldDehydrateQuery: (q) => q.state.data !== undefined && Date.now() - q.state.dataUpdatedAt < DIAS && GUARDAR.some((k) => k.every((x, i) => q.queryKey[i] === x)),
    })
    try { localStorage.setItem(COPIA, JSON.stringify({ usuario, cuando: Date.now(), estado })) } catch { /* sin sitio: se sigue con conexión */ }
  }
  qc.getQueryCache().subscribe((e) => {
    if (e.type === 'updated' && e.action.type === 'success' && GUARDAR.some((k) => k.every((x, i) => e.query.queryKey[i] === x))) espera ??= setTimeout(escribir, 2000)
  })
  window.addEventListener('pagehide', () => { if (espera) escribir() })
}

export function borrarSesion() {
  borrarCopia()
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('abocados-os-auth')) localStorage.removeItem(k)
  } catch { /* nada que borrar */ }
}

/** El pedido que se está escribiendo sigue ahí aunque se cierre la app. */
export function pedidoAMedias(): string { try { return localStorage.getItem(A_MEDIAS) ?? '' } catch { return '' } }
export function guardarPedidoAMedias(t: string) { try { if (t.trim()) localStorage.setItem(A_MEDIAS, t); else localStorage.removeItem(A_MEDIAS) } catch { /* sin sitio */ } }

/** Al salir no queda nada de esa persona, salvo lo que aún no se ha enviado. */
export function borrarCopia() {
  try {
    for (const k of Object.keys(localStorage)) if (k === COPIA || k === PERFIL || k === A_MEDIAS || k.startsWith('nave:') || k.startsWith('cierre:')) localStorage.removeItem(k)
  } catch { /* nada que borrar */ }
}
