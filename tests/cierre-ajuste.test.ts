import assert from 'node:assert/strict'
import test from 'node:test'
import { ajustarCierre } from '../src/modules/trabajadores/lib/cierre-ajuste.ts'

const e = (n: string | null, c: string, importe: number, pesado = true) => ({ contact_id: c, contact_nombre: c, importe, numero_documento: n, pesado })
type Linea = { contact_id: string | null; contact_nombre: string; importe: number | ''; cobro_anterior: boolean; _numero?: string | null; pago?: string }
const l = (x: ReturnType<typeof e>): Linea => ({ contact_id: x.contact_id, contact_nombre: x.contact_nombre, importe: x.importe, cobro_anterior: false, _numero: x.numero_documento })

test('lo que pasa a otra persona sale y lo que llega entra, sin tocar lo ya elegido', () => {
  const antes = [e('F1', 'uno', 10), e('F2', 'dos', 20)]
  const r = ajustarCierre([{ ...l(antes[0]), pago: 'tarjeta' }, l(antes[1])], antes, [antes[0], e('F3', 'tres', 30)], l)
  assert.deepEqual(r.lineas.map((x) => [x._numero, x.pago]), [['F1', 'tarjeta'], ['F3', undefined]])
  assert.deepEqual([r.dentro, r.fuera], [['tres'], ['dos']])
})
test('lo que quitó a mano no vuelve y lo sin pesar no entra', () => {
  const antes = [e('F1', 'uno', 10), e(null, 'dos', 0, false)]
  assert.equal(ajustarCierre([], antes, [...antes], l).lineas.length, 0)
})
test('el importe corregido se actualiza, salvo si lo había escrito otro', () => {
  const antes = [e('F1', 'uno', 10)]
  const ahora = [e('F1', 'uno', 12)]
  assert.equal(ajustarCierre([l(antes[0])], antes, ahora, l).lineas[0].importe, 12)
  assert.equal(ajustarCierre([{ ...l(antes[0]), importe: 5 }], antes, ahora, l).lineas[0].importe, 5)
})
test('dos entregas iguales son dos, y un cobro anterior no se confunde', () => {
  const antes = [e(null, 'uno', 10), e(null, 'uno', 10)]
  const r = ajustarCierre([{ ...l(antes[0]), cobro_anterior: true, _numero: null }, ...antes.map(l)], antes, [antes[0]], l)
  assert.equal(r.lineas.length, 2)
  assert.equal(r.lineas[0].cobro_anterior, true)
})
