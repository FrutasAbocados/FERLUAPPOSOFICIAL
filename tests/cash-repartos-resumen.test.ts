import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calcularResumenDiaDesdeJornadas,
  calcularResumenJornada,
} from '../src/modules/cash/lib/repartos-resumen.ts'

test('calcularResumenJornada separa efectivo, tarjeta, deuda, gastos efectivo y monedas', () => {
  const res = calcularResumenJornada(
    [
      { importe: '120.50' as unknown as number, forma_pago: 'efectivo' },
      { importe: 80, forma_pago: 'tarjeta' },
      { importe: 45, forma_pago: 'deuda' },
      { importe: -30.66, forma_pago: 'deuda' }, // abono en negativo
    ],
    [
      { importe: '20.50' as unknown as number, metodo_pago: 'efectivo' },
      { importe: 50, metodo_pago: 'tarjeta' }, // tarjeta empresa: no resta del efectivo
    ],
    '15.00',
  )

  assert.equal(res.count, 4)
  assert.ok(Math.abs(res.total - 214.84) < 1e-6)
  assert.equal(res.efectivo, 120.5)
  assert.equal(res.gastos, 20.5)
  assert.equal(res.efectivoNeto, 100)
  assert.equal(res.monedas, 15)
  assert.equal(res.efectivoNetoSinMonedas, 85)
  assert.equal(res.tarjeta, 80)
  assert.ok(Math.abs(res.deuda - 14.34) < 1e-6)
})

test('calcularResumenDiaDesdeJornadas coincide con la suma agregada de múltiples repartidores', () => {
  const dia = calcularResumenDiaDesdeJornadas([
    {
      efectivo_monedas: 10,
      lineas: [
        { importe: 200, forma_pago: 'efectivo' },
        { importe: 100, forma_pago: 'tarjeta' },
      ],
      gastos: [{ importe: 25, metodo_pago: 'efectivo' }],
    },
    {
      efectivo_monedas: null,
      lineas: [
        { importe: 150, forma_pago: 'efectivo' },
        { importe: 60, forma_pago: 'deuda' },
        { importe: -10, forma_pago: 'deuda' },
      ],
      gastos: [
        { importe: 40, metodo_pago: 'tarjeta' },
        { importe: 15, metodo_pago: 'efectivo' },
      ],
    },
  ])

  assert.equal(dia.count, 5)
  assert.equal(dia.total, 500)
  assert.equal(dia.efectivo, 350)
  assert.equal(dia.gastos, 40)
  assert.equal(dia.efectivoNeto, 310)
  assert.equal(dia.monedas, 10)
  assert.equal(dia.efectivoNetoSinMonedas, 300)
  assert.equal(dia.tarjeta, 100)
  assert.equal(dia.deuda, 50)
})

test('calcularResumenDiaDesdeJornadas devuelve ceros sin jornadas', () => {
  const vacio = calcularResumenDiaDesdeJornadas([])
  assert.deepEqual(vacio, {
    count: 0,
    total: 0,
    efectivo: 0,
    gastos: 0,
    efectivoNeto: 0,
    monedas: 0,
    efectivoNetoSinMonedas: 0,
    tarjeta: 0,
    deuda: 0,
  })
})
