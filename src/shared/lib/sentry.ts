import type * as SentryType from '@sentry/react'
import { env } from './env'

type SentryModule = typeof SentryType
type SentryUserPayload = { id: string; email: string; role?: string; display_name?: string }

let sentryMod: SentryModule | null = null
let sentryLoadPromise: Promise<SentryModule | null> | null = null
let pendingUser: SentryUserPayload | null | undefined = undefined
const pendingErrors: Array<{ error: unknown; context?: Record<string, unknown> }> = []

function loadAndInitSentry(): Promise<SentryModule | null> {
  if (!env.sentryDsn) return Promise.resolve(null)
  if (sentryMod) return Promise.resolve(sentryMod)
  if (sentryLoadPromise) return sentryLoadPromise

  sentryLoadPromise = import('@sentry/react')
    .then((Sentry) => {
      Sentry.init({
        dsn: env.sentryDsn,
        environment: env.appEnv,
        release: env.appVersion,
        // Tag obligatorio multi-tenant Plan Maestro Fase 2.
        // Mirror de @lumo/shared-observability buildSentryConfig — mantener sincronizado.
        initialScope: {
          tags: { tenant: 'ferlu', app: 'abocados-os' },
        },
        integrations: [
          Sentry.browserTracingIntegration(),
          Sentry.replayIntegration({
            // Replay se envía a un tercero: ocultamos texto y campos por defecto,
            // incluso en la grabación retrospectiva que acompaña a un error.
            maskAllText: true,
            maskAllInputs: true,
            blockAllMedia: true,
          }),
        ],
        // Sample rates conservadores — 5k eventos/mes free tier
        tracesSampleRate: env.appEnv === 'production' ? 0.1 : 0,
        replaysSessionSampleRate: 0,        // no grabamos sesiones por defecto
        replaysOnErrorSampleRate: 1.0,      // sí grabamos cuando hay error (para reproducir)
        // Filtros de ruido típico — mirror de COMMON_IGNORE_ERRORS en @lumo/shared-observability
        ignoreErrors: [
          'ResizeObserver loop',
          'ResizeObserver loop limit exceeded',
          'Non-Error promise rejection captured',
          // Network errors transitorios — no son bugs nuestros
          'NetworkError',
          'Failed to fetch',
          'Load failed',
          'Failed to fetch dynamically imported module',
          'Importing a module script failed',
          'is not a valid JavaScript MIME type',
        ],
        beforeSend(event, hint) {
          // En dev local nunca enviamos
          if (env.appEnv === 'development') return null
          // No enviamos errores con mensaje vacío
          const msg = hint?.originalException instanceof Error
            ? hint.originalException.message
            : String(hint?.originalException ?? '')
          if (!msg.trim()) return null
          return event
        },
      })

      sentryMod = Sentry

      if (pendingUser !== undefined) {
        applyUser(Sentry, pendingUser)
        pendingUser = undefined
      }
      if (pendingErrors.length > 0) {
        for (const item of pendingErrors.splice(0)) {
          Sentry.captureException(item.error, item.context ? { extra: item.context } : undefined)
        }
      }

      return Sentry
    })
    .catch((err) => {
      sentryLoadPromise = null
      console.warn('[sentry] No se pudo cargar SDK:', err)
      return null
    })

  return sentryLoadPromise
}

function applyUser(Sentry: SentryModule, user: SentryUserPayload | null): void {
  if (!user) {
    Sentry.setUser(null)
    return
  }
  Sentry.setUser({
    id: user.id,
    email: user.email,
    username: user.display_name,
    role: user.role,
  } as SentryType.User)
}

/**
 * Inicializa Sentry frontend de forma diferida tras el primer pintado para
 * no bloquear el arranque ni meter el SDK + Replay en el chunk principal.
 * No-op si VITE_SENTRY_DSN está vacío (entorno local sin DSN configurado).
 */
export function initSentry(): void {
  if (!env.sentryDsn) {
    if (env.appEnv !== 'production') {
      console.info('[sentry] DSN vacío — Sentry desactivado en este entorno')
    }
    return
  }

  const idleWindow = typeof window !== 'undefined'
    ? (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    : null

  // Mientras el SDK no ha cargado, los errores globales del arranque se encolan
  // (antes Sentry los capturaba desde el primer instante). Al cargar, el SDK
  // instala sus propios handlers y quitamos estos para no duplicar.
  if (typeof window !== 'undefined') {
    const encolar = (error: unknown) => {
      if (sentryMod) {
        window.removeEventListener('error', onError)
        window.removeEventListener('unhandledrejection', onRejection)
        return
      }
      if (pendingErrors.length < 20) pendingErrors.push({ error, context: { origen: 'arranque' } })
    }
    const onError = (e: ErrorEvent) => encolar(e.error ?? e.message)
    const onRejection = (e: PromiseRejectionEvent) => encolar(e.reason)
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
  }

  if (idleWindow?.requestIdleCallback) {
    idleWindow.requestIdleCallback(() => { void loadAndInitSentry() }, { timeout: 2500 })
  } else {
    setTimeout(() => { void loadAndInitSentry() }, 1500)
  }
}

/**
 * Asocia el usuario actual al scope Sentry (llamar al hacer login).
 * Solo email + role + display_name. No mandamos nada sensible.
 */
export function setSentryUser(user: SentryUserPayload): void {
  if (!env.sentryDsn) return
  if (sentryMod) {
    applyUser(sentryMod, user)
    return
  }
  pendingUser = user
}

export function clearSentryUser(): void {
  if (!env.sentryDsn) return
  if (sentryMod) {
    applyUser(sentryMod, null)
    return
  }
  pendingUser = null
}

/**
 * Captura manual de un error con contexto extra.
 * Wrapper de Sentry.captureException para no exponer el SDK directamente.
 */
export function reportError(error: unknown, context?: Record<string, unknown>): void {
  if (!env.sentryDsn) return
  if (sentryMod) {
    sentryMod.captureException(error, context ? { extra: context } : undefined)
    return
  }
  pendingErrors.push({ error, context })
  void loadAndInitSentry()
}
