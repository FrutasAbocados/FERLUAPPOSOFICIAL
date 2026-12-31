import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { htmlAlbaranesA4, normalizarAlbaran } from '../src/modules/pedidos-wa/lib/exportacion/albaranA4.ts'
import { pdfDocumento } from '../src/modules/pedidos-wa/lib/exportacion/documentoPdf.ts'

const doc = (n: number) => normalizarAlbaran({
  numero: 'F2027-00012', clase: 'factura', fecha_documento: '2026-12-24', fecha_operacion: '2026-12-25',
  emisor: { nombre: 'FERLU PROJECT S.L.', nif: 'B22560510', direccion: 'Calle Prueba 1', cp: '29640', poblacion: 'Fuengirola', provincia: 'Málaga' },
  cliente: { nombre: 'BAR EJEMPLO SL', comercial: 'BAR', nif: 'B00000000' }, base: n, cuota: 0.04 * n, total: 1.04 * n,
  iva: [{ iva_pct: 4, base: n, cuota: 0.04 * n }],
  lineas: Array.from({ length: n }, (_, i) => ({ id: String(i), producto: `Producto ${i}`, unidad: 'kg', cantidad: 1, precio: 1, iva_pct: 4, base: 1, lote: 'L1' })),
})

test('la factura larga pasa de página y la corta cabe en una', async () => {
  assert.equal((await PDFDocument.load(await pdfDocumento(doc(3)))).getPageCount(), 1)
  assert.ok((await PDFDocument.load(await pdfDocumento(doc(90)))).getPageCount() >= 3)
})

test('el papel lleva domicilio del emisor y fecha de entrega si es otra', () => {
  const html = htmlAlbaranesA4([doc(1)])
  assert.match(html, /Calle Prueba 1 · 29640 Fuengirola · Málaga/)
  assert.match(html, /<dt>Entrega<\/dt><dd>25\/12\/2026</)
  assert.doesNotMatch(htmlAlbaranesA4([{ ...doc(1), fecha_operacion: '2026-12-24' }]), /<dt>Entrega</)
})
