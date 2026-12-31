import assert from 'node:assert/strict'
import test from 'node:test'
import { avisos, libro, mesAnterior, nombreArchivo, rangoMes, resumen, type GastoRuta } from '../src/modules/gestoria/lib/libros.ts'
import type { GestoriaFila } from '../src/modules/gestoria/lib/types.ts'

const fila = (x: Partial<GestoriaFila>): GestoriaFila => ({
  tipo: 'VENTA', subtipo: 'invoice', fecha: '2027-01-05', numero: 'F2027-00001', tercero: 'Uno SL', nif: 'B1', base_imponible: 100, iva: 4, total: 104, pendiente: 0,
  descripcion: '', sku: '', cantidad: null, precio_unitario: null, iva_pct: null, importe: null, total_documento: null, pdf_path: 'a.pdf', foto_paths: [], documento_id: null,
  iva_desglose: [{ iva_pct: 4, base: 100, cuota: 4 }], ...x,
})
const gasto = (x: Partial<GastoRuta>): GastoRuta => ({ fecha: '2027-01-05', categoria: 'Otros', concepto: 'x', metodo: 'tarjeta', iva_pct: 0, total: 10, ...x })

test('el libro va por fecha y número, con una línea por tipo de IVA', () => {
  const filas = [
    fila({ numero: 'F2027-00010' }), fila({ numero: 'F2027-00009' }),
    fila({ numero: 'F2027-00002', fecha: '2027-01-02', iva_desglose: [{ iva_pct: 4, base: 50, cuota: 2 }, { iva_pct: 10, base: 10.1, cuota: 1.01 }] }),
    fila({ tipo: 'COMPRA' }),
  ]
  const v = libro(filas, 'VENTA')
  assert.deepEqual(v.map((a) => [a.numero, a.iva_pct, a.total]), [['F2027-00002', 4, 52], ['F2027-00002', 10, 11.11], ['F2027-00009', 4, 104], ['F2027-00010', 4, 104]])
})

test('el resumen resta el IVA de compras y deja los gastos aparte', () => {
  const v = libro([fila({}), fila({ numero: 'R1', iva_desglose: [{ iva_pct: 4, base: -10, cuota: -0.4 }] })], 'VENTA')
  const c = libro([fila({ tipo: 'COMPRA', iva_desglose: [{ iva_pct: 4, base: 40, cuota: 1.6 }] })], 'COMPRA')
  const r = Object.fromEntries(resumen(v, c, [gasto({ total: 12.1 })]).map((l) => [`${l.concepto}${l.iva_pct ?? ''}`, [l.base, l.cuota]]))
  assert.deepEqual(r['Facturas emitidas4'], [90, 3.6])
  assert.deepEqual(r['Total facturas recibidas'], [40, 1.6])
  assert.deepEqual(r['IVA emitidas menos IVA recibidas'], [0, 2])
  assert.deepEqual(r['Gastos de ruta (aparte, sin sumar arriba)'], [12.1, 0])
  assert.equal(resumen([], [], []).length, 4)
})

test('avisa de lo que falta y calla cuando está completo', () => {
  assert.deepEqual(avisos([fila({}), fila({ numero: 'F2' })], [gasto({ iva_pct: 21 })]), [])
  const que = avisos([fila({ nif: '' }), fila({ numero: 'B', pdf_path: null, tipo: 'COMPRA' }), fila({ numero: 'H1', pdf_path: null }), fila({ numero: 'H2', pdf_path: null }), fila({ numero: 'C', total: 105 }), fila({ numero: 'D' }), fila({ numero: 'D' }), fila({ numero: '' }),
    fila({ numero: 'T', nif: '', subtipo: 'salesreceipt' }), fila({ numero: 'D', tipo: 'COMPRA' })], [gasto({}), gasto({ total: 5.5 })])
  assert.deepEqual(que.map((a) => a.que), ['Sin NIF', 'Sin archivo', 'Base más IVA no da el total', 'Número repetido', 'Sin número', 'Ventas hechas en Holded: su PDF está allí', 'Gastos de ruta sin IVA apuntado'])
  assert.equal(que.at(-1)?.importe, 15.5)
})

test('nombres de archivo válidos y sin repetir', () => {
  const u = new Set<string>()
  const f = fila({ numero: '1185/71', tercero: 'Peña: "La Ñ" S.L.' })
  assert.equal(nombreArchivo(f, 'pdf', u), '2027-01-05 1185-71 Peña- -La Ñ- S.L.pdf')
  assert.equal(nombreArchivo(f, 'pdf', u), '2027-01-05 1185-71 Peña- -La Ñ- S.L (2).pdf')
  assert.ok(nombreArchivo(fila({ tercero: 'x'.repeat(300) }), 'pdf', u).length < 100)
})

test('meses', () => {
  assert.deepEqual(rangoMes('2028-02'), { desde: '2028-02-01', hasta: '2028-02-29' })
  assert.deepEqual(rangoMes('2026-12'), { desde: '2026-12-01', hasta: '2026-12-31' })
  assert.equal(mesAnterior('2027-01-01'), '2026-12')
  assert.equal(mesAnterior('2026-12-30'), '2026-11')
})
