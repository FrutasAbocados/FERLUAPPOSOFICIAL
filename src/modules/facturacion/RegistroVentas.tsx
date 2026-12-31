import { useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { errorMessage } from '@/shared/lib/errors'
import { euros } from '@/shared/lib/format'
import { toast } from '@/shared/lib/toast'
import { cn } from '@/shared/lib/utils'
import { useControl, useEnlazarNombre, useHistoriaDocumento, useNombresParecidos, type FilaControl } from './lib/documentos-queries'

const dia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const coma = (v: number) => String(v).replace('.', ',')
const momento = (iso: string, conHora: boolean) => new Date(iso).toLocaleString('es-ES', {
  timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', ...(conHora && { hour: '2-digit', minute: '2-digit' }),
})
const COLOR: Record<string, string> = { emitido: 'bg-[var(--mint)]', cobro: 'bg-[var(--mint)]', cambio: 'bg-[var(--amber)]', correccion: 'bg-[var(--coral)]' }

function Espera({ error }: { error: unknown }) {
  return error
    ? <p className="p-4 text-xs text-[var(--coral)]">{errorMessage(error)}</p>
    : <p className="flex items-center gap-2 p-4 text-xs text-[var(--ink-mute)]"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
}

/** Del pedido al cobro, y de qué compra salió cada producto. */
export function HistoriaDocumento({ id }: { id: string }) {
  const q = useHistoriaDocumento(id)
  if (!q.data) return <Espera error={q.error} />
  const { eventos, lineas } = q.data
  const cobrado = Number(q.data.cobrado)
  const falta = Math.round((Number(q.data.a_cobrar) - cobrado) * 100) / 100
  return (
    <div className="space-y-4">
      <ol className="space-y-2 ml-1 border-l border-[var(--line)] pl-3">
        {eventos.map((e, i) => (
          <li key={i} className="relative flex items-baseline gap-2 text-xs">
            <span className={cn('absolute -left-[16.5px] top-1.5 h-2 w-2 rounded-full', COLOR[e.que] ?? 'bg-[var(--ink-mute)]')} />
            <span className="w-[70px] shrink-0 tabular-nums text-[var(--ink-mute)]">{momento(e.cuando, e.que !== 'cobro')}</span>
            <span className="min-w-0 flex-1 break-words text-sm text-[var(--ink)]">{e.texto}{e.quien && <span className="block text-xs text-[var(--ink-mute)]">{e.quien}</span>}</span>
            {e.importe !== null && <span className="shrink-0 tabular-nums text-[var(--ink-dim)]">{euros(Number(e.importe))}</span>}
          </li>
        ))}
      </ol>
      <p className="text-sm">
        {falta > 0 ? <span className="text-[var(--amber)]">Falta por cobrar {euros(falta)}</span> : falta < 0
          ? <span className="text-[var(--amber)]">Cobrado de más: {euros(-falta)}</span> : <span className="text-[var(--mint)]">Cobrado entero</span>}
      </p>
      <div>
        <h4 className="mb-1 text-sm font-semibold text-[var(--ink)]">De dónde salió cada producto</h4>
        <p className="text-xs text-[var(--ink-mute)]">Se toma la compra más reciente del mismo producto antes del reparto.</p>
        <ul className="divide-y divide-[var(--line)]">
          {lineas.map((l, i) => (
            <li key={i} className="py-1.5 text-xs">
              <p className="flex justify-between gap-3 text-sm text-[var(--ink)]"><span className="min-w-0 truncate">{l.producto}</span><span className="shrink-0 tabular-nums text-[var(--ink-dim)]">{coma(Number(l.cantidad))} {l.unidad}</span></p>
              {l.compras.map((c, j) => (
                <p key={j} className="text-[var(--ink-mute)]">
                  {c.proveedor}, factura {c.factura ?? 'sin número'} del {dia(c.fecha)}, lote {c.lote ?? 'sin lote'}{c.origen && `, origen ${c.origen}`}
                </p>
              ))}
              {!l.compras.length && <p className="text-[var(--amber)]">No se sabe de qué compra salió</p>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** Se compra con otro nombre: se elige una vez y vale para siempre. */
function EnlazarCompra({ producto }: { producto: string }) {
  const [abierto, setAbierto] = useState(false)
  const q = useNombresParecidos(producto, abierto)
  const enlazar = useEnlazarNombre()
  async function elegir(compra: string) {
    try {
      const n = await enlazar.mutateAsync({ producto, compra })
      toast({ variant: 'success', title: `${producto} es ${compra}`, description: n ? `Lote encontrado en ${n} ${n === 1 ? 'venta' : 'ventas'}` : 'Se usará en las próximas ventas' })
    } catch (e) {
      toast({ variant: 'error', title: 'No se enlazó', description: errorMessage(e) })
    }
  }
  if (!abierto) return <Button size="sm" variant="outline" className="mt-1" onClick={() => setAbierto(true)}>Buscar su compra</Button>
  if (!q.data) return <Espera error={q.error} />
  if (!q.data.length) return <p className="mt-1 text-[var(--amber)]">En los últimos 60 días no hay ninguna compra parecida. Si se compró en una tienda, falta subir su factura.</p>
  return (
    <div className="mt-1.5 space-y-1.5">
      <p className="text-[var(--ink-dim)]">¿Con qué nombre lo compráis?</p>
      <div className="flex flex-wrap gap-1.5">
        {q.data.map((c) => (
          <button key={c.compra} type="button" disabled={enlazar.isPending} onClick={() => void elegir(c.compra)}
            className="min-h-9 rounded-md border border-[var(--line)] px-2 py-1 text-left text-[var(--ink)] hover:border-[var(--mint)] disabled:opacity-50">
            {c.compra} <span className="tabular-nums text-[var(--ink-mute)]">{dia(c.ultima)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

const CONTROLES: [string, string, string][] = [
  ['numeracion', 'Números que faltan en la serie', 'Numeración seguida, sin saltos'],
  ['sin_documento', 'Pesado y sin factura ni albarán', 'Todo lo pesado tiene su papel'],
  ['sin_cobro', 'Ni cobrado ni apuntado en Cobros', 'Todo está cobrado o en Cobros'],
  ['albaran_sin_facturar', 'Albaranes de meses cerrados sin factura', 'Albaranes de meses cerrados, facturados'],
  ['sin_compra', 'Productos sin compra conocida', 'Cada producto tiene su compra'],
  ['compra_sin_archivo', 'Compras sin foto ni PDF', 'Todas las compras tienen su archivo'],
  ['compra_no_cuadra', 'Compras que no suman', 'Las compras suman lo que dicen'],
  ['compra_repetida', 'Compras metidas dos veces', 'Ninguna compra repetida'],
]

/** Lo que falta para tener el periodo completo. Lo que está bien se dice en una línea. */
export function ControlVentas({ desde, hasta }: { desde: string; hasta: string }) {
  const q = useControl(desde, hasta)
  if (desde > hasta) return <p className="p-4 text-xs text-[var(--amber)]">La primera fecha es posterior a la segunda.</p>
  if (!q.data) return <Espera error={q.error} />
  const de = (tipo: string): FilaControl[] => q.data.filter((f) => f.tipo === tipo)
  const mal = CONTROLES.filter(([t]) => de(t).length)
  const bien = CONTROLES.filter(([t]) => !de(t).length)
  return (
    <div className="space-y-3 p-3">
      {mal.map(([tipo, titulo]) => (
        <details key={tipo} open={de(tipo).length <= 8} className="rounded-md border border-[var(--amber)]/35">
          <summary className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm font-semibold text-[var(--ink)]">
            {titulo}<span className="tabular-nums text-[var(--amber)]">{de(tipo).length}</span>
          </summary>
          <ul className="max-h-72 divide-y divide-[var(--line)] overflow-y-auto border-t border-[var(--line)]">
            {de(tipo).map((f, i) => (
              <li key={`${f.referencia}${f.fecha}${i}`} className="flex items-baseline gap-3 px-3 py-1.5 text-xs">
                <span className="w-10 shrink-0 tabular-nums text-[var(--ink-mute)]">{f.fecha ? dia(f.fecha) : ''}</span>
                <div className="min-w-0 flex-1"><b className="block truncate text-sm font-medium text-[var(--ink)]">{f.referencia}</b><span className="text-[var(--ink-mute)]">{f.detalle}</span>{tipo === 'sin_compra' && <div><EnlazarCompra producto={f.referencia} /></div>}</div>
                {f.importe !== null && <span className="shrink-0 tabular-nums text-[var(--ink-dim)]">{euros(f.importe)}</span>}
              </li>
            ))}
          </ul>
        </details>
      ))}
      <ul className="grid gap-x-4 gap-y-1 text-xs text-[var(--ink-dim)] sm:grid-cols-2">
        {bien.map(([tipo, , ok]) => <li key={tipo} className="flex items-center gap-2"><CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--mint)]" />{ok}</li>)}
      </ul>
    </div>
  )
}
