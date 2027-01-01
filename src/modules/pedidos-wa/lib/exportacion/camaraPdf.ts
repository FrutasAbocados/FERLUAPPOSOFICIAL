import { cuanto, nombreCamara, parecidos, type ListaCamara, type ProductoCamara } from '../camara.ts'

const M = 12
const ANCHO = 210 - M * 2
const FIN = 289
const INICIO = 34
/** Tamaños de letra, de mayor a menor. */
const ESCALAS = [1.15, 1.05, 0.95, 0.88, 0.82]

type Bloque = { alto: number; conSiguiente?: boolean; pintar: (y: number) => void }

const fechaLarga = (iso: string) => {
  const s = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Lo que hay que sacar de la cámara para un reparto, todo junto y en blanco y negro. */
export async function pdfCamara(lista: ListaCamara, fecha: string): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const limpio = (s: string) => s.replace(/[\u202f\u2009]/g, '\u00a0')
  const letra = (tam: number, negrita: boolean) => pdf.setFont('helvetica', negrita ? 'bold' : 'normal').setFontSize(tam)
  const texto = (s: string, x: number, y: number, tam: number, negrita = false, align: 'left' | 'right' = 'left') => { letra(tam, negrita); pdf.text(limpio(s), x, y, { align }) }
  const partir = (s: string, ancho: number, tam: number, negrita = false): string[] => { letra(tam, negrita); return pdf.splitTextToSize(limpio(s), ancho) as string[] }

  const conInventario = !!lista.inventario
  const de = (...e: ProductoCamara['estado'][]) => lista.productos.filter((p) => e.includes(p.estado)).sort((a, b) => nombreCamara(a.producto).localeCompare(nombreCamara(b.producto), 'es'))
  const sacar = de('sacar', 'todo', 'mirar')
  const queda = de('queda')
  const fuera = de('fuera').map((p) => ({ p, como: parecidos(p.producto, queda) }))
  const hayDe = (p: ProductoCamara) => (p.sobra ? 'mucho' : cuanto(p.hay))

  const titulo = (s: string, e: number): Bloque => ({ alto: 10 * e, conSiguiente: true, pintar: (y) => {
    texto(s, M, y + 7 * e, 13 * e, true)
    pdf.setDrawColor(0, 0, 0).setLineWidth(0.5).line(M, y + 8.8 * e, M + ANCHO, y + 8.8 * e)
  } })
  const fila = (p: ProductoCamara, e: number): Bloque => {
    const t = 12 * e
    const renglon = 4.9 * e
    const xCant = M + 76
    const xHay = M + 140
    const nombre = partir(nombreCamara(p.producto), xCant - M - 8 * e, t)
    const cant = partir(p.estado === 'todo' ? `TODO (piden ${cuanto(p.pide)})` : cuanto(p.pide), (conInventario ? xHay : M + ANCHO) - xCant - 3, t, true)
    const hay = conInventario ? partir(`hay ${hayDe(p)}`, M + ANCHO - xHay, 10 * e) : []
    const alto = Math.max(nombre.length, cant.length, hay.length) * renglon + 1.2 * e
    return { alto, pintar: (y) => {
      const b = y + 4.3 * e
      pdf.setDrawColor(0, 0, 0).setLineWidth(0.3).rect(M, b - 3.5 * e, 3.8 * e, 3.8 * e)
      nombre.forEach((s, i) => texto(s, M + 6.5 * e, b + i * renglon, t))
      cant.forEach((s, i) => texto(s, xCant, b + i * renglon, t, true))
      hay.forEach((s, i) => texto(s, xHay, b + i * renglon, 10 * e))
      pdf.setDrawColor(170, 170, 170).setLineWidth(0.15).line(M, y + alto, M + ANCHO, y + alto)
    } }
  }
  const parrafos = (lineas: string[], e: number): Bloque[] => lineas.map((s) => {
    const l = partir(s, ANCHO, 10.5 * e)
    return { alto: l.length * 4.6 * e + 0.6 * e, pintar: (y) => l.forEach((x, i) => texto(x, M, y + 4.2 * e + i * 4.6 * e, 10.5 * e)) }
  })
  const bloques = (e: number): Bloque[] => {
    const dudosos = fuera.filter((f) => f.como.length)
    const noHay = fuera.filter((f) => !f.como.length)
    const usados = new Set(dudosos.flatMap((f) => f.como))
    const dentro = queda.filter((p) => !usados.has(p))
    return [
      ...sacar.map((p) => fila(p, e)),
      ...(dudosos.length ? [titulo('Mira si vale lo que hay', e), ...parrafos(dudosos.map(({ p, como }) => `• ${nombreCamara(p.producto)}: piden ${cuanto(p.pide)}. En cámara hay ${como.map((x) => `${nombreCamara(x.producto).toLowerCase()} (${hayDe(x)})`).join(' y ')}.`), e)] : []),
      ...(noHay.length ? [titulo('No está en el inventario', e), ...parrafos([noHay.map(({ p }) => `${nombreCamara(p.producto)} ${cuanto(p.pide)}`).join('  ·  ')], e)] : []),
      ...(dentro.length ? [titulo('No lo saques: no lo ha pedido nadie', e), ...parrafos([dentro.map((p) => nombreCamara(p.producto)).join('  ·  ')], e)] : []),
    ]
  }
  const colocar = (l: Bloque[]) => {
    let hoja = 1
    let y = INICIO
    return l.map((b, i) => {
      if (y + b.alto + (b.conSiguiente ? l[i + 1]?.alto ?? 0 : 0) > FIN && y > INICIO) { hoja++; y = INICIO }
      y += b.alto
      return { b, hoja, y: y - b.alto }
    })
  }
  const pruebas = ESCALAS.map((e) => colocar(bloques(e)))
  const acaba = (x: (typeof pruebas)[number], n: number) => x[n - 1]?.hoja ?? 1
  // Todo en una hoja si cabe; si no, al menos lo que se saca entero en la primera cara.
  const puestos = pruebas.find((x) => acaba(x, x.length) === 1) ?? pruebas.find((x) => acaba(x, sacar.length) === 1) ?? pruebas[pruebas.length - 1]
  let pagina = 1
  const cabecera = () => {
    texto(`Sacar de la cámara${pagina > 1 ? ' (sigue)' : ''}`, M, 18, 20, true)
    texto(fechaLarga(fecha), M + ANCHO, 18, 13, true, 'right')
    const cuando = lista.inventario && new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }).format(new Date(lista.inventario))
    texto(cuando ? `${lista.pedidos} pedidos. Inventario subido el ${cuando}` : `${lista.pedidos} pedidos. SIN INVENTARIO: sale todo lo que piden, esté o no en la cámara`, M, 25, 10.5, !cuando)
    pdf.setDrawColor(0, 0, 0).setLineWidth(0.9).line(M, INICIO - 5, M + ANCHO, INICIO - 5)
  }
  cabecera()
  for (const { b, hoja, y } of puestos) {
    if (hoja > pagina) { pdf.addPage(); pagina = hoja; cabecera() }
    b.pintar(y)
  }
  pdf.setProperties({ title: `Sacar de la cámara ${fecha}` })
  return new Uint8Array(pdf.output('arraybuffer'))
}
