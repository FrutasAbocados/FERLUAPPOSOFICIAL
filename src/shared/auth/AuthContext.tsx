import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js'
import { supabase } from '@/shared/lib/supabase'
import type { Profile, Role } from '@/shared/types'
import { clearSentryUser, setSentryUser } from '@/shared/lib/sentry'
import { conRed } from '@/shared/lib/cola'
import { desactivarPush } from '@/shared/lib/push'
import { borrarCopia, borrarSesion, guardarPerfil, perfilGuardado, sesionGuardada } from '@/shared/lib/copia-movil'
import { AuthContext, type AuthContextValue, type AuthState } from './auth-context'

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  // Con la sesión y el perfil en el móvil se entra al momento, también sin conexión.
  const [state, setState] = useState<AuthState>(() => {
    const session = sesionGuardada()
    const profile = session && perfilGuardado(session.user.id)
    return profile ? { loading: false, user: session.user, session, profile } : { loading: true, user: null, session: null, profile: null }
  })
  const cerrada = useRef(false)
  const profileRef = useRef<Profile | null>(null)
  const inFlightUserIdRef = useRef<string | null>(null)
  const inFlightPromiseRef = useRef<Promise<Profile | null> | null>(null)

  useEffect(() => {
    let active = true
    let initialized = false

    const loadProfile = async (user: User | null): Promise<Profile | null> => {
      if (!user) return null
      if (inFlightUserIdRef.current === user.id && inFlightPromiseRef.current) {
        return inFlightPromiseRef.current
      }
      const promise = (async () => {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, email, display_name, role, created_at')
          .eq('id', user.id)
          .maybeSingle()
        if (error) {
          console.warn('No se pudo cargar perfil:', error.message)
          return perfilGuardado(user.id)
        }
        if (!data) { guardarPerfil(null); return null }
        const perfil: Profile = {
          id: data.id,
          email: data.email,
          display_name: data.display_name,
          role: data.role as Role,
          created_at: data.created_at,
        }
        guardarPerfil(perfil)
        return perfil
      })().finally(() => {
        if (inFlightUserIdRef.current === user.id) {
          inFlightUserIdRef.current = null
          inFlightPromiseRef.current = null
        }
      })
      inFlightUserIdRef.current = user.id
      inFlightPromiseRef.current = promise
      return promise
    }

    const sync = async (recibida: Session | null, event?: AuthChangeEvent) => {
      // Ya ha salido: una renovación que llegue tarde no vuelve a abrir la sesión.
      if (cerrada.current) { borrarSesion(); return }
      if (event === 'SIGNED_OUT') { borrarCopia(); qc.clear() }
      // Sin conexión no se puede renovar y llega vacía, pero sigue siendo la misma persona.
      const session = recibida ?? (event === 'SIGNED_OUT' ? null : sesionGuardada())
      const user = session?.user ?? null
      const currentProfile = profileRef.current

      // En TOKEN_REFRESHED del mismo usuario no releemos profiles ni remontamos estado innecesariamente.
      if (event === 'TOKEN_REFRESHED' && user && currentProfile && currentProfile.id === user.id) {
        if (active) {
          setState((prev) => ({ ...prev, loading: false, user, session }))
        }
        return
      }

      const profile = user && currentProfile && currentProfile.id === user.id && initialized && event === 'INITIAL_SESSION'
        ? currentProfile
        : await loadProfile(user)

      if (!active) return
      // Ha salido mientras llegaba el perfil: no se abre ni queda nada guardado.
      if (cerrada.current) { borrarSesion(); return }
      initialized = true
      profileRef.current = profile
      setState({ loading: false, user, session, profile })
      if (profile && user) {
        setSentryUser({ id: profile.id, email: profile.email, role: profile.role, display_name: profile.display_name })
      } else {
        clearSentryUser()
      }
    }

    // Supabase v2 emite INITIAL_SESSION al suscribirse; evitamos la doble consulta
    // a profiles en el arranque (antes se lanzaban getSession + onAuthStateChange a la vez).
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      void sync(session, event)
    })

    // Respaldo defensivo solo si el listener no emitió INITIAL_SESSION aún.
    void supabase.auth.getSession().then(({ data }) => {
      if (!initialized && active) {
        void sync(data.session)
      }
    })

    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [qc])

  const signIn: AuthContextValue['signIn'] = useCallback(async (email, password) => {
    const salio = cerrada.current
    cerrada.current = false
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error && salio) { cerrada.current = true; borrarSesion() }
    return { error: error?.message ?? null }
  }, [])

  const signOut = useCallback(async () => {
    cerrada.current = true
    // Los avisos son de quien ha entrado: el siguiente que use este móvil no debe recibirlos.
    // También sin conexión: este aparato se desapunta solo y el servidor lo borra en el siguiente envío.
    await Promise.race([desactivarPush(), new Promise((ya) => setTimeout(ya, 3000))]).catch(() => undefined)
    // Sin conexión no se puede avisar al servidor, pero en el móvil se sale igual.
    await conRed(() => supabase.auth.signOut(), 4000).catch(() => undefined)
    borrarSesion()
    qc.clear()
    profileRef.current = null
    setState({ loading: false, user: null, session: null, profile: null })
    clearSentryUser()
  }, [qc])

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, signIn, signOut }),
    [state, signIn, signOut],
  )

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}
