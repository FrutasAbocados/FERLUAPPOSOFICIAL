import { useMemo, useState } from 'react'
import { addMonths, format, parseISO, subDays } from 'date-fns'
import { es } from 'date-fns/locale'
import { ChevronLeft, ChevronRight, Loader2, PackageX, Plus, Search, Trash2, X } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { errorMessage } from '@/shared/lib/errors'
import { euros } from '@/shared/lib/format'
import { toast } from '@/shared/lib/toast'
import { confirm } from '@/shared/lib/confirm'
import type { EmpleadoPropio } from '../lib/useEmpleadoPropio'
import {
  FALTA_MOTIVOS,
  FALTA_UNIDADES,
  MOTIVO_LABEL,
  buscarReferencias,
  cantidadTexto,
  hoyMadrid,
  nombreUnidad,
  normalizar,
  parseCantidad,
  parseImporte,
  perdidaFalta,
  useBorrarFalta,
  useCorregirFalta,
  useFaltasReferencias,
  useFaltasRegistros,
  useGuardarFalta,
  type FaltaMotivo,
  type FaltaRegistro,
  type FaltaUnidad,
} from '../lib/faltas-queries'

const precioTexto = (r: FaltaRegistro) => (r.precio_fuera === null ? '—' : `${euros(r.precio_fuera)}/${nombreUnidad(r.unidad)}`)
const sumaPerdida = (rows: FaltaRegistro[]) => rows.reduce((s, r) => s + (perdidaFalta(r) ?? 0), 0)

function SelectorUnidad({ value, onChange, className = '' }: { value: FaltaUnidad; onChange: (u: FaltaUnidad) => void; className?: string }) {
  return (
    <select
      aria-label="Formato"
      value={value}
      onChange={(e) => onChange(e.target.value as FaltaUnidad)}
      className={`h-10 rounded-md border border-[var(--line)] bg-[var(--surface)] px-1.5 text-sm text-[var(--ink)] ${className}`}
    >
      {FALTA_UNIDADES.map(u => <option key={u} value={u}>{nombreUnidad(u)}</option>)}
    </select>
  )
}

/** Pérdida con signo: rojo si comprar fuera costó más que lo normal. */
function Perdida({ valor, className = '' }: { valor: number | null; className?: string }) {
  if (valor === null) return <span className={`text-[var(--ink-mute)] ${className}`}>—</span>
  return <span className={`tabular-nums font-semibold ${valor > 0 ? 'text-red-400' : 'text-emerald-500'} ${className}`}>{valor > 0 ? '+' : ''}{euros(valor)}</span>
}

const fechaLarga = (iso: string) => format(parseISO(iso), "EEEE d 'de' MMMM", { locale: es })

const MOTIVO_COLOR: Record<FaltaMotivo, string> = {
  falta_pedido: 'border-sky-500/40 text-sky-400',
  fallo_proveedor: 'border-amber-500/40 text-amber-400',
  fallo_inventario: 'border-rose-500/40 text-rose-400',
  otro: 'border-[var(--line-2)] text-[var(--ink-dim)]',
}

function MotivoChip({ motivo }: { motivo: FaltaMotivo }) {
  return <span className={`whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] ${MOTIVO_COLOR[motivo]}`}>{MOTIVO_LABEL[motivo]}</span>
}

// ── Buscador de referencias ──────────────────────────────────────────────────

function BuscadorReferencia({ value, onChange, catalogo }: { value: string; onChange: (v: string) => void; catalogo: string[] }) {
  const [abierto, setAbierto] = useState(false)
  const sugerencias = useMemo(() => buscarReferencias(catalogo, value), [catalogo, value])
  const exacta = catalogo.some(r => normalizar(r) === normalizar(value))
  const mostrar = abierto && value.trim().length > 0 && !exacta

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-mute)]" />
      <Input
        value={value}
        onChange={(e) => { onChange(e.target.value); setAbierto(true) }}
        onFocus={() => setAbierto(true)}
        onBlur={() => setTimeout(() => setAbierto(false), 150)}
        placeholder="Escribe el artículo, ej. tomate pera"
        autoComplete="off"
        className="h-10 pl-8 pr-8"
      />
      {value && (
        <button
          type="button"
          aria-label="Borrar artículo"
          onClick={() => onChange('')}
          className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-[var(--ink-mute)] hover:text-[var(--ink)]"
        >
          <X className="h-4 w-4" />
        </button>
      )}
      {mostrar && (
        <ul className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-md border border-[var(--line-2)] bg-[var(--panel)] py-1 shadow-xl">
          {sugerencias.length === 0 ? (
            <li className="px-3 py-2 text-xs text-[var(--ink-mute)]">No está en el catálogo: se guardará tal cual lo has escrito.</li>
          ) : sugerencias.map(r => (
            <li key={r}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onChange(r); setAbierto(false) }}
                className="block w-full px-3 py-2 text-left text-sm text-[var(--ink)] hover:bg-white/5"
              >
                {r}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ── Formulario (trabajador y administración) ─────────────────────────────────

function FormFalta({ empleadoId }: { empleadoId: string | null }) {
  const referencias = useFaltasReferencias()
  const guardar = useGuardarFalta()
  const catalogo = useMemo(() => referencias.data ?? [], [referencias.data])
  const [referencia, setReferencia] = useState('')
  const [motivo, setMotivo] = useState<FaltaMotivo | null>(null)
  const [nota, setNota] = useState('')
  const [cantidad, setCantidad] = useState('')
  const [unidad, setUnidad] = useState<FaltaUnidad>('kg')
  const [precio, setPrecio] = useState('')

  const enviar = async () => {
    if (!referencia.trim()) { toast({ title: 'Falta el artículo', variant: 'error' }); return }
    if (!motivo) { toast({ title: 'Elige el motivo de la falta', variant: 'error' }); return }
    if (motivo === 'otro' && !nota.trim()) { toast({ title: 'Explica qué ha pasado', description: 'Con «Otro» hay que escribir el motivo.', variant: 'error' }); return }
    const cant = parseCantidad(cantidad)
    if (cant === null) { toast({ title: 'Pon la cantidad', description: 'Ejemplo: 2,5 kg o 3 bolsas', variant: 'error' }); return }
    const pf = parseImporte(precio)
    if (precio.trim() && pf === null) { toast({ title: 'Precio no válido', description: 'Ejemplo: 1,80', variant: 'error' }); return }
    try {
      await guardar.mutateAsync({ empleadoId, referencia, motivo, nota, cantidad: cant, unidad, precio_fuera: pf })
      setReferencia('')
      setMotivo(null)
      setNota('')
      setCantidad('')
      setUnidad('kg')
      setPrecio('')
      toast({ title: 'Falta apuntada', variant: 'success' })
    } catch (err) {
      toast({ title: 'No se pudo guardar', description: errorMessage(err), variant: 'error' })
    }
  }

  return (
    <div className="ao-card mb-4 space-y-3 p-4">
      <div>
        <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--ink-mute)]">Artículo que ha faltado</label>
        <BuscadorReferencia value={referencia} onChange={setReferencia} catalogo={catalogo} />
      </div>

      <div className="grid grid-cols-[1fr_104px] gap-2">
        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--ink-mute)]">Cantidad que faltó</label>
          <Input inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} placeholder="ej. 2,5" className="h-10 text-right tabular-nums" />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--ink-mute)]">Formato</label>
          <SelectorUnidad value={unidad} onChange={setUnidad} className="w-full" />
        </div>
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--ink-mute)]">Motivo</label>
        <div className="grid grid-cols-2 gap-2">
          {FALTA_MOTIVOS.map(m => (
            <button
              key={m}
              type="button"
              onClick={() => setMotivo(m)}
              aria-pressed={motivo === m}
              className={`min-h-11 rounded-[var(--radius)] border px-3 py-2 text-sm font-medium transition-colors ${
                motivo === m
                  ? 'border-[var(--mint)] bg-[var(--mint-glow)] text-[var(--mint)]'
                  : 'border-[var(--line)] bg-white/[.02] text-[var(--ink-dim)] hover:border-[var(--line-2)] hover:text-[var(--ink)]'
              }`}
            >
              {MOTIVO_LABEL[m]}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--ink-mute)]">
          {motivo === 'otro' ? 'Qué ha pasado (obligatorio)' : 'Qué ha pasado (opcional)'}
        </label>
        <textarea
          value={nota}
          onChange={(e) => setNota(e.target.value.slice(0, 500))}
          rows={2}
          placeholder="ej. no lo pedimos ayer, el proveedor no lo trajo, el stock decía que había…"
          className="w-full rounded-md border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-mute)]"
        />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-44">
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--ink-mute)]">Precio fuera (€/{nombreUnidad(unidad)})</label>
          <Input inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} placeholder="opcional" className="h-10 text-right tabular-nums" />
        </div>
        <Button type="button" onClick={enviar} disabled={guardar.isPending}>
          {guardar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Apuntar falta
        </Button>
      </div>
    </div>
  )
}

// ── Vista trabajador ─────────────────────────────────────────────────────────

export function FaltasView({ empleado, modoSupervision = false }: { empleado?: EmpleadoPropio | null; modoSupervision?: boolean }) {
  if (modoSupervision) return <FaltasSupervision empleadoId={empleado?.id ?? null} />
  if (!empleado) {
    return <div className="ao-page py-8 text-center text-sm text-[var(--ink-mute)]">Tu usuario no está vinculado a una ficha de trabajador.</div>
  }
  return <FaltasEmpleado empleado={empleado} />
}

function FilaFalta({ r, onBorrar }: { r: FaltaRegistro; onBorrar?: (r: FaltaRegistro) => void }) {
  return (
    <li className="flex items-start gap-2 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-[var(--ink)]">{r.referencia}</span>
          <MotivoChip motivo={r.motivo} />
        </div>
        <p className="mt-0.5 text-xs tabular-nums text-[var(--ink-dim)]">
          {cantidadTexto(r.cantidad, r.unidad)}{r.precio_fuera !== null && <> · fuera a {precioTexto(r)}</>}
        </p>
        {r.nota && <p className="mt-0.5 text-xs text-[var(--ink-dim)]">{r.nota}</p>}
      </div>
      {onBorrar && (
        <button
          type="button"
          aria-label={`Borrar ${r.referencia}`}
          onClick={() => onBorrar(r)}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[var(--ink-mute)] hover:bg-white/5 hover:text-red-400"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </li>
  )
}

function FaltasEmpleado({ empleado }: { empleado: EmpleadoPropio }) {
  const hoy = hoyMadrid()
  const hace14 = format(subDays(parseISO(hoy), 14), 'yyyy-MM-dd')
  const registros = useFaltasRegistros(hace14, hoy)
  const borrar = useBorrarFalta()
  const rows = useMemo(() => registros.data ?? [], [registros.data])
  const deHoy = rows.filter(r => r.fecha === hoy)
  const porDia = useMemo(() => {
    const m = new Map<string, FaltaRegistro[]>()
    for (const r of rows) if (r.fecha !== hoy) m.set(r.fecha, [...(m.get(r.fecha) ?? []), r])
    return [...m.entries()]
  }, [rows, hoy])

  const borrarRegistro = async (r: FaltaRegistro) => {
    const ok = await confirm({ title: 'Borrar falta', description: `${r.referencia} · ${MOTIVO_LABEL[r.motivo]}`, confirmLabel: 'Borrar', variant: 'danger' })
    if (!ok) return
    try { await borrar.mutateAsync(r.id) } catch (err) {
      toast({ title: 'No se pudo borrar', description: errorMessage(err), variant: 'error' })
    }
  }

  return (
    <div className="ao-page py-5 pb-28 md:py-7">
      <header className="mb-4">
        <div className="mb-1 flex items-center gap-2">
          <PackageX className="h-5 w-5 text-[var(--color-primary-2)]" />
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Faltas</h1>
        </div>
        <p className="text-xs text-[var(--ink-mute)]">Apunta cada artículo que falte y por qué. Sirve para saber de dónde salen las compras de fuera.</p>
      </header>

      <FormFalta empleadoId={empleado.id} />

      <div className="ao-card mb-4 p-4">
        <h2 className="mb-1 text-sm font-semibold text-[var(--ink)]">Hoy</h2>
        {registros.isLoading ? (
          <p className="text-sm text-[var(--ink-mute)]">Cargando…</p>
        ) : deHoy.length === 0 ? (
          <p className="text-sm text-[var(--ink-mute)]">No has apuntado faltas hoy.</p>
        ) : (
          <ul className="divide-y divide-[var(--line)]">
            {deHoy.map(r => <FilaFalta key={r.id} r={r} onBorrar={(x) => void borrarRegistro(x)} />)}
          </ul>
        )}
      </div>

      {porDia.length > 0 && (
        <div className="ao-card p-4">
          <h2 className="mb-2 text-sm font-semibold text-[var(--ink)]">Últimos 14 días</h2>
          <div className="space-y-2">
            {porDia.map(([fecha, items]) => (
              <details key={fecha} className="rounded-md border border-[var(--line)] px-3 py-2">
                <summary className="flex cursor-pointer items-center justify-between text-sm">
                  <span className="capitalize text-[var(--ink-dim)]">{fechaLarga(fecha)}</span>
                  <span className="tabular-nums text-[var(--ink)]">{items.length}</span>
                </summary>
                <ul className="divide-y divide-[var(--line)]">
                  {items.map(r => <FilaFalta key={r.id} r={r} />)}
                </ul>
              </details>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Vista administración ─────────────────────────────────────────────────────

function PrecioInline({ r }: { r: FaltaRegistro }) {
  const corregir = useCorregirFalta()
  const inicial = r.precio_fuera === null ? '' : String(r.precio_fuera).replace('.', ',')
  const [v, setV] = useState(inicial)
  const guardar = async () => {
    if (v === inicial) return
    const imp = parseImporte(v)
    if (v.trim() && imp === null) { toast({ title: 'Precio no válido', variant: 'error' }); setV(inicial); return }
    try { await corregir.mutateAsync({ id: r.id, patch: { precio_fuera: imp } }) } catch (err) {
      setV(inicial)
      toast({ title: 'No se pudo guardar', description: errorMessage(err), variant: 'error' })
    }
  }
  return (
    <Input
      aria-label={`Precio fuera ${r.referencia}`}
      inputMode="decimal"
      value={v}
      placeholder="—"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => void guardar()}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      className="h-8 w-20 text-right tabular-nums"
    />
  )
}

function MotivoInline({ r }: { r: FaltaRegistro }) {
  const corregir = useCorregirFalta()
  const cambiar = async (m: FaltaMotivo) => {
    if (m === 'otro' && !r.nota?.trim()) { toast({ title: '«Otro» necesita una nota', description: 'Escribe la nota antes de cambiarlo.', variant: 'error' }); return }
    try { await corregir.mutateAsync({ id: r.id, patch: { motivo: m } }) } catch (err) {
      toast({ title: 'No se pudo cambiar', description: errorMessage(err), variant: 'error' })
    }
  }
  return (
    <select
      aria-label={`Motivo ${r.referencia}`}
      value={r.motivo}
      onChange={(e) => void cambiar(e.target.value as FaltaMotivo)}
      className={`h-8 rounded-md border bg-[var(--surface)] px-1.5 text-xs ${MOTIVO_COLOR[r.motivo]}`}
    >
      {FALTA_MOTIVOS.map(m => <option key={m} value={m}>{MOTIVO_LABEL[m]}</option>)}
    </select>
  )
}

function FaltasSupervision({ empleadoId }: { empleadoId: string | null }) {
  const hoy = hoyMadrid()
  const [mes, setMes] = useState(() => hoy.slice(0, 7))
  const desde = `${mes}-01`
  const hasta = format(subDays(addMonths(parseISO(desde), 1), 1), 'yyyy-MM-dd')
  const registros = useFaltasRegistros(desde, hasta, true)
  const borrar = useBorrarFalta()
  const [filtroEmp, setFiltroEmp] = useState('todos')
  const [filtroMotivo, setFiltroMotivo] = useState<'todos' | FaltaMotivo>('todos')
  const [vista, setVista] = useState<'dias' | 'referencias'>('dias')
  const [formAbierto, setFormAbierto] = useState(false)

  const all = useMemo(() => registros.data ?? [], [registros.data])
  const rows = useMemo(
    () => all.filter(r => (filtroEmp === 'todos' || (r.empleado_id ?? 'admin') === filtroEmp) && (filtroMotivo === 'todos' || r.motivo === filtroMotivo)),
    [all, filtroEmp, filtroMotivo],
  )

  const porMotivo = useMemo(() => FALTA_MOTIVOS.map(m => {
    const items = all.filter(r => r.motivo === m && (filtroEmp === 'todos' || (r.empleado_id ?? 'admin') === filtroEmp))
    return { m, veces: items.length, perdida: sumaPerdida(items) }
  }), [all, filtroEmp])

  const porDia = useMemo(() => {
    const m = new Map<string, FaltaRegistro[]>()
    for (const r of rows) m.set(r.fecha, [...(m.get(r.fecha) ?? []), r])
    return [...m.entries()]
  }, [rows])

  const porReferencia = useMemo(() => {
    const m = new Map<string, FaltaRegistro[]>()
    for (const r of rows) {
      const k = r.referencia.trim().toUpperCase()
      m.set(k, [...(m.get(k) ?? []), r])
    }
    return [...m.entries()].map(([ref, items]) => {
      const cuenta = new Map<FaltaMotivo, number>()
      for (const r of items) cuenta.set(r.motivo, (cuenta.get(r.motivo) ?? 0) + 1)
      const principal = [...cuenta.entries()].sort((a, b) => b[1] - a[1])[0][0]
      const porUnidad = new Map<FaltaUnidad, number>()
      for (const r of items) porUnidad.set(r.unidad, (porUnidad.get(r.unidad) ?? 0) + r.cantidad)
      const cantidad = [...porUnidad.entries()].map(([u, n]) => cantidadTexto(Math.round(n * 1000) / 1000, u)).join(' · ')
      return { ref, veces: items.length, principal, cantidad, perdida: sumaPerdida(items) }
    }).sort((a, b) => b.perdida - a.perdida || b.veces - a.veces)
  }, [rows])

  const totalPerdida = sumaPerdida(rows)
  const gastadoFuera = rows.reduce((s, r) => s + (r.precio_fuera === null ? 0 : r.precio_fuera * r.cantidad), 0)
  const sinPrecio = rows.filter(r => r.precio_fuera === null).length
  const sinCoste = rows.filter(r => r.precio_fuera !== null && r.coste_normal === null).length

  const borrarRegistro = async (r: FaltaRegistro) => {
    const ok = await confirm({ title: 'Borrar falta', description: `${r.empleado_nombre ?? ''} · ${r.referencia} · ${MOTIVO_LABEL[r.motivo]}`, confirmLabel: 'Borrar', variant: 'danger' })
    if (!ok) return
    try { await borrar.mutateAsync(r.id) } catch (err) {
      toast({ title: 'No se pudo borrar', description: errorMessage(err), variant: 'error' })
    }
  }

  const empleadosEnMes = [...new Map(all.map(r => [r.empleado_id ?? 'admin', r.empleado_nombre ?? 'Administración'])).entries()]

  return (
    <div className="mx-auto max-w-5xl px-4 py-5 md:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <PackageX className="h-5 w-5 text-[var(--color-primary-2)]" />
          <h1 className="font-display text-xl font-bold text-[var(--ink)]">Faltas del equipo</h1>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" size="sm" variant={formAbierto ? 'ghost' : 'outline'} onClick={() => setFormAbierto(v => !v)}>
            {formAbierto ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {formAbierto ? 'Cerrar' : 'Apuntar'}
          </Button>
          <Button type="button" size="sm" variant="ghost" aria-label="Mes anterior" onClick={() => setMes(format(addMonths(parseISO(desde), -1), 'yyyy-MM'))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-28 text-center text-sm font-semibold capitalize tabular-nums text-[var(--ink)]">
            {format(parseISO(desde), 'MMMM yyyy', { locale: es })}
          </span>
          <Button type="button" size="sm" variant="ghost" aria-label="Mes siguiente" disabled={mes >= hoy.slice(0, 7)} onClick={() => setMes(format(addMonths(parseISO(desde), 1), 'yyyy-MM'))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {formAbierto && <FormFalta empleadoId={empleadoId} />}

      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-6">
        <div className="ao-card p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-mute)]">Faltas</div>
          <div className="font-display text-xl font-bold tabular-nums text-[var(--ink)]">{rows.length}</div>
        </div>
        <div className="ao-card p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-mute)]">Pérdida vs. coste normal</div>
          <Perdida valor={totalPerdida || null} className="font-display text-xl" />
          <div className="text-[11px] tabular-nums text-[var(--ink-dim)]">Comprado fuera {euros(gastadoFuera)}</div>
          {sinPrecio > 0 && <div className="text-[11px] tabular-nums text-amber-400">{sinPrecio} sin precio de fuera</div>}
          {sinCoste > 0 && <div className="text-[11px] tabular-nums text-amber-400">{sinCoste} sin coste en Manager</div>}
        </div>
        {porMotivo.map(({ m, veces, perdida }) => (
          <button
            key={m}
            type="button"
            onClick={() => setFiltroMotivo(f => (f === m ? 'todos' : m))}
            aria-pressed={filtroMotivo === m}
            className={`ao-card p-3 text-left transition-colors ${filtroMotivo === m ? 'ring-1 ring-[var(--mint)]' : ''}`}
          >
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-mute)]">{MOTIVO_LABEL[m]}</div>
            <div className="font-display text-xl font-bold tabular-nums text-[var(--ink)]">{veces}</div>
            <Perdida valor={perdida || null} className="text-[11px]" />
          </button>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          value={filtroEmp}
          onChange={(e) => setFiltroEmp(e.target.value)}
          className="h-9 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]"
        >
          <option value="todos">Todo el equipo</option>
          {empleadosEnMes.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
        </select>
        {filtroMotivo !== 'todos' && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setFiltroMotivo('todos')}>
            <X className="h-3.5 w-3.5" /> {MOTIVO_LABEL[filtroMotivo]}
          </Button>
        )}
        <div className="ao-tabbar">
          <button type="button" className={vista === 'dias' ? 'ao-tab ao-tab-active' : 'ao-tab'} onClick={() => setVista('dias')}>Por día</button>
          <button type="button" className={vista === 'referencias' ? 'ao-tab ao-tab-active' : 'ao-tab'} onClick={() => setVista('referencias')}>Por artículo</button>
        </div>
      </div>

      {registros.isLoading ? (
        <p className="text-sm text-[var(--ink-mute)]">Cargando…</p>
      ) : rows.length === 0 ? (
        <div className="ao-card p-6 text-center text-sm text-[var(--ink-mute)]">Sin faltas apuntadas este mes.</div>
      ) : vista === 'referencias' ? (
        <div className="ao-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] text-left text-[10px] uppercase tracking-wider text-[var(--ink-mute)]">
                <th className="px-3 py-2">Artículo</th>
                <th className="px-3 py-2">Motivo principal</th>
                <th className="px-3 py-2 text-right">Veces</th>
                <th className="px-3 py-2 text-right">Cantidad</th>
                <th className="px-3 py-2 text-right">Pérdida</th>
              </tr>
            </thead>
            <tbody>
              {porReferencia.map(v => (
                <tr key={v.ref} className="border-b border-[var(--line)] last:border-0">
                  <td className="px-3 py-1.5 text-[var(--ink)]">{v.ref}</td>
                  <td className="px-3 py-1.5"><MotivoChip motivo={v.principal} /></td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-[var(--ink-dim)]">{v.veces}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-[var(--ink-dim)]">{v.cantidad}</td>
                  <td className="px-3 py-1.5 text-right"><Perdida valor={v.perdida || null} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-2">
          {porDia.map(([fecha, items]) => (
            <div key={fecha} className="ao-card overflow-x-auto">
              <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-2 text-sm">
                <span className="font-semibold capitalize text-[var(--ink)]">{fechaLarga(fecha)}</span>
                <span className="flex items-center gap-2 tabular-nums text-[var(--ink-dim)]">{items.length} <Perdida valor={sumaPerdida(items) || null} /></span>
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {items.map(r => (
                    <tr key={r.id} className="border-b border-[var(--line)] align-top last:border-0">
                      <td className="w-28 px-3 py-1.5 text-xs text-[var(--ink-dim)]">{r.empleado_nombre ?? 'Administración'}</td>
                      <td className="px-3 py-1.5">
                        <div className="text-[var(--ink)]">{r.referencia}</div>
                        {r.nota && <div className="text-xs text-[var(--ink-dim)]">{r.nota}</div>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-[var(--ink)]">{cantidadTexto(r.cantidad, r.unidad)}</td>
                      <td className="px-2 py-1"><MotivoInline r={r} /></td>
                      <td className="px-2 py-1 text-right">
                        <PrecioInline key={`${r.id}-${r.precio_fuera}`} r={r} />
                        <div className="mt-0.5 whitespace-nowrap text-[10px] tabular-nums text-[var(--ink-mute)]">
                          normal {r.coste_normal === null ? '—' : euros(r.coste_normal)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right"><Perdida valor={perdidaFalta(r)} /></td>
                      <td className="w-10 px-1 py-1 text-right">
                        <button
                          type="button"
                          aria-label={`Borrar ${r.referencia}`}
                          onClick={() => void borrarRegistro(r)}
                          className="grid h-7 w-7 place-items-center rounded-md text-[var(--ink-mute)] hover:bg-white/5 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
