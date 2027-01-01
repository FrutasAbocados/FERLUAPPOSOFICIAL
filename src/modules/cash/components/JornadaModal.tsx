import { useMemo, useState } from 'react'
import { CheckCircle2, CircleAlert, Coins, Loader2, Plus, Receipt, Trash2, X } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { confirm } from '@/shared/lib/confirm'
import { toast } from '@/shared/lib/toast'
import { euros, fmtDate } from '../lib/format'
import {
  describirResumenDeuda,
  getUltimaFacturaImporte,
  pagoSiAbono,
  useActualizarJornada,
  useBorrarJornada,
  useCrearJornada,
  useEmpleadosActivos,
  useGuardarGastos,
  useGuardarLineas,
  useJornadaGastos,
  useJornadaLineas,
  useRevisarCierre,
  useVolcarDeudaCierre,
} from '../lib/repartos-queries'
import { useCierrePrehecho, type EntregaPrehecha } from '@/modules/trabajadores/lib/cierre-propio-queries'
import { FacturasPendientes } from './FacturasPendientes'
import { ClienteBuscador } from './ClienteBuscador'
import { ClienteNombreInput } from './ClienteNombreInput'
import type {
  ContactoOpt,
  FormaPago,
  GastoInput,
  GastoMetodo,
  GastoTipo,
  Jornada,
  JornadaGasto,
  JornadaLinea,
  LineaInput,
} from '../lib/repartos-types'

/** `_falta`: sale de la ruta y aún no se ha dicho cómo ha pagado; no cuenta en ningún sitio hasta entonces. */
type LineaUI = LineaInput & { _key: string; _loading?: boolean; _falta?: boolean; _habitual?: FormaPago | null }
type GastoUI = { _key: string; tipo: GastoTipo; concepto: string; importe: number | ''; metodo_pago: GastoMetodo }

const GASTO_TIPOS: { tipo: GastoTipo; label: string }[] = [
  { tipo: 'gasolina', label: '⛽ Gasolina' },
  { tipo: 'compras', label: '🛒 Compras' },
  { tipo: 'incidencia', label: '⚠️ Incidencia' },
]

type Props = {
  fecha: string
  jornada: Jornada | null
  onClose: () => void
  empleadoIdInicial?: string
}

const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)

export function JornadaModal({ fecha, jornada, onClose, empleadoIdInicial }: Props) {
  // Para edición, esperamos a tener las líneas antes de montar el form.
  // Así el form usa useState lazy y no necesita useEffect de hidratación.
  const lineasExistentes = useJornadaLineas(jornada?.id ?? null)
  const gastosExistentes = useJornadaGastos(jornada?.id ?? null)
  // Una jornada nueva sale ya con la ruta de quien se elija.
  const [empleadoNuevo, setEmpleadoNuevo] = useState(empleadoIdInicial ?? '')
  const prehecho = useCierrePrehecho(fecha, jornada ? null : empleadoNuevo || null)

  if (
    jornada &&
    (lineasExistentes.isLoading || !lineasExistentes.data || gastosExistentes.isLoading || !gastosExistentes.data)
  ) {
    return (
      <ModalShell onClose={onClose} fecha={fecha} title="Editar jornada">
        <div className="flex items-center justify-center gap-2 p-12 text-sm text-[var(--color-ink-3)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Cargando jornada…
        </div>
      </ModalShell>
    )
  }

  if (!jornada && empleadoNuevo && (prehecho.isLoading || (prehecho.isError && !prehecho.data))) {
    return (
      <ModalShell onClose={onClose} fecha={fecha} title="Nueva jornada">
        <div className="flex flex-col items-center justify-center gap-3 p-12 text-sm text-[var(--color-ink-3)]">
          {prehecho.isLoading ? <><Loader2 className="h-4 w-4 animate-spin" /> Trayendo su ruta…</> : (
            <>No se ha podido traer su ruta.<Button type="button" onClick={() => void prehecho.refetch()}>Reintentar</Button></>
          )}
        </div>
      </ModalShell>
    )
  }

  const initialLineas: JornadaLinea[] = jornada ? lineasExistentes.data ?? [] : []
  const initialGastos: JornadaGasto[] = jornada ? gastosExistentes.data ?? [] : []

  return (
    <JornadaForm
      key={jornada?.id ?? `nueva-${fecha}-${empleadoNuevo}`}
      fecha={fecha}
      jornada={jornada}
      initialLineas={initialLineas}
      initialGastos={initialGastos}
      onClose={onClose}
      empleadoIdInicial={empleadoNuevo}
      prehecho={jornada ? [] : prehecho.data ?? []}
      onEmpleado={setEmpleadoNuevo}
    />
  )
}

function JornadaForm({
  fecha,
  jornada,
  initialLineas,
  initialGastos,
  onClose,
  empleadoIdInicial,
  prehecho,
  onEmpleado,
}: Props & { initialLineas: JornadaLinea[]; initialGastos: JornadaGasto[]; prehecho: EntregaPrehecha[]; onEmpleado: (id: string) => void }) {
  const empleados = useEmpleadosActivos()

  const crear = useCrearJornada()
  const actualizar = useActualizarJornada()
  const borrar = useBorrarJornada()
  const guardarLineas = useGuardarLineas()
  const guardarGastos = useGuardarGastos()
  const revisar = useRevisarCierre()
  const volcarDeuda = useVolcarDeudaCierre()
  const esEmpleado = jornada?.origen === 'empleado'

  const [empleadoId, setEmpleadoId] = useState<string>(jornada?.empleado_id ?? empleadoIdInicial ?? '')
  const [horaInicio, setHoraInicio] = useState<string>(jornada?.hora_inicio?.slice(0, 5) ?? '')
  const [horaFin, setHoraFin] = useState<string>(jornada?.hora_fin?.slice(0, 5) ?? '')
  const [notas, setNotas] = useState<string>(jornada?.notas ?? '')
  const sinPesar = prehecho.filter((e) => !e.pesado)
  const [lineas, setLineas] = useState<LineaUI[]>(() => [
    ...prehecho.filter((e) => e.pesado).map((e, i): LineaUI => ({
      _key: newKey(), contact_id: e.contact_id, contact_nombre: e.contact_nombre, importe: e.importe ?? 0,
      forma_pago: 'efectivo', orden: i, cobro_anterior: false, numero_documento: e.numero_documento, _falta: true, _habitual: e.habitual,
    })),
    ...initialLineas.map((l) => ({
      _key: l.id,
      contact_id: l.contact_id,
      contact_nombre: l.contact_nombre,
      importe: Number(l.importe),
      forma_pago: l.forma_pago,
      orden: l.orden,
      cobro_anterior: l.cobro_anterior,
      incidencia_texto: l.incidencia_texto,
      facturas_cobradas: l.facturas_cobradas,
      numero_documento: l.numero_documento,
    })),
  ])
  const sinElegir = lineas.filter((l) => l._falta)
  // Líneas con el cuadro de incidencia desplegado (las que ya traen texto, abiertas).
  const [incAbiertas, setIncAbiertas] = useState<Set<string>>(
    () => new Set(initialLineas.filter((l) => l.incidencia_texto).map((l) => l.id)),
  )
  const toggleInc = (key: string) =>
    setIncAbiertas((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const [gastos, setGastos] = useState<GastoUI[]>(() =>
    initialGastos.map((g) => ({
      _key: g.id,
      tipo: g.tipo,
      concepto: g.concepto,
      importe: Number(g.importe),
      metodo_pago: g.metodo_pago ?? 'efectivo',
    })),
  )
  const [monedas, setMonedas] = useState<number | ''>(
    jornada?.efectivo_monedas == null ? '' : Number(jornada.efectivo_monedas),
  )
  const [monedasAbierto, setMonedasAbierto] = useState<boolean>(jornada?.efectivo_monedas != null)

  const gastosPayload = (): GastoInput[] =>
    gastos
      .filter((g) => Number(g.importe || 0) > 0)
      .map((g, i) => ({
        tipo: g.tipo,
        concepto: g.concepto.trim(),
        importe: g.importe === '' ? 0 : Number(g.importe),
        orden: i,
        metodo_pago: g.metodo_pago,
      }))

  // Solo los gastos en efectivo salen de la caja; los de tarjeta empresa no restan.
  const totalGastos = gastos
    .filter((g) => g.metodo_pago === 'efectivo')
    .reduce((s, g) => s + (g.importe === '' ? 0 : Number(g.importe)), 0)
  const totalMonedas = monedas === '' ? 0 : Number(monedas)

  const addGasto = () =>
    setGastos((p) => [...p, { _key: newKey(), tipo: 'gasolina', concepto: '', importe: '', metodo_pago: 'efectivo' }])

  const addLinea = async (c: ContactoOpt) => {
    const key = newKey()
    setLineas((prev) => [
      ...prev,
      {
        _key: key,
        contact_id: c.id,
        contact_nombre: c.nombre,
        importe: 0,
        forma_pago: 'efectivo',
        orden: prev.length,
        cobro_anterior: false,
        _loading: true,
      },
    ])
    const importe = await getUltimaFacturaImporte(c.id).catch(() => 0)
    setLineas((prev) =>
      prev.map((l) => (l._key === key ? { ...l, importe, ...pagoSiAbono(importe), _loading: false } : l)),
    )
  }

  // Una línea manual que acaba eligiendo cliente queda enlazada como las del
  // buscador; el último importe solo se propone si aún no se ha tecleado otro.
  const enlazarLinea = async (key: string, c: ContactoOpt) => {
    const sinImporte = !Number(lineas.find((l) => l._key === key)?.importe)
    updLinea(key, { contact_id: c.id, contact_nombre: c.nombre, ...(sinImporte ? { _loading: true } : {}) })
    if (!sinImporte) return
    const importe = await getUltimaFacturaImporte(c.id).catch(() => 0)
    setLineas((prev) =>
      prev.map((l) => (l._key === key
        ? { ...l, importe: Number(l.importe) || importe, ...(Number(l.importe) ? {} : pagoSiAbono(importe)), _loading: false }
        : l)),
    )
  }

  const addLineaManual = () =>
    setLineas((prev) => [
      ...prev,
      {
        _key: newKey(),
        contact_id: null,
        contact_nombre: '',
        importe: 0,
        forma_pago: 'efectivo',
        orden: prev.length,
        cobro_anterior: false,
      },
    ])

  const updLinea = (key: string, patch: Partial<LineaUI>) => {
    setLineas((prev) => prev.map((l) => (l._key === key ? { ...l, ...patch } : l)))
  }

  const delLinea = (key: string) => {
    setLineas((prev) => prev.filter((l) => l._key !== key))
  }

  // Total = reparto del día; los cobros de entregas anteriores son dinero que
  // entra (efectivo/tarjeta) pero no cuentan como reparto.
  const totales = useMemo(() => {
    const total = lineas
      .filter((l) => !l.cobro_anterior)
      .reduce((s, l) => s + Number(l.importe || 0), 0)
    const cobrosAnteriores = lineas
      .filter((l) => l.cobro_anterior)
      .reduce((s, l) => s + Number(l.importe || 0), 0)
    const efectivo = lineas
      .filter((l) => l.forma_pago === 'efectivo' && !l._falta)
      .reduce((s, l) => s + Number(l.importe || 0), 0)
    const tarjeta = lineas
      .filter((l) => l.forma_pago === 'tarjeta')
      .reduce((s, l) => s + Number(l.importe || 0), 0)
    const deuda = lineas
      .filter((l) => l.forma_pago === 'deuda')
      .reduce((s, l) => s + Number(l.importe || 0), 0)
    return { total, cobrosAnteriores, efectivo, tarjeta, deuda, count: lineas.length }
  }, [lineas])

  const efectivoNeto = totales.efectivo - totalGastos
  const netoSinMonedas = efectivoNeto - totalMonedas

  const duracion = useMemo(() => {
    if (!horaInicio || !horaFin) return null
    const [h1, m1] = horaInicio.split(':').map(Number)
    const [h2, m2] = horaFin.split(':').map(Number)
    if ([h1, m1, h2, m2].some(Number.isNaN)) return null
    const mins = h2 * 60 + m2 - (h1 * 60 + m1)
    if (mins <= 0) return null
    const hh = Math.floor(mins / 60)
    const mm = mins % 60
    return `${hh}h${mm > 0 ? ` ${mm}min` : ''}`
  }, [horaInicio, horaFin])

  const guardando =
    crear.isPending ||
    actualizar.isPending ||
    guardarLineas.isPending ||
    guardarGastos.isPending ||
    borrar.isPending ||
    revisar.isPending ||
    volcarDeuda.isPending

  // Guarda cabecera, líneas y gastos; crea la jornada si aún no existe.
  const guardarJornada = async (): Promise<string> => {
    const payload = {
      fecha,
      empleado_id: empleadoId,
      hora_inicio: horaInicio || null,
      hora_fin: horaFin || null,
      notas: notas.trim() || null,
      efectivo_monedas: monedas === '' ? null : Number(monedas),
    }
    let id = jornada?.id
    if (id) {
      await actualizar.mutateAsync({ id, ...payload })
    } else {
      const nueva = await crear.mutateAsync(payload)
      id = nueva.id
    }
    await guardarLineas.mutateAsync({
      jornadaId: id,
      lineas: lineas.map((l, i) => ({
        contact_id: l.contact_id,
        contact_nombre: l.contact_nombre,
        importe: l.importe,
        forma_pago: l.forma_pago,
        orden: i,
        cobro_anterior: l.cobro_anterior,
        incidencia_texto: l.incidencia_texto ?? null,
        facturas_cobradas: l.facturas_cobradas ?? null,
        numero_documento: l.cobro_anterior ? null : l.numero_documento ?? null,
      })),
    })
    await guardarGastos.mutateAsync({ jornadaId: id, gastos: gastosPayload() })
    return id
  }

  const todoElegido = () => {
    if (!sinElegir.length) return true
    toast({ title: 'Falta marcar cómo han pagado', description: sinElegir.map((l) => l.contact_nombre).join(', '), variant: 'error' })
    return false
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!empleadoId || !todoElegido()) return
    try {
      const id = await guardarJornada()
      // Si ya estaba aprobado, la deuda corregida también llega a Cobros.
      if (jornada?.revisado) {
        const r = await volcarDeuda.mutateAsync(id)
        if (r.nuevas > 0 || r.descuadres > 0) {
          toast({ title: 'Cobros actualizado', description: describirResumenDeuda(r), variant: r.descuadres > 0 ? 'default' : 'success' })
        }
      }
      onClose()
    } catch (err) {
      toast({ title: 'No se pudo guardar la jornada', description: err instanceof Error ? err.message : '', variant: 'error' })
    }
  }

  const onAprobar = async () => {
    if (!empleadoId || jornada?.revisado || !todoElegido()) return
    const ok = await confirm({
      title: '¿Aprobar el cierre del repartidor?',
      description: `${sinPesar.length ? `Sin pesar y fuera del cierre: ${sinPesar.map((e) => e.contact_nombre).join(', ')}. ` : ''}Se guardará y se marcará como revisado. La deuda pasará a Cobros y el repartidor ya no podrá modificarlo.`,
      confirmLabel: 'Aprobar',
    })
    if (!ok) return
    try {
      const id = await guardarJornada()
      const r = await revisar.mutateAsync(id)
      toast({
        title: '✅ Cierre aprobado',
        description: describirResumenDeuda(r),
        variant: r.descuadres > 0 ? 'default' : 'success',
      })
      onClose()
    } catch (err) {
      toast({ title: 'No se pudo aprobar el cierre', description: err instanceof Error ? err.message : '', variant: 'error' })
    }
  }

  const onBorrar = async () => {
    if (!jornada) return
    const ok = await confirm({
      title: '¿Eliminar la jornada del repartidor?',
      description: 'Se borrarán todas las líneas asociadas. No se puede deshacer.',
      confirmLabel: 'Eliminar',
      variant: 'danger',
    })
    if (!ok) return
    try {
      await borrar.mutateAsync(jornada.id)
      onClose()
    } catch (err) {
      toast({ title: 'No se pudo eliminar la jornada', description: err instanceof Error ? err.message : '', variant: 'error' })
    }
  }

  return (
    <ModalShell
      onClose={onClose}
      fecha={fecha}
      title={jornada ? 'Editar jornada' : 'Nueva jornada'}
    >
      <form onSubmit={submit} className="flex flex-1 flex-col overflow-hidden">
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <div className="col-span-2 md:col-span-1">
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
                Repartidor
              </label>
              <select
                required
                value={empleadoId}
                onChange={(e) => {
                  setEmpleadoId(e.target.value)
                  // Con repartos ya marcados o puestos a mano no se vuelve a empezar.
                  if (!jornada && lineas.every((l) => l._falta)) onEmpleado(e.target.value)
                }}
                className="h-9 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-sm text-[var(--color-ink)] outline-none focus-visible:border-[var(--color-primary)]"
              >
                <option value="">— Selecciona —</option>
                {(empleados.data ?? []).map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
                Hora inicio
              </label>
              <Input
                type="time"
                value={horaInicio}
                onChange={(e) => setHoraInicio(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
                Hora fin
              </label>
              <Input
                type="time"
                value={horaFin}
                onChange={(e) => setHoraFin(e.target.value)}
              />
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
                Repartos ({lineas.length})
              </h3>
            </div>

            <ClienteBuscador onSelect={addLinea} />
            {sinPesar.length > 0 && <p className="mt-2 text-xs text-[var(--amber)]">Sin pesar todavía: {sinPesar.map((e) => e.contact_nombre).join(', ')}</p>}
            {sinElegir.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--color-ink-2)]">
                <span className="mr-auto">Marca cómo ha pagado cada uno ({sinElegir.length})</span>
                {sinElegir.some((l) => l._habitual) && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setLineas((prev) => prev.map((l) => (l._falta && l._habitual ? { ...l, forma_pago: l._habitual, _falta: false } : l)))}>
                    Todos como la última vez
                  </Button>
                )}
              </div>
            )}

            {lineas.length === 0 ? (
              <p className="mt-3 rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] bg-[rgba(255,255,255,.025)] p-4 text-center text-xs text-[var(--color-ink-3)]">
                Busca un cliente arriba para añadir el primer reparto.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--color-border)] rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
                {lineas.map((l) => (
                  <li
                    key={l._key}
                    className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto_auto] items-center gap-2 px-2 py-2 text-sm md:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto_auto] md:px-3"
                  >
                    <div className="col-span-full min-w-0 md:col-span-1">
                      {l.contact_id ? (
                        <span className="block break-words font-medium text-[var(--color-ink)]">
                          {l.contact_nombre}
                        </span>
                      ) : (
                        <ClienteNombreInput
                          value={l.contact_nombre}
                          onChange={(nombre) => updLinea(l._key, { contact_nombre: nombre })}
                          onSelect={(c) => void enlazarLinea(l._key, c)}
                          className="h-8 min-w-0 w-full"
                        />
                      )}
                    </div>
                    {l._loading ? (
                      <div className="flex h-8 w-24 items-center justify-center">
                        <Loader2 className="h-3 w-3 animate-spin text-[var(--color-ink-3)]" />
                      </div>
                    ) : (
                      <Input
                        type="number"
                        step="0.01"
                        min={l.forma_pago === 'deuda' ? undefined : '0'}
                        value={l.importe || ''}
                        onChange={(ev) =>
                          updLinea(l._key, { importe: Number(ev.target.value) })
                        }
                        placeholder="0,00"
                        inputMode="decimal"
                        className="h-8 min-w-0 w-full px-2 text-right tabular-nums [appearance:textfield] md:w-24 [&::-webkit-inner-spin-button]:appearance-none"
                      />
                    )}
                    <select
                      aria-label={`Cómo ha pagado ${l.contact_nombre}`}
                      value={l._falta ? '' : l.forma_pago}
                      onChange={(ev) => updLinea(l._key, { forma_pago: ev.target.value as FormaPago, _falta: false })}
                      className={`h-8 rounded-[var(--radius-md)] border ${l._falta ? 'border-[var(--amber)]' : 'border-[var(--color-border)]'} bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)] outline-none`}
                    >
                      {l._falta && <option value="" disabled>¿Cómo paga?</option>}
                      <option value="efectivo">Efectivo</option>
                      <option value="tarjeta">Tarjeta</option>
                      <option value="deuda">Deuda</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => updLinea(l._key, { cobro_anterior: !l.cobro_anterior, facturas_cobradas: null })}
                      aria-pressed={l.cobro_anterior}
                      title="Cobro de una entrega de otro día: entra en caja, no cuenta como reparto"
                      className={`h-8 rounded-[var(--radius-md)] border px-2 text-[11px] font-semibold transition-colors ${
                        l.cobro_anterior
                          ? 'border-[var(--color-warn)] bg-[var(--color-warn-soft)] text-[var(--color-warn)]'
                          : 'border-[var(--color-border)] text-[var(--color-ink-3)]'
                      }`}
                    >
                      Ant.
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleInc(l._key)}
                      aria-pressed={incAbiertas.has(l._key)}
                      aria-label="Incidencia con este cliente"
                      title="Incidencia con este cliente: va a Incidencias"
                      className={`flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] border transition-colors ${
                        l.incidencia_texto?.trim()
                          ? 'border-[var(--coral)] bg-[var(--coral)] text-white'
                          : 'border-[var(--color-border)] text-[var(--coral)]'
                      }`}
                    >
                      <CircleAlert className="h-4 w-4" />
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => delLinea(l._key)}
                      aria-label="Quitar reparto"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                    {l.cobro_anterior && (
                      <div className="col-span-full">
                        <FacturasPendientes
                          key={l.contact_id}
                          contactId={l.contact_id}
                          elegidas={l.facturas_cobradas ?? []}
                          onChange={(numeros, suma) => updLinea(l._key, { facturas_cobradas: numeros, importe: suma })}
                        />
                      </div>
                    )}
                    {incAbiertas.has(l._key) && (
                      <textarea
                        value={l.incidencia_texto ?? ''}
                        onChange={(ev) => updLinea(l._key, { incidencia_texto: ev.target.value })}
                        placeholder="Describe la incidencia con este cliente…"
                        rows={2}
                        className="col-span-full w-full rounded-[var(--radius-md)] border border-[var(--coral)] bg-[var(--color-surface)] px-2 py-1.5 text-xs text-[var(--color-ink)] outline-none"
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Button type="button" variant="ghost" onClick={addLineaManual} className="mt-2 w-full border border-dashed border-[var(--color-border)]">
              <Plus className="mr-1 h-4 w-4" /> Añadir línea manual
            </Button>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
                <Receipt className="h-3.5 w-3.5" /> Gastos ({gastos.length})
              </h3>
              {totalGastos > 0 && (
                <span className="text-xs font-semibold tabular-nums text-[var(--coral)]">−{euros(totalGastos)}</span>
              )}
            </div>
            {gastos.length === 0 ? (
              <p className="rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] bg-[rgba(255,255,255,.025)] p-4 text-center text-xs text-[var(--color-ink-3)]">
                Sin gastos. Pulsa “Añadir gasto” si el repartidor pagó algo de la caja.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--color-border)] rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
                {gastos.map((g) => (
                  <li key={g._key} className="grid grid-cols-[auto_auto_1fr_auto_auto] items-center gap-2 px-3 py-2 text-sm">
                    <select
                      value={g.tipo}
                      onChange={(ev) =>
                        setGastos((p) => p.map((x) => (x._key === g._key ? { ...x, tipo: ev.target.value as GastoTipo } : x)))
                      }
                      className="h-8 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)] outline-none"
                    >
                      {GASTO_TIPOS.map((t) => (
                        <option key={t.tipo} value={t.tipo}>{t.label}</option>
                      ))}
                    </select>
                    <select
                      value={g.metodo_pago}
                      onChange={(ev) =>
                        setGastos((p) => p.map((x) => (x._key === g._key ? { ...x, metodo_pago: ev.target.value as GastoMetodo } : x)))
                      }
                      aria-label="Forma de pago del gasto"
                      className="h-8 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)] outline-none"
                    >
                      <option value="efectivo">💵 Efectivo</option>
                      <option value="tarjeta">💳 Tarjeta empresa</option>
                    </select>
                    <Input
                      value={g.concepto}
                      onChange={(ev) =>
                        setGastos((p) => p.map((x) => (x._key === g._key ? { ...x, concepto: ev.target.value } : x)))
                      }
                      placeholder="Concepto"
                      className="h-8"
                    />
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={g.importe === '' ? '' : g.importe}
                      onChange={(ev) =>
                        setGastos((p) => p.map((x) => (x._key === g._key ? { ...x, importe: ev.target.value === '' ? '' : Number(ev.target.value) } : x)))
                      }
                      placeholder="0,00"
                      className="h-8 w-24 text-right"
                    />
                    <Button type="button" variant="ghost" size="icon" onClick={() => setGastos((p) => p.filter((x) => x._key !== g._key))} aria-label="Quitar gasto">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Button type="button" variant="ghost" onClick={addGasto} className="mt-2 w-full border border-dashed border-[var(--color-border)]">
              <Plus className="mr-1 h-4 w-4" /> Añadir gasto
            </Button>
            <p className="mt-1.5 text-[11px] text-[var(--color-ink-3)]">
              Al aprobar el cierre, los gastos se registran como salida en Tesorería y en el módulo Gastos.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
              Notas {esEmpleado && <span className="ml-1 normal-case text-[var(--color-ink-3)]">(del repartidor)</span>}
            </label>
            <textarea
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              rows={4}
              className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2.5 text-base leading-relaxed text-[var(--color-ink)] outline-none transition-colors focus-visible:border-[var(--color-primary)]"
              placeholder="Incidencias, devoluciones, etc."
            />
          </div>
        </div>

        <footer className="border-t border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-4">
          {/* En el móvil, en una línea: el sitio es para los clientes. */}
          <p className="mb-2 flex justify-between gap-2 text-sm tabular-nums text-[var(--color-ink-2)] md:hidden">
            <span>Total <b className="text-[var(--color-ink)]">{euros(totales.total + totales.cobrosAnteriores)}</b></span>
            <span>Tarjeta <b className="text-[var(--color-ink)]">{euros(totales.tarjeta)}</b></span>
            <span>Deuda <b className="text-[var(--color-ink)]">{euros(totales.deuda)}</b></span>
          </p>
          <div className="mb-3 hidden grid-cols-2 gap-2 text-xs md:grid md:grid-cols-4">
            <Total label="Repartos" value={String(totales.count)} />
            {totales.cobrosAnteriores > 0 ? (
              <Total
                label="Total cobrado"
                value={euros(totales.total + totales.cobrosAnteriores)}
                sub={`de hoy ${euros(totales.total)} · anteriores ${euros(totales.cobrosAnteriores)}`}
              />
            ) : (
              <Total label="Total" value={euros(totales.total)} />
            )}
            <Total label="Tarjeta" value={euros(totales.tarjeta)} />
            <Total label="Deuda" value={euros(totales.deuda)} />
          </div>
          <div className="mb-3 grid grid-cols-2 gap-2 border-t border-[var(--color-border)] pt-3 text-xs md:grid-cols-4">
            <div className="hidden md:block"><Total label="Efectivo bruto" value={euros(totales.efectivo)} /></div>
            <Total label="Gastos" value={totalGastos > 0 ? `−${euros(totalGastos)}` : euros(0)} tone="danger" />
            <Total
              label="Efectivo neto"
              value={euros(efectivoNeto)}
              tone="success"
              action={
                <button
                  type="button"
                  onClick={() => setMonedasAbierto((v) => !v)}
                  aria-label={monedasAbierto ? 'Ocultar monedas' : 'Descontar monedas'}
                  aria-expanded={monedasAbierto}
                  className={`mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-semibold transition-colors ${
                    monedasAbierto || totalMonedas > 0
                      ? 'border-[var(--mint)] bg-[var(--mint)]/15 text-[var(--mint)]'
                      : 'border-[var(--color-border)] bg-[rgba(255,255,255,.04)] text-[var(--color-ink-2)] hover:border-[var(--mint)] hover:text-[var(--mint)]'
                  }`}
                >
                  <Coins className="h-3.5 w-3.5" />
                  Monedas
                </button>
              }
            />
            <div className="hidden md:block"><Total label="Duración" value={duracion ?? '—'} /></div>
          </div>

          {monedasAbierto && (
            <div className="mb-3 grid grid-cols-2 gap-2 text-xs md:grid-cols-4">
              <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[rgba(255,255,255,.02)] px-3 py-2">
                <label htmlFor="jornada-monedas" className="label-caps flex items-center gap-1.5">
                  <Coins className="h-3.5 w-3.5" />
                  Monedas
                </label>
                <Input
                  id="jornada-monedas"
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  value={monedas === '' ? '' : monedas}
                  onChange={(e) => setMonedas(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="0,00"
                  autoFocus
                  className="mono mt-0.5 h-7 border-0 bg-transparent px-0 text-sm font-semibold tabular-nums shadow-none focus-visible:ring-0"
                />
              </div>
              <Total
                label="Neto sin monedas"
                value={euros(netoSinMonedas)}
                tone={netoSinMonedas < 0 ? 'danger' : 'success'}
              />
              {netoSinMonedas < 0 && (
                <p className="col-span-2 self-center text-[11px] leading-snug text-[var(--coral)] md:col-span-2">
                  Las monedas ({euros(totalMonedas)}) superan el efectivo neto ({euros(efectivoNeto)}). Revisa el importe.
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {jornada ? (
              <Button
                type="button"
                variant="ghost"
                onClick={onBorrar}
                disabled={guardando}
                className="text-[var(--color-danger)]"
              >
                Eliminar
              </Button>
            ) : (
              <span />
            )}
            <div className="flex flex-1 justify-end gap-2">
              <Button type="button" variant="ghost" className="hidden sm:inline-flex" onClick={onClose} disabled={guardando}>
                Cancelar
              </Button>
              <Button type="submit" disabled={guardando || !empleadoId}>
                {guardando ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
                Guardar
              </Button>
              {!jornada?.revisado && (
                <Button type="button" onClick={onAprobar} disabled={guardando || revisar.isPending || !empleadoId} className="flex-1 bg-[var(--mint)] text-[#0a1310] hover:opacity-90 sm:flex-none">
                  {revisar.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}
                  Aprobar
                </Button>
              )}
            </div>
          </div>
        </footer>
      </form>
    </ModalShell>
  )
}

function ModalShell({
  onClose,
  fecha,
  title,
  children,
}: {
  onClose: () => void
  fecha: string
  title: string
  children: React.ReactNode
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center">
      <div className="flex h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[var(--radius-xl)] bg-[var(--color-bg)] shadow-2xl md:h-auto md:max-h-[92vh] md:rounded-[var(--radius-xl)]">
        <header className="flex items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">
              {title}
            </p>
            <h2 className="font-display text-lg font-bold capitalize text-[var(--color-ink)] md:text-xl">
              {fmtDate(fecha, "EEEE d 'de' MMMM yyyy")}
            </h2>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Cerrar">
            <X className="h-4 w-4" />
          </Button>
        </header>
        {children}
      </div>
    </div>
  )
}

function Total({
  label,
  value,
  tone,
  sub,
  action,
}: {
  label: string
  value: string
  tone?: 'success' | 'danger'
  sub?: string
  action?: React.ReactNode
}) {
  const toneCls =
    tone === 'success'
      ? 'text-[var(--mint)]'
      : tone === 'danger'
        ? 'text-[var(--coral)]'
        : 'text-[var(--color-ink)]'
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[rgba(255,255,255,.02)] px-3 py-2">
      <p className="label-caps">
        {label}
      </p>
      <p className={`mono mt-0.5 text-sm font-semibold tabular-nums ${toneCls}`}>{value}</p>
      {sub && <p className="mono mt-0.5 text-[11px] tabular-nums text-[var(--color-ink-3)]">{sub}</p>}
      {action}
    </div>
  )
}
