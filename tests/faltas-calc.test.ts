import test from 'node:test'
import assert from 'node:assert/strict'
import { buscarReferencias, normalizar, parseImporte } from '../src/modules/trabajadores/lib/faltas-calc.ts'

const catalogo = ['PLÁTANO CANARIO', 'TOMATE PERA', 'TOMATE CHERRY', 'PERA CONFERENCIA', 'AJO']

test('normalizar quita tildes y mayúsculas', () => {
  assert.equal(normalizar('  Plátano '), 'platano')
})

test('el buscador encuentra sin tildes y con varias palabras en cualquier orden', () => {
  assert.deepEqual(buscarReferencias(catalogo, 'platano'), ['PLÁTANO CANARIO'])
  assert.deepEqual(buscarReferencias(catalogo, 'pera tomate'), ['TOMATE PERA'])
  assert.deepEqual(buscarReferencias(catalogo, ''), [])
})

test('el buscador pone primero lo que empieza por lo escrito', () => {
  assert.deepEqual(buscarReferencias(catalogo, 'pera'), ['PERA CONFERENCIA', 'TOMATE PERA'])
})

test('importe con coma, euro o vacío', () => {
  assert.equal(parseImporte('12,50'), 12.5)
  assert.equal(parseImporte('8 €'), 8)
  assert.equal(parseImporte(''), null)
  assert.equal(parseImporte('-3'), null)
  assert.equal(parseImporte('abc'), null)
})
