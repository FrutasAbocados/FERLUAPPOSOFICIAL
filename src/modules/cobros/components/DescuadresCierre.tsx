import { useState } from 'react'
import { format, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import { AlertTriangle, Check, ChevronDown, ChevronUp, History, Loader2 } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { euros } from '@/shared/lib/format'
import { toast } from '@/shared/lib/toast'
import { useClientes } from '../lib/queries'
import { METODOS_COBRO } from '../lib/constants'
import { isoDate } from '../lib/utils'
import type { MetodoCobro } from '../lib/types'
import {
  MOTIVO_LABEL,
  RESUELTO_LABEL,
  useAvisosResueltos,
  useDescuadresCierre,
  useResolverDescuadre,
  type DescuadreCierre,
  type MotivoResuelto,
} from '../lib/descuadres'

const fmt = (d: string) => format(parseISO(d), 'EEE d LLL', { locale: es })
const errMsg = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e)

const NUEVA = '__nueva__'
const campo =
  'h-9 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)]'

/**
 * Aviso de deuda de cierres aprobados que no ha llegado a Cobros.
 * Cada aviso se resuelve con un motivo; debajo queda quién resolvió qué.
 */
export function DescuadresCierre() {
  const q = useDescuadresCierre()
  const [abierto, setAbierto] = useState(true)
  const filas = q.data ?? []
  if (q.isError) {
    return (
      <div role="alert" className="ao-panel mb-4 p-3 text-sm text-[var(--coral)]">
        No se pudo comprobar la deuda de los cierres: {errMsg(q.error)}
      </div>
    )
  }
  if (filas.length === 0) return <Resueltos />
  const total = filas.reduce((s, f) => s + f.importe, 0)

  return (
    <>
    <section className="mb-2 rounded-[var(--radius-md)] border border-[var(--coral)] bg-[var(--color-surface)]">
      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--coral)]" />
        <span className="flex-1 text-sm font-semibold text-[var(--color-ink)]">
          Deuda de cierres sin cuadrar con Cobros: {filas.length} · <span className="tabular-nums">{euros(total)}</span>
        </span>
        {abierto ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>
      {abierto && (
        <ul className="divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
          {filas.map((d) => (
            <FilaDescuadre key={`${d.jornada_id}|${d.contact_key}|${d.importe}`} d={d} />
          ))}
        </ul>
      )}
    </section>
    <Resueltos />
    </>
  )
}

function FilaDescuadre({ d }: { d: DescuadreCierre }) {
  const clientes = useClientes()
  const resolver = useResolverDescuadre()
  const igual = d.candidatas.find((c) => Math.abs(c.total - d.importe) < 0.02 && !c.en_cobros)
  const [motivo, setMotivo] = useState<MotivoResuelto | null>(null)
  const [doc, setDoc] = useState(igual?.doc_number ?? '')
  const [clienteId, setClienteId] = useState('')
  const [nuevo, setNuevo] = useState(d.contact_nombre)
  const [fecha, setFecha] = useState('')
  const [metodo, setMetodo] = useState<MetodoCobro | ''>('')
  const [nota, setNota] = useState('')
  const [error, setError] = useState<string | null>(null)
  const necesitaFicha = !d.cliente_id
  const elegida = d.candidatas.find((c) => c.doc_number === doc)
  const difiere = !!elegida && Math.abs(elegida.total - d.importe) >= 0.02
  const porque = difiere
    ? 'Por qué no coincide el importe'
    : elegida?.en_cobros
      ? 'Por qué es esta entrega, si ya estaba en Cobros'
      : d.candidatas.length > 0 && !doc
        ? 'Por qué no es ninguna de esas facturas'
        : null

  const guardar = async () => {
    if (!motivo) return
    if (motivo === 'error') {
      if (nota.trim().length < 10) return setError('Explica cuál fue el error (mínimo 10 letras).')
    } else {
      if (porque && !nota.trim()) return setError(`Explica: ${porque.toLowerCase()}.`)
      if (motivo === 'cobrado' && !metodo) return setError('Indica cómo se cobró.')
      if (motivo === 'cobrado' && !fecha) return setError('Indica qué día se cobró.')
      if (necesitaFicha && !clienteId) return setError('Elige la ficha de Cobros o crea una nueva.')
      if (necesitaFicha && clienteId === NUEVA && !nuevo.trim()) return setError('Escribe el nombre de la ficha nueva.')
    }
    setError(null)
    const conFicha = motivo !== 'error' && necesitaFicha
    try {
      await resolver.mutateAsync({
        d,
        motivo,
        numero_factura: motivo === 'error' ? null : doc.trim() || null,
        cliente_id: conFicha && clienteId !== NUEVA ? clienteId : null,
        cliente_nuevo: conFicha && clienteId === NUEVA ? nuevo.trim() : null,
        fecha_cobro: motivo === 'cobrado' ? fecha : null,
        metodo_cobro: motivo === 'cobrado' && metodo ? metodo : null,
        nota: nota.trim() || null,
      })
      toast({ title: RESUELTO_LABEL[motivo], description: `${d.contact_nombre} · ${euros(d.importe)}`, variant: 'success' })
    } catch (e) {
      setError(errMsg(e))
    }
  }

  return (
    <li className="space-y-2 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-medium text-[var(--color-ink)]">{d.contact_nombre || 'Sin nombre'}</span>
        <span className="font-semibold tabular-nums text-[var(--color-ink)]">{euros(d.importe)}</span>
        <span className="text-xs text-[var(--color-ink-3)]">
          {fmt(d.fecha)}{d.repartidor ? ` · ${d.repartidor}` : ''}
        </span>
        <span className="rounded-full border border-[var(--coral)] px-1.5 text-[11px] font-semibold text-[var(--coral)]">
          {MOTIVO_LABEL[d.motivo]}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Qué pasó con ${d.contact_nombre}`}>
        {(Object.keys(RESUELTO_LABEL) as MotivoResuelto[]).map((m) => (
          <Button
            key={m}
            type="button"
            size="sm"
            variant={motivo === m ? 'primary' : 'outline'}
            aria-pressed={motivo === m}
            onClick={() => { setMotivo(motivo === m ? null : m); setError(null) }}
          >
            {RESUELTO_LABEL[m]}
          </Button>
        ))}
      </div>

      {motivo && (
        <div className="max-w-2xl space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-2)] p-2.5">
          {motivo !== 'error' && (
            <>
              {d.candidatas.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-[var(--color-ink-3)]">Factura de Holded:</span>
                  {d.candidatas.map((c) => (
                    <button
                      key={c.doc_number}
                      type="button"
                      aria-pressed={doc === c.doc_number}
                      onClick={() => setDoc(doc === c.doc_number ? '' : c.doc_number)}
                      className={`rounded-[var(--radius-md)] border px-2 py-1 text-xs tabular-nums text-[var(--color-ink)] ${doc === c.doc_number ? 'border-[var(--color-primary)] font-semibold' : 'border-[var(--color-border)]'}`}
                    >
                      {doc === c.doc_number && <Check className="mr-1 inline h-3 w-3 text-[var(--color-primary)]" />}
                      {c.doc_number} · {format(parseISO(c.fecha), 'd/MM')} · {euros(c.total)}
                      {c.en_cobros && ' · ya en Cobros'}
                    </button>
                  ))}
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {d.candidatas.length === 0 && (
                  <label className="space-y-1 text-xs text-[var(--color-ink-3)]">
                    <span>Nº de factura o albarán, si lo hay</span>
                    <Input value={doc} onChange={(e) => setDoc(e.target.value.toUpperCase())} className="h-9 text-xs" />
                  </label>
                )}
                {necesitaFicha && (
                  <label className="space-y-1 text-xs text-[var(--color-ink-3)]">
                    <span>Ficha de Cobros</span>
                    <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={campo}>
                      <option value="">Elige…</option>
                      <option value={NUEVA}>+ Crear ficha nueva</option>
                      {(clientes.data ?? []).filter((c) => c.activo).map((c) => (
                        <option key={c.id} value={c.id}>{c.nombre}</option>
                      ))}
                    </select>
                  </label>
                )}
                {necesitaFicha && clienteId === NUEVA && (
                  <label className="space-y-1 text-xs text-[var(--color-ink-3)]">
                    <span>Nombre de la ficha</span>
                    <Input value={nuevo} onChange={(e) => setNuevo(e.target.value)} className="h-9 text-xs" />
                  </label>
                )}
                {motivo === 'cobrado' && (
                  <>
                    <label className="space-y-1 text-xs text-[var(--color-ink-3)]">
                      <span>Cómo se cobró</span>
                      <select value={metodo} onChange={(e) => setMetodo(e.target.value as MetodoCobro | '')} className={campo}>
                        <option value="">Elige…</option>
                        {METODOS_COBRO.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs text-[var(--color-ink-3)]">
                      <span>Qué día</span>
                      <Input type="date" value={fecha} min={d.fecha} max={isoDate(new Date())} onChange={(e) => setFecha(e.target.value)} className="h-9 text-xs" />
                    </label>
                  </>
                )}
              </div>
              {elegida && difiere && (
                <p className="text-xs text-[var(--amber)]">
                  En Caja pone {euros(d.importe)} y en Holded {euros(elegida.total)}: en Cobros quedará el de Holded.
                </p>
              )}
            </>
          )}
          <label className="block space-y-1 text-xs text-[var(--color-ink-3)]">
            <span>{motivo === 'error' ? 'Qué error fue' : porque ?? 'Nota (opcional)'}</span>
            <Input value={nota} onChange={(e) => setNota(e.target.value)} className="h-9 text-xs" />
          </label>
          {error && <p role="alert" className="text-xs text-[var(--coral)]">{error}</p>}
          <Button type="button" size="sm" disabled={resolver.isPending} onClick={() => void guardar()}>
            {resolver.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {motivo === 'cobrado' ? 'Apuntar cobro' : motivo === 'pendiente' ? 'Pasar a Cobros' : 'Cerrar aviso'}
          </Button>
        </div>
      )}
    </li>
  )
}

function Resueltos() {
  const [abierto, setAbierto] = useState(false)
  const q = useAvisosResueltos(abierto)
  return (
    <section className="mb-4">
      <button
        type="button"
        aria-expanded={abierto}
        onClick={() => setAbierto((v) => !v)}
        className="flex items-center gap-1.5 text-xs text-[var(--color-ink-3)] hover:text-[var(--color-ink)]"
      >
        <History className="h-3.5 w-3.5" /> Avisos resueltos
        {abierto ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>
      {abierto && (
        <div className="mt-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
          {q.isPending ? (
            <p className="p-3 text-xs text-[var(--color-ink-3)]">Cargando…</p>
          ) : q.isError ? (
            <p role="alert" className="p-3 text-xs text-[var(--coral)]">No se pudieron cargar: {errMsg(q.error)}</p>
          ) : q.data.length === 0 ? (
            <p className="p-3 text-xs text-[var(--color-ink-3)]">Todavía no hay ninguno.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)]">
              {q.data.map((r) => (
                <li key={r.id} className="px-3 py-1.5 text-xs text-[var(--color-ink-3)]">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-[var(--color-ink)]">{r.contact_nombre}</span>
                    <span className="font-semibold tabular-nums text-[var(--color-ink)]">{euros(r.importe)}</span>
                    <span className={r.motivo ? 'text-[var(--color-ink)]' : 'text-[var(--coral)]'}>
                      {r.motivo ? RESUELTO_LABEL[r.motivo] : 'Sin motivo'}
                    </span>
                    {r.metodo_cobro && r.fecha_cobro && <span>{r.metodo_cobro}, {format(parseISO(r.fecha_cobro), 'd/MM')}</span>}
                    {r.numero_factura && <span className="tabular-nums">{r.numero_factura}</span>}
                    <span>Entrega {format(parseISO(r.fecha), 'd/MM')}{r.repartidor ? `, ${r.repartidor}` : ''}</span>
                    <span className="sm:ml-auto">{r.resuelto_por}, {format(parseISO(r.resuelto_at), 'd/MM HH:mm')}</span>
                  </div>
                  {r.nota && <p>{r.nota}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
