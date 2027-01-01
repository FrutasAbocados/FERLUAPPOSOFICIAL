import { useState } from 'react'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { leerCantidad, precioAlMomento, usePonerPrecio, type NaveLinea, type NavePedido } from '../lib/nave'

const conComa = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
const MEDIDA = { kg: 'kg', ud: 'ud', doc: 'docena' } as const

/** El precio de una línea en «Del día»: se ve y, antes de pesar, administración lo cambia ahí mismo. */
export function PrecioLinea({ pedido, linea, fechaReparto }: { pedido: NavePedido; linea: NaveLinea; fechaReparto: string }) {
  const [texto, setTexto] = useState<string | null>(null)
  const poner = usePonerPrecio(fechaReparto)
  if (linea.gratis) return null
  const por = <span className="text-xs text-[var(--ink-mute)]">€/{MEDIDA[linea.medida ?? 'ud'] ?? linea.medida}</span>

  if (!precioAlMomento(pedido)) return <span className="shrink-0 tabular-nums text-[var(--ink-dim)]" title="Ya está pesado: se cambia en «Pesar»">{conComa(linea.precio) || 'sin precio'} {por}</span>

  async function guardar() {
    const precio = leerCantidad(texto ?? '')
    if (texto === null || !texto.trim() || precio === linea.precio) { setTexto(null); return }
    if (!precio) { toast({ variant: 'error', title: 'Revisa el precio', description: 'Escribe un número mayor que cero. Lo que va a 0 € se pone al pesar.' }); return }
    try {
      await poner.mutateAsync({ lineaId: linea.id, precio })
      setTexto(null)
      toast({ variant: 'success', title: `${linea.producto}: ${conComa(precio)} €, guardado` })
    } catch (e) {
      toast({ variant: 'error', title: `El precio de ${linea.producto} no se ha guardado`, description: errorMessage(e) })
    }
  }

  return (
    <label className={`flex h-9 w-28 shrink-0 items-center gap-1 rounded-md border bg-[var(--surface)] pr-2 pointer-coarse:h-11 ${texto !== null || linea.precio == null ? 'border-[var(--amber)]' : 'border-[var(--line)]'}`}>
      <input
        inputMode="decimal" aria-label={`Precio de ${linea.producto}`} placeholder="precio" disabled={poner.isPending}
        value={texto ?? conComa(linea.precio)}
        onFocus={(e) => e.target.select()} onChange={(e) => setTexto(e.target.value)} onBlur={() => void guardar()}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setTexto(null) }}
        className="h-full w-full min-w-0 rounded-md bg-transparent pl-1.5 text-right text-base tabular-nums text-[var(--ink)] disabled:opacity-50"
      />
      {por}
    </label>
  )
}
