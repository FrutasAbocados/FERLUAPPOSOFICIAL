import { useEmpleadoPropio } from '@/modules/trabajadores/lib/useEmpleadoPropio'
import { useEmpleados } from '@/modules/turnos/lib/queries'
import { errorMessage } from '@/shared/lib/errors'
import { confirm } from '@/shared/lib/confirm'
import { toast } from '@/shared/lib/toast'
import { useAsignarRepartidor, useCambiosReparto, type NavePedido } from '../lib/nave'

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
    <label className="relative flex min-w-0 items-center gap-2 whitespace-nowrap text-xs text-[var(--ink-mute)]">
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

/** El equipo se reajusta solo: pasa uno suyo a otra persona o se queda uno de otra, hasta que se envía el cierre. */
export function PasarPedido({ pedido, fecha }: { pedido: NavePedido; fecha: string }) {
  const yo = useEmpleadoPropio().data?.id
  const equipo = useRepartidores().filter((e) => e.id !== pedido.repartidor_id)
  const asignar = useAsignarRepartidor(fecha)
  if (!yo || pedido.cerrado) return null
  async function dar(id: string, pregunta: string, hecho: string) {
    if (await confirm({ title: pregunta, description: 'Cambia en su hoja de ruta y en su cierre.', confirmLabel: 'Sí', cancelLabel: 'No' })) {
      asignar.mutate({ pedidos: [pedido.id], empleadoId: id }, { ...fallo, onSuccess: () => toast({ variant: 'success', title: hecho }) })
    }
  }
  if (!pedido.mio) {
    return equipo.some((e) => e.id === yo) ? (
      <button type="button" disabled={asignar.isPending} onClick={() => void dar(yo, `¿Llevas tú ${pedido.cliente}?`, `${pedido.cliente} ahora es tuyo`)}
        className={`${CAMPO} h-11 px-3 font-semibold text-[var(--ink-dim)]`}>Lo llevo yo</button>
    ) : null
  }
  return (
    <select value="" disabled={asignar.isPending} aria-label={`Pasar ${pedido.cliente} a otra persona`} className={`${CAMPO} h-11 text-[var(--ink-dim)]`}
      onChange={(ev) => { const e = equipo.find((x) => x.id === ev.target.value); if (e) void dar(e.id, `¿${pedido.cliente} lo lleva ${e.nombre}?`, `Pasado a ${e.nombre}`) }}>
      <option value="">Pasar a…</option>
      {equipo.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}
    </select>
  )
}

/** Para administración: qué se ha cambiado de manos y quién lo hizo. */
export function CambiosReparto({ fecha }: { fecha: string }) {
  const { data = [] } = useCambiosReparto(fecha, true)
  if (!data.length) return null
  return (
    <details className="text-sm text-[var(--ink-dim)]">
      <summary className="cursor-pointer py-1">{data.length === 1 ? '1 cambio de repartidor' : `${data.length} cambios de repartidor`}</summary>
      <ul className="space-y-1 pt-1">
        {data.map((c) => (
          <li key={c.id}><span className="tabular-nums text-[var(--ink-mute)]">{c.cuando}</span> <b className="text-[var(--ink)]">{c.cliente}</b>, de {c.de ?? 'nadie'} a {c.a ?? 'nadie'}{c.por ? `. Lo cambió ${c.por}` : ''}</li>
        ))}
      </ul>
    </details>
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
