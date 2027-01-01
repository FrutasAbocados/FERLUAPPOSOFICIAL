import assert from 'node:assert/strict'
import test from 'node:test'
import { esDeRed, siguiente, type Pendiente } from '../src/shared/lib/cola-calc.ts'
import { conPendientes } from '../src/modules/pedidos-wa/lib/conPendientes.ts'

const peso = (pedidoId: string, x: Partial<Pendiente> = {}) => ({ tipo: 'peso', id: `peso:${pedidoId}`, usuario: 'u', cuando: '2027-01-01T10:00:00Z', fallo: null, fecha: '2027-01-01', pedidoId, nombre: 'BAR', veces: 0, lineas: [{ id: 'a', cantidad: 2.5 }], ...x }) as Pendiente
const cierre = (x: Partial<Pendiente> = {}) => ({ tipo: 'cierre', id: 'cierre:2027-01-01', usuario: 'u', cuando: '2027-01-01T14:00:00Z', fallo: null, fecha: '2027-01-01', nombre: 'Cierre', borrador: 'b', reparto: [], datos: {}, ...x }) as Pendiente

test('los pesos salen antes que el cierre de ese día', () => {
  assert.equal(siguiente([cierre(), peso('1')], 'u')?.tipo, 'peso')
  assert.equal(siguiente([cierre()], 'u')?.tipo, 'cierre')
})
test('un peso que no entró retiene el cierre de su día y no el de otro', () => {
  const malo = peso('1', { fallo: 'ha cambiado' })
  assert.equal(siguiente([malo, cierre()], 'u'), undefined)
  assert.equal(siguiente([malo, cierre({ fecha: '2027-01-02' })], 'u')?.tipo, 'cierre')
})
test('nunca se envía lo de otra persona', () => assert.equal(siguiente([peso('1')], 'otro'), undefined))
test('un fallo de red se repite; un «no» de la base, no', () => {
  for (const e of [new TypeError('Load failed'), { message: 'Failed to fetch', code: '' }, { code: '57014' }, { code: 'PGRST301' }, null]) assert.equal(esDeRed(e), true, JSON.stringify(e))
  for (const code of ['42501', '55000', 'P0001', 'AO001', 'PGRST202']) assert.equal(esDeRed({ code }), false, code)
})
test('lo confirmado sin conexión se ve hecho y sin número; lo que falló, como está', () => {
  const p = { id: '1', guardado_at: null, documento: null, numero: null, total: 9, lineas: [{ id: 'a', servido: null }, { id: 'b', servido: null }] }
  const [hecho] = conPendientes([p], [peso('1')])
  assert.equal(hecho.guardado_at, '2027-01-01T10:00:00Z')
  assert.deepEqual([hecho.lineas.map((l) => l.servido), hecho.total, hecho.documento], [[2.5, null], null, null])
  const [mal] = conPendientes([p], [peso('1', { fallo: 'x' })])
  assert.equal(mal.guardado_at, null)
  assert.equal(conPendientes([p], [])[0], p)
})
