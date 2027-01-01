const RE_SIN_IMPORTANCIA = /\b(gratis|buen[oa]s?|maduros?|grandes?|pequeñ[oa]s?|de|del|con|para|y|o)\b/g

const palabras = (s: string) =>
  s.toLowerCase().replace(RE_SIN_IMPORTANCIA, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !/^\d+$/.test(p)).map((p) => (p.length > 3 ? p.replace(/s$/, '') : p))

/**
 * Palabras del cliente que el producto elegido no explica: «tom raf» → Tomate deja «raf».
 * Si la frase entera está en el diccionario es que alguien ya dijo qué es, y no hay duda.
 */
export function palabrasSinEntender(texto: string, producto: string, dict: Record<string, string>): string[] {
  if (dict[texto.toLowerCase().replace(/\bgratis\b/g, ' ').replace(/\s+/g, ' ').trim()]) return []
  const sabidas = palabras(producto)
  return palabras(texto).filter((p) => !sabidas.some((s) => s.startsWith(p) || p.startsWith(s)))
}
