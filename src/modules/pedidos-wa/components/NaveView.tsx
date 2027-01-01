import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, ChevronDown, Loader2, Lock, Pencil, Plus, Printer, Scale, Trash2, TriangleAlert, X } from 'lucide-react'
import { MOTIVOS_SIN_FACTURA, useMarcarSinFactura, type MotivoSinFactura } from '@/modules/facturacion/lib/documentos-queries'
import { AnadirVenta, Buscador } from './AnadirVenta'
import { EliminarPedido } from './EliminarPedido'
import { InventarioNave } from './InventarioNave'
import { PasarPedido, SelectorRepartidor } from './SelectorRepartidor'
import { TareasNave } from './TareasNave'
import { useAuth } from '@/shared/auth/useAuth'
import { encolar, quitar as quitarPendiente } from '@/shared/lib/cola'
import { esDeRed } from '@/shared/lib/cola-calc'
import { confirm } from '@/shared/lib/confirm'
import { errorMessage } from '@/shared/lib/errors'
import { euros } from '@/shared/lib/format'
import { toast } from '@/shared/lib/toast'
import { pesoRaro } from '../lib/pesoRaro'
import { UNIDAD_LABEL } from '../lib/types'
import { cambiarSigno, leerCantidad, leerServido, medidaLinea, teclear } from '../lib/servido'
import { useImprimir } from '../lib/exportacion/useImprimir'
import {
  documentosDelPedido,
  hoyMadrid,
  PAPEL,
  precioAlMomento,
  revisarPrecios,
  useCambiarLinea,
  useCambiarPapel,
  useCatalogoNave,
  useEmisionPropiaActiva,
  useGuardarAviso,
  useGuardarNave,
  useNave,
  usePonerPrecio,
  type LineaServida,
  type NaveLinea,
  type NavePedido,
} from '../lib/nave'
import { diaPesar, sumarDias } from '../lib/hojaRuta'

/** Vacío cuando se pide por piezas o cajas y se cobra por kilo: obliga a pesar. */
const inicial = (l: NaveLinea) => String(l.servido ?? l.sugerida ?? '').replace('.', ',')
function leerPesos(clave: string, veces: number): Record<string, string> {
  try {
    const g = JSON.parse(localStorage.getItem(clave) ?? 'null') as { veces: number; valores: Record<string, string> } | null
    return g?.veces === veces ? g.valores : {}
  } catch { return {} }
}
function guardarPesos(clave: string, veces: number, valores: Record<string, string> | null) {
  try {
    if (valores) localStorage.setItem(clave, JSON.stringify({ veces, valores }))
    else localStorage.removeItem(clave)
  } catch { /* sin almacenamiento, se sigue igual */ }
}
const fmtCant = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 3 })
const medida = (l: NaveLinea) => medidaLinea(l)
const fmtPrecio = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v).replace('.', ','))

/**
 * Pedidos del día para el equipo: hoja de ruta completa con los propios en color.
 * Se abre un pedido, se corrige el peso, se confirma (número) y se imprime.
 */
export function NaveView() {
  const { profile } = useAuth()
  const esAdmin = profile?.role === 'admin_full' || profile?.role === 'admin_op'
  // Desde la hoja de ruta se llega con el pedido ya elegido.
  const [params] = useSearchParams()
  const pedidoInicial = params.get('pedido')
  const [fecha, setFecha] = useState(() => (/^\d{4}-\d{2}-\d{2}$/.test(params.get('dia') ?? '') ? params.get('dia')! : sumarDias(hoyMadrid(), diaPesar(new Date()))))
  const [pestana, setPestana] = useState<'hacer' | 'hechos'>(params.get('hecho') ? 'hechos' : 'hacer')
  const [abierto, setAbierto] = useState<string | null>(pedidoInicial)
  const [ultimo, setUltimo] = useState<string | null>(null)
  const [plegados, setPlegados] = useState<Record<string, boolean>>({})
  const query = useNave(fecha)
  const pedidos = useMemo(() => query.data ?? [], [query.data])
  // Al corregir en Hechos, el pedido no salta de pestaña aunque le falte algo por pesar.
  const terminados = pedidos.filter((p) => completo(p) || (p.cerrado && !esAdmin) || (pestana === 'hechos' && p.id === abierto))
  const recien = pestana === 'hacer' ? terminados.find((p) => p.id === ultimo) : undefined
  const pendientes = pedidos.filter((p) => !terminados.includes(p))
  const porHacer = pendientes.filter((p) => !p.aparte)
  const hayMios = pedidos.some((p) => p.mio)
  const personas = [...new Set([...pendientes].sort((a, b) => Number(b.mio) - Number(a.mio)).map(quien))]
  const [nueva, setNueva] = useState(params.get('nueva') === '1')
  const propia = useEmisionPropiaActiva().data === true
  // El equipo solo toca hoy y mañana.
  const puedeAnadir = propia && (esAdmin || fecha >= hoyMadrid())

  const fila = (p: NavePedido) => (
    <PedidoNave key={p.id} pedido={p} fecha={fecha} abierto={abierto === p.id} esAdmin={esAdmin}
      onToggle={() => setAbierto(abierto === p.id ? null : p.id)} onConfirmado={() => setUltimo(p.id)} />
  )
  const ver = (t: 'hacer' | 'hechos') => { setPestana(t); setAbierto(null); setUltimo(null) }
  /** Al salir de «Nueva factura», deja abierto y a la vista el pedido. */
  const irA = (id: string) => {
    setNueva(false)
    ver(terminados.some((p) => p.id === id) ? 'hechos' : 'hacer')
    setAbierto(id)
    setTimeout(() => document.getElementById(`pedido-${id}`)?.scrollIntoView({ block: 'start' }), 100)
  }

  return (
    <div className="space-y-3 p-3 md:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Scale className="h-4 w-4 text-[var(--mint)]" />
        <h2 className="text-sm font-semibold text-[var(--ink)]">Pedidos</h2>
        <input
          type="date"
          value={fecha}
          onChange={(e) => { setFecha(e.target.value); ver('hacer'); setNueva(false) }}
          className="h-9 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]"
        />
        {puedeAnadir && !nueva && (
          <button type="button" onClick={() => setNueva(true)} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-md border border-[var(--mint)] px-4 text-sm font-bold text-[var(--mint)] md:ml-auto md:w-auto">
            <Plus className="h-4 w-4" /> Nueva factura o albarán
          </button>
        )}
      </div>

      {nueva && puedeAnadir && <AnadirVenta fecha={fecha} esAdmin={esAdmin} pedidos={pedidos} onCancelar={() => setNueva(false)} onHecho={irA} onAbrir={irA} />}

      <div role="tablist" aria-label="Pedidos" className="grid grid-cols-2 gap-1 rounded-md border border-[var(--line)] p-1">
        {([['hacer', 'Por hacer', porHacer.length], ['hechos', 'Hechos', terminados.length]] as const).map(([t, texto, n]) => (
          <button key={t} type="button" role="tab" aria-selected={pestana === t} onClick={() => ver(t)}
            className={`h-10 rounded text-sm font-semibold tabular-nums ${pestana === t ? 'bg-[var(--mint)]/15 text-[var(--mint)]' : 'text-[var(--ink-dim)]'}`}>
            {texto} ({n})
          </button>
        ))}
      </div>

      {recien && (
        <div role="status" className="flex items-center gap-3 rounded-md border border-[var(--mint)] px-3 py-2">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--mint)]" />
          <span className="min-w-0 flex-1 text-sm text-[var(--ink)]">
            <b className="block truncate">{recien.cliente}</b>
            <span className="text-xs tabular-nums text-[var(--ink-mute)]">{recien.pendiente ? 'Guardado en el móvil' : recien.documento ?? 'Guardado, sin número'}</span>
          </span>
          {recien.pendiente ? <SinEnviar /> : <BotonImprimir key={`${recien.id}${recien.veces}`} ids={[recien.id]} />}
        </div>
      )}

      {query.isLoading ? (
        <div className="flex items-center gap-2 text-xs text-[var(--ink-mute)]"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando pedidos…</div>
      ) : query.error ? (
        <div className="text-xs text-[var(--amber)]">{errorMessage(query.error)}</div>
      ) : pedidos.length === 0 ? (
        <div className="text-xs text-[var(--ink-mute)]">No hay pedidos para este día de reparto.</div>
      ) : (
        <div className="space-y-1.5">
          {pestana === 'hacer' && !porHacer.length && <p className="py-3 text-sm text-[var(--ink-dim)]">Todo preparado.</p>}
          {pestana === 'hacer' && personas.map((nombre) => {
            const suyos = pendientes.filter((p) => quien(p) === nombre)
            const mios = suyos.some((p) => p.mio)
            const conAbierto = suyos.some((p) => p.id === abierto)
            // Lo propio se ve entero; lo de los demás, en una línea que se despliega.
            const desplegado = conAbierto || (plegados[nombre] ?? (mios || esAdmin || !hayMios))
            return (
              <Bloque key={nombre} titulo={mios && !esAdmin ? 'Tuyos' : nombre} resumen={suyos.some((p) => !p.aparte) ? `${suyos.filter((p) => !p.aparte).length} por preparar` : 'Nada por preparar'} propio={mios} abierto={desplegado}
                onToggle={() => { setPlegados((x) => ({ ...x, [nombre]: !desplegado })); if (conAbierto) setAbierto(null) }}>
                {suyos.map((p, i) => (
                  <Fragment key={p.id}>
                    {p.salida === 'SEGUNDA' && suyos[i - 1]?.salida !== 'SEGUNDA' && <p className="px-3 pt-2 pb-1 text-[11px] text-[var(--ink-mute)]">2.ª salida</p>}
                    {fila(p)}
                  </Fragment>
                ))}
              </Bloque>
            )
          })}
          {pestana === 'hechos' && (terminados.length ? (
            <>
              <section className="ao-panel [&>div:first-child]:border-t-0" style={{ overflow: 'clip' }}>{terminados.map(fila)}</section>
              <div className="flex justify-end">
                <BotonImprimir key={terminados.map((p) => `${p.id}${p.veces}`).join()} ids={terminados.filter((p) => completo(p) && !p.pendiente).map((p) => p.id)} texto="Imprimir todos" />
              </div>
            </>
          ) : <p className="py-3 text-sm text-[var(--ink-dim)]">Aún no hay ninguno confirmado.</p>)}
        </div>
      )}
      {(esAdmin || fecha === hoyMadrid()) && <InventarioNave key={fecha} fecha={fecha} abrir={params.get('inventario') === '1'} />}
      <TareasNave fecha={fecha} esAdmin={esAdmin} />
    </div>
  )
}

/** Confirmado y sin nada nuevo que pesar ni precio que poner. */
const completo = (p: NavePedido) => !!p.guardado_at && p.lineas.every((l) => l.servido !== null && !l.sin_precio)
const quien = (p: NavePedido) => p.repartidor ?? 'Sin asignar'

/** Una línea por persona; dentro, sus pedidos. */
function Bloque({ titulo, resumen, propio = false, abierto, onToggle, children }: {
  titulo: string; resumen: string; propio?: boolean; abierto: boolean; onToggle: () => void; children: ReactNode
}) {
  return (
    // En línea: ao-panel gana a las clases. «clip» y no «hidden» para que «Confirmar» se quede a la vista.
    <section className="ao-panel" style={{ overflow: 'clip', ...(propio ? { borderLeft: '4px solid var(--mint)', background: 'color-mix(in srgb, var(--mint) 10%, var(--surface))' } : {}) }}>
      <button type="button" aria-expanded={abierto} onClick={onToggle} className="flex min-h-11 w-full items-center gap-2 px-3 text-left">
        <span className={`text-sm font-semibold ${propio ? 'text-[var(--mint)]' : 'text-[var(--ink-dim)]'}`}>{titulo}</span>
        <span className="ml-auto text-xs tabular-nums text-[var(--ink-mute)]">{resumen}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--ink-mute)] transition-transform ${abierto ? '' : '-rotate-90'}`} />
      </button>
      {abierto && children}
    </section>
  )
}

function AvisoPedido({ pedido, fecha }: { pedido: NavePedido; fecha: string }) {
  const guardar = useGuardarAviso(fecha)
  return (
    <input
      defaultValue={pedido.notas ?? ''}
      placeholder="Aviso para el equipo"
      aria-label={`Aviso para ${pedido.cliente}`}
      onBlur={(e) => {
        if (e.target.value.trim() !== (pedido.notas ?? '')) guardar.mutate(
          { pedidoId: pedido.id, aviso: e.target.value },
          { onError: (err) => toast({ variant: 'error', title: 'No se guardó el aviso', description: errorMessage(err) }) },
        )
      }}
      className="h-9 min-w-48 flex-1 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]"
    />
  )
}

function PedidoNave({
  pedido, fecha, abierto, onToggle, onConfirmado, esAdmin,
}: {
  pedido: NavePedido
  fecha: string
  abierto: boolean
  onToggle: () => void
  onConfirmado: () => void
  esAdmin: boolean
}) {
  const [corrigiendo, setCorrigiendo] = useState(false)
  const completado = completo(pedido)
  const bloqueado = !!pedido.cerrado && !esAdmin
  return (
    <div id={`pedido-${pedido.id}`} className={`scroll-mt-3 border-t border-[var(--line)] ${abierto ? 'bg-[var(--surface)]' : ''}`}>
      <button type="button" aria-expanded={abierto} onClick={onToggle} className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left">
        <span className="w-10 shrink-0 text-xs tabular-nums text-[var(--ink-mute)]">{pedido.horario}</span>
        <span className={`min-w-0 flex-1 text-sm text-[var(--ink)] ${abierto ? 'font-semibold' : 'truncate'}`}>{pedido.cliente}</span>
        {!abierto && (pedido.notas || pedido.faltas) && <TriangleAlert className="h-4 w-4 shrink-0 text-[var(--amber)]" aria-label="Tiene un aviso" />}
        {bloqueado && !completado ? (
          <span className="inline-flex items-center gap-1 text-xs text-[var(--ink-mute)]"><Lock className="h-3.5 w-3.5" /> Cerrado</span>
        ) : completado ? (
          <span className="flex flex-col items-end">
            <span className="inline-flex items-center gap-1 text-xs tabular-nums text-[var(--mint)]">
              <CheckCircle2 className="h-4 w-4" /> {pedido.total !== null ? euros(pedido.total) : 'Pesado'}
            </span>
            <span className="text-[10px] tabular-nums text-[var(--ink-mute)]">{pedido.pendiente ? 'Sin enviar' : pedido.documento ?? (pedido.sin_factura ? 'Sin factura' : 'Pesado, sin número')}</span>
          </span>
        ) : pedido.aparte ? (
          <span className="text-xs text-[var(--ink-mute)]">Se hace aparte</span>
        ) : pedido.guardado_at && (
          <span className="text-xs text-[var(--amber)]">{pedido.lineas.some((l) => l.sin_precio) ? 'Falta un precio' : 'Falta confirmar'}</span>
        )}
      </button>
      {abierto && (pedido.notas || pedido.faltas) && (
        <div className="space-y-0.5 px-3 pb-2 text-xs">
          {pedido.notas && <div className="whitespace-pre-line text-[var(--amber)]">{pedido.notas}</div>}
          {pedido.faltas && <div className="text-[var(--ink-dim)]"><b>Hay que comprar:</b> {pedido.faltas}</div>}
        </div>
      )}
      {abierto && !esAdmin && !pedido.cerrado && (
        <div className="flex flex-wrap justify-end gap-2 px-3 pb-2 empty:hidden">
          <PasarPedido pedido={pedido} fecha={fecha} />
          <EliminarPedido pedido={pedido} fecha={fecha} esAdmin={false} />
        </div>
      )}
      {abierto && esAdmin && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] px-3 py-2">
          <SelectorRepartidor pedido={pedido} fecha={fecha} />
          {!pedido.documento && <SelectorDocumento pedido={pedido} fecha={fecha} />}
          <AvisoPedido key={pedido.notas ?? ''} pedido={pedido} fecha={fecha} />
          <EliminarPedido pedido={pedido} fecha={fecha} esAdmin />
        </div>
      )}
      {abierto && (bloqueado || (completado && !corrigiendo)
        ? <PedidoCompletado pedido={pedido} onCorregir={bloqueado ? undefined : () => setCorrigiendo(true)} />
        : <FormularioPeso pedido={pedido} fecha={fecha} esAdmin={esAdmin} onHecho={() => { setCorrigiendo(false); onConfirmado() }} onCancelar={corrigiendo && completado ? () => setCorrigiendo(false) : undefined} />)}
    </div>
  )
}

/** «NADA» de la hoja: se prepara, pero no lleva factura. Solo para lo que no se cobra. */
function SelectorDocumento({ pedido, fecha }: { pedido: NavePedido; fecha: string }) {
  const marcar = useMarcarSinFactura()
  const papel = useCambiarPapel(fecha)
  async function elegir(v: string) {
    if (v !== 'factura' && v !== 'albaran') return cambiar(v as MotivoSinFactura)
    try {
      if (v !== pedido.papel) await papel.mutateAsync({ pedidoId: pedido.id, papel: v })
      if (pedido.sin_factura) await cambiar(null)
    } catch (err) { toast({ variant: 'error', title: 'No se cambió', description: errorMessage(err) }) }
  }
  async function cambiar(motivo: MotivoSinFactura | null) {
    // Ya pesado, quitar el motivo saca la factura o el albarán en ese momento.
    if (!motivo && pedido.guardado_at && !await confirm({ title: `¿Emitir el documento de ${pedido.cliente}?`, description: 'Ya está pesado: sale con su número y no se puede borrar.', confirmLabel: 'Emitir', cancelLabel: 'No' })) return
    marcar.mutate({ pedidoId: pedido.id, motivo }, {
      onSuccess: (r) => { if (r.emision_pendiente) toast({ variant: 'error', title: 'Sin número todavía', description: String(r.emision_pendiente) }) },
      onError: (err) => toast({ variant: 'error', title: 'No se cambió', description: errorMessage(err) }),
    })
  }
  return (
    <select
      value={pedido.sin_factura ?? pedido.papel ?? ''}
      disabled={marcar.isPending || papel.isPending}
      aria-label={`Documento de ${pedido.cliente}`}
      onChange={(e) => void elegir(e.target.value)}
      className="h-9 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]"
    >
      {pedido.papel ? (['factura', 'albaran'] as const).map((x) => <option key={x} value={x}>Saldrá {PAPEL[x].toLowerCase()}</option>) : <option value="">El papel va aparte</option>}
      {Object.entries(MOTIVOS_SIN_FACTURA).map(([k, l]) => <option key={k} value={k}>Sin factura: {l.toLowerCase()}</option>)}
    </select>
  )
}

function BotonImprimir({ ids, texto = 'Imprimir' }: { ids: string[]; texto?: string }) {
  const { imprimir, cargando, listo } = useImprimir(async () => (await Promise.all(ids.map(documentosDelPedido))).flat())
  return (
    <button
      type="button"
      onClick={() => void imprimir()}
      disabled={cargando || !ids.length}
      className="inline-flex h-12 items-center gap-2 rounded-md bg-[var(--mint)] px-4 text-sm font-bold text-black disabled:opacity-50"
    >
      {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} {listo ? 'Listo: abrir' : texto}
    </button>
  )
}

/** Sin número no hay papel: sale en cuanto se envía. */
const SinEnviar = () => <span className="text-xs text-[var(--amber)]">El papel sale al volver la conexión</span>

function PedidoCompletado({ pedido, onCorregir }: { pedido: NavePedido; onCorregir?: () => void }) {
  return (
    <div className="space-y-2 border-t border-[var(--line)] px-3 py-2">
      <ul className="text-sm text-[var(--ink-dim)]">
        {pedido.lineas.map((l) => (
          <li key={l.id} className={`flex justify-between gap-2 ${l.servido === 0 ? 'line-through opacity-60' : ''}`}>
            <span>{l.producto}</span>
            <span className="shrink-0 tabular-nums">{l.servido === 0 ? 'Falta' : l.servido === null ? `${fmtCant(l.cantidad)} ${l.unidad}` : `${l.servido < 0 ? 'Devolución ' : ''}${fmtCant(l.servido)} ${medida(l)}`}{l.servido ? <b className="ml-1.5 font-semibold text-[var(--ink)]">{l.gratis ? 'gratis' : `× ${fmtPrecio(l.precio)} €`}</b> : null}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-end gap-2">
        {onCorregir ? (
          <button type="button" onClick={onCorregir} className="h-12 rounded-md border border-[var(--line)] px-3 text-sm text-[var(--ink)]">
            Corregir
          </button>
        ) : <span className="mr-auto inline-flex items-center gap-1.5 text-xs text-[var(--ink-mute)]"><Lock className="h-3.5 w-3.5 shrink-0" /> Reparto cerrado. Lo corrige administración.</span>}
        {completo(pedido) && (pedido.pendiente ? <SinEnviar /> : <BotonImprimir key={pedido.veces} ids={[pedido.id]} />)}
      </div>
    </div>
  )
}

function CambiarProducto({ onElegir }: { onElegir: (nombre: string) => void }) {
  const catalogo = useCatalogoNave()
  // Se puede escribir ya: la lista aparece en cuanto llega.
  return <Buscador opciones={(catalogo.data?.productos ?? []).map((p) => p.nombre)} etiqueta="Buscar producto" libre onElegir={onElegir} />
}

function FormularioPeso({ pedido, fecha, esAdmin, onHecho, onCancelar }: { pedido: NavePedido; fecha: string; esAdmin: boolean; onHecho: () => void; onCancelar?: () => void }) {
  const guardar = useGuardarNave(fecha)
  const usuario = useAuth().profile?.id ?? ''
  // Lo que no entró al enviarse vuelve a salir escrito, para revisarlo.
  const [noEntro] = useState(() => (pedido.pendiente?.fallo ? pedido.pendiente.lineas : []))
  // Lo tecleado se guarda en el móvil: cerrar la app o quedarse sin cobertura no obliga a pesar otra vez.
  const clave = `nave:${pedido.id}`
  const [valores, setValores] = useState<Record<string, string>>(() => ({ ...Object.fromEntries(noEntro.map((l) => [l.id, String(l.cantidad).replace('.', ',')])), ...leerPesos(clave, pedido.veces) }))
  const apuntar = (id: string, v: string) => setValores((x) => {
    const nuevos = { ...x, [id]: v }
    guardarPesos(clave, pedido.veces, nuevos)
    return nuevos
  })
  const [precios, setPrecios] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(pedido.lineas.flatMap((l) => (l.precio_manual !== null ? [[l.id, String(l.precio_manual).replace('.', ',')]] : []))),
    ...Object.fromEntries(noEntro.flatMap((l) => (l.precio != null ? [[l.id, String(l.precio).replace('.', ',')]] : []))),
    ...leerPesos(`${clave}:precio`, pedido.veces),
  }))
  const ponerPrecio = (id: string, v: string) => {
    guardarPesos(`${clave}:precio`, pedido.veces, { ...leerPesos(`${clave}:precio`, pedido.veces), [id]: v })
    setPrecios((x) => ({ ...x, [id]: v }))
  }
  const quitarPrecio = (id: string) => {
    const sin = (x: Record<string, string>) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== id))
    guardarPesos(`${clave}:precio`, pedido.veces, sin(leerPesos(`${clave}:precio`, pedido.veces)))
    setPrecios(sin)
  }
  // Administración, antes de pesar: el precio se guarda al salir de la casilla, sin esperar a confirmar.
  const alMomento = esAdmin && precioAlMomento(pedido)
  const ponerEnPedido = usePonerPrecio(fecha)
  const enCamino = useRef<Promise<unknown>>(Promise.resolve())
  function guardarPrecio(l: NaveLinea) {
    const escrito = precioNuevo(l)
    const precio = escrito === null ? null : leerCantidad(escrito)
    if (!alMomento || precio === null) return
    if (precio === 0) { toast({ title: `${l.producto} a 0 €`, description: 'Un precio a cero se guarda al confirmar el pedido.' }); return }
    enCamino.current = ponerEnPedido.mutateAsync({ lineaId: l.id, precio }).then(
      () => { quitarPrecio(l.id); toast({ variant: 'success', title: `${l.producto}: ${fmtPrecio(precio)} €, guardado` }) },
      (e) => toast({ variant: 'error', title: `El precio de ${l.producto} no se ha guardado`, description: esDeRed(e) ? 'No hay conexión. Sigue escrito solo en este aparato.' : errorMessage(e) }),
    )
  }
  const olvidar = () => { guardarPesos(clave, 0, null); guardarPesos(`${clave}:precio`, 0, null) }
  const [revisando, setRevisando] = useState(false)
  const [anadiendo, setAnadiendo] = useState(false)
  const [cambiando, setCambiando] = useState<string | null>(null)
  const cambiarLinea = useCambiarLinea(fecha)
  const propia = useEmisionPropiaActiva().data === true
  useCatalogoNave() // se trae ya, para que buscar un producto sea al momento
  const valor = (l: NavePedido['lineas'][number]) => valores[l.id] ?? inicial(l)
  const pendientes = pedido.lineas.filter((l) => leerServido(valor(l)) === null)
  const editable = propia && pedido.abierto !== false

  function cambiar(l: NaveLinea, producto: string) {
    cambiarLinea.mutate({ lineaId: l.id, producto }, {
      onSuccess: (id) => {
        // Lo ya pesado vale para el producto bueno.
        if (id && id !== l.id && valores[l.id] !== undefined) apuntar(id, valores[l.id])
        setCambiando(null)
      },
      onError: (e) => toast({ variant: 'error', title: 'No se cambió', description: errorMessage(e) }),
    })
  }
  /** Mismo producto contado de otra forma. Lo ya pesado no se arrastra: 3 kg no son 3 manojos. */
  function cambiarUnidad(l: NaveLinea, unidad: string) {
    cambiarLinea.mutate({ lineaId: l.id, producto: l.producto, unidad }, {
      onSuccess: () => setCambiando(null),
      onError: (e) => toast({ variant: 'error', title: 'No se cambió', description: errorMessage(e) }),
    })
  }
  async function quitar(l: NaveLinea) {
    if (!await confirm({ title: `¿Quitar ${l.producto}?`, description: pedido.documento ? `Desaparece del pedido y ${pedido.documento} se rehace sin él.` : 'Desaparece del pedido.', confirmLabel: 'Quitar', cancelLabel: 'No' })) return
    cambiarLinea.mutate({ lineaId: l.id, producto: null }, { onSuccess: () => setCambiando(null), onError: (e) => toast({ variant: 'error', title: 'No se quitó', description: errorMessage(e) }) })
  }

  function irAlSiguiente() {
    const casilla = document.querySelector<HTMLInputElement>(`[data-peso="${pendientes[0]?.id}"]`)
    casilla?.scrollIntoView({ block: 'center' })
    casilla?.focus({ preventScroll: true })
  }

  /** Precio que ha escrito el equipo, solo si es distinto del que ya tenía. */
  const precioNuevo = (l: NaveLinea) => {
    const escrito = (precios[l.id] ?? '').trim()
    return !l.gratis && escrito && leerCantidad(escrito) !== (l.precio ?? null) ? escrito : null
  }

  async function confirmar() {
    await enCamino.current
    if (pendientes.length) {
      irAlSiguiente()
      toast({ variant: 'error', title: `Faltan ${pendientes.length} productos`, description: 'Pon el peso o pulsa «Falta».' })
      return
    }
    const sinPoner = pedido.lineas.filter((l) => l.sin_precio && leerServido(valor(l)) !== 0 && leerCantidad(precios[l.id] ?? '') === null)
    if (sinPoner.length) {
      toast({ variant: 'error', title: `Pon el precio de ${sinPoner.map((l) => l.producto).join(', ')}`, description: 'Si no lo sabes, pregunta a administración.' })
      return
    }
    const malos = pedido.lineas.filter((l) => !l.gratis && (precios[l.id] ?? '').trim() && leerCantidad(precios[l.id]) === null)
    if (malos.length) {
      toast({ variant: 'error', title: `Revisa el precio de ${malos.map((l) => l.producto).join(', ')}`, description: 'Escribe un número: 0 si no se cobra.' })
      return
    }
    // Lo que se cobra por primera vez o cambia de precio; devoluciones y faltas no.
    const cobra = pedido.lineas.flatMap((l) => {
      const nuevo = precioNuevo(l)
      const p = nuevo === null ? l.precio : leerCantidad(nuevo)
      return p && !l.gratis && (leerServido(valor(l)) ?? 0) > 0 && (nuevo !== null || l.servido === null) ? [{ id: l.id, precio: p }] : []
    })
    setRevisando(true)
    const flojos = await revisarPrecios(pedido.id, cobra).finally(() => setRevisando(false))
    // Solo se pregunta por lo que cambia ahora: al corregir otra cosa no repite lo que ya dijo que estaba bien.
    const raros = pedido.lineas.flatMap((l) => {
      const v = leerServido(valor(l)) ?? 0
      const p = precioNuevo(l) === null ? null : leerCantidad(precioNuevo(l)!)
      const precioRaro = p === 0 && v !== 0 ? [`${l.producto}: va a 0 €, no se le cobra.`] : p && l.precio && (p > l.precio * 1.6 || p < l.precio / 1.6) ? [`${l.producto}: el precio pasa de ${fmtPrecio(l.precio)} a ${fmtPrecio(p)} €.`] : []
      if (flojos[l.id] === 'bajo') precioRaro.push(`${l.producto} a ${fmtPrecio(p ?? l.precio)} €: revisa este precio, es demasiado bajo.`)
      if (v === l.servido) return precioRaro
      return [...precioRaro, ...(v < 0 ? [`${l.producto}: devolución de ${fmtCant(-v)} ${medida(l)}. Se le descuenta.`] : []), ...(pesoRaro(l, Math.abs(v)) ? [pesoRaro(l, Math.abs(v))!] : [])]
    })
    // El papel ya está cerrado: lo que cambie sale en otro documento con su número.
    const corrige = pedido.documento && pedido.abierto === false && pedido.lineas.some((l) => precioNuevo(l) !== null || leerServido(valor(l)) !== l.servido)
    if (corrige) raros.unshift(`${pedido.documento} ya está cerrado: saldrá otro documento con la corrección, y no se puede borrar.`)
    if (raros.length && !await confirm({ title: corrige ? `¿Corregir ${pedido.documento}?` : '¿Seguro?', description: raros.join('\n'), confirmLabel: 'Sí, está bien', cancelLabel: 'Lo cambio' })) return
    const lineas: LineaServida[] = pedido.lineas.map((l) => ({
      id: l.id,
      cantidad: leerServido(valor(l))!,
      ...((esAdmin ? (precios[l.id] ?? '').trim() : precioNuevo(l)) ? { precio: leerCantidad(precios[l.id]) } : {}),
    }))
    try {
      const albaran = await guardar.mutateAsync({ pedidoId: pedido.id, lineas, veces: pedido.veces })
      if (pedido.pendiente) quitarPendiente(pedido.pendiente)
      olvidar()
      setValores({})
      const sinPrecio = albaran.lineas.filter((l) => l.sin_precio && l.cantidad !== 0).length
      if (sinPrecio) toast({ variant: 'error', title: `Peso guardado. Falta el precio de ${sinPrecio === 1 ? 'un producto' : `${sinPrecio} productos`}`, description: 'Ponlo y confirma otra vez.' })
      else if (albaran.corrige) toast({ variant: 'success', title: `Corregido con ${albaran.numero}`, description: 'Al imprimir salen los dos papeles.' })
      else if (!albaran.lineas.some((l) => l.cantidad !== 0)) toast({ variant: 'success', title: 'Guardado: falta todo, no lleva factura' })
      else if (albaran.emision_pendiente) toast({ variant: 'error', title: 'Peso guardado. Puedes imprimir y salir', description: `El número lo saca administración: ${albaran.emision_pendiente}.` })
      else toast({ variant: 'success', title: `${pedido.cliente}: ${euros(albaran.total)}`, description: albaran.numero ?? undefined })
      onHecho()
    } catch (e) {
      if (!esDeRed(e)) {
        toast({ variant: 'error', title: 'Revisa el pedido', description: errorMessage(e) })
      } else if (encolar({ tipo: 'peso', id: `peso:${pedido.id}`, usuario, cuando: new Date().toISOString(), fallo: null, fecha, pedidoId: pedido.id, nombre: pedido.cliente, veces: pedido.veces, lineas })) {
        olvidar()
        setValores({})
        toast({ variant: 'success', title: 'Guardado en el móvil', description: 'Se envía solo al volver la conexión. El papel sale entonces.' })
        onHecho()
      } else toast({ variant: 'error', title: 'Sin cobertura: el peso sigue apuntado', description: 'Pulsa «Confirmar» otra vez cuando haya señal.' })
    }
  }

  return (
    // Mientras comprueba y guarda no se teclea: lo que entrara ahí se perdería.
    <fieldset disabled={guardar.isPending || revisando} className="min-w-0 space-y-1.5 border-t border-[var(--line)] px-3 py-2">
      {pedido.lineas.map((l) => {
        const v = valor(l)
        const servido = leerServido(v)
        const falta = servido === 0
        const devuelve = v.startsWith('-')
        const flojo = !!l.precio_flojo && !falta && !devuelve && precioNuevo(l) === null
        return (
          <div key={l.id} className="flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] py-1.5 last:border-0">
            <div className="min-w-0 flex-1 basis-16">
              {editable ? (
                <button type="button" aria-expanded={cambiando === l.id} aria-label={`Cambiar ${l.producto}`} onClick={() => setCambiando(cambiando === l.id ? null : l.id)}
                  className={`flex min-h-8 items-center gap-1.5 text-left text-sm ${falta ? 'text-[var(--ink-mute)] line-through' : 'text-[var(--ink)]'}`}>
                  {l.producto}<Pencil className="h-3 w-3 shrink-0 text-[var(--ink-mute)]" />
                </button>
              ) : <div className={`text-sm ${falta ? 'text-[var(--ink-mute)] line-through' : 'text-[var(--ink)]'}`}>{l.producto}</div>}
              <div className="text-[11px] tabular-nums text-[var(--ink-mute)]">
                {devuelve ? <b className="text-[var(--amber)]">Devolución: se descuenta</b> : <>{l.anadida ? 'Añadido' : 'Pedido'}: {fmtCant(l.cantidad)} {l.unidad.replace('_', ' ')}{l.notas ? ` · ${l.notas}` : ''}</>}
                {flojo && <b className="flex items-center gap-1 text-[var(--amber)]"><TriangleAlert className="h-3 w-3" />Revisa el precio</b>}
                {alMomento && precioNuevo(l) !== null && (
                  <button type="button" onClick={() => guardarPrecio(l)} disabled={ponerEnPedido.isPending} className="block min-h-8 text-left font-semibold text-[var(--amber)] disabled:opacity-50">
                    {ponerEnPedido.isPending ? 'Guardando el precio' : 'Precio sin guardar: toca aquí'}
                  </button>
                )}
              </div>
            </div>
            {/* El precio se escribe en la misma fila, igual que el peso. */}
            {l.gratis || !(editable || esAdmin || l.sin_precio) ? (
              <span className={`w-[4.25rem] shrink-0 whitespace-nowrap text-right text-sm font-semibold tabular-nums ${l.gratis ? 'text-[var(--mint)]' : falta ? 'text-[var(--ink-mute)] line-through' : 'text-[var(--ink)]'}`}>
                {l.gratis ? 'Gratis' : fmtPrecio(l.precio) ? `${fmtPrecio(l.precio)} €` : '—'}
              </span>
            ) : (
              <span className={`flex h-11 w-[4.25rem] shrink-0 items-center rounded-md border bg-[var(--surface)] pr-1.5 ${l.sin_precio || flojo ? 'border-[var(--amber)]' : precioNuevo(l) !== null ? 'border-[var(--mint)]' : 'border-[var(--line)]'}`}>
                <input
                  inputMode="decimal"
                  aria-label={`Precio de ${l.producto}`}
                  placeholder="precio"
                  value={precios[l.id] ?? fmtPrecio(l.precio)}
                  onFocus={(e) => e.target.select()}
                  onBlur={() => {
                    if (precios[l.id] === undefined) return
                    if (precios[l.id].trim()) guardarPrecio(l)
                    else quitarPrecio(l.id)
                  }}
                  onKeyDown={(e) => { if (alMomento && e.key === 'Enter') e.currentTarget.blur() }}
                  onChange={(e) => ponerPrecio(l.id, e.target.value)}
                  className={`h-full w-full min-w-0 rounded-md bg-transparent pl-1 text-right text-base tabular-nums ${falta ? 'text-[var(--ink-mute)] line-through' : flojo ? 'text-[var(--amber)]' : 'text-[var(--ink)]'}`}
                />
                <span aria-hidden className="pl-0.5 text-xs text-[var(--ink-mute)]">€</span>
              </span>
            )}
            {(devuelve || !editable) && (
              <button type="button" aria-pressed={devuelve} aria-label={`Devolución de ${l.producto}`} onClick={() => apuntar(l.id, cambiarSigno(falta ? '' : v))}
                className={`h-11 w-9 shrink-0 rounded-md border text-lg font-semibold ${devuelve ? 'border-[var(--amber)] text-[var(--amber)]' : 'border-[var(--line)] text-[var(--ink-dim)]'}`}>
                ±
              </button>
            )}
            <span className={`flex h-11 w-[5.5rem] shrink-0 items-center rounded-md border bg-[var(--surface)] pr-2 ${servido === null || devuelve ? 'border-[var(--amber)]' : servido !== l.cantidad ? 'border-[var(--mint)]' : 'border-[var(--line)]'}`}>
              <input
                inputMode="decimal"
                data-peso={l.id}
                aria-label={`Servido de ${l.producto} en ${{ kg: 'kilos', doc: 'docenas' }[medida(l)] ?? (medida(l) === 'ud' ? 'unidades' : `${medida(l)}s`)}`}
                value={v}
                onFocus={(e) => e.target.select()}
                onChange={(e) => apuntar(l.id, teclear(v, e.target.value))}
                className="h-full w-full min-w-0 rounded-md bg-transparent pl-2 text-right text-lg tabular-nums text-[var(--ink)]"
              />
              <span aria-hidden className="pl-1 text-xs text-[var(--ink-mute)]">{medida(l)}</span>
            </span>
            <button
              type="button"
              onClick={() => apuntar(l.id, falta ? inicial({ ...l, servido: null }) : '0')}
              className={`h-11 rounded-md border px-2 text-xs font-semibold ${falta ? 'border-[var(--amber)] text-[var(--amber)]' : 'border-[var(--line)] text-[var(--ink-dim)]'}`}
            >
              Falta
            </button>
            {editable && cambiando === l.id && (
              <div className="basis-full space-y-2 rounded-md border border-[var(--line)] p-2">
                <div className="flex flex-wrap items-center gap-2">
                  {!devuelve && (
                    <button type="button" aria-label={`Devolución de ${l.producto}`} onClick={() => { apuntar(l.id, cambiarSigno(falta ? '' : v)); setCambiando(null) }}
                      className="ml-auto inline-flex h-11 items-center rounded-md border border-[var(--line)] px-3 text-sm text-[var(--ink)]">
                      ± Devolución
                    </button>
                  )}
                  <button type="button" onClick={() => void quitar(l)} disabled={cambiarLinea.isPending} className={`${devuelve ? 'ml-auto ' : ''}inline-flex h-11 items-center gap-1.5 rounded-md border border-[var(--line)] px-3 text-sm text-[var(--amber)] disabled:opacity-50`}>
                    <Trash2 className="h-4 w-4" /> Quitar
                  </button>
                  <button type="button" onClick={() => setCambiando(null)} aria-label="Cerrar" className="grid h-11 w-9 place-items-center text-[var(--ink-mute)]"><X className="h-4 w-4" /></button>
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                  Se cuenta por
                  <select value={l.unidad} disabled={cambiarLinea.isPending} onChange={(e) => cambiarUnidad(l, e.target.value)}
                    className="h-11 min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-base font-normal text-[var(--ink)] disabled:opacity-50">
                    {Object.entries(UNIDAD_LABEL).map(([u, nombre]) => <option key={u} value={u}>{nombre}</option>)}
                  </select>
                </label>
                <p className="text-xs font-semibold text-[var(--ink)]">Cambiar por otro producto</p>
                {cambiarLinea.isPending ? <p className="flex h-11 items-center gap-2 text-sm text-[var(--ink-dim)]"><Loader2 className="h-4 w-4 animate-spin" /> Cambiando</p> : <CambiarProducto onElegir={(nombre) => cambiar(l, nombre)} />}
              </div>
            )}
          </div>
        )
      })}
      {anadiendo && <AnadirVenta fecha={fecha} pedido={pedido} onCancelar={() => setAnadiendo(false)} onHecho={(id) => { setAnadiendo(false); if (id !== pedido.id) toast({ variant: 'success', title: 'Añadido en una venta aparte', description: `${pedido.cliente} ya estaba cerrado: pésalo en el pedido nuevo.` }) }} />}
      <div className="sticky bottom-0 z-10 -mx-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--line)] bg-[var(--bg)] px-3 py-2">
        {propia && !anadiendo && (
          <button type="button" onClick={() => setAnadiendo(true)} className="inline-flex h-12 items-center gap-1 rounded-md border border-[var(--line)] px-2.5 text-sm text-[var(--ink)]">
            <Plus className="h-4 w-4" /> Producto
          </button>
        )}
        {pendientes.length > 0 && (
          <button type="button" onClick={irAlSiguiente} aria-label={`${pendientes.length} sin pesar: ir al siguiente`} className="inline-flex h-12 items-center gap-1 px-1 text-xs font-semibold text-[var(--amber)]">
            {pendientes.length} sin pesar
          </button>
        )}
        {onCancelar && <button type="button" onClick={() => { olvidar(); onCancelar() }} className="h-12 px-3 text-sm text-[var(--ink-dim)]">Cancelar</button>}
        <button
          type="button"
          onClick={() => void confirmar()}
          disabled={guardar.isPending || revisando}
          className="ml-auto inline-flex h-12 items-center gap-1.5 rounded-md bg-[var(--mint)] px-3 text-sm font-bold text-black disabled:opacity-50 sm:px-4"
        >
          {guardar.isPending || revisando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
          {pedido.documento ? 'Guardar' : 'Confirmar'}<span className="hidden sm:inline">{pedido.documento ? ' corrección' : ' pedido'}</span>
        </button>
      </div>
    </fieldset>
  )
}
