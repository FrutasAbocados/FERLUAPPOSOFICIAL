import { useState } from 'react'
import { ClipboardCopy, Loader2, Plus, RotateCcw } from 'lucide-react'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { leerInventario } from '../lib/inventario'
import { leerCantidad, useAccionCompra, useListaCompra, type FilaCompra } from '../lib/nave'
import { ABREVIATURAS_FALLBACK, loadDiccionario } from '../lib/parser/diccionario'
import type { ProveedorCompra } from '../lib/queries'

const PROVEEDORES: Record<ProveedorCompra, string> = { alcalde: 'Alcalde', abasthosur: 'Abasthosur', mercado: 'Mercado', otro: 'Otro' }
const UNIDADES = ['kg', 'caja', 'saco', 'unidad', 'bolsa', 'manojo', 'bandeja', 'lecho', 'carton', 'caja_pequena']
const num = (n: number) => n.toLocaleString('es-ES', { maximumFractionDigits: 3 })
const plural = (n: number, u: string) => {
  const s = u.replace('_', ' ')
  return n <= 1 || u === 'kg' ? s : u === 'unidad' ? 'unidades' : u === 'carton' ? 'cartones' : u === 'caja_pequena' ? 'cajas pequeñas' : `${s}s`
}
const conComa = (t: string) => t.replace(/(\d)\.(\d)/g, '$1,$2')
const limpio = (p: string) => { const s = p.replace(/\s+kg$/i, '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1) }
const campo = 'h-9 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]'

/** Pedidos menos inventario, por proveedor. Todo se puede cambiar antes de copiarlo. */
export function ListaCompra({ fecha }: { fecha: string }) {
  const { data: filas = [], isLoading, error } = useListaCompra(fecha)
  const accion = useAccionCompra(fecha)
  const [extra, setExtra] = useState('')
  const alFallar = { onError: (e: unknown) => toast({ variant: 'error', title: 'No se guardó', description: errorMessage(e) }) }

  if (isLoading) return <div className="flex items-center gap-2 text-sm text-[var(--ink-mute)]"><Loader2 className="h-4 w-4 animate-spin" /> Calculando…</div>
  if (error) return <div className="text-sm text-[var(--amber)]">{errorMessage(error)}</div>

  const comprar = filas.filter((f) => f.estado === 'comprar')
  const revisar = filas.filter((f) => f.estado === 'revisar')
  const cubierto = filas.filter((f) => f.estado === 'cubierto')

  async function copiar(p: ProveedorCompra) {
    const texto = comprar.filter((f) => f.proveedor === p)
      .map((f) => f.cantidad != null && f.unidad ? `${num(f.cantidad)} ${plural(f.cantidad, f.unidad)} ${limpio(f.producto)}` : `${conComa(f.pedido ?? '')} ${limpio(f.producto)}`)
      .join('\n')
    try {
      await navigator.clipboard.writeText(texto)
      toast(revisar.length
        ? { variant: 'default', title: `Copiada, pero faltan ${revisar.length} por decidir`, description: revisar.map((f) => limpio(f.producto)).join(', ') }
        : { variant: 'success', title: `Lista de ${PROVEEDORES[p]} copiada` })
    } catch (e) {
      toast({ variant: 'error', title: 'No se pudo copiar', description: errorMessage(e) })
    }
  }

  async function anadir() {
    const { dict } = await loadDiccionario().catch(() => ({ dict: ABREVIATURAS_FALLBACK }))
    const { lineas, dudas } = leerInventario(extra, dict)
    if (lineas.length !== 1 || dudas.length || lineas[0].mucho) {
      toast({ variant: 'error', title: 'Escribe cantidad y producto', description: 'Por ejemplo: 10 cajas iceberg' })
      return
    }
    const [l] = lineas
    accion.mutate({ tipo: 'ajustar', producto: l.producto, cantidad: l.cantidad, unidad: l.unidad }, { ...alFallar, onSuccess: () => setExtra('') })
  }

  const fila = (f: FilaCompra) => (
    <div key={`${f.producto_key}|${f.cantidad}|${f.unidad}`} className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] px-3 py-1.5">
      <div className="min-w-40 flex-1">
        <div className="text-sm font-medium text-[var(--ink)]">{limpio(f.producto)}</div>
        <div className="text-xs text-[var(--ink-mute)]">
          {f.pedido ? `Piden ${conComa(f.pedido)}` : 'Añadido por ti'} · {f.inventario ? `hay ${conComa(f.inventario)}` : 'no hay'}
        </div>
      </div>
      {f.estado === 'revisar' && f.sin_peso?.map((u) => (
        <label key={u} className="flex items-center gap-1 text-xs text-[var(--amber)]">
          1 {u.replace('_', ' ')} =
          <input inputMode="decimal" aria-label={`Cuánto es 1 ${u} de ${f.producto}`} className={`${campo} w-16 text-right`}
            onBlur={(e) => { const v = leerCantidad(e.target.value); if (v) accion.mutate({ tipo: 'peso', key: f.producto_key, unidad: u, equivale: v }, alFallar) }} />
          {f.base}
        </label>
      ))}
      <input
        inputMode="decimal" aria-label={`Cantidad de ${f.producto}`} defaultValue={f.cantidad != null ? num(f.cantidad) : ''} placeholder="0"
        className={`${campo} w-20 text-right font-semibold tabular-nums`}
        onBlur={(e) => {
          if (e.target.value.trim() === '') return
          const v = leerCantidad(e.target.value)
          if (v != null && v !== f.cantidad) accion.mutate({ tipo: 'ajustar', producto: f.producto, cantidad: v, unidad: f.unidad ?? f.base ?? 'unidad' }, alFallar)
        }}
      />
      <select aria-label={`Unidad de ${f.producto}`} value={f.unidad ?? f.base ?? 'unidad'} className={campo}
        onChange={(e) => accion.mutate({ tipo: 'ajustar', producto: f.producto, cantidad: f.cantidad ?? 0, unidad: e.target.value }, alFallar)}>
        {UNIDADES.map((u) => <option key={u} value={u}>{u.replace('_', ' ')}</option>)}
      </select>
      <select aria-label={`Proveedor de ${f.producto}`} value={f.proveedor} className={campo}
        onChange={(e) => accion.mutate({ tipo: 'proveedor', key: f.producto_key, proveedor: e.target.value as ProveedorCompra }, alFallar)}>
        {Object.entries(PROVEEDORES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <button type="button" title="Volver a lo automático" aria-label={`Volver a lo automático en ${f.producto}`} disabled={!f.ajustado}
        onClick={() => accion.mutate({ tipo: 'ajustar', producto: f.producto, cantidad: null, unidad: '' }, alFallar)} className="p-1 text-[var(--ink-mute)] disabled:opacity-0">
        <RotateCcw className="h-4 w-4" />
      </button>
    </div>
  )

  return (
    <div className="space-y-3">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void anadir() }}>
        <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Pedir de más: 10 cajas iceberg" aria-label="Pedir de más" className={`${campo} flex-1`} />
        <button type="submit" disabled={!extra.trim() || accion.isPending} className="inline-flex h-9 items-center gap-1 rounded-md border border-[var(--line)] px-3 text-xs font-semibold text-[var(--ink)] disabled:opacity-40"><Plus className="h-3.5 w-3.5" /> Añadir</button>
      </form>
      {revisar.length > 0 && (
        <section className="ao-panel overflow-hidden">
          <h3 className="px-3 py-2 text-sm font-semibold text-[var(--amber)]">Decide tú · {revisar.length}</h3>
          {revisar.map(fila)}
        </section>
      )}
      {(Object.keys(PROVEEDORES) as ProveedorCompra[]).map((p) => {
        const suyas = comprar.filter((f) => f.proveedor === p)
        return suyas.length > 0 && (
          <section key={p} className="ao-panel overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2">
              <h3 className="text-sm font-semibold text-[var(--ink)]">{PROVEEDORES[p]} · {suyas.length}</h3>
              <button type="button" onClick={() => void copiar(p)} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--mint)] px-3 text-xs font-bold text-black"><ClipboardCopy className="h-3.5 w-3.5" /> Copiar para WhatsApp</button>
            </div>
            {suyas.map(fila)}
          </section>
        )
      })}
      {cubierto.length > 0 && (
        <details className="ao-panel overflow-hidden">
          <summary className="cursor-pointer px-3 py-2 text-sm text-[var(--ink-dim)]">No hace falta comprar · {cubierto.length}</summary>
          {cubierto.map(fila)}
        </details>
      )}
    </div>
  )
}
