import type { GestoriaFila } from './types'

export type GastoRuta = { fecha: string; categoria: string; concepto: string; metodo: string; iva_pct: number; total: number }
export type Apunte = { fecha: string; numero: string; tercero: string; nif: string; iva_pct: number; base: number; cuota: number; total: number }
export type Aviso = { que: string; documento: string; tercero: string; importe: number }
export type LineaResumen = { concepto: string; iva_pct: number | null; base: number; cuota: number }

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const suma = (v: number[]) => r2(v.reduce((s, x) => s + x, 0))
export const tieneArchivo = (f: GestoriaFila) => Boolean(f.documento_id || f.pdf_path || f.foto_paths.length)

/** Un apunte por factura y tipo de IVA, en orden de fecha y número. */
export function libro(filas: GestoriaFila[], tipo: 'VENTA' | 'COMPRA'): Apunte[] {
  return filas
    .filter((f) => f.tipo === tipo)
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero.localeCompare(b.numero, 'es', { numeric: true }))
    .flatMap((f) => (f.iva_desglose ?? []).map((t) => ({
      fecha: f.fecha, numero: f.numero, tercero: f.tercero, nif: f.nif,
      iva_pct: t.iva_pct, base: t.base, cuota: t.cuota, total: r2(t.base + t.cuota),
    })))
}

export function resumen(ventas: Apunte[], compras: Apunte[], gastos: GastoRuta[]): LineaResumen[] {
  const por = (apuntes: Apunte[], nombre: string): LineaResumen[] => {
    const tipos = [...new Set(apuntes.map((a) => a.iva_pct))].sort((a, b) => a - b)
    const filas = tipos.map((pct) => {
      const del = apuntes.filter((a) => a.iva_pct === pct)
      return { concepto: nombre, iva_pct: pct, base: suma(del.map((a) => a.base)), cuota: suma(del.map((a) => a.cuota)) }
    })
    return [...filas, { concepto: `Total ${nombre.toLowerCase()}`, iva_pct: null, base: suma(filas.map((f) => f.base)), cuota: suma(filas.map((f) => f.cuota)) }]
  }
  const v = por(ventas, 'Facturas emitidas')
  const c = por(compras, 'Facturas recibidas')
  return [...v, ...c,
    { concepto: 'IVA emitidas menos IVA recibidas', iva_pct: null, base: 0, cuota: r2(v[v.length - 1].cuota - c[c.length - 1].cuota) },
    { concepto: 'Gastos de ruta (aparte, sin sumar arriba)', iva_pct: null, base: suma(gastos.map((g) => g.total)), cuota: 0 },
  ]
}

/** Lo que la gestoría tendría que preguntar: se dice antes. */
export function avisos(filas: GestoriaFila[], gastos: GastoRuta[]): Aviso[] {
  const lista: Aviso[] = []
  const vistos = new Map<string, number>()
  const deHolded: GestoriaFila[] = []
  for (const f of filas) {
    const a = (que: string) => lista.push({ que, documento: f.numero || 'sin número', tercero: f.tercero, importe: f.total ?? 0 })
    if (!f.numero) a('Sin número')
    if (!f.nif && f.subtipo !== 'salesreceipt') a('Sin NIF')
    if (!tieneArchivo(f)) {
      if (f.tipo === 'VENTA') deHolded.push(f)
      else a('Sin archivo')
    }
    if (Math.abs((f.base_imponible ?? 0) + (f.iva ?? 0) - (f.total ?? 0)) > 0.02) a('Base más IVA no da el total')
    if (f.numero) {
      const clave = `${f.tipo}|${f.nif || f.tercero}|${f.numero}`
      const n = (vistos.get(clave) ?? 0) + 1
      vistos.set(clave, n)
      if (n === 2) a('Número repetido')
    }
  }
  // Las de venta sin PDF son las que hizo Holded: una sola línea, no cientos.
  if (deHolded.length) lista.push({ que: 'Ventas hechas en Holded: su PDF está allí', documento: `${deHolded.length} en total`, tercero: '', importe: suma(deHolded.map((f) => f.total ?? 0)) })
  const sinIva = gastos.filter((g) => g.iva_pct === 0)
  if (sinIva.length) lista.push({ que: 'Gastos de ruta sin IVA apuntado', documento: `${sinIva.length} en total`, tercero: '', importe: suma(sinIva.map((g) => g.total)) })
  return lista
}

/** Nombre de archivo válido en Windows y Mac, y sin repetir. */
export function nombreArchivo(f: GestoriaFila, extension: string, usados: Set<string>): string {
  const limpio = `${f.fecha} ${f.numero || 'sin numero'} ${f.tercero}`.normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90).replace(/[. ]+$/, '')
  let nombre = `${limpio}.${extension}`
  for (let n = 2; usados.has(nombre.toLowerCase()); n++) nombre = `${limpio} (${n}).${extension}`
  usados.add(nombre.toLowerCase())
  return nombre
}

/** Meses que se pueden cerrar: del actual hacia atrás. */
export function rangoMes(mes: string): { desde: string; hasta: string } {
  const [a, m] = mes.split('-').map(Number)
  return { desde: `${mes}-01`, hasta: `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}` }
}
export function mesAnterior(hoy: string): string {
  const [a, m] = hoy.split('-').map(Number)
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`
}
