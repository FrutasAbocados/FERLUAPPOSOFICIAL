type LineaRuta = { producto: string; cantidad: number; unidad: string; notas?: string | null; gratis?: boolean }
/** Lo que la hoja necesita de un pedido. Suelto de la app para poder probarlo con el PDF. */
export type ParadaRuta = {
  id: string; cliente: string; repartidor: string | null; repartidor_id: string | null; mio: boolean
  horario: string | null; notas: string | null; faltas: string | null; aparte?: boolean; sin_factura?: string | null; papel?: 'factura' | 'albaran' | null; lineas: LineaRuta[]
}
type TareaRuta = { empleado_id: string | null; texto: string }

const UNIDAD: Record<string, [string, string]> = {
  caja: ['caja', 'cajas'], caja_pequena: ['caja peq.', 'cajas peq.'], saco: ['saco', 'sacos'], bolsa: ['bolsa', 'bolsas'],
  manojo: ['manojo', 'manojos'], bandeja: ['bandeja', 'bandejas'], lecho: ['lecho', 'lechos'], carton: ['cartón', 'cartones'],
  unidad: ['ud', 'ud'],
}
const num = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3 })

/** «2 cajas Tomate (maduro)»: lo que ha pedido, como lo dice el cliente. */
export const lineaRuta = (l: LineaRuta): string => partesLinea(l).join(' ')
/** La cantidad suelta, para destacarla en el papel. */
export function partesLinea(l: LineaRuta): [string, string] {
  const [una, varias] = UNIDAD[l.unidad] ?? [l.unidad, l.unidad]
  return [`${num.format(l.cantidad)} ${l.cantidad > 1 ? varias : una}`, `${l.producto}${l.notas ? ` (${l.notas})` : ''}${l.gratis ? ' (gratis)' : ''}`]
}

/** Lo que hay que saber del papel de esa parada, si no es el normal. */
export const papelRuta = (p: Pick<ParadaRuta, 'aparte' | 'sin_factura'>) => (p.aparte ? 'El papel va aparte' : p.sin_factura ? 'Sin factura' : null)

export type RutaPersona<P extends ParadaRuta = ParadaRuta> = { id: string | null; nombre: string; mia: boolean; paradas: P[]; tareas: TareaRuta[] }

/** Una ruta por persona, en el orden que da la base; primero la propia. Quien solo tiene tareas también sale. */
export function rutasPorPersona<P extends ParadaRuta>(pedidos: P[], tareas: TareaRuta[], equipo: { id: string; nombre: string; alias?: string | null }[], yo: string | null): RutaPersona<P>[] {
  const rutas = new Map<string | null, RutaPersona<P>>()
  const de = (id: string | null, nombre: string, mia: boolean) => {
    let r = rutas.get(id)
    if (!r) { r = { id, nombre, mia, paradas: [], tareas: [] }; rutas.set(id, r) }
    return r
  }
  for (const p of pedidos) de(p.repartidor_id, p.repartidor ?? 'Sin asignar', p.mio).paradas.push(p)
  for (const t of tareas) {
    if (!t.empleado_id) continue
    const e = equipo.find((x) => x.id === t.empleado_id)
    if (e) de(e.id, e.alias || e.nombre, e.id === yo).tareas.push(t)
  }
  return [...rutas.values()].sort((a, b) => Number(b.mia) - Number(a.mia))
}

/** De tarde ya interesa la ruta de mañana: los pedidos entran por la noche y el reparto acaba a mediodía. */
export function diaInicial(ahora: Date): 0 | 1 {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23' }).format(ahora)) >= 15 ? 1 : 0
}

/** Desde las 20:00 lo que se mete ya es del reparto del día siguiente; pasada la medianoche, ese día ya es hoy. */
export function diaPesar(ahora: Date): 0 | 1 {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23' }).format(ahora)) >= 20 ? 1 : 0
}

/** AAAA-MM-DD más unos días, sin depender del huso del móvil. */
export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** «8.05», «805» o «8» → «8:05», «8:00»; null si no es una hora. */
export function leerHora(texto: string): string | null {
  const m = /^(\d{1,2})(?:[:.,h ]?(\d{2}))?h?$/.exec(texto.trim())
  if (!m || Number(m[1]) > 23 || Number(m[2] ?? 0) > 59) return null
  return `${Number(m[1])}:${m[2] ?? '00'}`
}

type PedidoValorable = {
  sin_factura?: string | null
  total?: number | null
  lineas: { producto: string; cantidad: number; unidad: string; gratis?: boolean; precio?: number | null; servido?: number | null; habitual?: { normal: number | null } | null }[]
}

/** Lo que suele traer cada caja, saco o pieza, en la medida en que se cobra. Los huevos van por docenas. */
function porBulto(l: PedidoValorable['lineas'][number]): number {
  if (l.habitual?.normal) return Number(l.habitual.normal)
  if (/huevo/i.test(l.producto)) return l.unidad === 'caja' ? 30 : l.unidad === 'carton' ? 2.5 : 1
  return 1
}

/** Orientación de lo que se facturará, con IVA (4 %, el de casi todo). Lo ya pesado cuenta con su importe real y lo que va sin factura no suma. */
export function importeAprox(pedidos: PedidoValorable[]): number {
  return pedidos.filter((p) => !p.sin_factura).reduce((t, p) => t + (p.total ?? p.lineas.reduce((s, l) => s + (l.gratis ? 0 : (l.precio ?? 0) * (l.servido ?? l.cantidad * porBulto(l))), 0) * 1.04), 0)
}
