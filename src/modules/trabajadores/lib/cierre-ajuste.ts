type Linea = { contact_id: string | null; contact_nombre: string; importe: number | ''; cobro_anterior: boolean; _numero?: string | null }
type Entrega = { contact_id: string | null; contact_nombre: string; importe: number | null; numero_documento: string | null; pesado: boolean }

export const mismaEntrega = (r: Linea, e: Entrega) =>
  !r.cobro_anterior && (r.contact_id ? r.contact_id === e.contact_id : r.contact_nombre === e.contact_nombre) && Math.abs(Number(r.importe) - Number(e.importe)) < 0.02

export const claveEntrega = (e: Entrega) => e.numero_documento ?? `${e.contact_id ?? e.contact_nombre}|${e.importe}`

/** Las que están en `a` y no en `b`. Dos entregas iguales al mismo cliente son dos. */
function sobran<E extends Entrega>(a: E[], b: E[]): E[] {
  const quedan = b.map(claveEntrega)
  return a.filter((e) => {
    const i = quedan.indexOf(claveEntrega(e))
    if (i >= 0) quedan.splice(i, 1)
    return i < 0
  })
}

/**
 * El reparto cambió con el cierre abierto: sale lo que ahora lleva otra persona, entra lo que
 * ahora es suyo y se corrige el importe si nadie lo había tocado. Lo demás se queda como estaba.
 */
export function ajustarCierre<L extends Linea, E extends Entrega>(lineas: L[], antes: E[], ahora: E[], nueva: (e: E) => L) {
  const a = antes.filter((e) => e.pesado)
  const b = ahora.filter((e) => e.pesado)
  const quedan = [...lineas]
  const donde = (e: E) => quedan.findIndex((r) => (r._numero ? r._numero === e.numero_documento : mismaEntrega(r, e)))
  const fuera: string[] = []
  const dentro: string[] = []
  for (const e of sobran(a, b)) {
    const i = donde(e)
    if (i >= 0) { quedan.splice(i, 1); fuera.push(e.contact_nombre) }
  }
  for (const e of b) {
    const previa = e.numero_documento ? a.find((x) => x.numero_documento === e.numero_documento) : undefined
    if (!previa || previa.importe === e.importe) continue
    const i = donde(previa)
    if (i >= 0 && Math.abs(Number(quedan[i].importe) - Number(previa.importe)) < 0.02) quedan[i] = { ...quedan[i], importe: e.importe ?? '' }
  }
  for (const e of sobran(b, a)) {
    if (donde(e) < 0) { quedan.push(nueva(e)); dentro.push(e.contact_nombre) }
  }
  return { lineas: quedan, dentro, fuera }
}
