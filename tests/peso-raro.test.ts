import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pesoRaro } from '../src/modules/pedidos-wa/lib/pesoRaro.ts'

const l = (producto: string, cantidad: number, unidad: string, normal: number | null, maximo: number | null, medida = 'kg') => ({ producto, cantidad, unidad, habitual: { normal, maximo, medida } })

test('avisa del peso imposible y calla con el normal', () => {
  assert.match(pesoRaro(l('Mango', 4, 'unidad', 0.48, 9), 6)!, /has puesto 6 kg\. 4 unidades suele ser 1,9 kg/)
  assert.equal(pesoRaro(l('Mango', 4, 'unidad', 0.48, 9), 2.1), null)
  assert.match(pesoRaro(l('Patata', 3, 'saco', 15, 300), 3)!, /3 sacos suele ser 45 kg/)
  assert.match(pesoRaro(l('Tomate', 1, 'kg', 1.07, 60), 15)!, /pidieron 1 kg/)
  assert.match(pesoRaro(l('Pimiento', 34, 'kg', 1, 15), 34)!, /Lo más que se ha llevado/)
})
test('sin datos o marcado «Falta», no avisa', () => {
  assert.equal(pesoRaro(l('Nuevo', 1, 'caja', null, null), 500), null)
  assert.equal(pesoRaro(l('Mango', 4, 'unidad', 0.48, 9), 0), null)
  assert.equal(pesoRaro({ producto: 'X', cantidad: 1, unidad: 'kg' }, 99), null)
})
