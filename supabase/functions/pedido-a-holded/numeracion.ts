// Numeración de las facturas que sube `pedido-a-holded`.
// Serie de 2026 (decidida el 01-12-2026): «F» + 5 cifras, correlativa
// (…F26999, F27001…). Solo cuentan los números de esa forma: las facturas
// creadas en Holded desde albaranes usan otra serie (F263xxx, 6 cifras) y antes
// se colaban como «el mayor número», que es como se repitieron números.
const SERIE = /^F(\d{5})$/

export function siguienteNumeroFactura(numeros: Array<string | null | undefined>): string | null {
  let max = 0
  for (const n of numeros) {
    const m = (n ?? '').trim().match(SERIE)
    if (m) max = Math.max(max, Number(m[1]))
  }
  if (max === 0 || max >= 99999) return null
  return `F${String(max + 1).padStart(5, '0')}`
}
