import type { Unidad } from './types'
import { parsearLineaConRegex } from './parser/core.ts'
import { preprocesar } from './parser/preprocesar.ts'

export type InventarioLeido = {
  lineas: { producto: string; unidad: Unidad; cantidad: number; mucho?: true }[]
  /** Líneas sin cantidad o sin producto: hay que corregirlas antes de guardar. */
  dudas: string[]
}

const NUM = String.raw`\d+(?:[.,]\d+)?(?:/\d+)?`
const UNIDADES_NAVE: Record<string, string> = { ud: 'unidad', uds: 'unidad', kilo: 'kg', kilos: 'kg', petit: 'peti', petits: 'peti', malla: 'unidad', mallas: 'unidad' }

/** «Media caja» → «0.5 caja», «3 cajas y media» → «3.5 cajas», «200 g» → «0.2 kg». */
function cantidadEnCifras(t: string): string {
  return t
    .replace(/\s+confirmad[oa]s?$/i, '')
    .replace(new RegExp(`^(${NUM})\\s*(\\p{L}+)\\s+y\\s+(?:medi[oa]|1/2)$`, 'iu'), (_, n: string, u: string) => `${Number(n.replace(',', '.')) + 0.5} ${u}`)
    .replace(/^medi[oa]\s+/i, '0.5 ')
    .replace(/^(\d+(?:[.,]\d+)?)\s*(?:g|gr|grs|gramos)$/i, (_, n: string) => `${Number(n.replace(',', '.')) / 1000} kg`)
    // Un baúl son dos cajas (Luis, 24-12).
    .replace(/^(\d+(?:[.,]\d+)?)\s*ba[uú]l(?:es)?$/i, (_, n: string) => `${Number(n.replace(',', '.')) * 2} caja`)
    .replace(/\p{L}+$/u, (u) => UNIDADES_NAVE[u.toLowerCase()] ?? u)
}

/**
 * Lee la lista como la escribe el equipo: «Banana — 1 caja + 3 kg», «* naranja: 100 kg» o «1 c pim rojo / 8 rúcula».
 * Todo ocurre en el móvil, sin IA: «mucho» cuenta como de sobra y lo que no se entiende va a `dudas`.
 */
export function leerInventario(texto: string, dict: Record<string, string>): InventarioLeido {
  const lineas: InventarioLeido['lineas'] = []
  const dudas: string[] = []
  const leer = (cruda: string, duda = cruda, producto?: string) => {
    const r = parsearLineaConRegex(cruda, dict)
    // El nombre escrito entero manda: el diccionario por palabras sueltas haría «cherry» de «cherry tricolor».
    if (r.confianza === 'alta') lineas.push({ producto: producto ? dict[producto.toLowerCase()] ?? producto[0].toUpperCase() + producto.slice(1).toLowerCase() : r.linea.producto, unidad: r.linea.unidad, cantidad: r.linea.cantidad })
    else if (!dudas.includes(duda)) dudas.push(duda)
  }
  for (const linea of texto.split('\n')) {
    const l = linea.replace(/\([^)]*\)/g, ' ').replace(/^\s*[*•–—-]\s*/, '').replace(/\s+/g, ' ').trim()
    if (!l || /^inventario\b/i.test(l)) continue
    // Producto primero: «Banana — 1 caja + 3 kg» o «naranja: 100 kg».
    const m = l.match(/^(\D.*?)\s*(?:[—–:]|\s-\s)\s*(.*)$/)
    if (m) {
      if (/^(?:much[oa]s?|bastantes?|de sobra)(?![\p{L}])/iu.test(m[2])) {
        const nombre = m[1].trim()
        lineas.push({ producto: dict[nombre.toLowerCase()] ?? nombre[0].toUpperCase() + nombre.slice(1).toLowerCase(), unidad: 'unidad', cantidad: 0, mucho: true })
        continue
      }
      const partes = m[2].split(/\s*\+\s*|\s+y\s+(?=\d+(?:[.,]\d+)?\s*\p{L})/u).map(cantidadEnCifras)
      if (partes.every((x) => /^\d/.test(x))) for (const x of partes) leer(`${x} ${m[1]}`, l, m[1].trim())
      else dudas.push(l)
      continue
    }
    for (const cruda of preprocesar(l).secciones.flatMap((x) => x.lineas)) leer(cruda)
  }
  return { lineas, dudas }
}
