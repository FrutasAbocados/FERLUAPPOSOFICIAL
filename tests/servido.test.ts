import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cambiarSigno, leerCantidad, leerServido, medidaLinea, teclear } from '../src/modules/pedidos-wa/lib/servido.ts'

test('lee negativos, también con el menos que pega el iPhone', () => {
  assert.deepEqual(['3,69', '-3,69', '−3,69', '– 3.69', '0', '', '-', '-0', 'abc', '--3'].map(leerServido), [3.69, -3.69, -3.69, -3.69, 0, null, null, null, null, null])
  assert.equal(leerCantidad('-3'), null) // precios y cantidades pedidas, nunca en negativo
})
test('± pone y quita el signo', () => {
  assert.deepEqual(['3,69', '-3,69', '−3,69', ''].map(cambiarSigno), ['-3,69', '3,69', '3,69', '-'])
})
test('el signo se queda al volver a teclear: el teclado del móvil no lo tiene', () => {
  assert.deepEqual([teclear('-3,69', '4'), teclear('-', '4'), teclear('-4', ''), teclear('3', '4'), teclear('3', '−4')], ['-4', '-4', '-', '4', '-4'])
})
test('la casilla dice kilos, el envase o unidades', () => {
  assert.deepEqual([['kg', 'bolsa'], ['doc', 'carton'], ['ud', 'saco'], ['ud', 'bolsa'], ['ud', 'caja'], ['ud', 'unidad'], [undefined, 'kg']].map(([medida, unidad]) => medidaLinea({ medida, unidad: unidad! })), ['kg', 'doc', 'saco', 'bolsa', 'ud', 'ud', 'kg'])
})
