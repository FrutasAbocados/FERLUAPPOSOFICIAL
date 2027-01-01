import assert from 'node:assert/strict'
import test from 'node:test'
import { pdfHojaRuta } from '../src/modules/pedidos-wa/lib/exportacion/hojaRutaPdf.ts'
import { diaInicial, diaPesar, importeAprox, leerHora, lineaRuta, rutasPorPersona, sumarDias } from '../src/modules/pedidos-wa/lib/hojaRuta.ts'

const pedido = (id: string, quien: string | null, mio = false, n = 2) => ({
  id, cliente: `Bar ${id}`, repartidor: quien, repartidor_id: quien, mio, horario: '9:35', notas: null, faltas: null,
  lineas: Array.from({ length: n }, (_, i) => ({ id: `${id}${i}`, producto: `Tomate pera ${i}`, cantidad: 2, unidad: 'caja', notas: null, gratis: false })),
})

test('las líneas se leen como las pide el cliente', () => {
  assert.equal(lineaRuta({ producto: 'Tomate', cantidad: 2, unidad: 'caja', notas: 'maduro' }), '2 cajas Tomate (maduro)')
  assert.equal(lineaRuta({ producto: 'Berenjena', cantidad: 0.5, unidad: 'caja' }), '0,5 caja Berenjena')
  assert.equal(lineaRuta({ producto: 'Limón', cantidad: 5, unidad: 'kg', gratis: true }), '5 kg Limón (gratis)')
})

test('la hora se entiende como se escriba y lo raro se rechaza', () => {
  assert.deepEqual(['9:30', '9.30', '930', '0930', '9', '12h', '9:3', '25:00', '9:75', 'luego'].map(leerHora), ['9:30', '9:30', '9:30', '9:30', '9:00', '12:00', null, null, null, null])
})

test('de mañana sale hoy y desde las tres, mañana; el cambio de año no falla', () => {
  assert.equal(diaInicial(new Date('2027-01-02T13:59:00Z')), 0)
  assert.equal(diaInicial(new Date('2027-01-02T14:00:00Z')), 1)
  assert.equal(diaInicial(new Date('2027-01-01T23:30:00Z')), 0)
  // «Pesar»: desde las 20:00, lo de mañana; pasada la medianoche, ese día ya es hoy.
  assert.equal(diaPesar(new Date('2026-12-31T18:59:00Z')), 0)
  assert.equal(diaPesar(new Date('2026-12-31T19:00:00Z')), 1)
  assert.equal(diaPesar(new Date('2026-12-31T22:59:00Z')), 1)
  assert.equal(diaPesar(new Date('2026-12-31T23:30:00Z')), 0)
  assert.equal(sumarDias('2026-12-31', 1), '2027-01-01')
  assert.equal(sumarDias('2027-03-27', 1), '2027-03-28')
})

test('una ruta por persona, la propia primero, y nadie se pierde', () => {
  const equipo = [{ id: 'Ana', nombre: 'Ana' }, { id: 'Beto', nombre: 'Beto' }, { id: 'Cris', nombre: 'Cristina', alias: 'Cris' }]
  const tareas = [{ id: 't', empleado_id: 'Cris', texto: 'Inventario', hecha_at: null }, { id: 'u', empleado_id: null, texto: 'Todos', hecha_at: null }]
  const r = rutasPorPersona([pedido('1', 'Ana'), pedido('2', 'Beto', true), pedido('3', null), pedido('4', 'Ana')], tareas, equipo, 'Beto')
  assert.deepEqual(r.map((x) => [x.nombre, x.paradas.map((p) => p.id).join(), x.tareas.length]), [['Beto', '2', 0], ['Ana', '1,4', 0], ['Sin asignar', '3', 0], ['Cris', '', 1]])
})

test('el papel lleva una página por persona y sigue en otra si no cabe', async () => {
  const paginas = async (n: number) => {
    const ana = Array.from({ length: n }, (_, i) => pedido(String(i), 'Ana', false, 6))
    const pdf = Buffer.from(await pdfHojaRuta(rutasPorPersona([...ana, pedido('b', 'Beto')], [], [], null), ['Clasificar'], '2027-01-02')).toString('latin1')
    return pdf.match(/\/Type \/Page\b/g)!.length
  }
  assert.equal(await paginas(1), 2)
  assert.equal(await paginas(6), 2)
  assert.equal(await paginas(25), 5)
})

test('el valor aproximado usa el peso habitual y, si está pesado, el importe real', () => {
  const l = (x: object) => ({ producto: 'Patata', cantidad: 2, unidad: 'saco', precio: 1, habitual: { normal: 15 }, servido: null, ...x })
  assert.equal(importeAprox([{ total: null, lineas: [l({})] }]).toFixed(2), (31.2).toFixed(2))
  assert.equal(importeAprox([{ total: null, lineas: [l({ gratis: true }), l({ precio: null }), l({ servido: 10 })] }]).toFixed(2), (10.4).toFixed(2))
  assert.equal(importeAprox([{ total: null, lineas: [l({ producto: 'Huevos L', cantidad: 1, unidad: 'caja', habitual: { normal: null } })] }]).toFixed(2), (31.2).toFixed(2))
  assert.equal(importeAprox([{ total: 50, lineas: [l({})] }, { total: null, lineas: [l({})] }]).toFixed(2), (81.2).toFixed(2))
  assert.equal(importeAprox([{ sin_factura: 'regalo', total: null, lineas: [l({})] }]), 0)
  assert.equal(importeAprox([]), 0)
})
