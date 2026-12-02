import test from 'node:test'
import assert from 'node:assert/strict'
import { buscarReferencias, cantidadTexto, normalizar, parseCantidad, parseImporte, perdidaFalta } from '../src/modules/trabajadores/lib/faltas-calc.ts'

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

test('pérdida = (precio fuera − coste normal) × cantidad', () => {
  assert.equal(perdidaFalta({ cantidad: 2, precio_fuera: 5, coste_normal: 3.7504 }), 2.5)
  assert.equal(perdidaFalta({ cantidad: 3, precio_fuera: 1, coste_normal: 1.2 }), -0.6)
  assert.equal(perdidaFalta({ cantidad: 2, precio_fuera: null, coste_normal: 3 }), null)
  assert.equal(perdidaFalta({ cantidad: 2, precio_fuera: 4, coste_normal: null }), null)
})

test('cantidad y texto con formato', () => {
  assert.equal(parseCantidad('2,5'), 2.5)
  assert.equal(parseCantidad('0'), null)
  assert.equal(cantidadTexto(3, 'bolsa'), '3 bolsas')
  assert.equal(cantidadTexto(1, 'manojo'), '1 manojo')
  assert.equal(cantidadTexto(2.5, 'kg'), '2,5 kg')
})
