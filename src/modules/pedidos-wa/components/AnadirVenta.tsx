import { useState } from 'react'
import { Loader2, Plus, X } from 'lucide-react'
import { buscarReferencias } from '@/modules/trabajadores/lib/faltas-calc'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { leerCantidad, PAPEL, useAnadirVenta, useCatalogoNave, type NavePedido, type Papel } from '../lib/nave'

type Fila = { producto: string; unidad: string; cantidad: string }
const UNIDADES = ['kg', 'unidad', 'caja', 'caja_pequena', 'bolsa', 'manojo', 'saco', 'bandeja', 'carton', 'lecho']
const campo = 'h-11 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]'

export function Buscador({ opciones, etiqueta, onElegir, libre = false }: { opciones: string[]; etiqueta: string; onElegir: (nombre: string) => void; libre?: boolean }) {
  const [texto, setTexto] = useState('')
  const hallados = buscarReferencias(opciones, texto, 6)
  const nuevo = texto.trim()
  const puedeNuevo = libre && nuevo.length > 2 && !hallados.some((h) => h.toLowerCase() === nuevo.toLowerCase())
  const elegir = (nombre: string) => { onElegir(nombre); setTexto('') }
  return (
    <div>
      <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={etiqueta} aria-label={etiqueta} autoComplete="off" className={`${campo} w-full`} />
      {texto.trim() && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          {puedeNuevo && (
            <button type="button" onClick={() => elegir(nuevo)} className="min-h-11 w-full rounded-md border border-[var(--mint)] px-3 text-left text-sm text-[var(--ink)]">
              <b className="text-[var(--mint)]">Crear «{nuevo}»</b> <span className="text-xs text-[var(--ink-mute)]">producto nuevo, tal como lo escribes</span>
            </button>
          )}
          {hallados.map((h) => (
            <button key={h} type="button" onClick={() => elegir(h)} className="min-h-10 rounded-md border border-[var(--line)] px-3 text-left text-sm text-[var(--ink)]">{h}</button>
          ))}
          {!libre && !hallados.length && <span className="text-xs text-[var(--ink-mute)]">No aparece. Pide a administración que lo dé de alta.</span>}
        </div>
      )}
    </div>
  )
}

/** Venta sin WhatsApp, o productos de más en un pedido abierto. Después se pesa y se confirma como cualquier otro. */
export function AnadirVenta({ fecha, esAdmin = false, pedido, pedidos = [], onHecho, onCancelar }: {
  fecha: string
  /** Elige factura o albarán para esta venta; el equipo solo ve cuál sale. */
  esAdmin?: boolean
  pedido?: NavePedido
  pedidos?: NavePedido[]
  onHecho: (pedidoId: string) => void
  onCancelar: () => void
}) {
  const catalogo = useCatalogoNave()
  const anadir = useAnadirVenta(fecha)
  const [cliente, setCliente] = useState<string | null>(null)
  const [elegido, setElegido] = useState<Papel | null>(null)
  const [filas, setFilas] = useState<Fila[]>([])
  const clientes = catalogo.data?.clientes ?? []
  const productos = catalogo.data?.productos ?? []
  const deFicha = clientes.find((c) => c.nombre === cliente)?.papel
  const papel = elegido ?? deFicha
  const abierto = !pedido && pedidos.some((p) => p.cliente === cliente && !p.documento)
  const listo = (pedido || cliente) && filas.length > 0 && filas.every((f) => (leerCantidad(f.cantidad) ?? 0) > 0)
  const cambiar = (i: number, x: Partial<Fila>) => setFilas((fs) => fs.map((f, k) => (k === i ? { ...f, ...x } : f)))

  const guardar = () => anadir.mutate(
    {
      pedidoId: pedido?.id ?? null,
      clienteId: pedido ? null : clientes.find((c) => c.nombre === cliente)?.id ?? null,
      papel: esAdmin && elegido && elegido !== deFicha ? elegido : null,
      lineas: filas.map((f) => ({ producto: f.producto, unidad: f.unidad, cantidad: leerCantidad(f.cantidad)! })),
    },
    { onSuccess: onHecho, onError: (e) => toast({ variant: 'error', title: 'No se añadió', description: errorMessage(e) }) },
  )

  return (
    <div className="ao-panel space-y-2 p-3">
      <div className="flex items-center justify-between text-sm font-semibold text-[var(--ink)]">
        {pedido ? 'Añadir productos' : 'Nueva factura o albarán'}
        <button type="button" onClick={onCancelar} aria-label="Cerrar" className="grid h-10 w-10 place-items-center text-[var(--ink-mute)]"><X className="h-4 w-4" /></button>
      </div>
      {catalogo.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
      {catalogo.error && <p className="text-xs text-[var(--amber)]">{errorMessage(catalogo.error)}</p>}
      {!pedido && (cliente
        ? <button type="button" onClick={() => { setCliente(null); setElegido(null) }} className={`${campo} w-full text-left font-semibold`}>{cliente} <span className="text-xs font-normal text-[var(--ink-mute)]">(cambiar)</span></button>
        : <Buscador opciones={clientes.map((c) => c.nombre)} etiqueta="Buscar cliente" onElegir={setCliente} />)}
      {!pedido && cliente && deFicha !== undefined && (papel && esAdmin ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--ink-dim)]">
          Saldrá
          <div role="group" aria-label="Papel de esta venta" className="flex rounded-md border border-[var(--line)] p-0.5">
            {(['factura', 'albaran'] as const).map((x) => (
              <button key={x} type="button" aria-pressed={papel === x} onClick={() => setElegido(x)}
                className={`h-10 rounded px-4 text-sm font-semibold ${papel === x ? 'bg-[var(--mint)]/15 text-[var(--mint)]' : 'text-[var(--ink-dim)]'}`}>{PAPEL[x]}</button>
            ))}
          </div>
          {elegido && elegido !== deFicha && <span className="text-xs text-[var(--amber)]">Solo en esta venta</span>}
        </div>
      ) : (
        <p className="text-sm text-[var(--ink-dim)]">{papel ? <>Saldrá <b className="text-[var(--mint)]">{PAPEL[papel].toLowerCase()}</b></> : 'Este cliente va sin factura ni albarán de aquí'}</p>
      ))}
      {abierto && <p className="text-xs text-[var(--amber)]">Ya tiene un pedido abierto este día. Si es de lo mismo, ábrelo y añade ahí el producto.</p>}
      {filas.map((f, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 basis-40 text-sm text-[var(--ink)]">{f.producto}</span>
          <input inputMode="decimal" aria-label={`Cantidad de ${f.producto}`} value={f.cantidad} onChange={(e) => cambiar(i, { cantidad: e.target.value })} className={`${campo} w-20 text-right text-lg tabular-nums`} />
          <select aria-label={`Unidad de ${f.producto}`} value={f.unidad} onChange={(e) => cambiar(i, { unidad: e.target.value })} className={campo}>
            {UNIDADES.map((u) => <option key={u} value={u}>{u.replace('_', ' ')}</option>)}
          </select>
          <button type="button" aria-label={`Quitar ${f.producto}`} onClick={() => setFilas(filas.filter((_, k) => k !== i))} className="grid h-11 w-9 place-items-center text-[var(--ink-mute)]"><X className="h-4 w-4" /></button>
        </div>
      ))}
      {(pedido || cliente) && (
        <Buscador opciones={productos.map((p) => p.nombre)} etiqueta="Buscar producto" libre
          onElegir={(nombre) => setFilas((fs) => [...fs, { producto: nombre, unidad: productos.find((p) => p.nombre === nombre)?.unidad ?? 'kg', cantidad: '' }])} />
      )}
      <button type="button" onClick={guardar} disabled={!listo || anadir.isPending} className="ml-auto flex h-12 items-center gap-2 rounded-md bg-[var(--mint)] px-4 text-sm font-bold text-black disabled:opacity-50">
        {anadir.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Añadir
      </button>
    </div>
  )
}
