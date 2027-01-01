import test from 'node:test'
import assert from 'node:assert/strict'
import { htmlAlbaranesA4, normalizarAlbaran } from '../src/modules/pedidos-wa/lib/exportacion/albaranA4.ts'

// Datos ficticios con la forma que devuelve pedidos_wa_albaran_valorado (numeric como texto).
const RAW = {
  pedido_id: '00000000-0000-0000-0000-000000000001',
  fecha_documento: '2026-12-02',
  numero: 'A000001',
  tipo_holded: 'waybill',
  repartidor: 'RUTA 1',
  horario: '9:00',
  notas: null,
  cliente: { nombre: 'Cliente <Prueba> S.L.', comercial: 'Bar Prueba', nif: null, direccion: 'Calle Uno 1', cp: '29000', poblacion: 'Málaga', provincia: null },
  lineas: [
    { id: 'a', producto: 'TOMATE KG', unidad: 'caja', cantidad_pedida: '1.000', cantidad: '11.29', precio: '2.9500', iva_pct: '4.00', base: '33.31', gratis: false, lote: 'L1 · 2/3', sin_precio: false },
    { id: 'b', producto: 'LIMA KG', unidad: 'kg', cantidad_pedida: '2.000', cantidad: '0', precio: '4.95', iva_pct: '4', base: '0', gratis: false, lote: null, sin_precio: false },
    { id: 'c', producto: 'CARBON', unidad: 'unidad', cantidad_pedida: '1', cantidad: '1', precio: '10', iva_pct: '21', base: '10', gratis: false, lote: null, sin_precio: false },
  ],
  iva: [{ iva_pct: '4', base: '33.31', cuota: '1.33' }, { iva_pct: '21', base: '10', cuota: '2.10' }],
  base: '43.31', cuota: '3.43', total: '46.74',
}

test('normaliza los numeric de PostgREST a número', () => {
  const a = normalizarAlbaran(RAW)
  assert.equal(a.total, 46.74)
  assert.equal(a.lineas[0].cantidad, 11.29)
  assert.equal(a.iva[1].cuota, 2.1)
})

test('el folio lleva emisor, cliente escapado, faltas, cambios de cantidad y totales', () => {
  const html = htmlAlbaranesA4([normalizarAlbaran(RAW)])
  assert.match(html, /B22560510/)
  assert.match(html, /Cliente &lt;Prueba&gt; S\.L\./)
  assert.doesNotMatch(html, /<Prueba>/)
  assert.match(html, /SIN NIF/)
  assert.doesNotMatch(html, /FALTA/)
  assert.match(html, /Pedido: 1 caja/)
  assert.match(html, /Lote L1 · 2\/3/)
  assert.match(html, /46,74/)
  assert.match(html, /class="numero">A000001</)
  assert.match(html, /<dt>Fecha<\/dt><dd>02\/12\/2026</)
  assert.equal(html.match(/class="folio"/g)?.length, 1)
})

test('un folio por pedido', () => {
  const a = normalizarAlbaran(RAW)
  assert.equal(htmlAlbaranesA4([a, a, a]).match(/class="folio"/g)?.length, 3)
})

test('el papel de El Abuelo va sin logo ni datos de Abocados; el de los demás, con ellos', () => {
  const html = htmlAlbaranesA4([{ ...normalizarAlbaran(RAW), sin_membrete: true }])
  assert.doesNotMatch(html, /<img class="logo"|Frutas Abocados|B22560510|SIN NIF/)
  assert.doesNotMatch(htmlAlbaranesA4([{ ...normalizarAlbaran(RAW), numero: null, sin_membrete: true }]), /Sin número/)
  assert.match(html, /46,74/)
  assert.match(htmlAlbaranesA4([normalizarAlbaran(RAW)]), /<img class="logo"/)
})
