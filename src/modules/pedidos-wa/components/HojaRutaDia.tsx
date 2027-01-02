import { useState, type CSSProperties, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, ChevronDown, ChevronRight, GripVertical, Loader2, Pencil, Printer, ShoppingCart, Snowflake, TriangleAlert, Truck } from 'lucide-react'
import { useAuth } from '@/shared/auth/useAuth'
import { errorMessage } from '@/shared/lib/errors'
import { eurosShort } from '@/shared/lib/format'
import { toast } from '@/shared/lib/toast'
import { compartirPdf, imprimirPdf } from '../lib/exportacion/albaranA4Imprimir'
import { diaInicial, importeAprox, leerHora, lineaRuta, papelRuta, sumarDias, type RutaPersona as Ruta } from '../lib/hojaRuta'
import { hoyMadrid, leerListaCamara, useCambiarParadas, useEmisionPropiaActiva, useGuardarAviso, useOrdenarRuta, type NavePedido } from '../lib/nave'
import { preparado, useRutas } from '../lib/rutas'
import { EliminarPedido } from './EliminarPedido'
import { CambiosReparto, SelectorRepartidor, TodoElReparto } from './SelectorRepartidor'
import { TareasNave } from './TareasNave'

type RutaPersona = Ruta<NavePedido>
const fallo = (title: string) => ({ onError: (e: unknown) => toast({ variant: 'error', title, description: errorMessage(e) }) })

/** La ruta de cada repartidor, de hoy o de mañana, entera y a la vista. */
export function HojaRutaEquipo() {
  const { profile } = useAuth()
  const propia = useEmisionPropiaActiva().data === true
  // Apagada solo la ve administración en la vista previa, igual que «Pedidos».
  return propia || profile?.role === 'admin_full' ? <RutaRepartidor /> : null
}

function RutaRepartidor() {
  const navigate = useNavigate()
  const [dia, setDia] = useState<0 | 1>(() => diaInicial(new Date()))
  const [abiertas, setAbiertas] = useState<Record<string, boolean>>({})
  const fecha = sumarDias(hoyMadrid(), dia)
  const { rutas, generales, yo, cargando, error } = useRutas(fecha)
  const mia = rutas.find((r) => r.mia)
  const otras = rutas.filter((r) => !r.mia && r.paradas.length)
  const abrir = (p: NavePedido) => navigate(`/trabajadores?tab=nave&dia=${fecha}&pedido=${p.id}${preparado(p) ? '&hecho=1' : ''}`)

  return (
    <section aria-label="Hoja de ruta" className="mb-4 space-y-2">
      <div className="flex items-center gap-2">
        <h2 className="flex min-w-0 flex-1 items-center gap-2 text-lg font-bold text-[var(--ink)]"><Truck className="h-5 w-5 shrink-0 text-[var(--mint)]" /> Hoja de ruta</h2>
        <div role="tablist" aria-label="Día" className="flex rounded-md border border-[var(--line)] p-0.5">
          {(['Hoy', 'Mañana'] as const).map((t, i) => (
            <button key={t} type="button" role="tab" aria-selected={dia === i} onClick={() => setDia(i as 0 | 1)}
              className={`h-10 rounded px-3 text-sm font-semibold ${dia === i ? 'bg-[var(--mint)]/15 text-[var(--mint)]' : 'text-[var(--ink-dim)]'}`}>
              {t}
            </button>
          ))}
        </div>
      </div>

      {cargando ? (
        <p className="flex items-center gap-2 py-4 text-sm text-[var(--ink-dim)]"><Loader2 className="h-4 w-4 animate-spin" /> Cargando la ruta</p>
      ) : error ? (
        <p className="py-4 text-sm text-[var(--amber)]">{errorMessage(error)}</p>
      ) : (
        <>
          {/* En papel sale siempre el reparto entero, lo pida quien lo pida y aunque hoy no lleve nada (Luis, 2-1-2027). */}
          {rutas.some((r) => r.paradas.length) && (
            <div className="flex justify-end"><BotonRuta key={clave(rutas, fecha)} rutas={rutas} generales={generales} fecha={fecha} texto="Imprimir toda la ruta" grande /></div>
          )}
          {mia?.paradas.length ? (
            <div className="ao-panel" style={{ overflow: 'clip', borderLeft: '4px solid var(--mint)' }}>
              <div className="flex items-center gap-3 px-3 py-2.5">
                <Resumen ruta={mia} />
              </div>
              {mia.paradas.map((p, i) => <Parada key={p.id} pedido={p} n={i + 1} ultima={i === mia.paradas.length - 1} onAbrir={() => abrir(p)} />)}
            </div>
          ) : (
            <p className="ao-panel px-3 py-4 text-sm text-[var(--ink-dim)]">
              {rutas.some((r) => r.paradas.length) ? `${dia ? 'Mañana' : 'Hoy'} no llevas ningún pedido.` : `Todavía no hay pedidos para ${dia ? 'mañana' : 'hoy'}. Salen aquí en cuanto se meten.`}
            </p>
          )}
          <TareasNave fecha={fecha} esAdmin={false} soloDe={yo} />
          {otras.map((r) => (
            <Plegable key={r.id ?? ''} titulo={r.nombre} resumen={paradas(r)} abierto={abiertas[r.id ?? ''] ?? false} onToggle={() => setAbiertas((x) => ({ ...x, [r.id ?? '']: !x[r.id ?? ''] }))}>
              {r.paradas.map((p, i) => <Parada key={p.id} pedido={p} n={i + 1} ultima={i === r.paradas.length - 1} onAbrir={() => abrir(p)} />)}
            </Plegable>
          ))}
        </>
      )}
    </section>
  )
}

const paradas = (r: RutaPersona) => (r.paradas.length === 1 ? '1 parada' : `${r.paradas.length} paradas`)
/** Un PDF guardado de antes no vale si la ruta ha cambiado. */
const clave = (rutas: RutaPersona[], fecha: string) => fecha + rutas.map((r) => r.paradas.map((p) => `${p.id}${p.horario}${p.faltas}${p.notas}${p.lineas.length}`).join()).join('|')

function Resumen({ ruta }: { ruta: RutaPersona }) {
  const p = ruta.paradas
  return (
    <div className="min-w-0 flex-1">
      <p className="text-base font-semibold tabular-nums text-[var(--ink)]">{paradas(ruta)}, de {p[0].horario} a {p[p.length - 1].horario}</p>
      <Avance paradas={p} />
      {p.some((x) => x.horario_aprox) && <p className="mt-1 text-xs text-[var(--ink-mute)]">Las horas son aproximadas</p>}
    </div>
  )
}

/** Lo que ya está pesado. No dice si se ha entregado: eso la app no lo sabe. */
function Avance({ paradas }: { paradas: NavePedido[] }) {
  const total = paradas.filter((p) => !p.aparte).length
  const hechos = paradas.filter((p) => !p.aparte && preparado(p)).length
  if (!total) return null
  return (
    <span className="mt-1 flex min-w-0 items-center gap-2">
      <span aria-hidden className="h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-[var(--line)]"><span className="block h-full rounded-full bg-[var(--mint)] transition-[width]" style={{ width: `${(hechos / total) * 100}%` }} /></span>
      <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--ink-dim)]">{hechos} de {total} pesados</span>
    </span>
  )
}

/** La línea que une las paradas: número, o el visto cuando está pesada. */
function Paso({ n, hecho, ultima }: { n: number; hecho: boolean; ultima: boolean }) {
  return (
    <span aria-hidden className="relative flex w-7 shrink-0 justify-center self-stretch">
      {!ultima && <span className="absolute -bottom-7 top-3 w-px bg-[var(--line-2)]" />}
      <span className={`relative grid h-7 w-7 place-items-center rounded-full text-xs font-bold tabular-nums ${hecho ? 'bg-[var(--mint)] text-black' : 'border border-[var(--line-2)] bg-[var(--bg-2)] text-[var(--ink-dim)]'}`}>
        {hecho ? <Check className="h-4 w-4" strokeWidth={3} /> : n}
      </span>
    </span>
  )
}

function Plegable({ titulo, resumen, abierto, onToggle, children }: { titulo: string; resumen: string; abierto: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className="ao-panel" style={{ overflow: 'clip' }}>
      <button type="button" aria-expanded={abierto} onClick={onToggle} className="flex min-h-12 w-full items-center gap-2 px-3 text-left">
        <span className="text-sm font-semibold text-[var(--ink-dim)]">{titulo}</span>
        <span className="ml-auto text-xs tabular-nums text-[var(--ink-mute)]">{resumen}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--ink-mute)] transition-transform ${abierto ? '' : '-rotate-90'}`} />
      </button>
      {abierto && children}
    </section>
  )
}

function Avisos({ pedido }: { pedido: NavePedido }) {
  if (!pedido.notas && !pedido.faltas) return null
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {pedido.notas && <span className="inline-flex items-start gap-1.5 whitespace-pre-line rounded-md bg-[var(--amber)]/12 px-2 py-1 text-sm font-semibold text-[var(--amber)]"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{pedido.notas}</span>}
      {pedido.faltas && <span className="inline-flex items-start gap-1.5 rounded-md bg-[var(--line)] px-2 py-1 text-sm text-[var(--ink)]"><ShoppingCart className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-dim)]" /><span><b>Comprar</b> {pedido.faltas}</span></span>}
    </span>
  )
}

function Parada({ pedido, n, ultima, onAbrir }: { pedido: NavePedido; n: number; ultima: boolean; onAbrir: () => void }) {
  const papel = papelRuta(pedido)
  return (
    <button type="button" onClick={onAbrir} className="flex w-full items-start gap-3 border-t border-[var(--line)] px-3 py-3 text-left">
      <Paso n={n} hecho={preparado(pedido)} ultima={ultima} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <b className="min-w-0 flex-1 text-lg leading-7 text-[var(--ink)]">{pedido.cliente}</b>
          <span className={`shrink-0 text-lg font-bold leading-7 tabular-nums ${pedido.horario_aprox ? 'text-[var(--ink-dim)]' : 'text-[var(--mint)]'}`}>{pedido.horario}</span>
        </span>
        <span className="block text-sm leading-5 text-[var(--ink-dim)]">{pedido.lineas.map(lineaRuta).join(', ')}</span>
        {papel && <span className="block text-xs text-[var(--ink-mute)]">{papel}</span>}
        <Avisos pedido={pedido} />
      </span>
      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[var(--ink-mute)]" />
    </button>
  )
}

function BotonRuta({ rutas, generales, fecha, grande = false, texto = 'Imprimir' }: { rutas: RutaPersona[]; generales: string[]; fecha: string; grande?: boolean; texto?: string }) {
  return <BotonPdf crear={async () => (await import('../lib/exportacion/hojaRutaPdf')).pdfHojaRuta(rutas, generales, fecha)} nombre={`hoja-de-ruta-${fecha}.pdf`}
    vacio={!rutas.length} texto={texto} clase={grande ? 'h-12 bg-[var(--mint)] px-4 text-sm text-black' : 'h-9 border border-[var(--line)] px-3 text-xs text-[var(--ink)]'} />
}

/** Lo que hay que sacar de la cámara para todos los pedidos del reparto. Se calcula al pulsar, con lo último que haya. */
function BotonCamara({ fecha, vacio }: { fecha: string; vacio: boolean }) {
  return <BotonPdf crear={async () => {
    const [lista, { pdfCamara }] = await Promise.all([leerListaCamara(fecha), import('../lib/exportacion/camaraPdf')])
    return pdfCamara(lista, fecha)
  }} nombre={`camara-${fecha}.pdf`} vacio={vacio} texto="Cámara" icono={<Snowflake className="h-4 w-4" />} clase="h-12 border border-[var(--mint)] px-4 text-sm text-[var(--mint)]" />
}

function BotonPdf({ crear, nombre, vacio, texto, clase, icono = <Printer className="h-4 w-4" /> }: { crear: () => Promise<Uint8Array>; nombre: string; vacio: boolean; texto: string; clase: string; icono?: ReactNode }) {
  const [cargando, setCargando] = useState(false)
  // Solo en iPhone, si el PDF tardó: el segundo toque lo abre al momento.
  const [listo, setListo] = useState<File | null>(null)
  async function imprimir() {
    setCargando(true)
    try {
      if (listo) {
        if (await compartirPdf(listo)) setListo(null)
      } else setListo(await imprimirPdf(crear, nombre))
    } catch (e) {
      toast({ variant: 'error', title: 'No se pudo imprimir', description: errorMessage(e) })
    } finally {
      setCargando(false)
    }
  }
  return (
    <button type="button" onClick={() => void imprimir()} disabled={cargando || vacio}
      className={`inline-flex shrink-0 items-center gap-2 rounded-md font-bold disabled:opacity-50 ${clase}`}>
      {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : icono} {listo ? 'Listo: abrir' : texto}
    </button>
  )
}

/** Administración: la misma hoja que ven los repartidores, para arrastrar, cambiar de persona y poner hora o avisos. */
export function HojaRutaDia() {
  const { profile } = useAuth()
  const esAdmin = profile?.role === 'admin_full' || profile?.role === 'admin_op'
  const [fecha, setFecha] = useState(() => sumarDias(hoyMadrid(), diaInicial(new Date())))
  const { rutas, generales, cargando, error } = useRutas(fecha)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-[var(--ink-dim)]">
          Reparto del
          <input type="date" value={fecha} onChange={(e) => { if (e.target.value) setFecha(e.target.value) }} className="h-10 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]" />
        </label>
        {esAdmin && rutas.some((r) => r.paradas.some((p) => !p.cerrado)) && <TodoElReparto pedidos={rutas.flatMap((r) => r.paradas).filter((p) => !p.cerrado)} fecha={fecha} />}
        <span className="ml-auto flex flex-wrap items-center justify-end gap-3">
          {esAdmin && rutas.some((r) => r.paradas.length) && (
            <span className="text-right leading-tight" title="Orientativo, con IVA: el precio de cada cliente por lo que suele pesar cada producto">
              <span className="block text-xs text-[var(--ink-dim)]">Valor aproximado</span>
              <b className="text-xl tabular-nums text-[var(--ink)]">{eurosShort(importeAprox(rutas.flatMap((r) => r.paradas)))}</b>
            </span>
          )}
          <BotonCamara key={`camara${clave(rutas, fecha)}`} fecha={fecha} vacio={!rutas.some((r) => r.paradas.length)} />
          <BotonRuta key={clave(rutas, fecha)} rutas={rutas} generales={generales} fecha={fecha} texto="Imprimir todas" grande />
        </span>
      </div>
      {cargando ? (
        <p className="flex items-center gap-2 text-sm text-[var(--ink-dim)]"><Loader2 className="h-4 w-4 animate-spin" /> Cargando la ruta</p>
      ) : error ? (
        <p className="text-sm text-[var(--amber)]">{errorMessage(error)}</p>
      ) : !rutas.some((r) => r.paradas.length) ? (
        <p className="text-sm text-[var(--ink-dim)]">Todavía no hay pedidos para ese reparto. Al meterlos se colocan solos aquí.</p>
      ) : (
        <div className={`grid grid-cols-1 items-start gap-3 ${rutas.filter((r) => r.paradas.length).length > 1 ? 'xl:grid-cols-2' : ''}`}>
          {rutas.filter((r) => r.paradas.length).map((r) => <RutaEditable key={r.id ?? ''} ruta={r} generales={generales} fecha={fecha} editable={esAdmin} />)}
        </div>
      )}
      {esAdmin && <CambiosReparto fecha={fecha} />}
      <TareasNave fecha={fecha} esAdmin={esAdmin} />
    </div>
  )
}

function RutaEditable({ ruta, generales, fecha, editable }: { ruta: RutaPersona; generales: string[]; fecha: string; editable: boolean }) {
  const ordenar = useOrdenarRuta(fecha)
  const cambiar = useCambiarParadas(fecha)
  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const ids = ruta.paradas.map((p) => p.id)
  // Mientras se guarda se ve ya el orden nuevo.
  const orden = ordenar.isPending ? ordenar.variables.pedidos : ids
  const lista = [...ruta.paradas].sort((a, b) => orden.indexOf(a.id) - orden.indexOf(b.id))
  const puede = editable && !!ruta.id
  function soltar({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id || !ruta.id || ordenar.isPending) return
    ordenar.mutate({ empleadoId: ruta.id, movido: String(active.id), pedidos: arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))) }, fallo('No se guardó el orden'))
  }
  return (
    <section className="ao-panel" style={{ overflow: 'clip' }}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <div className="min-w-44 flex-1">
          <h3 className="text-lg font-bold leading-6 text-[var(--ink)]">{ruta.nombre} <span className="text-sm font-normal tabular-nums text-[var(--ink-mute)]">{paradas(ruta)}{editable && `, unos ${eurosShort(importeAprox(ruta.paradas))}`}</span></h3>
          <div className="max-w-80"><Avance paradas={ruta.paradas} /></div>
        </div>
        <span className="ml-auto flex gap-2">
          {puede && ruta.paradas.some((p) => p.orden_manual) && (
            <button type="button" disabled={cambiar.isPending} onClick={() => cambiar.mutate({ pedidos: ids, cambio: { override_orden: null } }, fallo('No se cambió'))}
              className="h-9 rounded-md border border-[var(--line)] px-3 text-xs font-semibold text-[var(--ink-dim)]">Orden automático</button>
          )}
          <BotonRuta key={clave([ruta], fecha)} rutas={[ruta]} generales={generales} fecha={fecha} />
        </span>
      </div>
      <DndContext sensors={sensores} collisionDetection={closestCenter} onDragEnd={soltar}>
        <SortableContext items={lista.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          {lista.map((p, i) => <ParadaEditable key={p.id} pedido={p} n={i + 1} ultima={i === lista.length - 1} fecha={fecha} editable={editable} arrastra={puede} />)}
        </SortableContext>
      </DndContext>
    </section>
  )
}

const CAMPO = 'h-9 w-full min-w-0 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]'

function ParadaEditable({ pedido, n, ultima, fecha, editable, arrastra }: { pedido: NavePedido; n: number; ultima: boolean; fecha: string; editable: boolean; arrastra: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: pedido.id, disabled: !arrastra })
  const cambiar = useCambiarParadas(fecha)
  const aviso = useGuardarAviso(fecha)
  const [abierta, setAbierta] = useState(false)
  const estilo: CSSProperties = { transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }
  const papel = papelRuta(pedido)
  function guardarHora(e: { target: HTMLInputElement }) {
    const v = e.target.value.trim()
    if (v === pedido.horario) return
    const hora = v ? leerHora(v) : null
    if (v && !hora) {
      e.target.value = pedido.horario ?? ''
      toast({ variant: 'error', title: 'Esa hora no se entiende', description: 'Escríbela como 9:30.' })
    } else cambiar.mutate({ pedidos: [pedido.id], cambio: { override_horario: hora } }, fallo('No se guardó la hora'))
  }
  return (
    <div ref={setNodeRef} style={estilo} className="flex items-start gap-2 border-t border-[var(--line)] bg-[var(--surface)] px-2 py-2.5">
      {arrastra && (
        <button type="button" {...attributes} {...listeners} aria-label={`Mover ${pedido.cliente}`} className="grid h-9 w-6 shrink-0 cursor-grab touch-none place-items-center text-[var(--ink-mute)]"><GripVertical className="h-5 w-5" /></button>
      )}
      <span className="flex self-stretch pt-1"><Paso n={n} hecho={preparado(pedido)} ultima={ultima} /></span>
      {editable ? (
        <input key={`${pedido.horario}${pedido.horario_aprox}`} defaultValue={pedido.horario ?? ''} onBlur={guardarHora} onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} aria-label={`Hora de ${pedido.cliente}`} title={pedido.horario_aprox ? 'Hora aproximada. Escribe otra para fijarla.' : 'Hora fijada. Bórrala para que la ponga la app.'}
          className={`${CAMPO} max-w-16 shrink-0 text-center font-bold tabular-nums ${pedido.horario_aprox ? 'text-[var(--ink-dim)]' : 'border-[var(--mint)] text-[var(--mint)]'}`} />
      ) : <span className="w-12 shrink-0 pt-1.5 font-bold tabular-nums text-[var(--mint)]">{pedido.horario}</span>}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-h-9 items-center gap-1">
          <b className="min-w-0 flex-1 text-base leading-6 text-[var(--ink)]">{pedido.cliente}</b>
          {editable && <span className="hidden shrink-0 sm:block"><SelectorRepartidor pedido={pedido} fecha={fecha} corto /></span>}
          {editable && (
            <button type="button" aria-expanded={abierta} aria-label={`Comprar y avisos de ${pedido.cliente}`} onClick={() => setAbierta((x) => !x)}
              className={`grid h-9 w-9 shrink-0 place-items-center rounded-md ${abierta ? 'bg-[var(--line)] text-[var(--ink)]' : 'text-[var(--ink-mute)]'}`}><Pencil className="h-4 w-4" /></button>
          )}
        </div>
        <p className="text-sm leading-5 text-[var(--ink-dim)]">{pedido.lineas.map(lineaRuta).join(', ')}{papel ? <span className="text-[var(--ink-mute)]"> ({papel.toLowerCase()})</span> : null}</p>
        {editable && abierta ? (
          <div className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-2">
            <span className="sm:hidden"><SelectorRepartidor pedido={pedido} fecha={fecha} /></span>
            <input key={`f${pedido.faltas}`} defaultValue={pedido.faltas ?? ''} placeholder="Comprar" aria-label={`Comprar para ${pedido.cliente}`} className={CAMPO}
              onBlur={(e) => { const v = e.target.value.trim(); if (v !== (pedido.faltas ?? '')) cambiar.mutate({ pedidos: [pedido.id], cambio: { faltas: v || null } }, fallo('No se guardó')) }} />
            <input key={`n${pedido.notas}`} defaultValue={pedido.notas ?? ''} placeholder="Aviso para el equipo" aria-label={`Aviso para ${pedido.cliente}`} className={`${CAMPO} text-[var(--amber)]`}
              onBlur={(e) => { const v = e.target.value; if (v.trim() !== (pedido.notas ?? '')) aviso.mutate({ pedidoId: pedido.id, aviso: v }, fallo('No se guardó el aviso')) }} />
            <span className="empty:hidden"><EliminarPedido pedido={pedido} fecha={fecha} esAdmin /></span>
          </div>
        ) : <Avisos pedido={pedido} />}
      </div>
    </div>
  )
}
