export type Habitual = { normal: number | null; maximo: number | null; medida: string }

const plural = (n: number, u: string) => { const t = u.replace('_', ' '); return n <= 1 ? t : u === 'unidad' ? 'unidades' : u === 'caja_pequena' ? 'cajas pequeñas' : u === 'carton' ? 'cartones' : `${t}s` }
const fmt = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: v < 10 ? 1 : 0 })

/** Texto del aviso si lo servido no cuadra con lo que ese producto pesa siempre; null si es normal o no se sabe. */
export function pesoRaro(l: { producto: string; cantidad: number; unidad: string; habitual?: Habitual | null }, servido: number): string | null {
  const h = l.habitual
  if (!h || servido <= 0) return null
  const con = (v: number) => `${fmt(v)}${h.medida ? ` ${h.medida}` : ''}`
  const puesto = `${l.producto}: has puesto ${servido.toLocaleString('es-ES', { maximumFractionDigits: 3 })}${h.medida ? ` ${h.medida}` : ''}`
  const esperado = h.normal === null ? null : h.normal * l.cantidad
  if (esperado !== null && (servido > esperado * 2.5 || servido < esperado / 3)) {
    return l.unidad === 'kg' && h.medida === 'kg'
      ? `${puesto} y pidieron ${con(l.cantidad)}.`
      : `${puesto}. ${fmt(l.cantidad)} ${plural(l.cantidad, l.unidad)} suele ser ${con(esperado)}.`
  }
  // Ventas apuntadas a mano: lo pedido coincide con lo servido, pero nadie se lleva tanto.
  if (h.maximo !== null && servido > h.maximo * 1.5) return `${puesto}. Lo más que se ha llevado un cliente es ${con(h.maximo)}.`
  return null
}
