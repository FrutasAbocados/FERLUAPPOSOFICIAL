import test from 'node:test'
import assert from 'node:assert/strict'
import { siguienteNumeroFactura } from '../supabase/functions/pedido-a-holded/numeracion.ts'

test('sigue la serie F + 5 cifras sin mirar las conversiones de albaranes', () => {
  assert.equal(siguienteNumeroFactura(['F27030', 'F263451', 'F261097', 'F26999', '']), 'F27031')
})

test('antes, el mayor número absoluto era una conversión (F263452): ahora se ignora', () => {
  assert.equal(siguienteNumeroFactura(['F263451', 'F26500']), 'F26501')
})

test('sin números de la serie no inventa ninguno', () => {
  assert.equal(siguienteNumeroFactura(['F263451', null, undefined, 'A263060']), null)
  assert.equal(siguienteNumeroFactura(['F99999']), null)
})

test('tolera espacios y conserva los ceros', () => {
  assert.equal(siguienteNumeroFactura([' F00041 ']), 'F00042')
})
