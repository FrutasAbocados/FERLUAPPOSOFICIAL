import qrcode from 'qrcode-generator'

/** Módulos del QR tributario. Corrección M, la que pide la norma (Orden HAC/1177/2024, art. 21). */
export function modulosQr(url: string): boolean[][] {
  const q = qrcode(0, 'M')
  q.addData(url)
  q.make()
  const n = q.getModuleCount()
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => q.isDark(y, x)))
}

/** SVG con su margen blanco de 4 módulos: nítido a cualquier tamaño de impresión. */
export function svgQr(url: string): string {
  const m = modulosQr(url), lado = m.length + 8
  const d = m.flatMap((f, y) => f.map((v, x) => (v ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${lado}v${lado}H0z"/><path fill="#000" d="${d}"/></svg>`
}
