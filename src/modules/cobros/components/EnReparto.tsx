import { useState } from 'react'
import { format, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import { AlertTriangle, ChevronDown, Truck } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { errorMessage } from '@/shared/lib/errors'
import { euros } from '@/shared/lib/format'
import { toast } from '@/shared/lib/toast'
import { useEnReparto, useSinCierreVisto, type DocumentoEnReparto } from '../lib/en-reparto'

const ESTADO: Record<DocumentoEnReparto['estado'], string> = {
  reparto: 'En reparto',
  cierre: 'En un cierre sin revisar',
  otro_importe: 'En el cierre con otro importe',
  sin_cierre: 'En ningún cierre',
}

/** Toda factura nace pendiente: aquí se ve desde que sale hasta que el cierre dice si se cobró. */
export function EnReparto() {
  const q = useEnReparto()
  if (q.isError) {
    return <div role="alert" className="ao-panel mb-2 p-3 text-sm text-[var(--coral)]">No se pudo comprobar lo que está en reparto: {errorMessage(q.error)}</div>
  }
  const filas = q.data ?? []
  const sueltas = filas.filter((f) => f.estado === 'sin_cierre' || f.estado === 'otro_importe')
  const enCurso = filas.filter((f) => f.estado === 'reparto' || f.estado === 'cierre')
  return (
    <>
      {sueltas.length > 0 && <Grupo titulo="Entregado y sin cuadrar con un cierre" filas={sueltas} aviso />}
      {enCurso.length > 0 && <Grupo titulo="En reparto, sin cobrar todavía" filas={enCurso} />}
    </>
  )
}

function Grupo({ titulo, filas, aviso = false }: { titulo: string; filas: DocumentoEnReparto[]; aviso?: boolean }) {
  const [abierto, setAbierto] = useState(aviso)
  const Icono = aviso ? AlertTriangle : Truck
  const color = aviso ? 'var(--amber)' : 'var(--mint)'
  return (
    <section className="mb-2 rounded-[var(--radius-md)] border bg-[var(--color-surface)]" style={{ borderColor: aviso ? color : 'var(--color-border)' }}>
      <button type="button" aria-expanded={abierto} onClick={() => setAbierto((v) => !v)} className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
        <Icono className="h-4 w-4 shrink-0" style={{ color }} />
        <span className="flex-1 text-sm font-semibold text-[var(--color-ink)]">
          {titulo}: {filas.length} por <span className="tabular-nums">{euros(filas.reduce((s, f) => s + f.importe, 0))}</span>
        </span>
        <ChevronDown className={`h-4 w-4 transition-transform ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && (
        <>
          <ul className="divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
            {filas.map((f) => <Fila key={f.numero} f={f} aviso={aviso} />)}
          </ul>
          <p className="border-t border-[var(--color-border)] px-3 py-1.5 text-[11px] text-[var(--color-ink-3)]">
            {aviso
              ? 'Si está cobrada, márcala en Cobros o métela en el cierre de ese día. Si la deben, pulsa «Es deuda».'
              : 'No suma en la deuda. Al revisar el cierre se salda, y lo que quede sin cobrar se apunta solo de madrugada.'}
          </p>
        </>
      )}
    </section>
  )
}

function Fila({ f, aviso }: { f: DocumentoEnReparto; aviso: boolean }) {
  const visto = useSinCierreVisto()
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-xs text-[var(--color-ink-3)]">
      <span className="text-sm font-medium text-[var(--color-ink)]">{f.contact_nombre}</span>
      <span className="text-sm font-semibold tabular-nums text-[var(--color-ink)]">{euros(f.importe)}</span>
      <span className="tabular-nums">{f.numero}</span>
      <span>{format(parseISO(f.fecha), 'EEE d LLL', { locale: es })}{f.repartidor ? `, ${f.repartidor}` : ''}</span>
      <span className={aviso ? 'text-[var(--amber)]' : ''}>{ESTADO[f.estado]}</span>
      {aviso && (f.en_cobros ? (
        <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={visto.isPending}
          onClick={() => visto.mutate(f.numero, {
            onSuccess: () => toast({ variant: 'success', title: 'Sigue pendiente en Cobros', description: `${f.contact_nombre}, ${euros(f.importe)}` }),
            onError: (e) => toast({ variant: 'error', title: 'No se guardó', description: errorMessage(e) }),
          })}>
          Es deuda
        </Button>
      ) : <span className="ml-auto">Se apunta esta madrugada</span>)}
    </li>
  )
}
