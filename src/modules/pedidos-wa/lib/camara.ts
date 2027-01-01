import { partesLinea } from './hojaRuta.ts'

type Parte = { unidad: string; cantidad: number }
export type ProductoCamara = { producto: string; estado: 'sacar' | 'todo' | 'mirar' | 'fuera' | 'queda'; pide: Parte[]; hay: Parte[]; sobra: boolean; falta: number | null; base: string }
export type ListaCamara = { inventario: string | null; pedidos: number; productos: ProductoCamara[] }

/** «TOMATE DANIELA KG» → «Tomate daniela». */
export function nombreCamara(s: string): string {
  const n = s.replace(/^@/, '').replace(/\s+kg$/i, '').trim().toLowerCase()
  return n.charAt(0).toUpperCase() + n.slice(1)
}
const SUELTO = ['kg', 'unidad', 'manojo', 'carton']
/** «2 cajas + 3 kg»: primero los bultos. */
export const cuanto = (p: Parte[]): string => [...p].sort((a, b) => SUELTO.indexOf(a.unidad) - SUELTO.indexOf(b.unidad)).map((x) => partesLinea({ producto: '', cantidad: Number(x.cantidad), unidad: x.unidad })[0]).join(' + ')

// «Tomate rosa» no sustituye a «Tomate daniela»: con estas palabras hace falta que coincida alguna más.
const GENERICAS = new Set(['tomate', 'lechuga', 'pimiento', 'patata', 'cebolla', 'col', 'manzana', 'flores', 'germinado', 'micro', 'ensalada', 'champiñon', 'huevos',
  'manojo', 'bandeja', 'bolsa', 'pieza', 'extra', 'granel', 'fresca', 'baby', 'blanca', 'morada', 'verde', 'rojo', 'roja', 'amarillo', 'negra', 'italiano'])
const palabras = (s: string) => nombreCamara(s).toLowerCase().normalize('NFD').replace(/(?<=[aeiou])[\u0300\u0301\u0308]/gi, '').normalize('NFC').split(/[^a-zñ]+/).filter((w) => w.length > 2)

/** Lo que hay en la cámara con un nombre casi igual: «Mango» y «Mango duro». Lo decide quien saca, no la app. */
export function parecidos(producto: string, enCamara: ProductoCamara[]): ProductoCamara[] {
  const a = palabras(producto)
  const puntos = enCamara.map((p) => {
    const comunes = palabras(p.producto).filter((w) => a.includes(w))
    return comunes.some((w) => !GENERICAS.has(w)) ? comunes.length : 0
  })
  const mejor = Math.max(0, ...puntos)
  return mejor ? enCamara.filter((_, i) => puntos[i] === mejor) : []
}
