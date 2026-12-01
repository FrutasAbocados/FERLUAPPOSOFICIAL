import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js'
import { supabase } from '@/shared/lib/supabase'
import type { Profile, Role } from '@/shared/types'
import { clearSentryUser, setSentryUser } from '@/shared/lib/sentry'
import { AuthContext, type AuthContextValue, type AuthState } from './auth-context'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    loading: true,
    user: null,
    session: null,
    profile: null,
  })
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
          return null
        }
        if (!data) return null
        return {
          id: data.id,
          email: data.email,
          display_name: data.display_name,
          role: data.role as Role,
          created_at: data.created_at,
        }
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

    const sync = async (session: Session | null, event?: AuthChangeEvent) => {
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
  }, [])

  const signIn: AuthContextValue['signIn'] = useCallback(async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return { error: error?.message ?? null }
  }, [])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
  }, [])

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
