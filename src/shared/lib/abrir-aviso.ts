import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'

/** Al tocar un aviso con la app ya abierta, `avisos-sw.js` pide la pantalla y aquí se abre sin recargar. */
export function useAbrirDesdeAviso() {
  const navigate = useNavigate()
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const oir = (e: MessageEvent) => {
      const d = e.data as { tipo?: string; url?: string } | null
      if (d?.tipo !== 'abrir-aviso' || typeof d.url !== 'string' || !d.url.startsWith('/')) return
      e.ports[0]?.postMessage('hecho')
      void navigate(d.url)
    }
    navigator.serviceWorker.addEventListener('message', oir)
    navigator.serviceWorker.startMessages()
    return () => navigator.serviceWorker.removeEventListener('message', oir)
  }, [navigate])
}
