import { useEffect, useRef } from 'react'
import { supabase } from '@/shared/lib/supabase'
import { useAuth } from '@/shared/auth/useAuth'
import { Navigate } from 'react-router-dom'
import { ORIGEN_ENSAYO, enEnsayo } from '@/shared/lib/ensayo'

/** Pedidos de ensayo dentro de la app. Lo que se apunta va a la base de ensayo, nunca a la real ni a Holded. */
export function EnsayoPage() {
  const { profile } = useAuth()
  const marco = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const oir = (e: MessageEvent) => {
      const ventana = marco.current?.contentWindow
      if (!ventana || e.origin !== ORIGEN_ENSAYO || e.source !== ventana || e.data?.tipo !== 'ensayo-listo') return
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session) ventana.postMessage({ tipo: 'ensayo-sesion', token: data.session.access_token }, ORIGEN_ENSAYO)
      })
    }
    window.addEventListener('message', oir)
    return () => window.removeEventListener('message', oir)
  }, [])

  if (!enEnsayo(profile?.id)) return <Navigate to="/" replace />
  return <iframe ref={marco} src={`${ORIGEN_ENSAYO}/dentro`} title="Pedidos (ensayo)" allow="web-share; clipboard-write" className="block h-full w-full border-0" />
}
