import { useQuery } from '@tanstack/react-query'
import { Check, Loader2 } from 'lucide-react'
import { useEmisionPropiaActiva } from '@/modules/pedidos-wa/lib/nave'
import { errorMessage } from '@/shared/lib/errors'
import { euros } from '@/shared/lib/format'
import { supabase } from '@/shared/lib/supabase'

type Factura = { numero: string; fecha: string; importe: number }

/** Facturas pendientes de un cliente para elegir cuáles paga; devuelve las elegidas y lo que suman. */
export function FacturasPendientes({ contactId, elegidas, onChange }: {
  contactId: string | null
  elegidas: string[]
  onChange: (numeros: string[], suma: number) => void
}) {
  const { data: activa = false } = useEmisionPropiaActiva()
  const { data: facturas = [], isLoading, error } = useQuery({
    queryKey: ['cobros', 'pendientes-reparto', contactId] as const,
    enabled: activa && !!contactId,
    queryFn: async (): Promise<Factura[]> => {
      const { data, error: e } = await supabase.rpc('repartos_facturas_pendientes', { p_contact_id: contactId, p_incluir: elegidas })
      if (e) throw e
      return ((data ?? []) as Factura[]).map((f) => ({ ...f, importe: Number(f.importe) }))
    },
  })
  if (!activa) return null
  if (!contactId) return <p className="mt-2 text-xs text-[var(--amber)]">Elige el cliente en el buscador para ver sus facturas pendientes.</p>
  if (isLoading) return <Loader2 className="mt-2 h-4 w-4 animate-spin text-[var(--color-ink-3)]" />
  if (error) return <p className="mt-2 text-xs text-[var(--amber)]">{errorMessage(error)}</p>
  if (!facturas.length) return <p className="mt-2 text-xs text-[var(--color-ink-3)]">No tiene facturas pendientes en Cobros. Pon el importe a mano.</p>

  const cambiar = (numero: string) => {
    const nuevas = facturas.filter((f) => (f.numero === numero ? !elegidas.includes(numero) : elegidas.includes(f.numero)))
    onChange(nuevas.map((f) => f.numero), Math.round(nuevas.reduce((s, f) => s + f.importe, 0) * 100) / 100)
  }
  return (
    <div className="mt-2">
      <p className={`mb-1 text-xs font-semibold ${elegidas.length ? 'text-[var(--color-ink-2)]' : 'text-[var(--amber)]'}`}>¿Qué facturas paga?</p>
      <ul className="max-h-64 space-y-1 overflow-y-auto">
        {facturas.map((f) => {
          const si = elegidas.includes(f.numero)
          return (
            <li key={f.numero}>
              <button type="button" aria-pressed={si} onClick={() => cambiar(f.numero)}
                className={`flex min-h-11 w-full items-center gap-2 rounded-[var(--radius-md)] border px-2.5 text-left text-sm text-[var(--color-ink)] ${si ? 'border-[var(--mint)] bg-[var(--mint)]/15' : 'border-[var(--color-border)]'}`}>
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${si ? 'border-[var(--mint)] bg-[var(--mint)] text-black' : 'border-[var(--color-border)]'}`}>{si && <Check className="h-3.5 w-3.5" />}</span>
                <span className="tabular-nums">{f.fecha.slice(8, 10)}/{f.fecha.slice(5, 7)}</span>
                <span className="min-w-0 truncate text-xs text-[var(--color-ink-3)]">{f.numero}</span>
                <span className="ml-auto font-semibold tabular-nums">{euros(f.importe)}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
