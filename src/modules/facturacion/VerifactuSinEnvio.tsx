import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ChevronDown, Download, FileText, Link2, Send, ShieldCheck } from 'lucide-react'
import { Modal } from '@/shared/components/Modal'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { confirm } from '@/shared/lib/confirm'
import { errorMessage } from '@/shared/lib/errors'
import { supabase } from '@/shared/lib/supabase'
import { toast } from '@/shared/lib/toast'
import type { EstadoVerifactu } from './lib/declaracion'

type Que = 'facturas' | 'eventos'
type Eslabon = { seq: number; clase: string; tipo: string | null; numero: string | null; importe: string | null; generado: string; huella: string; enlaza: boolean; en_hora: boolean }
type Revision = Record<Que, { registros: number; total: number; hallazgos: { seq: number; detalle: string; factura: { numero: string } | null }[] }>
const EVENTOS: Record<string, string> = { '01': 'Arranque sin envío', '02': 'Fin sin envío', '03': 'Comprobación de facturas', '04': 'Fallo en una factura', '05': 'Comprobación de eventos',
  '06': 'Fallo en un evento', '08': 'Facturas exportadas', '09': 'Eventos exportados', '10': 'Resumen', '90': 'Otro' }
const euros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
const hora = (iso: string) => new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Madrid' }).format(new Date(iso))
const dia = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(d)
const esteMes = () => ({ desde: `${dia(new Date()).slice(0, 8)}01`, hasta: dia(new Date()) })

/** El motivo que da la función, no el genérico de la librería. */
async function firma<T>(body: object): Promise<T> {
  const { data, error } = await supabase.functions.invoke('verifactu-firma', { body })
  if (!error) return data as T
  const motivo = await (error as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null
  throw motivo?.error ? new Error(motivo.error) : error
}

function Cadena({ onClose }: { onClose: () => void }) {
  const [que, setQue] = useState<Que>('facturas')
  const [paginas, setPaginas] = useState<(number | null)[]>([null])
  const antes = paginas[paginas.length - 1]
  const { data, isPending, error } = useQuery({
    queryKey: ['facturacion', 'verifactu', 'cadena', que, antes],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<Eslabon[]> => {
      const { data: filas, error: fallo } = await supabase.rpc('verifactu_cadena_ver', { p_que: que, p_antes_de: antes })
      if (fallo) throw fallo
      return filas as Eslabon[]
    },
  })
  return (
    <Modal size="2xl" onClose={onClose} ariaLabel="Cadena de registros">
      <div className="space-y-3 p-4 text-xs">
        <div className="flex gap-2">
          {(['facturas', 'eventos'] as const).map((q) => (
            <Button key={q} size="sm" variant={q === que ? 'primary' : 'outline'} aria-pressed={q === que} onClick={() => { setQue(q); setPaginas([null]) }}>{q === 'facturas' ? 'Facturas' : 'Eventos'}</Button>
          ))}
        </div>
        {error ? <p className="text-[var(--coral)]">No se pudo cargar: {errorMessage(error)}</p> : isPending ? <p className="text-[var(--ink-mute)]">Cargando…</p> : (
          <ol className="max-h-[60vh] divide-y divide-[var(--line)] overflow-y-auto border-y border-[var(--line)]">
            {data.length === 0 && <li className="py-3 text-[var(--ink-mute)]">Todavía no hay registros.</li>}
            {data.map((r) => (
              <li key={r.seq} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
                <span className="w-10 tabular-nums text-[var(--ink-mute)]">{r.seq}</span>
                <strong className="min-w-0 flex-1 truncate tabular-nums text-[var(--ink)]">{que === 'eventos' ? EVENTOS[r.tipo ?? ''] ?? r.tipo : `${r.clase === 'anulacion' ? 'Anulación de ' : ''}${r.numero}`}</strong>
                {r.importe && <span className="tabular-nums text-[var(--ink-dim)]">{euros.format(Number(r.importe))}</span>}
                <span className="tabular-nums text-[var(--ink-mute)]">{hora(r.generado)}</span>
                <span className="w-24 truncate font-mono text-[var(--ink-mute)]" title={r.huella}>{r.huella.slice(0, 12)}</span>
                <span className={r.enlaza && r.en_hora ? 'text-[var(--mint)]' : 'text-[var(--coral)]'}>{!r.enlaza ? 'No enlaza' : !r.en_hora ? 'Hora mal' : 'Enlaza'}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="flex justify-between gap-2">
          <Button size="sm" variant="outline" disabled={!data || data.length < 25} onClick={() => setPaginas([...paginas, data![data!.length - 1].seq])}>Anteriores</Button>
          <Button size="sm" variant="outline" disabled={paginas.length === 1} onClick={() => setPaginas(paginas.slice(0, -1))}>Posteriores</Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}>Cerrar</Button>
        </div>
      </div>
    </Modal>
  )
}

function Periodo({ para, onClose, refrescar }: { para: 'exportar' | 'requerimiento'; onClose: () => void; refrescar: () => void }) {
  const [{ desde, hasta }, setFechas] = useState(esteMes)
  const [referencia, setReferencia] = useState('')
  const exportar = useMutation({
    mutationFn: async () => {
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      let total = 0
      for (const que of ['facturas', 'eventos'] as const) {
        const { data, error } = await supabase.rpc('verifactu_exportar', { p_que: que, p_desde: desde, p_hasta: hasta })
        if (error) throw error
        for (const f of data as { nombre: string; xml: string }[]) { zip.file(`${que}/${f.nombre}`, f.xml); total++ }
      }
      if (!total) throw new Error('No hay registros en esas fechas')
      const url = URL.createObjectURL(await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }))
      const a = document.createElement('a')
      a.href = url; a.download = `registros-facturacion_${desde}_${hasta}.zip`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      return total
    },
    onSuccess: (n) => { toast({ variant: 'success', title: `${n} registros exportados` }); onClose() },
    onError: (e) => toast({ variant: 'error', title: 'No se pudo exportar', description: errorMessage(e) }),
    onSettled: refrescar,
  })
  const enviar = useMutation({
    mutationFn: () => firma<{ enviados: number; rechazados: string[] }>({ accion: 'requerimiento', desde, hasta, referencia }),
    onSuccess: (r) => {
      toast(r.rechazados.length ? { variant: 'error', title: `${r.enviados} enviados, ${r.rechazados.length} con observaciones`, description: r.rechazados.slice(0, 3).join(' · ') } : { variant: 'success', title: `${r.enviados} registros enviados a Hacienda` })
      onClose()
    },
    onError: (e) => toast({ variant: 'error', title: 'No se pudo enviar', description: errorMessage(e) }),
    onSettled: refrescar,
  })
  const ocupado = exportar.isPending || enviar.isPending, req = para === 'requerimiento'
  const listo = !!desde && !!hasta && desde <= hasta && (!req || /^[A-Za-z0-9-]{1,18}$/.test(referencia.trim()))
  return (
    <Modal size="md" onClose={onClose} ariaLabel={req ? 'Responder a un requerimiento' : 'Exportar registros'}>
      <form className="space-y-3 p-4 text-xs text-[var(--ink-mute)]" onSubmit={async (ev) => {
        ev.preventDefault()
        if (!req) return exportar.mutate()
        if (await confirm({ title: 'Enviar a Hacienda', description: `Se envían los registros del ${desde} al ${hasta}. No se puede deshacer.`, confirmLabel: 'Enviar' })) enviar.mutate()
      }}>
        <p>{req ? 'Solo si Hacienda os ha pedido los registros por escrito.' : 'Un ZIP con las facturas y los eventos firmados, tal y como se guardaron.'}</p>
        <div className="grid grid-cols-2 gap-2">
          <label>Desde<Input type="date" value={desde} onChange={(e) => setFechas({ desde: e.target.value, hasta })} /></label>
          <label>Hasta<Input type="date" value={hasta} onChange={(e) => setFechas({ desde, hasta: e.target.value })} /></label>
        </div>
        {req && <label className="block">Referencia del requerimiento<Input value={referencia} maxLength={18} onChange={(e) => setReferencia(e.target.value)} /></label>}
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" size="sm" disabled={!listo || ocupado}>{ocupado ? 'Un momento…' : req ? 'Enviar a Hacienda' : 'Descargar'}</Button>
        </div>
      </form>
    </Modal>
  )
}

/** NO VERI*FACTU: los registros se guardan firmados y no salen de aquí. */
export function SinEnvio({ e, clave, verDeclaracion }: { e: EstadoVerifactu; clave: readonly string[]; verDeclaracion: () => void }) {
  const client = useQueryClient()
  const [ahora] = useState(() => Date.now())
  const [opciones, setOpciones] = useState(false)
  const [abierto, setAbierto] = useState<'cadena' | 'exportar' | 'requerimiento' | null>(null)
  const refrescar = () => void client.invalidateQueries({ queryKey: clave })
  const comprobar = useMutation({
    mutationFn: () => firma<Revision>({ accion: 'comprobar' }),
    onSuccess: (r) => {
      const malos = [...r.facturas.hallazgos, ...r.eventos.hallazgos]
      toast(malos.length ? { variant: 'error', title: `${r.facturas.total + r.eventos.total} fallos`, description: malos.slice(0, 3).map((h) => `${h.factura?.numero ?? `Evento ${h.seq}`}: ${h.detalle}`).join(' · ') }
        : { variant: 'success', title: 'Todo correcto', description: `${r.facturas.registros} facturas y ${r.eventos.registros} eventos` })
    },
    onError: (x) => toast({ variant: 'error', title: 'No se pudo comprobar', description: errorMessage(x) }),
    onSettled: refrescar,
  })
  const { facturas, eventos } = e.comprobaciones
  const alarmas = [facturas, eventos].filter((c) => c.alarma_seq !== null)
  const caduca = e.certificado_caduca ? Math.floor((Date.parse(e.certificado_caduca) - ahora) / 86_400_000) : null
  const Icono = alarmas.length ? AlertTriangle : CheckCircle2
  return (
    <section className={`ao-panel overflow-hidden ${alarmas.length ? 'border-[var(--coral)]' : ''}`} aria-label="Registros de facturación">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 text-xs text-[var(--ink-mute)]">
        <span className="flex min-w-0 items-center gap-2">
          <Icono className={`h-4 w-4 shrink-0 ${alarmas.length ? 'text-[var(--coral)]' : 'text-[var(--mint)]'}`} />
          <span><strong className="text-[var(--ink)]">Facturas firmadas.</strong> No se envían a Hacienda.</span>
        </span>
        {e.entorno === 'pruebas' && <strong className="text-[var(--amber)]">En pruebas, sin validez</strong>}
        <span className="tabular-nums">{e.total} registradas</span>
        {facturas.ultima_at && <span className="tabular-nums">Comprobadas: {hora(facturas.ultima_at)}</span>}
        {caduca !== null && caduca < 60 && <strong className="tabular-nums text-[var(--amber)]">{caduca < 0 ? 'Certificado caducado' : `El certificado caduca en ${caduca} días`}</strong>}
        <button type="button" aria-expanded={opciones} onClick={() => setOpciones((v) => !v)} className="ml-auto inline-flex h-9 items-center gap-1 px-1 font-semibold text-[var(--ink-dim)] hover:text-[var(--ink)] md:h-8">
          Registros <ChevronDown className={`h-3.5 w-3.5 transition-transform ${opciones ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {opciones && (
        <span className="grid grid-cols-2 gap-2 border-t border-[var(--line)] p-3 md:flex md:flex-wrap">
          <Button size="sm" variant="outline" className="h-9 md:h-8" disabled={comprobar.isPending} onClick={() => comprobar.mutate()}><ShieldCheck className="h-3.5 w-3.5" /> {comprobar.isPending ? 'Comprobando…' : 'Comprobar'}</Button>
          <Button size="sm" variant="outline" className="h-9 md:h-8" onClick={() => setAbierto('cadena')}><Link2 className="h-3.5 w-3.5" /> Cadena</Button>
          <Button size="sm" variant="outline" className="h-9 md:h-8" onClick={() => setAbierto('exportar')}><Download className="h-3.5 w-3.5" /> Exportar</Button>
          <Button size="sm" variant="outline" className="h-9 md:h-8" onClick={() => setAbierto('requerimiento')}><Send className="h-3.5 w-3.5" /> Requerimiento</Button>
          <Button size="sm" variant="outline" className="col-span-2 h-9 md:h-8" onClick={verDeclaracion}><FileText className="h-3.5 w-3.5" /> Declaración responsable</Button>
        </span>
      )}
      {alarmas.map((c) => (
        <p key={c.alarma_seq} role="alert" className="border-t border-[var(--line)] px-3 py-2 text-xs text-[var(--coral)]">
          <strong>{c === facturas ? 'Una factura' : 'Un evento'} ya no es como se guardó</strong> (registro {c.alarma_seq}, {hora(c.alarma_at!)}): {c.alarma_detalle}. Se puede seguir facturando; avisad a LumoTech.
        </p>
      ))}
      {abierto === 'cadena' && <Cadena onClose={() => setAbierto(null)} />}
      {(abierto === 'exportar' || abierto === 'requerimiento') && <Periodo para={abierto} onClose={() => setAbierto(null)} refrescar={refrescar} />}
    </section>
  )
}
