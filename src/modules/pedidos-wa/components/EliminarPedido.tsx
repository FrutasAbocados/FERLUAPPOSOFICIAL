import { Loader2, Trash2 } from 'lucide-react'
import { quitar as quitarPendiente } from '@/shared/lib/cola'
import { confirm } from '@/shared/lib/confirm'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { sumarDias } from '../lib/hojaRuta'
import type { NavePedido } from '../lib/nave'
import { useEliminarPedido } from '../lib/queries'

/** Sin número es un borrador y se borra; con factura o albarán, se corrige. El equipo, hasta que se cierra el reparto. */
export function EliminarPedido({ pedido, fecha, esAdmin }: { pedido: NavePedido; fecha: string; esAdmin: boolean }) {
  const eliminar = useEliminarPedido()
  if (pedido.documento || pedido.numero || (pedido.cerrado && !esAdmin)) return null
  async function borrar() {
    if (!await confirm({
      title: `¿Eliminar el pedido de ${pedido.cliente}?`,
      description: `${pedido.lineas.map((l) => l.producto).join(', ')}. No se puede deshacer.`,
      confirmLabel: 'Eliminar', cancelLabel: 'No', variant: 'danger',
    })) return
    eliminar.mutate({ id: pedido.id, fecha: sumarDias(fecha, -1) }, {
      onSuccess: () => {
        if (pedido.pendiente) quitarPendiente(pedido.pendiente)
        toast({ variant: 'success', title: `Pedido de ${pedido.cliente} eliminado` })
      },
      onError: (e) => toast({ variant: 'error', title: 'No se eliminó', description: errorMessage(e) }),
    })
  }
  return (
    <button type="button" onClick={() => void borrar()} disabled={eliminar.isPending}
      className="inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--line)] px-3 text-sm text-[var(--coral)] disabled:opacity-50">
      {eliminar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Eliminar pedido
    </button>
  )
}
