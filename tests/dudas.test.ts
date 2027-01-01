import assert from 'node:assert/strict'
import test from 'node:test'
import { palabrasSinEntender } from '../src/modules/pedidos-wa/lib/parser/dudas.ts'

const dict = { tom: 'Tomate', 'tom castellano': 'Tomate castellano', 'cherry rama': 'Tomate cherry', pim: 'Pimiento' }
test('señala la palabra que el producto no explica', () => {
  assert.deepEqual(palabrasSinEntender('tom raf', 'Tomate', dict), ['raf'])
  assert.deepEqual(palabrasSinEntender('tom terreno gratis', 'Tomate', dict), ['terreno'])
})
test('calla si se entiende', () => {
  for (const [a, b] of [['tom castellano', 'Tomate castellano'], ['Cherry  rama', 'Tomate cherry'], ['tom raf', 'Tomate raf kg'], ['tom BUENO', 'Tomate'], ['plátanos', 'Plátano canario'], ['pim amarillo', 'Pimiento amarillo'], ['champi', 'Champiñón entero'], ['nueva 300', 'Patata nueva']])
    assert.deepEqual(palabrasSinEntender(a, b, dict), [], a)
})
