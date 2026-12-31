import { useEmpleados } from '@/modules/turnos/lib/queries'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { useAsignarRepartidor, type NavePedido } from '../lib/nave'

export function SelectorRepartidor({ pedido, fecha }: { pedido: NavePedido; fecha: string }) {
  const { data: equipo = [] } = useEmpleados()
  const asignar = useAsignarRepartidor(fecha)
  return (
    <label className="flex min-w-0 items-center gap-2 whitespace-nowrap text-xs text-[var(--ink-mute)]">
      Lo lleva
      <select
        value={pedido.repartidor_manual ? pedido.repartidor_id ?? '' : ''}
        disabled={asignar.isPending}
        onChange={(e) => asignar.mutate(
          { pedidoId: pedido.id, empleadoId: e.target.value || null },
          { onError: (err) => toast({ variant: 'error', title: 'No se cambió', description: errorMessage(err) }) },
        )}
        className="h-9 min-w-0 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]"
      >
        <option value="">Automático{pedido.repartidor_manual ? '' : ` (${pedido.repartidor ?? 'sin asignar'})`}</option>
        {equipo.map((e) => <option key={e.id} value={e.id}>{e.alias || e.nombre}</option>)}
      </select>
    </label>
  )
}
