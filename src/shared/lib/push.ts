import { supabase } from './supabase'
import { env } from './env'

export type PushEstado = 'no-soportado' | 'instalar' | 'denegado' | 'pendiente' | 'activo'

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export function pushSoportado(): boolean {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
}

/** En iPhone y iPad los avisos solo existen con la app puesta en la pantalla de inicio. */
function faltaInstalar(): boolean {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  return ios && !window.matchMedia('(display-mode: standalone)').matches
}

export async function registrarSW(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSoportado()) return null
  try {
    return await navigator.serviceWorker.register('/sw.js')
  } catch (e) {
    console.error('SW register error', e)
    return null
  }
}

export async function estadoPush(): Promise<PushEstado> {
  if (faltaInstalar()) return 'instalar'
  if (!pushSoportado()) return 'no-soportado'
  if (Notification.permission === 'denied') return 'denegado'
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg) return 'pendiente'
  const sub = await reg.pushManager.getSubscription()
  if (!sub || Notification.permission !== 'granted') return 'pendiente'
  // Este aparato se cree apuntado, pero el servidor puede no tenerlo: se apunta otra vez, sin preguntar nada.
  return (await activarPush()).ok ? 'activo' : 'pendiente'
}

export async function activarPush(): Promise<{ ok: boolean; error?: string }> {
  if (!pushSoportado()) return { ok: false, error: 'Tu navegador no soporta push notifications.' }
  if (!env.vapidPublicKey) return { ok: false, error: 'Falta VITE_VAPID_PUBLIC_KEY.' }

  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await registrarSW())
  if (!reg) return { ok: false, error: 'No se pudo registrar el service worker.' }

  const permiso = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission()
  if (permiso !== 'granted') return { ok: false, error: 'Permiso denegado.' }

  const clave = urlBase64ToUint8Array(env.vapidPublicKey)
  let sub = await reg.pushManager.getSubscription()
  const suya = sub?.options.applicationServerKey
  if (sub && suya && new Uint8Array(suya).join() !== clave.join()) { await sub.unsubscribe(); sub = null } // de una clave anterior: no llegaría nada
  try {
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clave as BufferSource })
  } catch {
    return { ok: false, error: 'El móvil no ha podido activar los avisos. Comprueba la conexión y prueba otra vez.' }
  }

  const json = sub.toJSON()
  const { error } = await supabase.rpc('push_subscription_upsert', {
    p_endpoint: sub.endpoint,
    p_p256dh: json.keys?.p256dh ?? '',
    p_auth: json.keys?.auth ?? '',
    p_user_agent: navigator.userAgent,
  })
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export async function desactivarPush(): Promise<{ ok: boolean; error?: string }> {
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg) return { ok: true }
  const sub = await reg.pushManager.getSubscription()
  if (!sub) return { ok: true }
  const endpoint = sub.endpoint
  await sub.unsubscribe()
  const { error } = await supabase.rpc('push_subscription_delete', { p_endpoint: endpoint })
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}
