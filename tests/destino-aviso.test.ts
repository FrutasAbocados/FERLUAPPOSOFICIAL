import test from 'node:test'
import assert from 'node:assert/strict'
import { destinosAviso } from '../src/modules/dashboard/lib/destino-aviso.ts'

test('un aviso de pedido abre ese pedido en su día', () => {
  assert.deepEqual(destinosAviso({ tipo: 'sin_lote', payload: { pedido_id: 'abc' }, pedido_dia: '2027-01-02' }),
    [{ texto: 'Ver pedido', to: '/trabajadores?tab=nave&dia=2027-01-02&pedido=abc&hecho=1' }])
  assert.deepEqual(destinosAviso({ tipo: 'sin_lote', payload: { pedido_id: 'abc' }, pedido_dia: null }), [])
})

test('«toca llamar» lleva a la ficha de cada cliente', () => {
  const d = destinosAviso({ tipo: 'pedidos_esperados', payload: { clientes: [{ nombre: 'BAR A & B (UNO)' }, { nombre: '' }, {}] } })
  assert.deepEqual(d, [{ texto: 'BAR A & B (UNO)', to: '/clientes?tab=bbdd&cliente=BAR%20A%20%26%20B%20(UNO)' }])
})

test('usa la dirección del aviso solo si es de la app', () => {
  assert.equal(destinosAviso({ tipo: 'credito_fruta', payload: { url: '/trabajadores?tab=credito' } })[0].to, '/trabajadores?tab=credito')
  for (const url of ['https://otra.com', '//otra.com', '/\\otra.com', '/']) assert.deepEqual(destinosAviso({ tipo: 'prueba', payload: { url } }), [])
  assert.equal(destinosAviso({ tipo: 'cierre_enviado', payload: null })[0].to, '/cash')
  assert.deepEqual(destinosAviso({ tipo: 'espacio_base', payload: {} }), [])
})
