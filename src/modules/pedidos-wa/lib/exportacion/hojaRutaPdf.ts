import { lineaRuta, papelRuta, type RutaPersona } from '../hojaRuta.ts'

type Color = [number, number, number]
const VERDE: Color = [29, 78, 42]
const TINTA: Color = [27, 36, 28]
const GRIS: Color = [91, 102, 93]
const AVISO: Color = [160, 70, 0]
const M = 10
const ANCHO = 297 - M * 2
const FIN = 200
const X = { hora: M + 2, cliente: M + 20, pedido: M + 78, notas: M + 200 }
const W = { cliente: 54, pedido: 118, notas: ANCHO - 202 }

const fechaLarga = (iso: string) => {
  const s = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** La hoja de ruta en papel, apaisada: una página (o las que hagan falta) por persona. */
export async function pdfHojaRuta(rutas: RutaPersona[], generales: string[], fecha: string): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true })
  const limpio = (s: string) => s.replace(/[\u202f\u2009]/g, '\u00a0')
  const texto = (s: string, x: number, y: number, tam: number, negrita = false, color: Color = TINTA, derecha = false) => {
    pdf.setFont('helvetica', negrita ? 'bold' : 'normal').setFontSize(tam).setTextColor(...color)
    pdf.text(limpio(s), x, y, { align: derecha ? 'right' : 'left' })
  }
  const partir = (s: string, ancho: number, tam: number, negrita = false): string[] => {
    pdf.setFont('helvetica', negrita ? 'bold' : 'normal').setFontSize(tam)
    return pdf.splitTextToSize(limpio(s), ancho) as string[]
  }

  rutas.forEach((r, k) => {
    if (k) pdf.addPage()
    let y = 0
    const cabecera = (sigue: boolean) => {
      texto(`${r.nombre}${sigue ? ' (sigue)' : ''}`, M, 16, 18, true, VERDE)
      texto(fechaLarga(fecha), 297 - M, 16, 13, false, TINTA, true)
      y = 21
      if (!r.paradas.length) return
      pdf.setFillColor(...VERDE).rect(M, y, ANCHO, 7, 'F')
      const blanco: Color = [255, 255, 255]
      texto('Hora', X.hora, y + 4.8, 9, true, blanco)
      texto('Cliente', X.cliente, y + 4.8, 9, true, blanco)
      texto('Pedido', X.pedido, y + 4.8, 9, true, blanco)
      texto('Comprar y avisos', X.notas, y + 4.8, 9, true, blanco)
      y += 7
    }
    cabecera(false)
    for (const p of r.paradas) {
      const cliente = partir(p.cliente, W.cliente, 11, true)
      const papel = papelRuta(p)
      const pedido = partir(p.lineas.map(lineaRuta).join(', '), W.pedido, 10)
      const notas = [
        ...(p.notas ? partir(p.notas, W.notas, 10, true).map((s) => ({ s, aviso: true })) : []),
        ...(p.faltas ? partir(`Comprar: ${p.faltas}`, W.notas, 10).map((s) => ({ s, aviso: false })) : []),
      ]
      const alto = Math.max(cliente.length * 4.8 + (papel ? 4 : 0), pedido.length * 4.4, notas.length * 4.4) + 4
      // Un pedido más largo que la página entera no se puede evitar partir: se deja en la suya.
      if (y + alto > FIN && y > 30) { pdf.addPage(); cabecera(true) }
      const base = y + 5
      texto(p.horario ?? '', X.hora, base, 11, true)
      cliente.forEach((s, i) => texto(s, X.cliente, base + i * 4.8, 11, true))
      if (papel) texto(papel, X.cliente, base + cliente.length * 4.8 - 0.4, 8.5, false, GRIS)
      pedido.forEach((s, i) => texto(s, X.pedido, base + i * 4.4, 10))
      notas.forEach((n, i) => texto(n.s, X.notas, base + i * 4.4, 10, n.aviso, n.aviso ? AVISO : TINTA))
      y += alto
      pdf.setDrawColor(190, 198, 190).setLineWidth(0.25).line(M, y, M + ANCHO, y)
    }
    const tareas = [...r.tareas.map((t) => t.texto), ...generales]
    if (tareas.length) {
      y += 8
      if (y + 12 > FIN) { pdf.addPage(); cabecera(true); y += 8 }
      texto('Tareas', M, y, 12, true, VERDE)
      for (const t of tareas) {
        const lineas = partir(t, ANCHO - 8, 11)
        if (y + lineas.length * 5 + 3 > FIN) { pdf.addPage(); y = 14 }
        y += 6
        pdf.setDrawColor(...GRIS).setLineWidth(0.3).rect(M, y - 3.2, 3.6, 3.6)
        lineas.forEach((s, i) => texto(s, M + 6, y + i * 5, 11))
        y += (lineas.length - 1) * 5
      }
    }
  })
  pdf.setProperties({ title: `Hoja de ruta ${fecha}` })
  return new Uint8Array(pdf.output('arraybuffer'))
}
