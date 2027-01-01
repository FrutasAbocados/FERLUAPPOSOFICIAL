import type { jsPDF } from 'jspdf'
import { cant, detallesDocumento, direccionDe, EMISOR, eur, fechaEs, lineasPapel, rutaLogo, precio, tituloDocumento, type AlbaranValorado, type Emisor, leyendaQr } from './albaranA4.ts'
import { modulosQr } from './qr.ts'

type Color = [number, number, number]
const VERDE: Color = [29, 78, 42]
const LIMA: Color = [193, 210, 131]
const NARANJA: Color = [233, 150, 60]
const FONDO: Color = [241, 245, 228]
const RAYA: Color = [223, 229, 216]
const M = 14
const ANCHO = 210 - M * 2
const FIN = 280
// Borde derecho de cada columna numérica.
const COL = { cantidad: 126, precio: 148, iva: 164, importe: 210 - M }

export const nombrePdf = (a: AlbaranValorado) => `${(a.numero ?? 'documento').replace(/[^\w-]/g, '_')}.pdf`

let logoGuardado: Promise<Uint8Array | null> | undefined
/** Sin logo el documento vale igual: un fallo de red no impide enviarlo, y se vuelve a probar la próxima vez. */
export function cargarLogo(): Promise<Uint8Array | null> {
  logoGuardado ??= fetch(rutaLogo())
    .then(async (r) => (r.ok && r.headers.get('content-type')?.startsWith('image/') ? new Uint8Array(await r.arrayBuffer()) : null))
    .catch(() => null)
    .then((l) => { if (!l) logoGuardado = undefined; return l })
  return logoGuardado
}

/** El mismo documento que se imprime, como archivo PDF para la gestoría o el cliente. */
export const pdfDocumento = (a: AlbaranValorado, logoFijo?: Uint8Array): Promise<Uint8Array> => pdfDocumentos([a], logoFijo)

/** Varios documentos en un solo PDF, cada uno desde su página. */
export async function pdfDocumentos(lista: AlbaranValorado[], logoFijo?: Uint8Array): Promise<Uint8Array> {
  const [{ jsPDF }, logo] = await Promise.all([import('jspdf'), logoFijo ?? cargarLogo()])
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  lista.forEach((a, i) => {
    if (i) pdf.addPage()
    pintar(pdf, a, logo)
  })
  const [a] = lista
  if (a) pdf.setProperties({ title: lista.length > 1 ? 'Documentos' : `${tituloDocumento(a)} ${a.numero ?? ''}`.trim(), author: (a.emisor ?? EMISOR).nombre })
  return new Uint8Array(pdf.output('arraybuffer'))
}

function pintar(pdf: jsPDF, a: AlbaranValorado, logo: Uint8Array | null) {
  const primera = pdf.getNumberOfPages()
  const emisor: Emisor = a.emisor ?? EMISOR
  const titulo = tituloDocumento(a)
  // Las fuentes del PDF no tienen el espacio fino que pone el formato español.
  const t = (s: string) => s.replace(/[\u202f\u2009]/g, '\u00a0')
  const texto = (s: string, x: number, y: number, o: { tam?: number; negrita?: boolean; color?: Color; derecha?: boolean } = {}) => {
    pdf.setFont('helvetica', o.negrita ? 'bold' : 'normal').setFontSize(o.tam ?? 9).setTextColor(...(o.color ?? [27, 36, 28]))
    pdf.text(t(s), x, y, { align: o.derecha ? 'right' : 'left' })
  }
  const partir = (s: string, ancho: number, tam = 9, negrita = false): string[] => {
    pdf.setFont('helvetica', negrita ? 'bold' : 'normal').setFontSize(tam)
    return pdf.splitTextToSize(t(s), ancho) as string[]
  }
  const gris: Color = [91, 102, 93]
  const der = 210 - M

  let y = 12
  if (!a.sin_membrete) {
    if (logo) pdf.addImage(logo, 'JPEG', M, y, 27, 26, undefined, 'FAST')
    const xe = logo ? M + 32 : M
    texto(EMISOR.marca, xe, y + 9, { tam: 14, negrita: true, color: VERDE })
    ;[emisor.nombre, `NIF ${emisor.nif}`, direccionDe(emisor)].filter(Boolean).forEach((s, i) => texto(s, xe, y + 13.6 + i * 3.8, { tam: 8, color: gris }))
  }
  texto(titulo, der, y + 11, { tam: titulo.length > 14 ? 17 : 21, negrita: true, color: VERDE, derecha: true })
  if (a.numero || !a.sin_membrete) texto(a.numero ?? 'Sin número', der, y + 17.5, { tam: 12, derecha: true })
  y += 29
  for (const [desde, hasta, color] of [[0, 0.62, VERDE], [0.62, 0.84, LIMA], [0.84, 1, NARANJA]] as [number, number, Color][]) {
    pdf.setFillColor(...color).rect(M + ANCHO * desde, y, ANCHO * (hasta - desde), 1.6, 'F')
  }
  y += 6.6

  const c = a.cliente
  const LADO = 32 // mm del QR; la norma pide entre 30 y 40
  const arriba = y
  const xd = der - (a.verifactu ? LADO + 6 : 0) - 34
  const caja = xd - 6 - M
  const datos = [
    ...partir(c.nombre, caja - 8, 12, true).map((s) => ({ s, tam: 12, negrita: true, alto: 5.2 })),
    ...[c.comercial && c.comercial !== c.nombre ? c.comercial : '', c.nif ? `NIF ${c.nif}` : a.sin_membrete ? '' : 'SIN NIF', direccionDe(c)]
      .filter(Boolean).flatMap((s) => partir(s, caja - 8)).map((s) => ({ s, tam: 9, negrita: false, alto: 4.4 })),
  ]
  const altoCaja = datos.reduce((s, d) => s + d.alto, 0) + 9
  pdf.setFillColor(...FONDO).roundedRect(M, y, caja, altoCaja, 2, 2, 'F')
  texto('Cliente', M + 4, y + 5, { tam: 7.5, color: gris })
  let yc = y + 5.6
  for (const d of datos) { yc += d.alto; texto(d.s, M + 4, yc, d) }
  let yd = y + 5
  for (const [k, v] of detallesDocumento(a)) {
    texto(k, xd, yd, { tam: 7.5, color: gris })
    for (const s of partir(v, 34, 9, true)) { yd += 4.2; texto(s, xd, yd, { negrita: true }) }
    yd += 5
  }
  let yq = 0
  if (a.verifactu) {
    const x0 = der - LADO, m = modulosQr(a.verifactu.qr), paso = LADO / m.length
    texto('QR tributario:', x0, arriba + 2.5, { tam: 7.5, negrita: true })
    pdf.setFillColor(0, 0, 0)
    // Cada fila en tramos seguidos: sin rendijas blancas entre módulos.
    m.forEach((f, j) => {
      for (let i = 0; i < f.length; i++) {
        if (!f[i]) continue
        const desde = i
        while (f[i + 1]) i++
        pdf.rect(x0 + desde * paso, arriba + 5.5 + j * paso, (i - desde + 1) * paso, paso + 0.01, 'F')
      }
    })
    yq = arriba + LADO + 9.5
    for (const s of partir(leyendaQr(a.verifactu), LADO, 6.5)) { texto(s, x0, yq, { tam: 6.5 }); yq += 2.8 }
  }
  y = Math.max(arriba + altoCaja, yd - 5, yq) + 5

  if (a.corrige) {
    const frase = partir(`Corrige ${a.clase === 'albaran' ? 'el albarán' : 'la factura'} ${a.corrige.numero} del ${fechaEs(a.corrige.fecha)}. Motivo: ${a.motivo ?? ''}`, ANCHO - 9)
    const alto = frase.length * 4.5 + 4
    pdf.setFillColor(253, 244, 232).rect(M, y, ANCHO, alto, 'F').setFillColor(...NARANJA).rect(M, y, 1, alto, 'F')
    frase.forEach((s, k) => texto(s, M + 5, y + 5.2 + k * 4.5))
    y += alto + 5
  }

  const cabecera = () => {
    pdf.setFillColor(...VERDE).roundedRect(M, y, ANCHO, 7.4, 1.5, 1.5, 'F')
    const o = { tam: 8, negrita: true, color: [255, 255, 255] as Color }
    texto('Producto', M + 3, y + 4.9, o)
    texto('Cantidad', COL.cantidad, y + 4.9, { ...o, derecha: true })
    texto('Precio', COL.precio, y + 4.9, { ...o, derecha: true })
    texto('IVA', COL.iva, y + 4.9, { ...o, derecha: true })
    texto('Importe', COL.importe - 3, y + 4.9, { ...o, derecha: true })
    y += 7.4
  }
  const salto = (alto: number, conCabecera = true) => {
    if (y + alto <= FIN) return
    pdf.addPage()
    y = 16
    if (conCabecera) cabecera()
  }
  cabecera()

  lineasPapel(a).forEach((l, i, todas) => {
    const falta = l.cantidad === 0
    const nombre = partir(l.producto, 88, 9, !falta)
    const notas = [
      l.cantidad < 0 ? 'Devolución' : l.cantidad !== l.cantidad_pedida ? `Pedido: ${cant.format(l.cantidad_pedida)} ${l.unidad}` : '',
      l.lote ? `Lote ${l.lote}` : '',
    ].filter(Boolean).flatMap((s) => partir(s, 88, 7.5))
    const alto = nombre.length * 4.2 + notas.length * 3.4 + 3.2
    if (l.albaran && l.albaran !== todas[i - 1]?.albaran) {
      salto(alto + 6)
      pdf.setFillColor(...FONDO).rect(M, y, ANCHO, 6, 'F')
      texto(`Albarán ${l.albaran}${l.albaran_fecha ? ` del ${fechaEs(l.albaran_fecha)}` : ''}`, M + 3, y + 4.1, { tam: 8.5, negrita: true, color: VERDE })
      y += 6
    }
    salto(alto)
    const linea = y + 4.6
    nombre.forEach((s, k) => texto(s, M + 3, linea + k * 4.2, { negrita: !falta, color: falta ? [152, 161, 153] : undefined }))
    notas.forEach((s, k) => texto(s, M + 3, linea + nombre.length * 4.2 - 0.4 + k * 3.4, { tam: 7.5, color: gris }))
    texto(falta ? 'FALTA' : `${cant.format(l.cantidad)}`, COL.cantidad, linea, { derecha: true, negrita: falta, color: falta ? [185, 28, 28] : undefined })
    texto(l.gratis ? 'Gratis' : l.sin_precio ? 'Sin precio' : precio.format(l.precio), COL.precio, linea, { derecha: true })
    texto(`${cant.format(l.iva_pct)} %`, COL.iva, linea, { derecha: true, color: gris })
    if (!falta) texto(eur.format(l.base), COL.importe - 3, linea, { derecha: true, negrita: true })
    y += alto
    pdf.setDrawColor(...RAYA).setLineWidth(0.2).line(M, y, der, y)
  })

  y += 6
  salto(Math.max(a.iva.length * 5.4 + 6, 26), false)
  const inicio = y
  const xt = [M, M + 52, M + 78] as const
  texto('Impuestos', xt[0], y + 3, { tam: 7.5, color: gris })
  texto('Base', xt[1], y + 3, { tam: 7.5, color: gris, derecha: true })
  texto('Cuota', xt[2], y + 3, { tam: 7.5, color: gris, derecha: true })
  a.iva.forEach((v, k) => {
    const yy = y + 4.6 + k * 5.4
    pdf.setDrawColor(...RAYA).setLineWidth(0.2).line(M, yy, xt[2], yy)
    texto(`IVA ${cant.format(v.iva_pct)} %`, xt[0], yy + 3.8, { tam: 8.5 })
    texto(eur.format(v.base), xt[1], yy + 3.8, { tam: 8.5, derecha: true })
    texto(eur.format(v.cuota), xt[2], yy + 3.8, { tam: 8.5, derecha: true })
  })
  const xc = der - 76
  texto('Base imponible', xc + 4, inicio + 3)
  texto(eur.format(a.base), der - 4, inicio + 3, { derecha: true })
  texto('IVA', xc + 4, inicio + 8.4)
  texto(eur.format(a.cuota), der - 4, inicio + 8.4, { derecha: true })
  pdf.setFillColor(...VERDE).roundedRect(xc, inicio + 12, 76, 12.5, 2, 2, 'F')
  texto('Total', xc + 4, inicio + 20.2, { tam: 16, negrita: true, color: [255, 255, 255] })
  texto(eur.format(a.total), der - 4, inicio + 20.2, { tam: 16, negrita: true, color: [255, 255, 255], derecha: true })

  const paginas = pdf.getNumberOfPages() - primera + 1
  for (let p = 1; paginas > 1 && p <= paginas; p++) {
    pdf.setPage(primera + p - 1)
    texto(`${a.numero ?? ''}, página ${p} de ${paginas}`, der, 291, { tam: 7.5, color: gris, derecha: true })
  }
}
