import { cuanto, nombreCamara, parecidos, type ListaCamara } from '../camara.ts'

const M = 10
const HUECO = 6
const COL = (210 - M * 2 - HUECO) / 2
const INICIO = 32
const FIN = 289
const NOMBRE = 9
const X_CANT = 53

const fechaLarga = (iso: string) => {
  const s = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Lo que hay que sacar de la cámara para un reparto: siempre una hoja, en dos columnas y en blanco y negro (Luis, 1-ene-2027). */
export async function pdfCamara(lista: ListaCamara, fecha: string): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  /** Escribe en una línea; si no cabe en `ancho`, achica la letra. */
  const texto = (s: string, x: number, y: number, tam: number, negrita = false, ancho = 200, align: 'left' | 'right' = 'left') => {
    const t = s.replace(/[\u202f\u2009]/g, '\u00a0')
    pdf.setFont('helvetica', negrita ? 'bold' : 'normal').setFontSize(tam)
    const w = pdf.getTextWidth(t)
    if (w > ancho) pdf.setFontSize((tam * ancho) / w)
    pdf.text(t, x, y, { align })
  }

  const queda = lista.productos.filter((p) => p.estado === 'queda')
  const filas = lista.productos.flatMap((p) => {
    const f = { nombre: nombreCamara(p.producto), cant: cuanto(p.pide), todo: p.estado === 'todo', nota: '' }
    if (p.estado === 'queda') return []
    if (p.estado !== 'fuera') return [f]
    // Lo que no está en el inventario no se puede sacar, salvo que haya algo casi igual.
    const como = parecidos(p.producto, queda)
    return como.length ? [{ ...f, nota: `hay ${como.map((x) => nombreCamara(x.producto).toLowerCase()).join(' o ')}` }] : []
  }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))

  texto('Sacar de la cámara', M, 17, 22, true)
  texto(fechaLarga(fecha), 210 - M, 17, 14, true, 90, 'right')
  texto(lista.inventario ? `${lista.pedidos} pedidos` : `${lista.pedidos} pedidos. SIN INVENTARIO: sale todo lo que piden, esté o no en la cámara`, M, 24, 11, !lista.inventario)
  pdf.setDrawColor(0, 0, 0).setLineWidth(0.9).line(M, INICIO - 4, 210 - M, INICIO - 4)

  const porColumna = Math.max(1, Math.ceil(filas.length / 2))
  const alto = Math.min(10.5, (FIN - INICIO) / porColumna)
  const t = Math.min(13, alto * 1.45)
  filas.forEach((f, i) => {
    const x = M + (i < porColumna ? 0 : COL + HUECO)
    const y = INICIO + (i % porColumna) * alto
    const base = y + alto / 2 + t * 0.125
    if (i % porColumna % 2 === 0) pdf.setFillColor(238, 238, 238).rect(x, y, COL, alto, 'F')
    const lado = Math.min(5, alto * 0.6)
    pdf.setDrawColor(0, 0, 0).setFillColor(255, 255, 255).setLineWidth(0.4).rect(x + 1.5, y + (alto - lado) / 2, lado, lado, 'FD')
    texto(f.nombre, x + NOMBRE, f.nota ? base - alto * 0.17 : base, t, false, X_CANT - NOMBRE - 2)
    if (f.nota) texto(f.nota, x + NOMBRE, base + alto * 0.24, t * 0.66, false, X_CANT - NOMBRE - 2)
    if (f.todo) {
      pdf.setFillColor(0, 0, 0).roundedRect(x + X_CANT, y + alto * 0.14, 20, alto * 0.72, 1, 1, 'F').setTextColor(255, 255, 255)
      texto('TODO', x + X_CANT + 10 - t * 0.5, base, t, true)
      pdf.setTextColor(0, 0, 0)
    } else texto(f.cant, x + X_CANT, base, t, true, COL - X_CANT - 1.5)
  })
  pdf.setProperties({ title: `Sacar de la cámara ${fecha}` })
  return new Uint8Array(pdf.output('arraybuffer'))
}
