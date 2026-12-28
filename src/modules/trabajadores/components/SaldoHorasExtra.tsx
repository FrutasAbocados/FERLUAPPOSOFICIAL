import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Clock4 } from 'lucide-react'
import { Modal } from '@/shared/components/Modal'
import { Button } from '@/shared/components/ui/button'
import { euros } from '@/shared/lib/format'
import { supabase } from '@/shared/lib/supabase'
import { leerSaldoHoras, type SaldoHoras } from '../lib/saldo-horas'

const clave = (id: string) => `saldo-horas-visto:${id}`
// Sin almacenamiento (modo privado) no salta solo: queda la tarjeta.
const visto = (id: string) => { try { return localStorage.getItem(clave(id)) !== null } catch { return true } }
const marcar = (id: string) => { try { localStorage.setItem(clave(id), '1') } catch { /* queda la tarjeta */ } }

/** Cómo se saldaron las horas extra del trabajador: salta la primera vez y queda una tarjeta para volver a verlo. */
export function SaldoHorasExtra({ empleadoId }: { empleadoId: string }) {
  const [abierto, setAbierto] = useState<boolean | null>(null)
  const { data: saldo } = useQuery({
    queryKey: ['emp-saldo-horas', empleadoId] as const,
    queryFn: async (): Promise<SaldoHoras | null> => {
      const { data, error } = await supabase
        .from('trabajadores_pluses_extra')
        .select('id, importe, concepto')
        .eq('empleado_id', empleadoId)
        .like('concepto', 'Saldo horas extras %')
        .order('fecha', { ascending: false })
        .limit(1)
      if (error) throw error
      return data?.[0] ? leerSaldoHoras(data[0]) : null
    },
  })
  // Se enseña hasta el final del año siguiente.
  if (!saldo || new Date().getFullYear() > saldo.anio + 1) return null

  const cerrar = () => { marcar(saldo.id); setAbierto(false) }
  const dias = saldo.dias > 0 ? `+${saldo.dias} ${saldo.dias === 1 ? 'día' : 'días'}` : null
  const filas: Array<[string, string]> = [
    ['Horas saldadas', `${saldo.horas} h`],
    ...(dias ? [[`Vacaciones de ${saldo.anio + 1}`, dias] as [string, string]] : []),
    ...(saldo.euros > 0 ? [['Dinero', euros(saldo.euros)] as [string, string]] : []),
  ]

  return (
    <>
      <button type="button" onClick={() => setAbierto(true)} className="ao-card mb-4 flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left">
        <Clock4 className="h-5 w-5 shrink-0 text-[var(--mint)]" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[var(--ink)]">Tus horas extra de {saldo.anio}, saldadas</span>
          <span className="block text-xs text-[var(--ink-mute)]">{filas.map(([, v]) => v).join(' · ')}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-mute)]" />
      </button>
      {(abierto ?? !visto(saldo.id)) && (
        <Modal onClose={cerrar} size="sm" ariaLabel={`Tus horas extra de ${saldo.anio}`}>
          <div className="p-5">
            <h2 className="font-display text-lg font-bold text-[var(--ink)]">Tus horas extra de {saldo.anio}</h2>
            <p className="mt-1 text-sm text-[var(--ink-mute)]">Las que tenías pendientes quedan saldadas así:</p>
            <dl className="mt-4 divide-y divide-[var(--line)]">
              {filas.map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 py-2.5">
                  <dt className="text-sm text-[var(--ink-mute)]">{k}</dt>
                  <dd className="font-display text-xl font-bold tabular-nums text-[var(--ink)]">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs leading-relaxed text-[var(--ink-mute)]">
              {dias && `Los días ya están sumados en tus vacaciones de ${saldo.anio + 1}${new Date().getFullYear() > saldo.anio ? '' : '; los verás aquí desde el 1 de enero'}. `}
              {saldo.aparte && `No incluye ${saldo.aparte}. `}
              El detalle, mes a mes, está en «Horas extras».
            </p>
            <Button onClick={cerrar} className="mt-4 h-11 w-full">Entendido</Button>
          </div>
        </Modal>
      )}
    </>
  )
}
