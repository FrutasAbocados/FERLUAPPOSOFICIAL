import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { cuanto, nombreCamara, parecidos, type ProductoCamara } from '../src/modules/pedidos-wa/lib/camara.ts'
import { pdfCamara } from '../src/modules/pedidos-wa/lib/exportacion/camaraPdf.ts'

const p = (producto: string, estado: ProductoCamara['estado'] = 'queda'): ProductoCamara => ({ producto, estado, pide: [{ unidad: 'kg', cantidad: 3 }, { unidad: 'caja', cantidad: 2 }], hay: [{ unidad: 'caja', cantidad: 4 }], sobra: false, falta: null, base: 'kg' })

test('nombres y cantidades como se dicen en la nave', () => {
  assert.equal(nombreCamara('TOMATE DANIELA KG'), 'Tomate daniela')
  assert.equal(nombreCamara('@COGOLLOS CORTOS'), 'Cogollos cortos')
  assert.equal(cuanto(p('x').pide), '2 cajas + 3 kg')
})

test('propone lo parecido sin confundir variedades', () => {
  const camara = ['mango duro', 'aguacate maduro', 'tomate cherry rama', 'tomate cherry lovello', 'tomate rosa', 'lechuga batavia', 'pimiento padrón a granel', 'piña del monte', 'CEBOLLINO MANOJO'].map((x) => p(x))
  const de = (s: string) => parecidos(s, camara).map((x) => x.producto)
  assert.deepEqual(de('MANGO EXTRA KG'), ['mango duro'])
  assert.deepEqual(de('TOMATE CHERRY IMPERIAL KG'), ['tomate cherry rama', 'tomate cherry lovello'])
  assert.deepEqual(de('PIMIENTO PADRÓN PIMINI BOLSA'), ['pimiento padrón a granel'])
  assert.deepEqual(de('LECHUGA ROBLE'), [])
  assert.deepEqual(de('TOMATE DANIELA KG'), [])
  assert.deepEqual(de('CILANTRO MANOJO'), [])
})

test('un día normal cabe en una hoja por las dos caras, y sin inventario también sale', async () => {
  const productos = [...Array.from({ length: 44 }, (_, i) => p(`Producto ${i} KG`, i % 3 ? 'sacar' : 'todo')), ...Array.from({ length: 25 }, (_, i) => p(`fuera ${i}`, 'fuera')), ...Array.from({ length: 25 }, (_, i) => p(`queda ${i}`))]
  const hojas = async (inventario: string | null) => (await PDFDocument.load(await pdfCamara({ inventario, pedidos: 14, productos }, '2027-01-02'))).getPageCount()
  assert.ok(await hojas('2027-01-01T20:00:00Z') <= 2)
  assert.ok(await hojas(null) <= 2)
})
