import { useEffect, useMemo, useState } from 'react'
import { format } from 'date-fns'
import {
  CheckCircle2,
  CircleAlert,
  ClipboardCheck,
  Loader2,
  Plus,
  Receipt,
  Trash2,
  Truck,
  Wallet,
} from 'lucide-react'
import { encolar, pendientes, quitar, usePendientes } from '@/shared/lib/cola'
import { esDeRed, type Pendiente } from '@/shared/lib/cola-calc'
import { useAuth } from '@/shared/auth/useAuth'
import { ajustarCierre, claveEntrega, mismaEntrega } from '../lib/cierre-ajuste'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { euros } from '@/shared/lib/format'
import { errorMessage } from '@/shared/lib/errors'
import { confirm } from '@/shared/lib/confirm'
import { toast } from '@/shared/lib/toast'
import { FacturasPendientes } from '@/modules/cash/components/FacturasPendientes'
import { ClienteBuscador } from '@/modules/cash/components/ClienteBuscador'
import { ClienteNombreInput } from '@/modules/cash/components/ClienteNombreInput'
import { getUltimaFacturaImporte, pagoSiAbono } from '@/modules/cash/lib/repartos-queries'
import type { ContactoOpt, FormaPago, GastoMetodo, GastoTipo } from '@/modules/cash/lib/repartos-types'
import type { EmpleadoPropio } from '../lib/useEmpleadoPropio'
import { datosCierre, pedirCorreccionCierre, useCierrePrehecho, useEnviarCierre, useMiCierre, type EntregaPrehecha, type EnviarCierreInput } from '../lib/cierre-propio-queries'

const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)

type RepartoUI = {
  _key: string
  contact_id: string | null
  contact_nombre: string
  /** null = prehecho, falta que el repartidor elija. */
  forma_pago: FormaPago | null
  importe: number | ''
  cobro_anterior: boolean
  incidencia_texto: string
  facturas_cobradas?: string[] | null
  _habitual?: FormaPago | null
  _numero?: string | null
  _incAbierta?: boolean
  _loading?: boolean
}

type GastoUI = {
  _key: string
  tipo: GastoTipo
  concepto: string
  importe: number | ''
  metodo_pago: GastoMetodo
}

const desdePedido = (e: EntregaPrehecha): RepartoUI => ({
  _key: newKey(),
  contact_id: e.contact_id,
  contact_nombre: e.contact_nombre,
  forma_pago: null,
  importe: e.importe ?? '',
  cobro_anterior: false,
  incidencia_texto: '',
  _habitual: e.habitual,
  _numero: e.numero_documento,
})

const GASTO_TIPOS: { tipo: GastoTipo; label: string; emoji: string }[] = [
  { tipo: 'gasolina', label: 'Gasolina', emoji: '⛽' },
  { tipo: 'compras', label: 'Compras', emoji: '🛒' },
  { tipo: 'incidencia', label: 'Incidencia', emoji: '⚠️' },
]

const GASTO_METODOS: { metodo: GastoMetodo; label: string }[] = [
  { metodo: 'efectivo', label: '💵 Efectivo' },
  { metodo: 'tarjeta', label: '💳 Tarjeta empresa' },
]

export function EmpleadoCierreView({ empleado }: { empleado: EmpleadoPropio }) {
  const [fecha, setFecha] = useState<string>(() => format(new Date(), 'yyyy-MM-dd'))
  const mi = useMiCierre(empleado.id, fecha)
  const pre = useCierrePrehecho(fecha)
  const yaRevisado = mi.data?.jornada.revisado === true
  const usuario = useAuth().profile?.id ?? ''
  const apuntado = usePendientes().find((p) => p.tipo === 'cierre' && p.usuario === usuario && p.fecha === fecha)

  return (
    <div className="mx-auto max-w-2xl px-3 py-4 md:px-6 md:py-6">
      <header className="mb-4 flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--color-primary-soft)]">
          <ClipboardCheck className="h-5 w-5 text-[var(--color-primary-2)]" />
        </div>
        <div>
          <h1 className="font-display text-xl font-bold text-[var(--color-ink)]">Mi cierre del día</h1>
          <p className="text-xs text-[var(--color-ink-3)]">{empleado.nombre} · rellena tus repartos al terminar</p>
        </div>
      </header>

      {apuntado ? (
        <CierreApuntado pendiente={apuntado} />
      ) : mi.isPending || pre.isPending ? (
        <div className="flex items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] p-12 text-sm text-[var(--color-ink-3)]">
          <Loader2 className="h-4 w-4 animate-spin" /> {mi.isPaused || pre.isPaused ? 'Sin cobertura: tu cierre se abre en cuanto haya señal' : 'Cargando…'}
        </div>
      ) : (mi.isError && mi.data === undefined) || (pre.isError && !pre.data) ? (
        // Sin saber lo que ya había, enviar lo sustituiría: no se abre vacío.
        <div className="flex flex-col items-center gap-3 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] p-8 text-center text-sm text-[var(--color-ink)]">
          No se ha podido cargar tu cierre. Mira la cobertura.
          <Button type="button" onClick={() => { void mi.refetch(); void pre.refetch() }}>Reintentar</Button>
        </div>
      ) : yaRevisado ? (
        <RevisadoBanner fecha={fecha} setFecha={setFecha} />
      ) : (
        <CierreForm
          key={`${empleado.id}-${fecha}`}
          clave={`cierre:${empleado.id}:${fecha}`}
          usuario={usuario}
          fecha={fecha}
          setFecha={setFecha}
          initial={mi.data}
          prehecho={pre.data ?? []}
        />
      )}
    </div>
  )
}

type Borrador = { base: string | null; notas: string; repartos: RepartoUI[]; gastos: GastoUI[]; prehecho: EntregaPrehecha[] }
/** Si el cierre se envió o se reabrió después, lo apuntado ya no vale. */
function leerBorrador(clave: string, base: string | null): Borrador | null {
  try {
    const b = JSON.parse(localStorage.getItem(clave) ?? 'null') as Borrador | null
    return b && b.base === base ? { ...b, repartos: b.repartos.map((r) => ({ ...r, _loading: false })) } : null
  } catch { return null }
}

function CierreApuntado({ pendiente }: { pendiente: Pendiente }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[var(--radius-lg)] border border-dashed border-[var(--amber)] p-8 text-center text-sm text-[var(--color-ink)]">
      <b>{pendiente.fallo ? 'El cierre no se ha enviado' : 'Cierre guardado en el móvil'}</b>
      <span className="text-[var(--color-ink-3)]">{pendiente.fallo ?? 'Se envía solo al volver la conexión. No hace falta que dejes la app abierta aquí.'}</span>
      <Button type="button" variant="secondary" onClick={() => quitar(pendiente)}>{pendiente.fallo ? 'Revisarlo' : 'Cambiarlo'}</Button>
    </div>
  )
}

function RevisadoBanner({ fecha, setFecha }: { fecha: string; setFecha: (f: string) => void }) {
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  async function pedir() {
    setEnviando(true)
    try {
      await pedirCorreccionCierre(fecha, texto)
      setTexto('')
      toast({ title: 'Enviado a administración', variant: 'success' })
    } catch (e) {
      toast({ title: 'No se ha enviado: prueba otra vez', description: errorMessage(e), variant: 'error' })
    } finally {
      setEnviando(false)
    }
  }
  return (
    <div className="space-y-4">
      <FechaPicker fecha={fecha} setFecha={setFecha} />
      <div className="flex flex-col items-center gap-2 rounded-[var(--radius-lg)] border border-[var(--mint)]/30 bg-[var(--mint)]/10 p-8 text-center">
        <CheckCircle2 className="h-8 w-8 text-[var(--mint)]" />
        <p className="text-sm font-semibold text-[var(--color-ink)]">Cierre revisado por administración</p>
        <p className="text-xs text-[var(--color-ink-3)]">¿Hay algo mal? Escríbelo y administración lo cambia.</p>
        <textarea aria-label="Qué hay que cambiar" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={500} rows={3}
          placeholder="Ej.: Bar Pepe pagó en tarjeta, no en efectivo"
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--surface)] p-2 text-sm text-[var(--color-ink)]" />
        <Button type="button" onClick={() => void pedir()} disabled={!texto.trim() || enviando}>Pedir el cambio</Button>
      </div>
    </div>
  )
}

function FechaPicker({ fecha, setFecha }: { fecha: string; setFecha: (f: string) => void }) {
  return (
    <Section icon={<ClipboardCheck className="h-4 w-4" />} title="Fecha del cierre" subtitle="Por defecto, hoy">
      <Input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="w-44" />
    </Section>
  )
}

function CierreForm({
  clave,
  usuario,
  fecha,
  setFecha,
  initial,
  prehecho,
}: {
  clave: string
  usuario: string
  fecha: string
  setFecha: (f: string) => void
  initial: ReturnType<typeof useMiCierre>['data']
  prehecho: EntregaPrehecha[]
}) {
  const enviar = useEnviarCierre()

  // Lo que se va rellenando queda en el móvil: cerrar la app no obliga a empezar.
  const base = initial?.jornada.enviado_at ?? null
  const [borrador] = useState(() => leerBorrador(clave, base))
  const [notas, setNotas] = useState(borrador?.notas ?? initial?.jornada.notas ?? '')
  const pesados = prehecho.filter((e) => e.pesado)
  const [repartos, setRepartos] = useState<RepartoUI[]>(() =>
    borrador ? borrador.repartos : !initial ? pesados.map(desdePedido) : initial.lineas.map((l) => ({
      _key: l.id,
      contact_id: l.contact_id,
      contact_nombre: l.contact_nombre,
      forma_pago: l.forma_pago,
      importe: Number(l.importe),
      cobro_anterior: l.cobro_anterior,
      incidencia_texto: l.incidencia_texto ?? '',
      facturas_cobradas: l.facturas_cobradas,
      _incAbierta: !!l.incidencia_texto,
    })),
  )
  // Un pedido cambia de manos con el cierre abierto: se ajusta solo.
  const [visto, setVisto] = useState(borrador?.prehecho ?? prehecho)
  const [cambio, setCambio] = useState<string | null>(null)
  if (prehecho !== visto) {
    setVisto(prehecho)
    const r = ajustarCierre(repartos, visto, prehecho, desdePedido)
    setRepartos(r.lineas)
    const aviso = [r.dentro.length && `Ahora llevas ${r.dentro.join(', ')}.`, r.fuera.length && `Ya no llevas ${r.fuera.join(', ')}.`].filter(Boolean).join(' ')
    if (aviso) setCambio(aviso)
  }
  const [gastos, setGastos] = useState<GastoUI[]>(() =>
    borrador?.gastos ?? (initial?.gastos ?? []).map((g) => ({
      _key: g.id,
      tipo: g.tipo,
      concepto: g.concepto,
      importe: Number(g.importe),
      metodo_pago: g.metodo_pago ?? 'efectivo',
    })),
  )

  useEffect(() => {
    try { localStorage.setItem(clave, JSON.stringify({ base, notas, repartos, gastos, prehecho: visto })) } catch { /* sin sitio, se sigue igual */ }
  }, [clave, base, notas, repartos, gastos, visto])

  const addReparto = async (contacto: ContactoOpt) => {
    const key = newKey()
    setRepartos((prev) => [
      ...prev,
      {
        _key: key,
        contact_id: contacto.id,
        contact_nombre: contacto.nombre,
        forma_pago: 'efectivo',
        importe: '',
        cobro_anterior: false,
        incidencia_texto: '',
        _loading: true,
      },
    ])
    const importe = await getUltimaFacturaImporte(contacto.id).catch(() => 0)
    setRepartos((prev) =>
      prev.map((reparto) => (reparto._key === key ? { ...reparto, importe, ...pagoSiAbono(importe), _loading: false } : reparto)),
    )
  }

  // Una línea manual que acaba eligiendo cliente queda enlazada como las del
  // buscador; el último importe solo se propone si aún no se ha tecleado otro.
  const enlazarReparto = async (key: string, contacto: ContactoOpt) => {
    const sinImporte = !Number(repartos.find((r) => r._key === key)?.importe)
    setRepartos((prev) => prev.map((r) => (
      r._key === key
        ? { ...r, contact_id: contacto.id, contact_nombre: contacto.nombre, ...(sinImporte ? { _loading: true } : {}) }
        : r
    )))
    if (!sinImporte) return
    const importe = await getUltimaFacturaImporte(contacto.id).catch(() => 0)
    setRepartos((prev) =>
      prev.map((r) => (r._key === key
        ? { ...r, importe: Number(r.importe) ? r.importe : importe, ...(Number(r.importe) ? {} : pagoSiAbono(importe)), _loading: false }
        : r)),
    )
  }

  const addRepartoManual = () =>
    setRepartos((prev) => [
      ...prev,
      {
        _key: newKey(),
        contact_id: null,
        contact_nombre: '',
        forma_pago: 'efectivo',
        importe: '',
        cobro_anterior: false,
        incidencia_texto: '',
      },
    ])

  const addGasto = () =>
    setGastos((p) => [...p, { _key: newKey(), tipo: 'gasolina', concepto: '', importe: '', metodo_pago: 'efectivo' }])

  const totales = useMemo(() => {
    const num = (v: number | '') => (v === '' ? 0 : Number(v))
    const efectivo = repartos.filter((r) => r.forma_pago === 'efectivo').reduce((s, r) => s + num(r.importe), 0)
    const tarjeta = repartos.filter((r) => r.forma_pago === 'tarjeta').reduce((s, r) => s + num(r.importe), 0)
    const deuda = repartos.filter((r) => r.forma_pago === 'deuda').reduce((s, r) => s + num(r.importe), 0)
    return {
      efectivo,
      tarjeta,
      deuda,
      total: efectivo + tarjeta + deuda,
    }
  }, [repartos])

  // Solo los gastos pagados en efectivo salen de la caja.
  const totalGastos = useMemo(
    () => gastos
      .filter((g) => g.metodo_pago === 'efectivo')
      .reduce((s, g) => s + (g.importe === '' ? 0 : Number(g.importe)), 0),
    [gastos],
  )
  const totalGastosTarjeta = useMemo(
    () => gastos
      .filter((g) => g.metodo_pago === 'tarjeta')
      .reduce((s, g) => s + (g.importe === '' ? 0 : Number(g.importe)), 0),
    [gastos],
  )

  const enviado = !!initial?.jornada.enviado_at
  const sinElegir = repartos.filter((r) => !r.forma_pago).length
  const conHabitual = repartos.some((r) => !r.forma_pago && r._habitual)
  // Dos entregas iguales al mismo cliente son dos: cada línea del cierre solo tapa un pedido.
  const faltan = (() => {
    const libres = [...repartos]
    return pesados.filter((e) => {
      const i = libres.findIndex((r) => (r._numero ? r._numero === e.numero_documento : mismaEntrega(r, e)))
      if (i >= 0) libres.splice(i, 1)
      return i < 0
    })
  })()
  const sinPesar = prehecho.filter((e) => !e.pesado)
  const cargandoImportes = repartos.some((reparto) => reparto._loading)

  const submit = async () => {
    if (sinElegir > 0) {
      toast({ title: `Falta la forma de pago de ${sinElegir}`, description: repartos.filter((r) => !r.forma_pago).map((r) => r.contact_nombre).join(', '), variant: 'error' })
      return
    }
    const fuera = [
      ...(sinPesar.length ? [`Sin pesar: ${sinPesar.map((e) => e.contact_nombre).join(', ')}.`] : []),
      ...(faltan.length ? [`Pesados y fuera del cierre: ${faltan.map((e) => e.contact_nombre).join(', ')}.`] : []),
    ]
    if (fuera.length && !await confirm({ title: '¿Enviar el cierre ya?', description: `${fuera.join('\n')}\nAl enviarlo no podrás tocar más estos pedidos.`, confirmLabel: 'Enviar', cancelLabel: 'Volver' })) return
    const datos: EnviarCierreInput = {
        fecha,
        hora_inicio: null,
        hora_fin: null,
        notas: notas.trim() || null,
        efectivo_billetes: null,
        efectivo_monedas: null,
        lineas: repartos
          .filter((r) => r.contact_nombre.trim() !== '' || Number(r.importe || 0) > 0)
          .map((r, i) => ({
            contact_id: r.contact_id,
            contact_nombre: r.contact_nombre.trim(),
            importe: r.importe === '' ? 0 : Number(r.importe),
            forma_pago: r.forma_pago ?? 'efectivo',
            orden: i,
            cobro_anterior: r.cobro_anterior,
            incidencia_texto: r.incidencia_texto.trim() || null,
            numero_documento: r.cobro_anterior ? null : r._numero ?? null,
            ...(r.cobro_anterior && r.facturas_cobradas?.length ? { facturas_cobradas: r.facturas_cobradas } : {}),
          })),
        gastos: gastos
          .filter((g) => Number(g.importe || 0) > 0)
          .map((g, i) => ({
            tipo: g.tipo,
            concepto: g.concepto.trim(),
            importe: g.importe === '' ? 0 : Number(g.importe),
            orden: i,
            metodo_pago: g.metodo_pago,
          })),
    }
    try {
      await enviar.mutateAsync(datos)
      localStorage.removeItem(clave)
      toast({ title: '✅ Cierre enviado', description: 'Pendiente de revisión por administración.', variant: 'success' })
    } catch (err) {
      if (!esDeRed(err)) {
        toast({ title: 'No se pudo enviar el cierre', description: errorMessage(err), variant: 'error' })
      } else if (pendientes().some((p) => p.tipo === 'peso' && p.usuario === usuario && p.fecha === fecha)) {
        // Sin enviar los pesos no se sabe el importe de esas entregas.
        toast({ title: 'Cierre guardado en el móvil, sin enviar', description: 'Hay pesos sin enviar. Cuando vuelva la conexión, revísalo y envíalo.', variant: 'error' })
      } else if (encolar({ tipo: 'cierre', id: `cierre:${fecha}`, usuario, cuando: new Date().toISOString(), fallo: null, fecha, nombre: 'Cierre', borrador: clave, reparto: pesados.map(claveEntrega), datos: datosCierre(datos) })) {
        toast({ title: 'Guardado en el móvil', description: 'Se envía solo al volver la conexión.', variant: 'success' })
      } else toast({ title: 'No se pudo enviar el cierre', description: 'No hay conexión. Lo que has puesto sigue aquí.', variant: 'error' })
    }
  }

  return (
    <div className="space-y-4 pb-36 md:pb-4">
      <Section icon={<ClipboardCheck className="h-4 w-4" />} title="Fecha del cierre" subtitle="Por defecto, hoy">
        <Input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="w-44" />
      </Section>

      <Section icon={<Truck className="h-4 w-4" />} title="Repartos del día" subtitle="Cada entrega realizada">
        {cambio && <p role="status" className="mb-2 rounded-md bg-[var(--amber)]/12 px-3 py-2 text-sm text-[var(--amber)]">{cambio}</p>}
        {conHabitual && (
          <Button type="button" variant="secondary" className="mb-2 w-full" onClick={() => setRepartos((p) => p.map((x) => (x.forma_pago || !x._habitual ? x : { ...x, forma_pago: x._habitual })))}>
            Todos como la última vez
          </Button>
        )}
        {faltan.length > 0 && (
          <Button type="button" variant="ghost" className="mb-2 w-full border border-dashed border-[var(--color-border)]" onClick={() => setRepartos((p) => [...p, ...faltan.map(desdePedido)])}>
            <Plus className="mr-1 h-4 w-4" /> Traer {faltan.length} {faltan.length === 1 ? 'pedido tuyo' : 'pedidos tuyos'} de hoy
          </Button>
        )}
        {sinPesar.length > 0 && (
          <p className="mb-2 text-xs text-[var(--amber)]">Sin confirmar en Pedidos: {sinPesar.map((e) => e.contact_nombre).join(', ')}</p>
        )}
        <ClienteBuscador onSelect={addReparto} />
        {repartos.length === 0 ? (
          <div className="mt-2">
            <Empty text="Busca un cliente arriba para añadir el primer reparto." />
          </div>
        ) : (
          <ul className="mt-2 space-y-2">
            {repartos.map((r) => (
              <li key={r._key} className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
                <div className="flex items-center gap-2">
                  {r.contact_id ? (
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--color-ink)]">{r.contact_nombre}</span>
                  ) : (
                    <ClienteNombreInput
                      value={r.contact_nombre}
                      onChange={(nombre) => setRepartos((prev) => prev.map((x) => (
                        x._key === r._key ? { ...x, contact_nombre: nombre } : x
                      )))}
                      onSelect={(contacto) => void enlazarReparto(r._key, contacto)}
                    />
                  )}
                  <button
                    type="button"
                    aria-label="Incidencia con este cliente"
                    aria-pressed={!!r._incAbierta}
                    title="Incidencia con este cliente"
                    onClick={() => setRepartos((p) => p.map((x) => (x._key === r._key ? { ...x, _incAbierta: !x._incAbierta } : x)))}
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors ${
                      r.incidencia_texto.trim()
                        ? 'border-[var(--coral)] bg-[var(--coral)] text-white'
                        : 'border-[var(--coral)] text-[var(--coral)]'
                    }`}
                  >
                    <CircleAlert className="h-5 w-5" />
                  </button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Quitar reparto" onClick={() => setRepartos((p) => p.filter((x) => x._key !== r._key))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border)]">
                    {(['efectivo', 'tarjeta', 'deuda'] as FormaPago[]).map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        onClick={() => setRepartos((p) => p.map((x) => (x._key === r._key ? { ...x, forma_pago: fp } : x)))}
                        className={`px-2.5 py-1.5 text-xs font-medium capitalize transition ${
                          r.forma_pago === fp
                            ? 'bg-[var(--color-primary)] text-[#0a1310]'
                            : 'bg-[var(--color-surface)] text-[var(--color-ink-2)]'
                        }`}
                      >
                        {fp === 'efectivo' ? '💵' : fp === 'tarjeta' ? '💳' : '📋'} {fp}
                      </button>
                    ))}
                  </div>
                  {r._loading ? (
                    <div className="flex h-9 w-28 items-center justify-center">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-ink-3)]" />
                    </div>
                  ) : (
                    <ImporteInput
                      value={r.importe}
                      permitirNegativo={r.forma_pago === 'deuda'}
                      onChange={(v) => setRepartos((p) => p.map((x) => (x._key === r._key ? { ...x, importe: v } : x)))}
                    />
                  )}
                </div>
                {!r.forma_pago && (
                  <p className="mt-1.5 text-xs text-[var(--amber)]">Elige cómo paga{r._habitual ? ` · la última vez, ${r._habitual}` : ''}</p>
                )}
                <label className="mt-2 flex items-center gap-2 text-xs text-[var(--color-ink-2)]">
                  <input
                    type="checkbox"
                    checked={r.cobro_anterior}
                    onChange={(e) => setRepartos((p) => p.map((x) => (x._key === r._key ? { ...x, cobro_anterior: e.target.checked, facturas_cobradas: null } : x)))}
                    className="h-4 w-4 accent-[var(--color-warn)]"
                  />
                  Cobro de un día anterior (no es reparto de hoy)
                </label>
                {r.cobro_anterior && (
                  <FacturasPendientes
                    key={r.contact_id}
                    contactId={r.contact_id}
                    elegidas={r.facturas_cobradas ?? []}
                    onChange={(numeros, suma) => setRepartos((p) => p.map((x) => (x._key === r._key ? { ...x, facturas_cobradas: numeros, importe: suma } : x)))}
                  />
                )}
                {r._incAbierta && (
                  <div className="mt-2">
                    <p className="mb-1 text-xs font-semibold text-[var(--coral)]">Incidencia con este cliente</p>
                    <textarea
                      autoFocus={!r.incidencia_texto}
                      value={r.incidencia_texto}
                      onChange={(e) => setRepartos((p) => p.map((x) => (x._key === r._key ? { ...x, incidencia_texto: e.target.value } : x)))}
                      placeholder="¿Qué ha pasado? Falta género, producto en mal estado, devolución…"
                      rows={3}
                      className="w-full rounded-[var(--radius-md)] border border-[var(--coral)] bg-[var(--color-surface)] px-2.5 py-2 text-sm text-[var(--color-ink)] outline-none"
                    />
                    <p className="mt-0.5 text-[11px] text-[var(--color-ink-3)]">Se guarda en Incidencias al enviar el cierre.</p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <Button type="button" variant="ghost" onClick={addRepartoManual} className="mt-2 w-full border border-dashed border-[var(--color-border)]">
          <Plus className="mr-1 h-4 w-4" /> Añadir línea manual
        </Button>
      </Section>

      <Section icon={<Receipt className="h-4 w-4" />} title="Gastos del día" subtitle="Gasolina, compras, incidencias… Marca si pagaste en efectivo o con la tarjeta de empresa">
        {gastos.length === 0 ? (
          <Empty text="Sin gastos. Añade uno si has pagado algo de la ruta." />
        ) : (
          <ul className="space-y-2">
            {gastos.map((g) => (
              <li key={g._key} className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
                <div className="flex items-center gap-2">
                  <div className="flex flex-1 overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border)]">
                    {GASTO_TIPOS.map((t) => (
                      <button
                        key={t.tipo}
                        type="button"
                        onClick={() => setGastos((p) => p.map((x) => (x._key === g._key ? { ...x, tipo: t.tipo } : x)))}
                        className={`flex-1 px-2 py-1.5 text-xs font-medium transition ${
                          g.tipo === t.tipo
                            ? 'bg-[var(--color-primary)] text-[#0a1310]'
                            : 'bg-[var(--color-surface)] text-[var(--color-ink-2)]'
                        }`}
                      >
                        {t.emoji} {t.label}
                      </button>
                    ))}
                  </div>
                  <Button type="button" variant="ghost" size="icon" aria-label="Quitar gasto" onClick={() => setGastos((p) => p.filter((x) => x._key !== g._key))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <div className="mt-2 flex overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border)]">
                  {GASTO_METODOS.map((m) => (
                    <button
                      key={m.metodo}
                      type="button"
                      onClick={() => setGastos((p) => p.map((x) => (x._key === g._key ? { ...x, metodo_pago: m.metodo } : x)))}
                      className={`flex-1 px-2 py-1.5 text-xs font-medium transition ${
                        g.metodo_pago === m.metodo
                          ? 'bg-[var(--color-primary)] text-white'
                          : 'bg-[var(--color-surface)] text-[var(--color-ink-2)]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    value={g.concepto}
                    onChange={(e) => setGastos((p) => p.map((x) => (x._key === g._key ? { ...x, concepto: e.target.value } : x)))}
                    placeholder="Concepto (opcional)"
                    className="flex-1"
                  />
                  <ImporteInput
                    value={g.importe}
                    onChange={(v) => setGastos((p) => p.map((x) => (x._key === g._key ? { ...x, importe: v } : x)))}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <Button type="button" variant="ghost" onClick={addGasto} className="mt-2 w-full border border-dashed border-[var(--color-border)]">
          <Plus className="mr-1 h-4 w-4" /> Añadir gasto
        </Button>
      </Section>

      <Section icon={<Wallet className="h-4 w-4" />} title="Resumen" subtitle="Calculado automáticamente">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Resumen label="Efectivo" value={euros(totales.efectivo)} tone="success" />
          <Resumen label="Tarjeta" value={euros(totales.tarjeta)} />
          <Resumen label="Total" value={euros(totales.total)} />
        </div>
        {totales.deuda > 0 && (
          <p className="mt-2 text-center text-xs text-[var(--color-ink-3)]">Pendiente (deuda): <span className="tabular-nums">{euros(totales.deuda)}</span></p>
        )}
        {totalGastos > 0 && (
          <div className="mt-2 grid grid-cols-2 gap-2 text-center">
            <Resumen label="Gastos efectivo" value={euros(totalGastos)} tone="danger" />
            <Resumen label="Efectivo neto" value={euros(totales.efectivo - totalGastos)} />
          </div>
        )}
        {totalGastosTarjeta > 0 && (
          <p className="mt-2 text-center text-xs text-[var(--color-ink-3)]">Pagado con tarjeta empresa (no resta del efectivo): <span className="tabular-nums">{euros(totalGastosTarjeta)}</span></p>
        )}
        <div className="mt-3">
          <Field label="Notas (opcional)">
            <textarea
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              rows={2}
              placeholder="Observaciones del día…"
              className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-ink)] outline-none focus-visible:border-[var(--color-primary)]"
            />
          </Field>
        </div>
      </Section>

      {/* Barra de envío fija */}
      <div className="fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom))] z-20 border-t border-[var(--color-border)] bg-[var(--color-bg)]/95 p-3 backdrop-blur md:static md:rounded-[var(--radius-lg)] md:border md:bg-transparent">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          <span className="text-xs text-[var(--color-ink-3)]">
            {sinElegir > 0 ? `Falta la forma de pago de ${sinElegir}` : enviado ? '✓ Ya enviado — puedes corregir y reenviar' : 'Aún no enviado'}
          </span>
          <Button type="button" onClick={submit} disabled={enviar.isPending || cargandoImportes}>
            {enviar.isPending || cargandoImportes ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}
            {enviado ? 'Reenviar cierre' : 'Enviar cierre'}
          </Button>
        </div>
      </div>
    </div>
  )
}

/* ── Sub-componentes ─────────────────────────────────────────────── */

function Section({ icon, title, subtitle, children }: { icon: React.ReactNode; title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="ao-card p-4">
      <div className="mb-3 flex items-center gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary-2)]">{icon}</div>
        <div>
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">{title}</h2>
          {subtitle && <p className="text-[11px] text-[var(--color-ink-3)]">{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">{label}</span>
      {children}
    </label>
  )
}

// Solo una línea en deuda admite negativo: es un albarán de abono de Holded.
function ImporteInput({ value, onChange, full, permitirNegativo }: { value: number | ''; onChange: (v: number | '') => void; full?: boolean; permitirNegativo?: boolean }) {
  return (
    <div className={`relative ${full ? 'w-full' : 'w-28'}`}>
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[var(--color-ink-3)]">€</span>
      <Input
        type="number"
        inputMode="decimal"
        step="0.01"
        min={permitirNegativo ? undefined : '0'}
        value={value}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        placeholder="0,00"
        className="pl-6 pr-2 text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      />
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return (
    <p className="rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] p-3 text-center text-xs text-[var(--color-ink-3)]">{text}</p>
  )
}

function Resumen({ label, value, tone }: { label: string; value: string; tone?: 'success' | 'danger' }) {
  const toneCls =
    tone === 'success' ? 'text-[var(--mint)]' : tone === 'danger' ? 'text-[var(--coral)]' : 'text-[var(--color-ink)]'
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-ink-3)]">{label}</p>
      <p className={`mono mt-0.5 text-sm font-bold tabular-nums ${toneCls}`}>{value}</p>
    </div>
  )
}
