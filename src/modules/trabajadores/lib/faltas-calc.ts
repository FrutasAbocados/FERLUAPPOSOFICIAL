export const FALTA_MOTIVOS = ['falta_pedido', 'fallo_proveedor', 'fallo_inventario', 'otro'] as const
export type FaltaMotivo = (typeof FALTA_MOTIVOS)[number]

export const MOTIVO_LABEL: Record<FaltaMotivo, string> = {
  falta_pedido: 'Falta de pedido',
  fallo_proveedor: 'Fallo del proveedor',
  fallo_inventario: 'Fallo de inventario',
  otro: 'Otro',
}

/** Fecha de hoy en Madrid (YYYY-MM-DD). Nunca toISOString(). */
export const hoyMadrid = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date())

/** Minúsculas y sin tildes, para buscar «platano» y encontrar «PLÁTANO». */
export const normalizar = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** Referencias que contienen todas las palabras escritas; primero las que empiezan igual. */
export function buscarReferencias(catalogo: string[], texto: string, max = 8): string[] {
  const q = normalizar(texto)
  if (!q) return []
  const palabras = q.split(/\s+/)
  const hits = catalogo.filter(r => {
    const n = normalizar(r)
    return palabras.every(p => n.includes(p))
  })
  hits.sort((a, b) => {
    const pa = normalizar(a).startsWith(q) ? 0 : 1
    const pb = normalizar(b).startsWith(q) ? 0 : 1
    return pa - pb || a.localeCompare(b, 'es')
  })
  return hits.slice(0, max)
}

/** Precio en euros escrito con coma o punto; null si está vacío o no es válido. */
export const parseImporte = (v: string): number | null => {
  const t = v.trim().replace(/\s|€/g, '').replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 && n <= 100000 ? Math.round(n * 100) / 100 : null
}

export const FALTA_UNIDADES = ['kg', 'unidad', 'manojo', 'bolsa', 'caja'] as const
export type FaltaUnidad = (typeof FALTA_UNIDADES)[number]

const UNIDAD_NOMBRE: Record<FaltaUnidad, [string, string]> = {
  kg: ['kg', 'kg'],
  unidad: ['unidad', 'unidades'],
  manojo: ['manojo', 'manojos'],
  bolsa: ['bolsa', 'bolsas'],
  caja: ['caja', 'cajas'],
}

export const nombreUnidad = (u: FaltaUnidad, n = 1): string => UNIDAD_NOMBRE[u][n === 1 ? 0 : 1]

/** «2,5 kg», «3 bolsas». */
export const cantidadTexto = (n: number, u: FaltaUnidad): string =>
  `${n.toLocaleString('es-ES', { maximumFractionDigits: 3 })} ${nombreUnidad(u, n)}`

/** Cantidad escrita con coma o punto; null si no es válida. */
export const parseCantidad = (v: string): number | null => {
  const n = Number(v.trim().replace(',', '.'))
  return Number.isFinite(n) && n > 0 && n <= 10000 ? Math.round(n * 1000) / 1000 : null
}

/**
 * Sobrecoste de comprar fuera: (precio fuera − coste normal) × cantidad.
 * null si falta el precio de fuera o el coste normal. Puede ser negativo (fuera salió más barato).
 */
export const perdidaFalta = (f: { cantidad: number; precio_fuera: number | null; coste_normal: number | null }): number | null =>
  f.precio_fuera === null || f.coste_normal === null
    ? null
    : Math.round((f.precio_fuera - f.coste_normal) * f.cantidad * 100) / 100
