import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell, BellOff, Smartphone } from 'lucide-react'
import { useMarcarLeidas, useNotificaciones } from '../lib/notificaciones'
import { AvisoItem } from './AvisoItem'
import { activarPush, desactivarPush, estadoPush, registrarSW, type PushEstado } from '@/shared/lib/push'

/** En Inicio solo lo que falta por leer; el resto está en «Notificaciones». */
export function AvisosSinLeer() {
  const { data } = useNotificaciones()
  const marcar = useMarcarLeidas()
  const sinLeer = data?.filter((n) => !n.leida) ?? []
  if (sinLeer.length === 0) return null

  return (
    <section>
      <header className="mb-2 flex min-h-11 items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-medium text-[var(--ink)]">
          <Bell className="h-4 w-4 text-[var(--mint)]" /> Notificaciones
          <span className="text-xs text-[var(--ink-mute)]">{sinLeer.length} sin leer</span>
        </h2>
        <Link to="/notificaciones" className="flex min-h-11 items-center text-xs font-medium text-[var(--mint)]">Ver todas</Link>
      </header>
      <ul className="space-y-1.5">
        {sinLeer.slice(0, 4).map((n) => <AvisoItem key={n.id} n={n} onLeida={() => marcar.mutate([n.id])} />)}
      </ul>
    </section>
  )
}

export function PushCTA({ inline }: { inline?: boolean }) {
  const [estado, setEstado] = useState<PushEstado | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    registrarSW().then(estadoPush).then(setEstado).catch(() => undefined)
  }, [])

  if (estado === null || estado === 'no-soportado') return null
  if (estado === 'denegado') {
    return (
      <p className="mt-3 flex items-start gap-1.5 text-xs text-[var(--ink-dim)]">
        <BellOff className="h-3.5 w-3.5 shrink-0" />
        Los avisos están bloqueados en este aparato. Se permiten en sus ajustes, en las notificaciones de Abocados.
      </p>
    )
  }
  if (estado === 'instalar') {
    return (
      <p className="mt-3 flex items-start gap-1.5 rounded-[var(--radius-xl)] border border-dashed border-[var(--line)] p-3 text-xs text-[var(--ink-dim)]">
        <Smartphone className="h-3.5 w-3.5 shrink-0 text-[var(--mint)]" />
        Para recibir avisos en el iPhone, pon la app en la pantalla de inicio: en Safari, Compartir y «Añadir a pantalla de inicio». Ábrela desde ahí y actívalos.
      </p>
    )
  }
  if (estado === 'activo') {
    return inline ? null : (
      <p className="mt-3 flex items-center gap-1.5 text-[10px] text-[var(--color-ink-3)]">
        <Smartphone className="h-3 w-3" /> Avisos activos en este dispositivo
        <button
          type="button"
          onClick={async () => {
            setPending(true); setError(null)
            const r = await desactivarPush()
            setPending(false)
            if (!r.ok) setError(r.error ?? 'error')
            else setEstado('pendiente')
          }}
          disabled={pending}
          className="ml-1 inline-flex items-center gap-1 text-[var(--color-ink-3)] hover:text-[#fda4af]"
        >
          <BellOff className="h-3 w-3" /> desactivar
        </button>
      </p>
    )
  }
  // pendiente
  return (
    <div className={inline
      ? 'flex items-center justify-between gap-2 rounded-[var(--radius-xl)] border border-dashed border-[var(--line)] bg-transparent p-3'
      : 'mt-3 flex items-center justify-between gap-2 border-t border-[var(--line)] pt-2'
    }>
      <p className="flex items-center gap-1.5 text-xs text-[var(--ink-dim)]">
        <Smartphone className="h-3.5 w-3.5 text-[var(--mint)]" />
        {inline ? 'Activa los avisos en tu móvil' : 'Recibe estas notificaciones en el móvil'}
      </p>
      <button
        type="button"
        onClick={async () => {
          setPending(true); setError(null)
          const r = await activarPush()
          setPending(false)
          if (!r.ok) setError(r.error ?? 'error')
          else setEstado('activo')
        }}
        disabled={pending}
        className="rounded-md bg-[var(--mint)] px-3 py-1 text-xs font-semibold text-[#0a1310] hover:bg-[var(--mint-2)] disabled:opacity-50"
      >
        {pending ? '…' : 'Activar'}
      </button>
      {error && <p className="ao-text-danger text-[10px]">{error}</p>}
    </div>
  )
}
