import { useDeferredValue, useMemo, useState } from 'react'
import { FichaFiscalModal, type FichaPendiente } from './FichaFiscalModal'
import { Link } from 'react-router-dom'
import { History, Loader2, Plus, Printer, Send } from 'lucide-react'
import { useImprimir } from '@/modules/pedidos-wa/lib/exportacion/useImprimir'
import type { AlbaranValorado } from '@/modules/pedidos-wa/lib/exportacion/albaranA4'
import { nombrePdf, pdfDocumento } from '@/modules/pedidos-wa/lib/exportacion/documentoPdf'
import { hoyMadrid, leerCantidad } from '@/modules/pedidos-wa/lib/nave'
import { leerServido } from '@/modules/pedidos-wa/lib/servido'
import { Modal } from '@/shared/components/Modal'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { confirm } from '@/shared/lib/confirm'
import { errorMessage } from '@/shared/lib/errors'
import { euros } from '@/shared/lib/format'
import { toast } from '@/shared/lib/toast'
import { cn } from '@/shared/lib/utils'
import {
  detalleDocumento,
  MOTIVOS_SIN_FACTURA,
  useAlbaranesPendientes,
  useDetalleDocumento,
  POR_PAGINA,
  useDocumentosPagina,
  useFacturarAlbaranes,
  useMarcarSinFactura,
  useRectificar,
  useSinDocumento,
  type AlbaranesPendientes,
  type DetalleDocumento,
  type DocumentoPropio,
} from './lib/documentos-queries'
import { ControlVentas, HistoriaDocumento } from './RegistroVentas'

const PESTANAS = [['facturas', 'Facturas'], ['albaranes', 'Albaranes'], ['sin', 'Sin factura'], ['control', 'Control']] as const
type Pestana = (typeof PESTANAS)[number][0]
const FORMAS: Record<string, string> = { efectivo: 'en efectivo', tarjeta: 'con tarjeta', transferencia: 'por transferencia', bizum: 'por Bizum' }

/** Cómo va el cobro: se casa solo con el cierre de quien lo reparte y con Cobros. */
function Cobro({ doc }: { doc: DocumentoPropio }) {
  if (!doc.cobro) return null
  const [texto, color] = {
    cobrado: [`Cobrado ${FORMAS[doc.forma ?? ''] ?? ''}`.trim(), 'text-[var(--mint)]'],
    parte: [`Faltan ${euros(doc.falta ?? 0)}`, 'text-[var(--amber)]'],
    deuda: ['Pendiente de cobro', 'text-[var(--amber)]'],
    cierre: ['Cierre por aprobar', 'text-[var(--ink-dim)]'],
    reparto: ['Sin cierre todavía', 'text-[var(--ink-mute)]'],
  }[doc.cobro]
  return <span className={cn('block text-xs', color)}>{texto}</span>
}

const dia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const coma = (v: number) => String(v).replace('.', ',')
const redondo = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const fallo = (title: string, e: unknown) => toast({ variant: 'error', title, description: errorMessage(e) })

/** En el móvil abre «Compartir» con el PDF (WhatsApp, correo…); donde no se puede, lo descarga. */
async function enviar(doc: AlbaranValorado) {
  try {
    const archivo = new File([new Uint8Array(await pdfDocumento(doc))], nombrePdf(doc), { type: 'application/pdf' })
    if (navigator.canShare?.({ files: [archivo] })) {
      await navigator.share({ files: [archivo], title: doc.numero ?? undefined })
      return
    }
    const url = URL.createObjectURL(archivo)
    const a = document.createElement('a')
    a.href = url
    a.download = archivo.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    toast({ variant: 'success', title: 'PDF descargado', description: 'Adjúntalo en el correo o en WhatsApp.' })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return
    fallo('No se pudo enviar', e)
  }
}

function Estado({ cargando, error, vacio }: { cargando: boolean; error: unknown; vacio: string | null }) {
  if (cargando) return <p className="flex items-center gap-2 p-4 text-xs text-[var(--ink-mute)]"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
  if (error) return <p className="p-4 text-xs text-[var(--coral)]">{errorMessage(error)}</p>
  return vacio ? <p className="p-4 text-xs text-[var(--ink-mute)]">{vacio}</p> : null
}

/** Documentos emitidos por AbocadosOS: corregir, agrupar albaranes y ver qué va sin factura. */
export function DocumentosPropios() {
  const hoy = hoyMadrid()
  const [pestana, setPestana] = useState<Pestana>('facturas')
  const [desde, setDesde] = useState(`${hoy.slice(0, 8)}01`)
  const [hasta, setHasta] = useState(hoy)
  return (
    <section className="ao-panel overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-[var(--line)] p-2 md:flex-row md:items-center">
        <div className="grid grid-cols-4 gap-1 md:flex">
          {PESTANAS.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={pestana === k} onClick={() => setPestana(k)}
              className={cn('h-10 whitespace-nowrap rounded-md px-1 text-xs font-semibold md:h-8 md:px-3', pestana === k ? 'bg-[var(--mint)] text-black' : 'text-[var(--ink-dim)] hover:bg-white/[.04]')}>{l}</button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 text-xs text-[var(--ink-mute)] md:ml-auto">
          {pestana === 'albaranes' ? 'Hasta el' : 'Del'}
          {pestana !== 'albaranes' && <><Input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className="h-10 min-w-0 flex-1 text-xs md:h-8 md:w-36" aria-label="Desde el día" />al</>}
          <Input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className="h-10 min-w-0 flex-1 text-xs md:h-8 md:w-36" aria-label="Hasta el día" />
        </div>
      </div>
      <Link to="/pedidos-wa?tab=pesar&nueva=1" className="m-2 flex min-h-11 items-center justify-center gap-2 rounded-md border border-[var(--mint)] px-4 text-sm font-bold text-[var(--mint)] md:inline-flex"><Plus className="h-4 w-4" /> Nueva factura o albarán</Link>
      {pestana === 'facturas' && <Facturas desde={desde} hasta={hasta} />}
      {pestana === 'albaranes' && <Albaranes hasta={hasta} />}
      {pestana === 'sin' && <SinFactura desde={desde} hasta={hasta} />}
      {pestana === 'control' && <ControlVentas desde={desde} hasta={hasta} />}
    </section>
  )
}

function FilaDocumento({ doc: d, onAbrir, sinNombre = false }: { doc: DocumentoPropio; onAbrir: () => void; sinNombre?: boolean }) {
  const detalle = d.mensual ? 'Factura del mes' : d.clase === 'rectificativa' ? 'Rectificativa' : d.corrige_id ? 'Albarán de abono' : null
  return (
    <li>
      <button type="button" onClick={onAbrir} className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-xs hover:bg-white/[.025]">
        <span className="w-10 shrink-0 tabular-nums text-[var(--ink-mute)]">{dia(d.fecha_expedicion)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-[var(--ink)]">{sinNombre ? d.numero : d.cliente.comercial || d.cliente.nombre}</span>
          <span className="block truncate text-[var(--ink-mute)]">{[sinNombre ? null : d.numero, detalle, d.motivo, d.factura_agrupada && `En la factura ${d.factura_agrupada}`].filter(Boolean).join(', ')}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className={cn('block text-sm font-semibold tabular-nums', d.total < 0 ? 'text-[var(--coral)]' : 'text-[var(--ink)]')}>{euros(d.total)}</span>
          <Cobro doc={d} />
        </span>
      </button>
    </li>
  )
}

function Paginas({ pagina, cuantos, ir }: { pagina: number; cuantos: number; ir: (p: number) => void }) {
  const ultima = Math.max(1, Math.ceil(cuantos / POR_PAGINA))
  if (ultima === 1) return null
  return (
    <div className="flex items-center justify-between gap-3 border-t border-[var(--line)] p-2 text-xs tabular-nums text-[var(--ink-mute)]">
      <Button size="sm" variant="outline" disabled={pagina <= 1} onClick={() => ir(pagina - 1)}>Anterior</Button>
      Página {pagina} de {ultima}
      <Button size="sm" variant="outline" disabled={pagina >= ultima} onClick={() => ir(pagina + 1)}>Siguiente</Button>
    </div>
  )
}

function Facturas({ desde, hasta }: { desde: string; hasta: string }) {
  const [busca, setBusca] = useState('')
  // Cambiar de fechas o de búsqueda vuelve a la primera página.
  const filtro = `${desde}|${hasta}|${busca}`
  const [vista, setVista] = useState({ filtro, pagina: 1 })
  const pagina = vista.filtro === filtro ? vista.pagina : 1
  const q = useDocumentosPagina({ desde, hasta, que: 'facturas', texto: useDeferredValue(busca.trim()), pagina })
  const [abierto, setAbierto] = useState<DocumentoPropio | null>(null)
  const { cuantos, total, falta, filas } = q.data ?? { cuantos: 0, total: 0, falta: 0, filas: [] }
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-2"><Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente o número…" className="h-10 min-w-48 flex-1 text-sm md:h-8 md:text-xs" />
        {q.data && <span className="px-1 text-xs tabular-nums text-[var(--ink-mute)]">{cuantos} {cuantos === 1 ? 'factura' : 'facturas'}: <b className="text-[var(--ink)]">{euros(total)}</b>{falta > 0 && <>, por cobrar <b className="text-[var(--amber)]">{euros(falta)}</b></>}</span>}
      </div>
      <Estado cargando={q.isLoading} error={q.error} vacio={filas.length ? null : 'No hay facturas en estas fechas.'} />
      <ul key={pagina} className={cn('max-h-[60vh] divide-y divide-[var(--line)] overflow-y-auto', q.isPlaceholderData && 'opacity-60')}>
        {filas.map((d) => <FilaDocumento key={d.id} doc={d} onAbrir={() => setAbierto(d)} />)}
      </ul>
      <Paginas pagina={pagina} cuantos={cuantos} ir={(n) => setVista({ filtro, pagina: n })} />
      {abierto && <DocumentoModal doc={abierto} onClose={() => setAbierto(null)} />}
    </>
  )
}

function DocumentoModal({ doc, onClose }: { doc: DocumentoPropio; onClose: () => void }) {
  const q = useDetalleDocumento(doc.id)
  const impresora = useImprimir(async () => [(await detalleDocumento(doc.id)).documento])
  const [corrigiendo, setCorrigiendo] = useState(false)
  const [historia, setHistoria] = useState(false)
  const d = q.data
  const puede = d && !doc.corrige_id && !d.factura_agrupada
  return (
    <Modal onClose={onClose} size="xl" ariaLabel={doc.numero}>
      <div className="space-y-3 p-4">
        <header className="flex items-start gap-3 pr-8">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-base font-semibold text-[var(--ink)]">{doc.cliente.comercial || doc.cliente.nombre}</h3>
            <p className="text-xs text-[var(--ink-mute)]">{doc.numero} · {dia(doc.fecha_expedicion)} · {euros(doc.total)}</p>
          </div>
        </header>
        <Estado cargando={q.isLoading} error={q.error} vacio={null} />
        {d && (corrigiendo ? <Correccion doc={doc} detalle={d} onHecho={onClose} /> : historia ? (
          <>
            <HistoriaDocumento id={doc.id} />
            <div className="flex justify-end"><Button variant="outline" onClick={() => setHistoria(false)}>Volver al documento</Button></div>
          </>
        ) : (
          <>
            {d.factura_agrupada && <p className="text-xs text-[var(--amber)]">Ya está en la factura {d.factura_agrupada}. Si hay un error, corrige esa factura.</p>}
            {d.albaranes && <p className="text-xs text-[var(--ink-mute)]">Albaranes: {d.albaranes.join(', ')}</p>}
            {d.correcciones.map((c) => (
              <p key={c.id} className="flex justify-between text-xs text-[var(--ink-dim)]"><span>Corregida por {c.numero} · {c.motivo}</span><span className="tabular-nums">{euros(Number(c.total))}</span></p>
            ))}
            <ul className="max-h-[45vh] overflow-y-auto text-sm text-[var(--ink-dim)]">
              {d.documento.lineas.filter((l) => l.cantidad !== 0).map((l) => (
                <li key={l.id} className="flex justify-between gap-3 border-b border-[var(--line)] py-1">
                  <span className="min-w-0 truncate">{l.producto}</span>
                  <span className="shrink-0 tabular-nums">{coma(l.cantidad)} × {coma(l.precio)} = {euros(l.base)}</span>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end">
              <Button variant="outline" onClick={() => setHistoria(true)}><History className="h-4 w-4" /> Historia</Button>
              {puede && <Button variant="outline" onClick={() => setCorrigiendo(true)}>Corregir o abonar</Button>}
              <Button variant="outline" onClick={() => void enviar(d.documento)}><Send className="h-4 w-4" /> Enviar PDF</Button>
              <Button disabled={impresora.cargando} onClick={() => void impresora.imprimir()}><Printer className="h-4 w-4" /> {impresora.listo ? 'Listo: abrir' : 'Imprimir'}</Button>
            </div>
          </>
        ))}
      </div>
    </Modal>
  )
}

function Correccion({ doc, detalle, onHecho }: { doc: DocumentoPropio; detalle: DetalleDocumento; onHecho: () => void }) {
  const rectificar = useRectificar()
  const [valores, setValores] = useState<Record<string, { cantidad: string; precio: string }>>(() =>
    Object.fromEntries(detalle.lineas.map((l) => [l.id, { cantidad: coma(l.cantidad), precio: coma(l.precio) }])))
  const [motivo, setMotivo] = useState('')
  const [concepto, setConcepto] = useState('')
  const [importe, setImporte] = useState('')
  const ivas = [...new Set(detalle.lineas.map((l) => l.iva_pct))].sort((a, b) => a - b)
  const [iva, setIva] = useState(ivas[0] ?? 4)

  // Lo que ya era una devolución sigue admitiendo su menos.
  const leer = (l: DetalleDocumento['lineas'][number], t: string) => (l.cantidad < 0 ? leerServido(t) : leerCantidad(t))
  const leidas = detalle.lineas.map((l) => ({ l, c: leer(l, valores[l.id].cantidad), p: leerCantidad(valores[l.id].precio) }))
  const cambios = leidas.filter(({ l, c, p }) => c !== l.cantidad || p !== l.precio)
  const mal = cambios.some(({ c, p }) => c === null || p === null)
  const conIva = (base: number, pct: number) => base + redondo((base * pct) / 100)
  const base = importe.trim() ? leerCantidad(importe) : null
  const diferencia = redondo(
    cambios.reduce((s, { l, c, p }) => s + conIva(redondo((c ?? 0) * (p ?? 0)), l.iva_pct) - conIva(redondo(l.cantidad * l.precio), l.iva_pct), 0)
    - (base ? conIva(base, iva) : 0))
  const descuentoMal = !!importe.trim() && (!base || !concepto.trim())
  const listo = !mal && !descuentoMal && motivo.trim().length >= 3 && (cambios.length > 0 || !!base)

  async function emitir() {
    if (!(await confirm({ title: `¿Emitir una corrección de ${euros(diferencia)}?`, description: `${doc.cliente.comercial || doc.cliente.nombre}. Una vez emitida no se puede borrar.`, confirmLabel: 'Emitir' }))) return
    try {
      const r = await rectificar.mutateAsync({
        id: doc.id,
        lineas: cambios.map(({ l, c, p }) => ({ id: l.id, cantidad: c!, precio: p! })),
        motivo: motivo.trim(),
        descuento: base ? { concepto: concepto.trim(), base, iva_pct: iva } : null,
      })
      toast({ variant: 'success', title: `Emitida ${String(r.numero)}`, description: euros(Number(r.total)) })
      onHecho()
    } catch (e) {
      fallo('No se emitió', e)
    }
  }

  const campo = 'h-9 w-20 rounded-md border bg-[var(--surface)] px-2 text-right text-sm tabular-nums text-[var(--ink)]'
  return (
    <div className="space-y-3">
      <p className="text-xs text-[var(--ink-mute)]">Pon cómo tenía que haber sido. Si devuelven el producto entero, cantidad 0.</p>
      <ul className="max-h-[42vh] overflow-y-auto">
        {detalle.lineas.map((l) => {
          const v = valores[l.id]
          const pon = (x: Partial<typeof v>) => setValores((prev) => ({ ...prev, [l.id]: { ...prev[l.id], ...x } }))
          const borde = (a: number | null, b: number) => (a === null ? 'border-[var(--coral)]' : a !== b ? 'border-[var(--mint)]' : 'border-[var(--line)]')
          return (
            <li key={l.id} className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] py-1.5">
              <span className="min-w-0 flex-1 basis-full text-sm sm:basis-36 text-[var(--ink)]">{l.producto}{l.albaran && <span className="block text-[10px] text-[var(--ink-mute)]">{l.albaran}</span>}</span>
              <input inputMode="decimal" aria-label={`Cantidad correcta de ${l.producto}`} value={v.cantidad} onChange={(e) => pon({ cantidad: e.target.value })} className={cn(campo, borde(leer(l, v.cantidad), l.cantidad))} />
              <span className="text-xs text-[var(--ink-mute)]">{l.unidad} ×</span>
              <input inputMode="decimal" aria-label={`Precio correcto de ${l.producto}`} value={v.precio} onChange={(e) => pon({ precio: e.target.value })} className={cn(campo, borde(leerCantidad(v.precio), l.precio))} />
              <span className="text-xs text-[var(--ink-mute)]">€</span>
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Input value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder="Descuento (p. ej. rappel del mes)" className="h-9 min-w-40 flex-1 text-sm" />
        <Input inputMode="decimal" value={importe} onChange={(e) => setImporte(e.target.value)} placeholder="€ sin IVA" className="h-9 w-24 text-right text-sm" aria-label="Descuento sin IVA" />
        <select value={iva} onChange={(e) => setIva(Number(e.target.value))} aria-label="IVA del descuento" className="h-9 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]">
          {ivas.map((x) => <option key={x} value={x}>IVA {coma(x)} %</option>)}
        </select>
      </div>
      <Input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (sale en el documento)" className="h-9 text-sm" />
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-[var(--ink-dim)]">Diferencia: <b className="tabular-nums text-[var(--ink)]">{euros(diferencia)}</b></span>
        <Button disabled={!listo || rectificar.isPending} onClick={() => void emitir()}>
          {rectificar.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {doc.clase === 'albaran' ? 'Emitir albarán de abono' : 'Emitir rectificativa'}
        </Button>
      </div>
    </div>
  )
}

function Albaranes({ hasta }: { hasta: string }) {
  const q = useAlbaranesPendientes(hasta)
  const inicio = (q.data ?? []).reduce((m, g) => (g.mes < m ? g.mes : m), `${hasta.slice(0, 8)}01`)
  const [vistos, setVistos] = useState<string | null>(null)
  const [pagina, setPagina] = useState(1)
  const abiertos = (q.data ?? []).find((g) => `${g.contact_id}${g.mes}` === vistos)
  const docs = useDocumentosPagina({ desde: inicio, hasta, que: 'estos', ids: abiertos?.albaranes.map((a) => a.id) })
  const ya = useDocumentosPagina({ desde: inicio, hasta, que: 'facturados', pagina })
  const porId = useMemo(() => new Map((docs.data?.filas ?? []).map((d) => [d.id, d])), [docs.data])
  const facturados = ya.data?.filas ?? []
  const [abierto, setAbierto] = useState<DocumentoPropio | null>(null)
  const facturar = useFacturarAlbaranes()
  const [enCurso, setEnCurso] = useState(false)
  const [ficha, setFicha] = useState<FichaPendiente | null>(null)
  const grupos = q.data ?? []
  const listos = grupos.filter((g) => g.ficha_lista && g.total > 0)
  const mesActual = hoyMadrid().slice(0, 7)

  async function emitir(lista: AlbaranesPendientes[]) {
    const total = lista.reduce((s, g) => s + g.total, 0)
    const title = lista.length === 1 ? `¿Emitir la factura de ${lista[0].cliente} por ${euros(total)}?` : `¿Emitir ${lista.length} facturas por ${euros(total)} en total?`
    if (!(await confirm({ title, description: 'Una vez emitida no se puede borrar.', confirmLabel: 'Emitir' }))) return
    setEnCurso(true)
    let hechas = 0
    // De una en una: si una falla, las demás salen igual.
    for (const g of lista) {
      try {
        await facturar.mutateAsync({ albaranes: g.albaranes.map((a) => a.id), total: g.total })
        hechas++
      } catch (e) {
        fallo(`${g.cliente}: no se emitió`, e)
      }
    }
    setEnCurso(false)
    if (hechas) toast({ variant: 'success', title: hechas === 1 ? 'Factura emitida' : `${hechas} facturas emitidas` })
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 p-3 text-xs text-[var(--ink-mute)]">
        <span className="min-w-0 flex-1 basis-60">Cada cliente con sus albaranes del mes. La factura lleva la fecha de hoy: hazla el último día del mes, al terminar el reparto.</span>
        <Button size="sm" disabled={!listos.length || enCurso} onClick={() => void emitir(listos)}>
          {enCurso && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Facturar todos ({listos.length})
        </Button>
      </div>
      <Estado cargando={q.isLoading} error={q.error} vacio={grupos.length ? null : 'No queda ningún albarán por facturar.'} />
      <ul className="divide-y divide-[var(--line)]">
        {grupos.map((g) => {
          const clave = `${g.contact_id}${g.mes}`
          const ver = vistos === clave
          return (
          <li key={clave}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 sm:flex-nowrap">
            <button type="button" aria-expanded={ver} onClick={() => setVistos(ver ? null : clave)} className="min-w-0 flex-1 basis-full text-left sm:basis-0">
              <p className="truncate text-sm text-[var(--ink)]">{g.cliente}</p>
              <p className="text-xs text-[var(--ink-mute)]">
                <b className="text-[var(--ink-dim)]">{ver ? 'Ocultar' : 'Ver'} {g.albaranes.length} {g.albaranes.length === 1 ? 'albarán' : 'albaranes'}</b>, del {dia(g.albaranes[0].fecha)} al {dia(g.albaranes[g.albaranes.length - 1].fecha)}
                {g.mes.slice(0, 7) < mesActual && <b className="text-[var(--amber)]"> · de un mes anterior</b>}
                {!g.ficha_lista && <b className="text-[var(--amber)]"> · faltan sus datos de factura</b>}
                {g.total <= 0 && <b className="text-[var(--amber)]"> · nada que cobrar</b>}
              </p>
            </button>
            <span className="mr-auto text-sm font-semibold tabular-nums text-[var(--ink)] sm:mr-0">{euros(g.total)}</span>
            {g.ficha_lista
              ? <Button size="sm" variant="outline" disabled={g.total <= 0 || enCurso} onClick={() => void emitir([g])}>Facturar</Button>
              : <Button size="sm" variant="outline" onClick={() => setFicha({ nombre: g.cliente, contactId: g.contact_id })}>Completar datos</Button>}
            </div>
            {ver && (
              <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)] bg-white/[.02] sm:pl-6">
                {g.albaranes.map((a) => porId.get(a.id)).map((d) => d && <FilaDocumento key={d.id} doc={d} sinNombre onAbrir={() => setAbierto(d)} />)}
                {docs.isFetching && !g.albaranes.some((a) => porId.has(a.id)) && <li className="p-3"><Loader2 className="h-4 w-4 animate-spin text-[var(--ink-mute)]" /></li>}
              </ul>
            )}
          </li>
          )
        })}
      </ul>
      {(docs.error || ya.error) && <Estado cargando={false} error={docs.error ?? ya.error} vacio={null} />}
      {facturados.length > 0 && (
        <>
          <h3 className="border-t border-[var(--line)] px-3 pb-1 pt-4 text-sm font-semibold text-[var(--ink)]">Ya facturados</h3>
          <ul className="max-h-[50vh] divide-y divide-[var(--line)] overflow-y-auto">
            {facturados.map((d) => <FilaDocumento key={d.id} doc={d} onAbrir={() => setAbierto(d)} />)}
          </ul>
          <Paginas pagina={pagina} cuantos={ya.data?.cuantos ?? 0} ir={setPagina} />
        </>
      )}
      {abierto && <DocumentoModal doc={abierto} onClose={() => setAbierto(null)} />}
      {ficha && <FichaFiscalModal ficha={ficha} onClose={() => setFicha(null)} />}
    </>
  )
}

function SinFactura({ desde, hasta }: { desde: string; hasta: string }) {
  const q = useSinDocumento(desde, hasta)
  const marcar = useMarcarSinFactura()
  const [ficha, setFicha] = useState<FichaPendiente | null>(null)
  const filas = q.data ?? []

  async function emitir(pedidoId: string, cliente: string, total: number) {
    if (!(await confirm({ title: `¿Emitir el documento de ${cliente}?`, description: `Importe preparado: ${euros(total)}.`, confirmLabel: 'Emitir' }))) return
    try {
      const r = await marcar.mutateAsync({ pedidoId, motivo: null })
      if (r.numero) toast({ variant: 'success', title: `Emitido ${String(r.numero)}` })
      else toast({ variant: 'error', title: 'Sigue sin documento', description: String(r.emision_pendiente ?? 'Este cliente está marcado para ir sin factura') })
    } catch (e) {
      fallo('No se emitió', e)
    }
  }

  return (
    <>
      <p className="p-3 text-xs text-[var(--ink-mute)]">Pedidos ya preparados que no tienen documento. Si se cobra, tiene que llevar factura o albarán.</p>
      <Estado cargando={q.isLoading} error={q.error} vacio={filas.length ? null : 'Todo lo preparado tiene su documento.'} />
      <ul className="divide-y divide-[var(--line)]">
        {filas.map((p) => (
          <li key={p.pedido_id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 sm:flex-nowrap">
            <span className="w-10 shrink-0 text-xs tabular-nums text-[var(--ink-mute)]">{dia(p.fecha)}</span>
            <div className="min-w-0 flex-1 basis-[70%] sm:basis-0">
              <p className="truncate text-sm text-[var(--ink)]">{p.cliente}</p>
              <p className={cn('text-xs', p.motivo ? 'text-[var(--ink-mute)]' : 'text-[var(--amber)]')}>{p.motivo ? MOTIVOS_SIN_FACTURA[p.motivo] : `Falta el documento${p.bloqueo ? `: ${p.bloqueo}` : ''}`}</p>
            </div>
            <span className="ml-auto text-sm tabular-nums text-[var(--ink-dim)] sm:ml-0">{euros(p.total)}</span>
            {!p.motivo && /ficha fiscal/i.test(p.bloqueo ?? '')
              ? <Button size="sm" variant="outline" onClick={() => setFicha({ nombre: p.cliente, pedidoId: p.pedido_id })}>Completar datos</Button>
              : <Button size="sm" variant="outline" disabled={marcar.isPending} onClick={() => void emitir(p.pedido_id, p.cliente, p.total)}>Emitir</Button>}
          </li>
        ))}
      </ul>
      {ficha && <FichaFiscalModal ficha={ficha} onClose={() => setFicha(null)} />}
    </>
  )
}
