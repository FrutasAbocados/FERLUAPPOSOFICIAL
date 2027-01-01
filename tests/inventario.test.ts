import assert from 'node:assert/strict'
import { it } from 'node:test'
import { leerInventario } from '../src/modules/pedidos-wa/lib/inventario.ts'

const dict = { 'pim rojo': 'Pimiento rojo asar kg', rucula: 'Rúcula', naranja: 'Naranja' }

it('lee las dos formas en que el equipo escribe el inventario', () => {
  const r = leerInventario('1 c pim rojo / 8 rucula\n0,5 kg fresa\n* naranja: 100 kg\n* cebolla morada: 5cajas\nTOMATE: 5 kg\n- pimiento amarillo: 1,7 kg (10 und)', dict)
  assert.deepEqual(r.dudas, [])
  assert.deepEqual(r.lineas.map((l) => [l.cantidad, l.unidad, l.producto]), [
    [1, 'caja', 'Pimiento rojo asar kg'], [8, 'unidad', 'Rúcula'], [0.5, 'kg', 'Fresa'], [100, 'kg', 'Naranja'],
    [5, 'caja', 'Cebolla morada'], [5, 'kg', 'Tomate'], [1.7, 'kg', 'Pimiento amarillo'],
  ])
})

it('no se inventa cantidades: lo que no entiende lo devuelve', () => {
  const r = leerInventario('* piña:\nbastante lima\n2 kg mango', dict)
  assert.equal(r.lineas.length, 1)
  assert.equal(r.dudas.length, 2)
})

it('lee el inventario tal como lo mandan (23-12)', () => {
  const r = leerInventario(`INVENTARIO 23/12

Aguacate terreno — Mucho, pendiente de clasificar
Banana — 1 caja + 3 kg
Espárrago fino (manojo) — 12 unidades
Fresas — 5,5 kg
Huevos M — 3 cajas y media
Limones — Media caja
Manzana Golden barata — 1 lecho
Patata nueva — 1 saco + 2 kg
Pimiento rojo — 1 caja + 2 baúles
Tomate cherry tricolor — 10 unidades
Uvas — 200 g`, { cherry: 'Tomate cherry', nueva: 'Patata nueva' })
  assert.deepEqual(r.dudas, [])
  assert.deepEqual(r.lineas.shift(), { producto: 'Aguacate terreno', unidad: 'unidad', cantidad: 0, mucho: true })
  assert.deepEqual(r.lineas.map((l) => `${l.cantidad} ${l.unidad} ${l.producto}`), [
    '1 caja Banana', '3 kg Banana', '12 unidad Espárrago fino', '5.5 kg Fresas', '3.5 caja Huevos m', '0.5 caja Limones',
    '1 lecho Manzana golden barata', '1 saco Patata nueva', '2 kg Patata nueva', '1 caja Pimiento rojo', '4 caja Pimiento rojo',
    '10 unidad Tomate cherry tricolor', '0.2 kg Uvas',
  ])
})

it('no se come lo que va detrás de la «y» ni los petits (31-12)', () => {
  const r = leerInventario(`Huevos M — 7 cajas y 8 cartones
Lechuga iceberg — 5 cajas y 6 unidades
Patata agria Torcal — 3 sacos y 3 kg
Pimiento amarillo — 1 baúl y 5 kg
Calabacín — 2 cajas y media
Mandarina — 1 caja y 1/2
Tomate pera — 12 petits
Tomate Daniela — 2 cajas confirmadas
Ajo extra — 10 mallas
Rúcula —5`, {})
  assert.deepEqual(r.dudas, [])
  assert.deepEqual(r.lineas.map((l) => `${l.cantidad} ${l.unidad} ${l.producto}`), [
    '7 caja Huevos m', '8 carton Huevos m', '5 caja Lechuga iceberg', '6 unidad Lechuga iceberg', '3 saco Patata agria torcal', '3 kg Patata agria torcal',
    '2 caja Pimiento amarillo', '5 kg Pimiento amarillo', '2.5 caja Calabacín', '1.5 caja Mandarina', '12 caja_pequena Tomate pera', '2 caja Tomate daniela', '10 unidad Ajo extra', '5 unidad Rúcula',
  ])
})
