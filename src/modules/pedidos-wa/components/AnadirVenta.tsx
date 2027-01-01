import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ChevronRight, Loader2, Plus, X } from 'lucide-react'
import { buscarReferencias } from '@/modules/trabajadores/lib/faltas-calc'
import { confirm } from '@/shared/lib/confirm'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { leerCantidad, PAPEL, useAnadirVenta, useCatalogoNave, usePrecioDeCliente, type NavePedido, type Papel } from '../lib/nave'

/** `precio` solo si se ha escrito: si no, va el de siempre de ese cliente. */
type Fila = { n: number; producto: string; unidad: string; cantidad: string; precio?: string }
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

const POR: Record<string, string> = { kg: '€/kg', doc: '€/doc' }
const precioMalo = (f: Fila) => !!f.precio?.trim() && !((leerCantidad(f.precio) ?? 0) > 0)

/** Dos líneas fijas: el nombre arriba y debajo cantidad, unidad y precio, que así caben en cualquier móvil. */
function FilaProducto({ fila, quien, onCambiar, onQuitar }: { fila: Fila; quien: { pedidoId: string | null; clienteId: string | null }; onCambiar: (x: Partial<Fila>) => void; onQuitar: () => void }) {
  const precio = usePrecioDeCliente(quien, fila.producto, fila.unidad)
  const suyo = precio.data?.precio ?? null
  const titulo = 'mb-1 block text-xs text-[var(--ink-mute)]'
  return (
    <div className="rounded-md border border-[var(--line)] p-3">
      <div className="flex items-start gap-2">
        <b className="min-w-0 flex-1 text-base leading-6 text-[var(--ink)]">{fila.producto}</b>
        <button type="button" aria-label={`Quitar ${fila.producto}`} onClick={onQuitar} className="-mr-2 -mt-2 grid h-11 w-11 shrink-0 place-items-center text-[var(--ink-mute)]"><X className="h-5 w-5" /></button>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1.2fr)] gap-2">
        <label className="min-w-0">
          <span className={titulo}>Cantidad</span>
          <input autoFocus inputMode="decimal" aria-label={`Cantidad de ${fila.producto}`} value={fila.cantidad} onChange={(e) => onCambiar({ cantidad: e.target.value })} className={`${campo} w-full text-right text-lg tabular-nums`} />
        </label>
        <label className="min-w-0">
          <span className={titulo}>Unidad</span>
          <select aria-label={`Unidad de ${fila.producto}`} value={fila.unidad} onChange={(e) => onCambiar({ unidad: e.target.value })} className={`${campo} w-full`}>
            {UNIDADES.map((u) => <option key={u} value={u}>{u.replace('_', ' ')}</option>)}
          </select>
        </label>
        <label className="min-w-0">
          <span className={titulo}>Precio</span>
          <span className={`flex h-11 items-center rounded-md border bg-[var(--surface)] pr-2 focus-within:ring-2 focus-within:ring-[var(--mint)]/50 ${precioMalo(fila) || (precio.isSuccess && suyo === null && !fila.precio?.trim()) ? 'border-[var(--amber)]' : fila.precio !== undefined ? 'border-[var(--mint)]' : 'border-[var(--line)]'}`}>
            <input inputMode="decimal" aria-label={`Precio de ${fila.producto}`} value={fila.precio ?? (suyo === null ? '' : String(suyo).replace('.', ','))}
              onFocus={(e) => e.target.select()} onChange={(e) => onCambiar({ precio: e.target.value })}
              onBlur={() => { if (fila.precio !== undefined && !fila.precio.trim()) onCambiar({ precio: undefined }) }}
              style={{ outline: 'none', boxShadow: 'none' }} className="h-full w-full min-w-0 rounded-md bg-transparent pl-2 text-right text-lg tabular-nums text-[var(--ink)]" />
            <span aria-hidden className="shrink-0 pl-1 text-xs text-[var(--ink-mute)]">{precio.isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : POR[precio.data?.medida ?? ''] ?? '€/ud'}</span>
          </span>
        </label>
      </div>
      {precioMalo(fila) ? <p className="mt-1.5 text-xs text-[var(--amber)]">Ese precio no vale: escribe un número mayor que cero.</p>
        : precio.isSuccess && suyo === null && !fila.precio?.trim() ? <p className="mt-1.5 text-xs text-[var(--amber)]">Sin precio para este cliente. Ponlo ahora o te lo pedirá al pesar.</p>
        : precio.isError && !fila.precio?.trim() ? <p className="mt-1.5 text-xs text-[var(--ink-mute)]">No se ha podido mirar el precio. Sale al pesar.</p> : null}
    </div>
  )
}

/** Venta sin WhatsApp, o productos de más en un pedido abierto. A pantalla completa; después se pesa y se confirma como cualquier otro. */
export function AnadirVenta({ fecha, esAdmin = false, pedido, pedidos = [], onHecho, onAbrir, onCancelar }: {
  fecha: string
  /** Elige factura o albarán para esta venta; el equipo solo ve cuál sale. */
  esAdmin?: boolean
  pedido?: NavePedido
  pedidos?: NavePedido[]
  onHecho: (pedidoId: string) => void
  /** Ir al pedido que ese cliente ya tiene abierto. */
  onAbrir?: (pedidoId: string) => void
  onCancelar: () => void
}) {
  const catalogo = useCatalogoNave()
  const anadir = useAnadirVenta(fecha)
  const [cliente, setCliente] = useState<string | null>(null)
  const [elegido, setElegido] = useState<Papel | null>(null)
  const [filas, setFilas] = useState<Fila[]>([])
  const clientes = catalogo.data?.clientes ?? []
  const productos = catalogo.data?.productos ?? []
  const ficha = clientes.find((c) => c.nombre === cliente)
  const deFicha = ficha?.papel
  const papel = elegido ?? deFicha
  const quien = { pedidoId: pedido?.id ?? null, clienteId: pedido ? null : ficha?.id ?? null }
  const abierto = pedido ? undefined : pedidos.find((p) => p.cliente === cliente && !p.documento)
  const listo = (pedido || cliente) && filas.length > 0 && filas.every((f) => (leerCantidad(f.cantidad) ?? 0) > 0 && !precioMalo(f))
  const cambiar = (n: number, x: Partial<Fila>) => setFilas((fs) => fs.map((f) => (f.n === n ? { ...f, ...x } : f)))

  const guardar = () => anadir.mutate(
    {
      ...quien,
      papel: esAdmin && elegido && elegido !== deFicha ? elegido : null,
      lineas: filas.map((f) => ({ producto: f.producto, unidad: f.unidad, cantidad: leerCantidad(f.cantidad)!, ...(f.precio?.trim() ? { precio: leerCantidad(f.precio)! } : {}) })),
    },
    { onSuccess: onHecho, onError: (e) => toast({ variant: 'error', title: 'No se añadió', description: errorMessage(e) }) },
  )
  // Un toque en la X no tira lo que ya se ha escrito.
  const dejar = async (seguir: () => void) => {
    if (anadir.isPending) return
    if (!filas.length || await confirm({ title: '¿Salir sin añadir?', description: 'Se pierden los productos que has puesto aquí.', confirmLabel: 'Salir', cancelLabel: 'Seguir aquí' })) seguir()
  }

  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) void dejar(onCancelar) }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
        <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).querySelector('input')?.focus() }} onPointerDownOutside={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}
          className="fixed inset-0 z-50 flex flex-col bg-[var(--panel)] pt-[env(safe-area-inset-top)] outline-none md:inset-auto md:left-1/2 md:top-1/2 md:h-[min(46rem,calc(100dvh-3rem))] md:w-[36rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[var(--radius-lg)] md:border md:border-[var(--line)] md:pt-0">
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--line)] py-1 pl-4 pr-1">
            <Dialog.Title className="min-w-0 truncate text-lg font-semibold text-[var(--ink)]">{pedido ? `Añadir a ${pedido.cliente}` : 'Nueva factura o albarán'}</Dialog.Title>
            <button type="button" onClick={() => void dejar(onCancelar)} aria-label="Cerrar" className="grid h-12 w-12 shrink-0 place-items-center text-[var(--ink-dim)]"><X className="h-6 w-6" /></button>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4">
            {catalogo.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
            {catalogo.error && <p className="text-sm text-[var(--amber)]">{errorMessage(catalogo.error)}</p>}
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
            {abierto && onAbrir && (
              <button type="button" onClick={() => void dejar(() => onAbrir(abierto.id))} className="flex min-h-12 w-full items-center gap-2 rounded-md border border-[var(--amber)] px-3 py-2 text-left text-sm text-[var(--amber)]">
                <span className="min-w-0 flex-1"><b className="block">Ya tiene un pedido abierto este día</b><span className="text-xs">Si es de lo mismo, toca aquí y añádelo en ese.</span></span>
                <ChevronRight className="h-5 w-5 shrink-0" />
              </button>
            )}
            {filas.map((f) => <FilaProducto key={f.n} fila={f} quien={quien} onCambiar={(x) => cambiar(f.n, x)} onQuitar={() => setFilas((fs) => fs.filter((y) => y.n !== f.n))} />)}
            {(pedido || cliente) && (
              <Buscador opciones={productos.map((p) => p.nombre)} etiqueta="Buscar producto" libre
                onElegir={(nombre) => setFilas((fs) => [...fs, { n: (fs.at(-1)?.n ?? 0) + 1, producto: nombre, unidad: productos.find((p) => p.nombre === nombre)?.unidad ?? 'kg', cantidad: '' }])} />
            )}
          </div>
          <div className="shrink-0 border-t border-[var(--line)] p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <button type="button" onClick={guardar} disabled={!listo || anadir.isPending} className="flex h-12 w-full items-center justify-center gap-2 rounded-md bg-[var(--mint)] px-4 text-base font-bold text-black disabled:opacity-50">
              {anadir.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Añadir{filas.length > 1 ? ` ${filas.length} productos` : ''}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
