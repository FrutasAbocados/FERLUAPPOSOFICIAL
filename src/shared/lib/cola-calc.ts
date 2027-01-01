/** Lo que se confirmó sin conexión y espera en el móvil. Cada cosa, una sola vez: repetir sustituye. */
export type PesoPendiente = { tipo: 'peso'; id: string; usuario: string; cuando: string; fallo: string | null; fecha: string; pedidoId: string; nombre: string; veces: number; lineas: { id: string; cantidad: number; precio?: number | null }[] }
export type CierrePendiente = { tipo: 'cierre'; id: string; usuario: string; cuando: string; fallo: string | null; fecha: string; nombre: string; borrador: string; reparto: string[]; datos: Record<string, unknown> }
export type Pendiente = PesoPendiente | CierrePendiente

/** Lo siguiente que toca: primero los pesos, y el cierre de un día solo cuando no queda ningún peso suyo. */
export function siguiente(lista: Pendiente[], usuario: string): Pendiente | undefined {
  const mias = lista.filter((p) => p.usuario === usuario)
  return mias.find((p) => p.tipo === 'peso' && !p.fallo)
    ?? mias.find((p) => p.tipo === 'cierre' && !p.fallo && !mias.some((x) => x.tipo === 'peso' && x.fecha === p.fecha))
}

/** Si la base no ha llegado a contestar, no es un «no»: se guarda y se repite. */
export function esDeRed(e: unknown): boolean {
  const code = String((e as { code?: unknown } | null)?.code ?? '')
  return !/^([0-9A-Z]{5}|PGRST\d+)$/.test(code) || code === '57014' || /^PGRST(00|30)/.test(code)
}
