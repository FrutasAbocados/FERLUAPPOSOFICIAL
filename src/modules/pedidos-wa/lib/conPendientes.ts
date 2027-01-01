import type { Pendiente, PesoPendiente } from '../../../shared/lib/cola-calc.ts'

type Linea = { id: string; servido: number | null; precio?: number | null; sin_precio?: boolean }
type Pedido = { id: string; guardado_at: string | null; documento: string | null; numero: string | null; total: number | null; lineas: Linea[] }

/** Lo confirmado sin conexión se ve ya como hecho, sin número. Lo que no entró se ve como está de verdad. */
export function conPendientes<P extends Pedido>(pedidos: P[], cola: Pendiente[]): (P & { pendiente?: PesoPendiente })[] {
  const pesos = new Map(cola.flatMap((p) => (p.tipo === 'peso' ? [[p.pedidoId, p] as const] : [])))
  if (!pesos.size) return pedidos
  return pedidos.map((p) => {
    const pendiente = pesos.get(p.id)
    if (!pendiente) return p
    if (pendiente.fallo) return { ...p, pendiente }
    const puesto = new Map(pendiente.lineas.map((l) => [l.id, l]))
    return {
      ...p, pendiente, guardado_at: pendiente.cuando, total: null,
      lineas: p.lineas.map((l) => {
        const x = puesto.get(l.id)
        return x ? { ...l, servido: x.cantidad, sin_precio: false, ...(x.precio != null ? { precio: x.precio } : {}) } : l
      }),
    }
  })
}
