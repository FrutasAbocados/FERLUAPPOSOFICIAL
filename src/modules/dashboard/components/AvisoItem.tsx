import { Link } from 'react-router-dom'
import { Bell, Calendar, Check, CheckCircle2, FileText, MessageSquare, Phone, Scale, Star, ThumbsUp, XCircle } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { cn } from '@/shared/lib/utils'
import { destinosAviso } from '../lib/destino-aviso'
import type { Notificacion } from '../lib/notificaciones'

const ICONOS: Record<string, { Icon: typeof Bell; color: string }> = {
  vacaciones_solicitada: { Icon: Calendar,      color: 'text-[var(--amber)]' },
  vacaciones_aprobada:   { Icon: CheckCircle2,  color: 'text-[var(--mint)]' },
  vacaciones_denegada:   { Icon: XCircle,       color: 'text-[var(--coral)]' },
  puntos_dia:            { Icon: Star,          color: 'text-[var(--amber)]' },
  tarea_completada:      { Icon: CheckCircle2,  color: 'text-[var(--mint)]' },
  motivacion_ia:         { Icon: ThumbsUp,      color: 'text-[var(--sky)]' },
  penalizacion_ia:       { Icon: MessageSquare, color: 'text-[var(--coral)]' },
  pedidos_esperados:     { Icon: Phone,         color: 'text-[var(--sky)]' },
  sin_lote:              { Icon: FileText,      color: 'text-[var(--amber)]' },
  documento_corregido:   { Icon: FileText,      color: 'text-[var(--sky)]' },
  precio_equipo:         { Icon: Scale,         color: 'text-[var(--amber)]' },
  linea_quitada:         { Icon: XCircle,       color: 'text-[var(--coral)]' },
}

export function AvisoItem({ n, onLeida, elegido }: { n: Notificacion; onLeida: () => void; elegido?: boolean }) {
  const { Icon, color } = ICONOS[n.tipo] ?? { Icon: Bell, color: 'text-[var(--ink-dim)]' }
  const destinos = destinosAviso(n)
  return (
    <li
      id={`aviso-${n.id}`}
      className={cn(
        'flex scroll-mt-4 items-start gap-3 rounded-[var(--radius-lg)] border px-3 py-2.5',
        elegido ? 'border-[var(--mint)]' : 'border-[var(--line)]',
        n.leida ? 'bg-transparent' : 'bg-[var(--panel)]',
      )}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', color)} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className={cn('min-w-0 break-words text-sm leading-snug', n.leida ? 'text-[var(--ink-dim)]' : 'font-semibold text-[var(--ink)]')}>
            {!n.leida && <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[var(--mint)]"><span className="sr-only">Sin leer</span></span>}
            {n.titulo}
          </p>
          <time dateTime={n.created_at} className="shrink-0 text-xs tabular-nums text-[var(--ink-mute)]">{format(parseISO(n.created_at), 'HH:mm')}</time>
        </div>
        {n.cuerpo && <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--ink-dim)]">{n.cuerpo}</p>}
        {destinos.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {destinos.map((d) => (
              <Link key={d.to} to={d.to} onClick={() => { if (!n.leida) onLeida() }}
                className="flex min-h-11 max-w-full items-center rounded-[var(--radius)] border border-[var(--line)] px-3 text-xs font-medium text-[var(--mint)] md:min-h-8">
                <span className="truncate">{d.texto}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
      {!n.leida && (
        <button type="button" onClick={onLeida} aria-label={`Marcar como leída: ${n.titulo}`}
          className="-my-1 -mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-[var(--radius)] text-[var(--ink-mute)] hover:text-[var(--ink)]">
          <Check className="h-4 w-4" />
        </button>
      )}
    </li>
  )
}
