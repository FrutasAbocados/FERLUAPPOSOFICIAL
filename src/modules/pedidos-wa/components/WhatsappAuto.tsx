import { useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Camera,
  CheckCircle2,
  Clipboard,
  Loader2,
  Phone,
  RefreshCw,
  Save,
  Send,
} from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { toast } from '@/shared/lib/toast'
import { errorMessage } from '@/shared/lib/errors'
import { cn, getBusinessDate } from '@/shared/lib/utils'
import {
  useActualizarWhatsappFila,
  useCrearPedido,
  useCrearWhatsappMensajeManual,
  useGuardarTelefonoWhatsapp,
  useLeerFotoPedido,
  useProcesarWhatsappPendientes,
  useTodosLosClientesPedidos,
  useToggleTelefonoWhatsapp,
  useVincularTelefonoWhatsapp,
  useWhatsappFilas,
  useWhatsappMensajes,
  useWhatsappTarde,
  useWhatsappTelefonos,
  type WhatsappFila,
  type WhatsappMensaje,
  type WhatsappTelefono,
} from '../lib/queries'
import { parsearPedido } from '../lib/parser'
import { prepararFoto } from '../lib/imagen'
import type { ClientePedido } from '../lib/types'

const HEADER = ['CLIENTE', 'HORARIO', 'FACTURA', 'PEDIDO', 'FALTAS', 'REPARTO']

export function WhatsappAuto() {
  const [fecha, setFecha] = useState(() => format(getBusinessDate(), 'yyyy-MM-dd'))
  const { data: filas = [], isLoading: loadingFilas, error: errorFilas } = useWhatsappFilas(fecha)
  const { data: mensajes = [], isLoading: loadingMensajes } = useWhatsappMensajes(fecha)
  const { data: telefonos = [] } = useWhatsappTelefonos()
  const { data: clientes = [] } = useTodosLosClientesPedidos()
  const procesar = useProcesarWhatsappPendientes()
  const crearPedido = useCrearPedido()
  const [pasandoProcesados, setPasandoProcesados] = useState(false)

  const filasOrdenadas = useMemo(
    () => [...filas].sort((a, b) => {
      const ha = a.cliente?.horario ?? ''
      const hb = b.cliente?.horario ?? ''
      if (ha !== hb) return ha.localeCompare(hb)
      return (a.cliente?.nombre ?? '').localeCompare(b.cliente?.nombre ?? '')
    }),
    [filas],
  )

  const sinCliente = useMemo(() => {
    const map = new Map<string, WhatsappMensaje[]>()
    for (const m of mensajes) {
      if (m.cliente_id) continue
      const arr = map.get(m.telefono_norm) ?? []
      arr.push(m)
      map.set(m.telefono_norm, arr)
    }
    return [...map.entries()].map(([telefono, rows]) => ({ telefono, rows }))
  }, [mensajes])

  const stats = useMemo(() => ({
    filas: filas.length,
    listos: filas.filter(f => f.estado === 'listo').length,
    revisar: filas.filter(f => f.estado === 'revisar' || f.estado === 'error').length,
    mensajes: mensajes.length,
    sinCliente: sinCliente.length,
    telefonos: telefonos.filter(t => t.activo).length,
  }), [filas, mensajes.length, sinCliente.length, telefonos])

  const filasPendientesHoy = useMemo(
    () => filasOrdenadas.filter(isFilaListaParaHoy),
    [filasOrdenadas],
  )

  const copyRows = async (includeHeader: boolean) => {
    const tsv = buildTsv(filasOrdenadas, includeHeader)
    if (!tsv.trim()) {
      toast({ title: 'Sin filas para copiar', variant: 'error' })
      return
    }
    await navigator.clipboard.writeText(tsv)
    toast({ title: includeHeader ? 'Tabla copiada' : 'Filas copiadas', variant: 'success' })
  }

  const onProcesar = () => {
    procesar.mutate(fecha, {
      onSuccess: () => toast({ title: 'WhatsApps procesados', variant: 'success' }),
      onError: (err) => toast({ title: 'Error procesando', description: errorMessage(err), variant: 'error' }),
    })
  }

  const onPasarProcesados = async () => {
    if (filasPendientesHoy.length === 0) {
      toast({ title: 'Sin pedidos pendientes', description: 'No hay filas listas para pasar a pedidos.', variant: 'error' })
      return
    }
    setPasandoProcesados(true)
    let ok = 0
    const errores: string[] = []
    for (const row of filasPendientesHoy) {
      try {
        await crearPedidoDesdeWhatsappFila({
          fecha,
          row,
          crearPedido,
        })
        ok += 1
      } catch (err) {
        errores.push(`${row.cliente?.nombre ?? 'Sin cliente'}: ${errorMessage(err)}`)
      }
    }
    setPasandoProcesados(false)

    if (ok > 0) {
      toast({ title: `${ok} pedido${ok === 1 ? '' : 's'} pasado${ok === 1 ? '' : 's'} a Hoy`, variant: 'success' })
    }
    if (errores.length > 0) {
      toast({
        title: `${errores.length} pedido${errores.length === 1 ? '' : 's'} sin pasar`,
        description: errores.slice(0, 2).join(' · '),
        variant: 'error',
      })
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-[var(--mint)]" />
            <h2 className="text-lg font-medium tracking-[-0.01em] text-[var(--ink)]">
              Pedidos por WhatsApp
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
            className="h-8 w-[150px] text-xs"
          />
          <Button size="sm" variant="secondary" onClick={onProcesar} disabled={procesar.isPending}>
            {procesar.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Leer mensajes
          </Button>
          <Button
            size="sm"
            onClick={() => void onPasarProcesados()}
            disabled={pasandoProcesados || filasPendientesHoy.length === 0}
          >
            {pasandoProcesados ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
            Pasar a pedidos
          </Button>
          <Button size="sm" variant="outline" onClick={() => void copyRows(false)} disabled={filasOrdenadas.length === 0}>
            <Clipboard className="h-3.5 w-3.5" />
            Copiar filas
          </Button>
          <Button size="sm" variant="outline" onClick={() => void copyRows(true)} disabled={filasOrdenadas.length === 0}>
            <Clipboard className="h-3.5 w-3.5" />
            Copiar tabla
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-4 gap-2 md:gap-3">
        <StatCard label="Listos" value={stats.listos} tone="mint" />
        <StatCard label="Revisar" value={stats.revisar} tone="amber" />
        <StatCard label="Sin cliente" value={stats.sinCliente} tone="coral" />
        <StatCard label="Mensajes" value={stats.mensajes} tone="sky" />
      </div>

      <LlegaTarde fecha={fecha} filas={filas} mensajes={mensajes} />

      <ManualBox fecha={fecha} clientes={clientes.filter(c => c.activo)} />

      {sinCliente.length > 0 && (
        <SinClientePanel
          fecha={fecha}
          grupos={sinCliente}
          clientes={clientes.filter(c => c.activo)}
          loading={loadingMensajes}
        />
      )}

      <section className="ao-card p-0">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-3 py-2">
          <div className="label-caps">Lo que se ha leído</div>
          <div className="mono text-[10px] uppercase tracking-[0.14em] text-[var(--ink-mute)]">
            {stats.listos}/{stats.filas} listos
          </div>
        </div>

        {loadingFilas ? (
          <div className="flex items-center gap-2 p-4 text-sm text-[var(--ink-mute)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
          </div>
        ) : errorFilas ? (
          <div className="p-4 text-sm text-[var(--coral)]">
            {errorMessage(errorFilas)}
          </div>
        ) : filasOrdenadas.length === 0 ? (
          <div className="p-6 text-center text-sm text-[var(--ink-mute)]">
            Todavía no hay nada leído de este día.
          </div>
        ) : (
          <WhatsappTable fecha={fecha} filas={filasOrdenadas} />
        )}
      </section>

      <MensajesPanel mensajes={mensajes} loading={loadingMensajes} />

      <TelefonosPanel clientes={clientes.filter(c => c.activo)} telefonos={telefonos} />
    </div>
  )
}

/** Mensajes de un cliente que han entrado después de pasar su pedido: sin esto no se verían. */
function LlegaTarde({ fecha, filas, mensajes }: { fecha: string; filas: WhatsappFila[]; mensajes: WhatsappMensaje[] }) {
  const tarde = useWhatsappTarde(fecha)
  const [leyendo, setLeyendo] = useState<string | null>(null)
  const nuevos = filas.flatMap((fila) => {
    const pasados = fila.mensajes_pasados
    if (!fila.pedido_id || !pasados) return []
    const ids = fila.source_message_ids.filter((id) => !pasados.includes(id))
    const texto = mensajes.filter((m) => ids.includes(m.wa_message_id)).sort((a, b) => a.received_at.localeCompare(b.received_at)).map((m) => m.texto?.trim()).filter(Boolean).join('\n')
    return texto ? [{ fila, ids, texto }] : []
  })
  if (!nuevos.length) return null

  async function resolver({ fila, ids, texto }: (typeof nuevos)[number], anadir: boolean) {
    const nombre = fila.cliente?.nombre ?? 'El pedido'
    setLeyendo(fila.id)
    try {
      const lineas = anadir ? (await parsearPedido(texto, fila.cliente?.nombre ?? '')).lineas : []
      if (anadir && !lineas.length) {
        toast({ title: 'No se ha entendido ningún producto', description: 'Cámbialo a mano en «Del día» y pulsa «Ya está visto».', variant: 'error' })
        return
      }
      const r = await tarde.mutateAsync({ fila: fila.id, texto, lineas, mensajes: ids })
      if (anadir) toast({ title: r.nuevo ? `${nombre}: pedido nuevo` : `${nombre}: añadido a su pedido`, description: r.nuevo ? 'El de antes ya estaba confirmado.' : 'Revísalo en «Del día».', variant: 'success' })
    } catch (err) {
      toast({ title: 'No se ha podido añadir', description: errorMessage(err), variant: 'error' })
    } finally {
      setLeyendo(null)
    }
  }

  return (
    <section className="ao-card border-[var(--amber)] p-0" aria-label="Mensajes que han llegado tarde">
      <h3 className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2 text-sm font-semibold text-[var(--amber)]">
        <AlertTriangle className="h-4 w-4" /> Ha llegado algo más de un pedido ya pasado
      </h3>
      <ul className="divide-y divide-[var(--line)]">
        {nuevos.map((n) => (
          <li key={n.fila.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
            <div className="min-w-0 flex-1 basis-60">
              <b className="text-sm text-[var(--ink)]">{n.fila.cliente?.nombre}</b>
              <p className="whitespace-pre-line text-sm text-[var(--ink-dim)]">{n.texto}</p>
            </div>
            <Button size="sm" disabled={leyendo !== null} onClick={() => void resolver(n, true)}>
              {leyendo === n.fila.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Añadir
            </Button>
            <Button size="sm" variant="outline" disabled={leyendo !== null} onClick={() => void resolver(n, false)}>Ya está visto</Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function ManualBox({ fecha, clientes }: { fecha: string; clientes: ClientePedido[] }) {
  const [texto, setTexto] = useState('')
  const [clienteId, setClienteId] = useState('')
  const crearManual = useCrearWhatsappMensajeManual()
  const procesar = useProcesarWhatsappPendientes()
  const leerFoto = useLeerFotoPedido()
  const fotoRef = useRef<HTMLInputElement>(null)

  const split = useMemo(() => splitClienteYPedido(texto), [texto])
  const sugerido = useMemo(
    () => matchCliente(split.cliente, clientes),
    [clientes, split.cliente],
  )
  const effectiveClienteId = clienteId || sugerido?.id || ''

  const onEnviar = async () => {
    const cliente = clientes.find(c => c.id === effectiveClienteId)
    if (!cliente) {
      toast({ title: 'Elige cliente', description: 'Pon "CLIENTE: pedido" o selecciona el cliente.', variant: 'error' })
      return
    }
    const pedidoTexto = (split.pedido || texto).trim()
    if (!pedidoTexto) {
      toast({ title: 'Pedido vacío', variant: 'error' })
      return
    }
    try {
      await crearManual.mutateAsync({ fecha, cliente_id: cliente.id, texto: pedidoTexto })
      await procesar.mutateAsync(fecha)
      setTexto('')
      setClienteId('')
      toast({ title: `${cliente.nombre} leído: revísalo abajo`, variant: 'success' })
    } catch (err) {
      toast({ title: 'No se pudo procesar', description: errorMessage(err), variant: 'error' })
    }
  }

  const onFoto = async (file: File | undefined) => {
    if (!file) return
    try {
      const foto = await prepararFoto(file)
      const cliente = clientes.find(c => c.id === effectiveClienteId)
      const r = await leerFoto.mutateAsync({ foto, cliente_nombre: cliente?.nombre })
      if (r.ilegible) {
        toast({ title: 'Foto ilegible', description: 'Prueba con más luz o más cerca.', variant: 'error' })
        return
      }
      // La foto rellena la caja; se revisa antes de enviar a WA auto.
      setTexto(prev => {
        const actual = prev.trim()
        if (!actual) return cliente ? `${cliente.nombre}: ${r.texto}` : r.texto
        return `${actual} / ${r.texto}`
      })
      toast({ title: 'Foto leída', description: 'Revisa el texto y envía.', variant: 'success' })
    } catch (err) {
      toast({ title: 'No se pudo leer la foto', description: errorMessage(err), variant: 'error' })
    }
  }

  return (
    <section className="ao-card">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Send className="h-4 w-4 text-[var(--mint)]" />
            <h3 className="text-base font-medium text-[var(--ink)]">Pegar un pedido o una foto</h3>
          </div>
          <p className="mt-1 text-xs text-[var(--ink-mute)]">
            Se lee solo; lo revisas aquí debajo y lo pasas a pedidos.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 md:w-auto md:flex-nowrap">
          <select
            value={effectiveClienteId}
            onChange={(e) => setClienteId(e.currentTarget.value)}
            className="h-8 min-w-0 flex-1 basis-full md:min-w-[220px] md:basis-auto rounded-[var(--radius)] border border-[var(--line)] bg-[rgba(255,255,255,.02)] px-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--mint)]"
          >
            <option value="">{sugerido ? sugerido.nombre : 'Cliente...'}</option>
            {clientes.map(c => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
          </select>
          <input
            ref={fotoRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              void onFoto(file)
            }}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => fotoRef.current?.click()}
            disabled={leerFoto.isPending}
            title="Foto de una lista, nota o captura de WhatsApp"
          >
            {leerFoto.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
            {leerFoto.isPending ? 'Leyendo…' : 'Foto'}
          </Button>
          <Button
            size="sm"
            onClick={() => void onEnviar()}
            disabled={!texto.trim() || crearManual.isPending || procesar.isPending}
          >
            {(crearManual.isPending || procesar.isPending) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
            Leer pedido
          </Button>
        </div>
      </div>
      <textarea
        value={texto}
        onChange={(e) => setTexto(e.currentTarget.value)}
        placeholder="AZURA BEACH: 1 kg tom pera / 1 perejil / 1 ajo pelado"
        rows={3}
        className="min-h-[96px] w-full resize-y rounded-[var(--radius)] border border-[var(--line)] bg-[rgba(255,255,255,.018)] px-3 py-2 text-sm leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-mute)] focus:border-[var(--mint)] focus:shadow-[0_0_0_4px_var(--mint-glow)]"
      />
      {sugerido && !clienteId ? (
        <div className="mt-2 text-xs text-[var(--ink-mute)]">
          Cliente detectado: <span className="font-semibold uppercase text-[var(--mint)]">{sugerido.nombre}</span>
        </div>
      ) : null}
    </section>
  )
}

function StatCard({ label, value, tone }: { label: string; value: number; tone: 'mint' | 'amber' | 'coral' | 'sky' }) {
  const toneClass = {
    mint: 'text-[var(--mint)]',
    amber: 'text-[var(--amber)]',
    coral: 'text-[var(--coral)]',
    sky: 'text-[var(--sky)]',
  }[tone]
  return (
    <div className="rounded-[var(--radius)] border border-[var(--line)] bg-[rgba(255,255,255,.018)] px-2 py-2 md:px-3">
      <div className="truncate text-xs text-[var(--ink-dim)]">{label}</div>
      <div className={cn('mono mt-1 text-xl font-semibold tabular-nums', toneClass)}>{value}</div>
    </div>
  )
}

function WhatsappTable({ fecha, filas }: { fecha: string; filas: WhatsappFila[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[1300px] w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-[var(--line)] bg-[rgba(255,255,255,.035)] text-left">
            {HEADER.map(h => (
              <th key={h} className="px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--ink)]">
                {h}
              </th>
            ))}
            <th className="w-[110px] px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--ink)]">
              Estado
            </th>
            <th className="w-[120px] px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--ink)]">
              Hoy
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--line)]">
          {filas.map(row => (
            <WhatsappRow key={row.id} fecha={fecha} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function WhatsappRow({ fecha, row }: { fecha: string; row: WhatsappFila }) {
  const actualizar = useActualizarWhatsappFila()
  const crearPedido = useCrearPedido()
  const cliente = row.cliente
  const estadoTone = row.estado === 'listo'
    ? 'border-[var(--mint-glow)] text-[var(--mint)]'
    : row.estado === 'error'
      ? 'border-[oklch(70%_.18_25_/_0.35)] text-[var(--coral)]'
      : 'border-[oklch(80%_.16_85_/_0.35)] text-[var(--amber)]'

  const commit = (patch: Parameters<typeof actualizar.mutate>[0]['patch']) => {
    actualizar.mutate(
      { id: row.id, fecha, patch },
      { onError: (err) => toast({ title: 'No se pudo guardar', description: errorMessage(err), variant: 'error' }) },
    )
  }

  const pasarAHoy = async () => {
    try {
      await crearPedidoDesdeWhatsappFila({
        fecha,
        row,
        crearPedido,
      })
      toast({ title: `${row.cliente?.nombre ?? 'Pedido'} ya está en Hoy`, variant: 'success' })
    } catch (err) {
      toast({ title: 'No se pudo pasar a Hoy', description: errorMessage(err), variant: 'error' })
    }
  }

  return (
    <tr className={cn(row.estado !== 'listo' && 'bg-[oklch(30%_.08_65_/_0.12)]')}>
      <td className="w-[190px] px-3 py-2 align-top">
        <div className="font-semibold uppercase text-[var(--ink)]">{cliente?.nombre ?? 'Sin cliente'}</div>
      </td>
      <td className="w-[90px] px-3 py-2 align-top mono text-[13px] text-[var(--ink)] tabular-nums">
        {cliente?.horario ?? ''}
      </td>
      <td className="w-[100px] px-3 py-2 align-top font-semibold text-[var(--ink)]">
        {facturaLabel(cliente?.tipo_factura)}
      </td>
      <td className="min-w-[430px] px-3 py-2 align-top">
        <textarea
          defaultValue={row.pedido}
          readOnly={!!row.pedido_id}
          title={row.pedido_id ? 'Ya está pasado: cámbialo en «Del día»' : undefined}
          onBlur={(e) => {
            const value = e.currentTarget.value.trim()
            if (value !== row.pedido) commit({ pedido: value, estado: row.estado === 'error' ? 'revisar' : row.estado })
          }}
          rows={3}
          className="min-h-[74px] w-full resize-y rounded-[var(--radius)] border border-transparent bg-transparent px-2 py-1 font-semibold leading-snug text-[var(--ink)] outline-none focus:border-[var(--mint)] focus:bg-[rgba(255,255,255,.025)]"
        />
      </td>
      <td className="min-w-[300px] px-3 py-2 align-top">
        <textarea
          defaultValue={row.faltas ?? ''}
          readOnly={!!row.pedido_id}
          title={row.pedido_id ? 'Ya está pasado: cámbialo en «Del día»' : undefined}
          onBlur={(e) => {
            const value = e.currentTarget.value.trim() || null
            if (value !== (row.faltas ?? null)) commit({ faltas: value })
          }}
          rows={3}
          className="min-h-[74px] w-full resize-y rounded-[var(--radius)] border border-transparent bg-transparent px-2 py-1 leading-snug text-[var(--ink-dim)] outline-none focus:border-[var(--mint)] focus:bg-[rgba(255,255,255,.025)]"
        />
        {row.error ? <div className="mt-1 text-xs text-[var(--coral)]">{row.error}</div> : null}
      </td>
      <td className="w-[110px] px-3 py-2 align-top font-semibold text-[var(--ink)]">
        {cliente?.repartidor ?? ''}
      </td>
      <td className="w-[110px] px-3 py-2 align-top">
        <select
          value={row.estado}
          onChange={(e) => commit({ estado: e.currentTarget.value as WhatsappFila['estado'] })}
          className={cn(
            'h-8 rounded-[var(--radius)] border bg-[rgba(255,255,255,.02)] px-2 text-xs font-semibold outline-none',
            estadoTone,
          )}
        >
          <option value="listo">LISTO</option>
          <option value="revisar">REVISAR</option>
          <option value="pendiente">PEND.</option>
          <option value="error">ERROR</option>
        </select>
        {row.confianza != null ? (
          <div className="mono mt-1 text-[10px] text-[var(--ink-mute)] tabular-nums">
            {Math.round(row.confianza * 100)}%
          </div>
        ) : null}
      </td>
      <td className="w-[120px] px-3 py-2 align-top">
        <Button
          size="sm"
          variant={row.pedido_id ? 'outline' : 'secondary'}
          onClick={() => void pasarAHoy()}
          disabled={!!row.pedido_id || crearPedido.isPending || actualizar.isPending || !row.pedido.trim()}
          className="h-8 w-full text-xs"
        >
          {row.pedido_id ? <CheckCircle2 className="h-3.5 w-3.5" /> : (crearPedido.isPending || actualizar.isPending) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
          {row.pedido_id ? 'En Hoy' : 'Pasar'}
        </Button>
      </td>
    </tr>
  )
}

function isFilaListaParaHoy(row: WhatsappFila) {
  return row.estado === 'listo' && !row.pedido_id && !!row.cliente && !!row.pedido.trim()
}

async function crearPedidoDesdeWhatsappFila({
  fecha,
  row,
  crearPedido,
}: {
  fecha: string
  row: WhatsappFila
  crearPedido: ReturnType<typeof useCrearPedido>
}) {
  const cliente = row.cliente
  if (!cliente) throw new Error('Sin cliente')
  if (!row.pedido.trim()) throw new Error('Pedido vacío')

  const parsed = await parsearPedido(row.pedido, cliente.nombre)
  const result = await crearPedido.mutateAsync({
    cliente_id: cliente.id,
    fecha,
    texto_original: row.pedido,
    notas_admin: parsed.notasAdmin,
    faltas: row.faltas,
    lineas: parsed.lineas,
    fila: row.id,
    mensajes: row.source_message_ids,
  })
  return result
}

// Alta PROACTIVA de teléfonos. SinClientePanel solo permite vincular un número
// que ya te ha escrito; para arrancar el canal hace falta lo contrario:
// registrar el móvil del cliente ANTES de enviarle nada.
function TelefonosPanel({ clientes, telefonos }: {
  clientes: ClientePedido[]
  telefonos: WhatsappTelefono[]
}) {
  const [soloSinTelefono, setSoloSinTelefono] = useState(true)
  const [draft, setDraft] = useState<Record<string, { tel: string; etiqueta: string }>>({})
  const guardar = useGuardarTelefonoWhatsapp()
  const toggle = useToggleTelefonoWhatsapp()

  const porCliente = useMemo(() => {
    const map = new Map<string, WhatsappTelefono[]>()
    for (const t of telefonos) {
      const list = map.get(t.cliente_id) ?? []
      list.push(t)
      map.set(t.cliente_id, list)
    }
    return map
  }, [telefonos])

  const filas = useMemo(() => {
    const rows = clientes.map(c => ({ cliente: c, tels: porCliente.get(c.id) ?? [] }))
    const visibles = soloSinTelefono
      ? rows.filter(r => r.tels.filter(t => t.activo).length === 0)
      : rows
    // Los que no tienen teléfono primero: son los que exigen acción.
    return visibles.sort((a, b) => {
      const av = a.tels.filter(t => t.activo).length === 0 ? 0 : 1
      const bv = b.tels.filter(t => t.activo).length === 0 ? 0 : 1
      return av - bv || a.cliente.nombre.localeCompare(b.cliente.nombre)
    })
  }, [clientes, porCliente, soloSinTelefono])

  const sinTelefono = clientes.filter(c => (porCliente.get(c.id) ?? []).filter(t => t.activo).length === 0).length

  const onGuardar = (clienteId: string) => {
    const d = draft[clienteId]
    if (!d?.tel?.trim()) {
      toast({ title: 'Escribe un móvil', variant: 'error' })
      return
    }
    guardar.mutate(
      { cliente_id: clienteId, telefono: d.tel, etiqueta: d.etiqueta || null },
      {
        onSuccess: () => {
          setDraft(s => ({ ...s, [clienteId]: { tel: '', etiqueta: '' } }))
          toast({ title: 'Telefono guardado', variant: 'success' })
        },
        onError: (err) => toast({ title: 'No se pudo guardar', description: errorMessage(err), variant: 'error' }),
      },
    )
  }

  return (
    <section className="ao-card p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-3 py-2">
        <div className="flex items-center gap-2">
          <Phone className="h-4 w-4 text-[var(--mint)]" />
          <div className="label-caps">Teléfonos de los clientes</div>
          <span className="mono text-[10px] uppercase tracking-[0.12em] text-[var(--ink-mute)]">
            <span className="tabular-nums">{telefonos.filter(t => t.activo).length}</span> activos ·{' '}
            <span className="tabular-nums">{sinTelefono}</span> clientes sin móvil
          </span>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setSoloSinTelefono(v => !v)}>
          {soloSinTelefono ? 'Ver todos' : 'Solo sin móvil'}
        </Button>
      </div>

      {filas.length === 0 ? (
        <div className="px-3 py-6 text-center text-sm text-[var(--ink-mute)]">
          Todos los clientes activos tienen móvil registrado.
        </div>
      ) : (
        <div className="divide-y divide-[var(--line)]">
          {filas.map(({ cliente, tels }) => {
            const activos = tels.filter(t => t.activo)
            const d = draft[cliente.id] ?? { tel: '', etiqueta: '' }
            return (
              <div key={cliente.id} className="grid gap-2 px-3 py-2 md:grid-cols-[200px_1fr_auto] md:items-start">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[var(--ink)]">{cliente.nombre}</div>
                  {activos.length === 0 ? (
                    <div className="flex items-center gap-1 text-xs text-[var(--amber)]">
                      <AlertTriangle className="h-3 w-3" /> sin móvil
                    </div>
                  ) : (
                    <div className="text-xs text-[var(--ink-mute)]">
                      <span className="tabular-nums">{activos.length}</span> registrado{activos.length === 1 ? '' : 's'}
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  {tels.map(t => (
                    <div key={t.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className={cn(
                        'tabular-nums',
                        t.activo ? 'text-[var(--ink)]' : 'text-[var(--ink-mute)] line-through',
                      )}>
                        +{t.telefono_norm}
                      </span>
                      {t.etiqueta ? (
                        <span className="rounded-[var(--radius)] border border-[var(--line)] px-1.5 text-[10px] uppercase tracking-[0.08em] text-[var(--ink-mute)]">
                          {t.etiqueta}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => toggle.mutate({ id: t.id, activo: !t.activo })}
                        disabled={toggle.isPending}
                        className="text-[11px] uppercase tracking-[0.08em] text-[var(--ink-mute)] underline-offset-2 hover:text-[var(--ink)] hover:underline"
                      >
                        {t.activo ? 'desactivar' : 'reactivar'}
                      </button>
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={d.tel}
                      onChange={(e) => setDraft(s => ({ ...s, [cliente.id]: { ...d, tel: e.currentTarget.value } }))}
                      placeholder="648 93 68 71"
                      inputMode="tel"
                      className="h-8 w-[150px] text-xs tabular-nums"
                    />
                    <Input
                      value={d.etiqueta}
                      onChange={(e) => setDraft(s => ({ ...s, [cliente.id]: { ...d, etiqueta: e.currentTarget.value } }))}
                      placeholder="encargado / cocina"
                      className="h-8 w-[160px] text-xs"
                    />
                  </div>
                </div>

                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onGuardar(cliente.id)}
                  disabled={guardar.isPending || !d.tel.trim()}
                >
                  <Save className="h-3.5 w-3.5" />
                  Guardar
                </Button>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

function SinClientePanel({
  fecha,
  grupos,
  clientes,
  loading,
}: {
  fecha: string
  grupos: Array<{ telefono: string; rows: WhatsappMensaje[] }>
  clientes: ClientePedido[]
  loading: boolean
}) {
  const [selected, setSelected] = useState<Record<string, string>>({})
  const vincular = useVincularTelefonoWhatsapp()
  const procesar = useProcesarWhatsappPendientes()

  const onVincular = (telefono: string) => {
    const clienteId = selected[telefono]
    if (!clienteId) {
      toast({ title: 'Elige cliente', variant: 'error' })
      return
    }
    vincular.mutate(
      { fecha, telefono, cliente_id: clienteId },
      {
        onSuccess: () => {
          procesar.mutate(fecha)
          toast({ title: 'Telefono vinculado', variant: 'success' })
        },
        onError: (err) => toast({ title: 'Error vinculando', description: errorMessage(err), variant: 'error' }),
      },
    )
  }

  return (
    <section className="ao-card p-0">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-3 py-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-[var(--amber)]" />
          <div className="label-caps">Teléfonos sin cliente</div>
        </div>
        {loading ? <Loader2 className="h-4 w-4 animate-spin text-[var(--ink-mute)]" /> : null}
      </div>
      <div className="divide-y divide-[var(--line)]">
        {grupos.map(({ telefono, rows }) => {
          const first = rows[0]
          return (
            <div key={telefono} className="grid gap-2 px-3 py-2 md:grid-cols-[180px_1fr_280px_auto] md:items-center">
              <div className="min-w-0">
                <div className="flex items-center gap-1 font-semibold text-[var(--ink)]">
                  <Phone className="h-3.5 w-3.5 text-[var(--ink-mute)]" />
                  {telefono}
                </div>
                <div className="truncate text-xs text-[var(--ink-mute)]">{first?.perfil_nombre ?? 'Sin nombre'}</div>
              </div>
              <div className="truncate text-sm text-[var(--ink-dim)]">{first?.texto ?? first?.message_type ?? ''}</div>
              <select
                value={selected[telefono] ?? ''}
                onChange={(e) => setSelected(s => ({ ...s, [telefono]: e.currentTarget.value }))}
                className="h-8 rounded-[var(--radius)] border border-[var(--line)] bg-[rgba(255,255,255,.02)] px-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--mint)]"
              >
                <option value="">Cliente...</option>
                {clientes.map(c => (
                  <option key={c.id} value={c.id}>{c.nombre}</option>
                ))}
              </select>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onVincular(telefono)}
                disabled={vincular.isPending}
              >
                <Save className="h-3.5 w-3.5" />
                Vincular
              </Button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function MensajesPanel({ mensajes, loading }: { mensajes: WhatsappMensaje[]; loading: boolean }) {
  return (
    <section className="ao-card p-0">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-2">
        <div className="label-caps">Entrada WhatsApp</div>
        {loading ? <Loader2 className="h-4 w-4 animate-spin text-[var(--ink-mute)]" /> : null}
      </div>
      {mensajes.length === 0 ? (
        <div className="p-4 text-sm text-[var(--ink-mute)]">Sin mensajes.</div>
      ) : (
        <div className="max-h-72 divide-y divide-[var(--line)] overflow-y-auto">
          {mensajes.slice(0, 80).map(m => (
            <div key={m.id} className="grid gap-2 px-3 py-2 text-sm md:grid-cols-[150px_180px_1fr_110px]">
              <div className="mono text-[11px] text-[var(--ink-mute)] tabular-nums">
                {format(new Date(m.received_at), 'HH:mm:ss')}
              </div>
              <div className="truncate font-semibold uppercase text-[var(--ink)]">
                {m.cliente?.nombre ?? m.perfil_nombre ?? m.telefono_norm}
              </div>
              <div className="truncate text-[var(--ink-dim)]">{m.texto ?? m.message_type}</div>
              <MensajeEstado estado={m.estado} />
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function MensajeEstado({ estado }: { estado: WhatsappMensaje['estado'] }) {
  const listo = estado === 'procesado' || estado === 'pedido_flow'
  const warn = estado === 'sin_cliente' || estado === 'sin_texto' || estado === 'ambiguo'
  return (
    <span className={cn(
      'inline-flex h-6 items-center justify-center gap-1 rounded-[var(--radius)] border px-2 text-[10px] font-semibold uppercase tracking-[0.08em]',
      listo && 'border-[var(--mint-glow)] text-[var(--mint)]',
      warn && 'border-[oklch(80%_.16_85_/_0.35)] text-[var(--amber)]',
      estado === 'error' && 'border-[oklch(70%_.18_25_/_0.35)] text-[var(--coral)]',
      estado === 'recibido' && 'border-[var(--line)] text-[var(--ink-mute)]',
    )}>
      {listo ? <CheckCircle2 className="h-3 w-3" /> : null}
      {estado.replace('_', ' ')}
    </span>
  )
}

function buildTsv(filas: WhatsappFila[], includeHeader: boolean) {
  const rows = filas.map(row => {
    const cliente = row.cliente
    const faltas = [
      row.faltas ?? '',
      row.estado === 'revisar' ? 'REVISAR' : '',
      row.estado === 'error' ? `ERROR: ${row.error ?? 'IA'}` : '',
    ].filter(Boolean).join(' / ')
    return [
      cliente?.nombre ?? '',
      cliente?.horario ?? '',
      facturaLabel(cliente?.tipo_factura),
      row.pedido,
      faltas,
      cliente?.repartidor ?? '',
    ].map(safeCell).join('\t')
  })
  return (includeHeader ? [HEADER.join('\t'), ...rows] : rows).join('\n')
}

function facturaLabel(tipo?: ClientePedido['tipo_factura']) {
  if (tipo === 'NINGUNA') return 'NADA'
  return tipo ?? ''
}

function safeCell(value: string) {
  return value.replace(/\t/g, ' ').replace(/\r?\n/g, ' ').trim()
}

function splitClienteYPedido(texto: string): { cliente: string; pedido: string } {
  const trimmed = texto.trim()
  const idx = trimmed.indexOf(':')
  if (idx > 0) {
    return {
      cliente: trimmed.slice(0, idx).trim(),
      pedido: trimmed.slice(idx + 1).trim(),
    }
  }
  const lines = trimmed.split('\n').map(l => l.trim()).filter(Boolean)
  if (lines.length <= 1) return { cliente: '', pedido: trimmed }
  return { cliente: lines[0], pedido: lines.slice(1).join('\n') }
}

function matchCliente(raw: string, clientes: ClientePedido[]): ClientePedido | null {
  const q = normalizarTexto(raw)
  if (q.length < 2) return null
  let best: { cliente: ClientePedido; score: number } | null = null
  for (const cliente of clientes) {
    const n = normalizarTexto(cliente.nombre_normalizado || cliente.nombre)
    const score = n === q
      ? 100
      : n.startsWith(q)
        ? 80 - Math.max(0, n.length - q.length)
        : n.includes(q)
          ? 50 - Math.max(0, n.length - q.length)
          : 0
    if (score > 0 && (!best || score > best.score)) best = { cliente, score }
  }
  return best?.cliente ?? null
}

function normalizarTexto(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
}
