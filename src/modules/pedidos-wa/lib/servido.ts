/** Admite coma o punto; vacío = sin indicar. Máximo 3 decimales. */
export function leerCantidad(texto: string): number | null {
  const t = texto.trim().replace(',', '.')
  if (!t) return null
  const v = Number(t)
  if (!Number.isFinite(v) || v < 0 || v > 9999999) return null
  return Math.round(v * 1000) / 1000
}

/** Lo servido admite negativo: es una devolución. El iPhone pega el menos largo (−). */
export function leerServido(texto: string): number | null {
  const t = texto.trim().replace(/^[−–—]/, '-')
  if (!t.startsWith('-')) return leerCantidad(t)
  const v = leerCantidad(t.slice(1))
  return v ? -v : null
}

/** El teclado del móvil no tiene «−»: el botón ± lo pone y se queda aunque se borre el número. */
export const cambiarSigno = (texto: string) => (/^\s*[-−–—]/.test(texto) ? texto.trim().slice(1) : `-${texto.trim()}`)
export function teclear(antes: string, nuevo: string): string {
  const t = nuevo.trim().replace(/^[−–—]/, '-')
  return antes.startsWith('-') && !t.startsWith('-') ? `-${t}` : t
}

/** Lo que va en la casilla: kilos o docenas si se cobra así; si no, el envase con el que se cuenta. Una caja lleva varias piezas, y se cuentan las piezas. */
export function medidaLinea(l: { medida?: string; unidad: string }): string {
  if (l.medida !== 'ud') return l.medida ?? l.unidad
  return ['bolsa', 'saco', 'bandeja', 'manojo'].includes(l.unidad) ? l.unidad : 'ud'
}
