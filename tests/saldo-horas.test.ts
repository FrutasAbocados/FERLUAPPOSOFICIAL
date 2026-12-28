import assert from 'node:assert/strict'
import { test } from 'node:test'
import { leerSaldoHoras } from '../src/modules/trabajadores/lib/saldo-horas.ts'

const leer = (concepto: string, importe: unknown = '20.00') => leerSaldoHoras({ id: 'x', importe, concepto })

test('días y dinero', () => {
  assert.deepEqual(leer('Saldo horas extras 2026: 12 h pendientes (01/05 a 02/06) saldadas con +4 días de vacaciones en 2027 y 20 €. Acordado el 28/12/2026.'),
    { id: 'x', anio: 2026, horas: '12', dias: 4, euros: 20, aparte: null })
  assert.equal(leer('Saldo horas extras 2026: 8 h pendientes saldadas con +1 día de vacaciones en 2027 y 10 €.')?.dias, 1)
})
test('solo dinero, con horas liquidadas aparte', () => {
  assert.deepEqual(leer('Saldo horas extras 2026: 10,5 h pendientes saldadas con 90 €, sin días de vacaciones. Acordado el 28/12/2026. No incluye las 3,5 h del 22 y 23/09, liquidadas aparte ese mismo día.', 90),
    { id: 'x', anio: 2026, horas: '10,5', dias: 0, euros: 90, aparte: 'las 3,5 h del 22 y 23/09, liquidadas aparte' })
})
test('otro plus no es un saldo', () => assert.equal(leer('Buen trabajo en ruta'), null))
