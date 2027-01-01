import assert from 'node:assert/strict'
import { test } from 'node:test'
import { leerImporte } from '../src/shared/lib/format.ts'

test('importe escrito o pegado', () => {
  for (const [t, v] of [['1.200,50 €', 1200.5], ['1200,5', 1200.5], ['1200.50', 1200.5], ['1.200', 1200], ['12.5', 12.5], ['0.125', 0.125], ['−43,20', -43.2], ['0', 0], ['12,', 12]] as const) assert.equal(leerImporte(t), v, t)
  for (const t of ['', 'abc', '1,2,3', '1.2,5', '12-5', '.']) assert.equal(leerImporte(t), null, t)
})
