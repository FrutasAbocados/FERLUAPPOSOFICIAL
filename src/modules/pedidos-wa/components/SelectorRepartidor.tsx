import { useEmpleados } from '@/modules/turnos/lib/queries'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { useAsignarRepartidor, type NavePedido } from '../lib/nave'

const CAMPO = 'h-9 min-w-0 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]'
const fallo = { onError: (err: unknown) => toast({ variant: 'error', title: 'No se cambió', description: errorMessage(err) }) }

/** Quien reparte tiene `orden` en su ficha: primero el equipo y al final Alex y los socios. */
function useRepartidores() {
  return (useEmpleados().data ?? []).filter((e) => e.activo && e.orden > 0)
}

/** `corto`: dentro de la ruta, donde el sitio es del cliente. */
export function SelectorRepartidor({ pedido, fecha, corto = false }: { pedido: NavePedido; fecha: string; corto?: boolean }) {
  const equipo = useRepartidores()
  const asignar = useAsignarRepartidor(fecha)
  const actual = pedido.repartidor_manual ? pedido.repartidor_id ?? '' : ''
  return (
    <label className="flex min-w-0 items-center gap-2 whitespace-nowrap text-xs text-[var(--ink-mute)]">
      <span className={corto ? 'sr-only' : ''}>Lo lleva</span>
      <select
        value={actual}
        disabled={asignar.isPending}
        onChange={(e) => asignar.mutate({ pedidos: [pedido.id], empleadoId: e.target.value || null }, fallo)}
        className={`${CAMPO} ${corto ? 'w-32 truncate border-transparent text-[var(--ink-dim)] hover:border-[var(--line)]' : ''}`}
      >
        <option value="">{pedido.repartidor_manual ? 'Automático' : `${pedido.repartidor ?? 'Sin asignar'} (automático)`}</option>
        {actual && !equipo.some((e) => e.id === actual) && <option value={actual}>{pedido.repartidor}</option>}
        {equipo.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}
      </select>
    </label>
  )
}

/** Un solo reparto para todos los pedidos del día. */
export function TodoElReparto({ pedidos, fecha }: { pedidos: NavePedido[]; fecha: string }) {
  const equipo = useRepartidores()
  const asignar = useAsignarRepartidor(fecha)
  const primero = pedidos[0]?.repartidor_manual ? pedidos[0].repartidor_id ?? '' : ''
  const comun = primero && pedidos.every((p) => p.repartidor_manual && p.repartidor_id === primero) ? primero : ''
  return (
    <label className="flex min-w-0 items-center gap-2 whitespace-nowrap text-sm text-[var(--ink-dim)]">
      Todo lo lleva
      <select
        value={asignar.isPending ? asignar.variables.empleadoId ?? 'auto' : comun}
        disabled={asignar.isPending}
        onChange={(e) => {
          const quien = equipo.find((x) => x.id === e.target.value)
          asignar.mutate({ pedidos: pedidos.map((p) => p.id), empleadoId: quien?.id ?? null }, {
            ...fallo,
            onSuccess: () => toast({ variant: 'success', title: quien ? `${quien.nombre} lleva los ${pedidos.length} pedidos` : 'Reparto automático' }),
          })
        }}
        className={`${CAMPO} h-10`}
      >
        {!comun && <option value="" disabled>Elegir</option>}
        {equipo.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}
        <option value="auto">Automático</option>
      </select>
    </label>
  )
}
