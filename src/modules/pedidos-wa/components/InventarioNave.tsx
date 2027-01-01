import { useEffect, useState } from 'react'
import { Boxes, Check, Loader2 } from 'lucide-react'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { leerInventario } from '../lib/inventario'
import { useGuardarInventarioNave } from '../lib/nave'
import { ABREVIATURAS_FALLBACK, loadDiccionario } from '../lib/parser/diccionario'
import { useInventarioDelDia } from '../lib/queries'

const llevarAqui = (el: HTMLTextAreaElement | null) => el?.scrollIntoView({ block: 'center' })

/** Inventario al acabar los pedidos, antes de salir de ruta. De aquí sale la lista de compra. */
export function InventarioNave({ fecha, abrir = false }: { fecha: string; abrir?: boolean }) {
  const { data: guardado, isLoading, error } = useInventarioDelDia(fecha)
  const guardar = useGuardarInventarioNave(fecha)
  const [escrito, setTexto] = useState<string | null | undefined>(undefined)
  // Desde el aviso se llega con el cuadro ya abierto, salvo que otro lo haya subido mientras.
  const texto = escrito === undefined ? (abrir && !isLoading && !guardado ? '' : null) : escrito
  const [dict, setDict] = useState<Record<string, string>>(ABREVIATURAS_FALLBACK)
  const abierto = texto !== null
  useEffect(() => { if (abierto) void loadDiccionario().then((d) => setDict(d.dict)) }, [abierto])

  if (error) return <div className="text-xs text-[var(--amber)]">Inventario: {errorMessage(error)}</div>
  if (isLoading) return null
  if (texto === null) {
    return (
      <button type="button" onClick={() => setTexto(guardado?.texto_original ?? '')} className="ao-panel flex min-h-12 w-full items-center gap-2 px-3 text-left text-sm text-[var(--ink)]">
        {guardado ? <Check className="h-5 w-5 shrink-0 text-[var(--mint)]" /> : <Boxes className="h-5 w-5 shrink-0 text-[var(--amber)]" />}
        <span className="font-semibold">{guardado ? 'Inventario subido' : 'Hacer inventario'}</span>
        <span className="ml-auto text-xs text-[var(--ink-mute)]">
          {guardado
            ? `${new Date(guardado.updated_at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} · ${guardado.lineas.length} productos`
            : 'Antes de salir de ruta'}
        </span>
      </button>
    )
  }

  const { lineas, dudas } = leerInventario(texto, dict)
  return (
    <section className="ao-panel space-y-2 p-3">
      <h3 className="text-sm font-semibold text-[var(--ink)]">Inventario: lo que queda en cámara</h3>
      <textarea
        autoFocus
        ref={llevarAqui}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        rows={8}
        maxLength={20000}
        aria-label="Inventario"
        placeholder={'Pega aquí el inventario, un producto por línea:\n2 c naranja\n5 kg fresa\n8 rúcula'}
        className="w-full rounded-md border border-[var(--line)] bg-[var(--surface)] p-2 text-base text-[var(--ink)]"
      />
      {dudas.length > 0 && (
        <div className="text-xs text-[var(--amber)]">
          <b>No se entiende y no se subirá:</b> {dudas.join(' · ')}
        </div>
      )}
      {lineas.length > 0 && (
        <ul className="grid gap-x-6 text-sm text-[var(--ink-dim)] md:grid-cols-2">
          {lineas.map((l, i) => (
            <li key={i} className="flex justify-between gap-3 border-b border-[var(--line)] py-1">
              <span className="truncate">{l.producto}</span>
              <span className="shrink-0 tabular-nums">{l.mucho ? 'de sobra' : `${l.cantidad.toLocaleString('es-ES', { maximumFractionDigits: 3 })} ${l.unidad.replace('_', ' ')}`}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setTexto(null)} className="h-12 rounded-md px-4 text-sm text-[var(--ink-dim)]">Cancelar</button>
        <button
          type="button"
          disabled={!lineas.length || guardar.isPending}
          onClick={() => guardar.mutate({ texto, lineas }, {
            onSuccess: () => { setTexto(null); toast({ variant: 'success', title: `Inventario subido: ${lineas.length} productos` }) },
            onError: (e) => toast({ variant: 'error', title: 'No se subió el inventario', description: errorMessage(e) }),
          })}
          className="inline-flex h-12 items-center gap-2 rounded-md bg-[var(--mint)] px-4 text-sm font-bold text-black disabled:opacity-40"
        >
          {guardar.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {dudas.length ? `Subir sin ${dudas.length === 1 ? 'esa línea' : `esas ${dudas.length} líneas`}` : 'Subir inventario'}
        </button>
      </div>
    </section>
  )
}
