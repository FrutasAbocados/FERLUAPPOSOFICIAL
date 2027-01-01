import { papelRuta, partesLinea, type ParadaRuta, type RutaPersona } from '../hojaRuta.ts'
import { cargarLogo } from './documentoPdf.ts'

const M = 12
const ANCHO = 210 - M * 2
const FIN = 285
const INICIO = 40
/** Tamaños de letra, de mayor a menor: se usa el más grande que gaste menos hojas. */
const ESCALAS = [1.35, 1.25, 1.15, 1.05, 0.95, 0.88, 0.8]

const fechaLarga = (iso: string) => {
  const s = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`))
  return s.charAt(0).toUpperCase() + s.slice(1)
}
const etiqueta = (p: ParadaRuta) => papelRuta(p) ?? (p.papel === 'albaran' ? 'Albarán' : p.papel === 'factura' ? 'Factura' : null)

/** Un trozo que no se parte entre páginas. Medir y pintar salen de la misma cuenta. */
type Bloque = { alto: number; pintar: (y: number) => void }

/** La hoja de ruta en papel, en blanco y negro: una página (o las que hagan falta) por persona. */
export async function pdfHojaRuta(rutas: RutaPersona[], generales: string[], fecha: string, logoFijo?: Uint8Array): Promise<Uint8Array> {
  const [{ jsPDF }, logo] = await Promise.all([import('jspdf'), logoFijo ?? cargarLogo()])
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const limpio = (s: string) => s.replace(/[\u202f\u2009]/g, '\u00a0')
  const letra = (tam: number, negrita: boolean) => pdf.setFont('helvetica', negrita ? 'bold' : 'normal').setFontSize(tam)
  const texto = (s: string, x: number, y: number, tam: number, negrita = false, align: 'left' | 'right' | 'center' = 'left') => {
    letra(tam, negrita)
    pdf.text(limpio(s), x, y, { align })
  }
  const partir = (s: string, ancho: number, tam: number, negrita = false): string[] => {
    letra(tam, negrita)
    return pdf.splitTextToSize(limpio(s), ancho) as string[]
  }
  const mide = (s: string, tam: number, negrita = false) => { letra(tam, negrita); return pdf.getTextWidth(limpio(s)) }
  const casilla = (x: number, y: number, lado: number) => pdf.setDrawColor(0, 0, 0).setLineWidth(0.3).rect(x, y - lado + 0.3, lado, lado)
  const raya = (y: number, grueso: number) => pdf.setDrawColor(0, 0, 0).setLineWidth(grueso).line(M, y, M + ANCHO, y)

  const parada = (p: ParadaRuta, n: number, e: number): Bloque => {
    const radio = 4.4 * e
    const tCliente = 15 * e
    const t = 11 * e
    const fila = 6.2 * e
    const renglon = 4.6 * e
    const lado = 3.4 * e
    const tipo = etiqueta(p)
    const wTipo = tipo ? mide(tipo, 10 * e) + 5 * e : 0
    const xHora = M + radio * 2 + 3 * e
    const xCliente = xHora + (p.horario ? mide(p.horario, tCliente, true) + 5 * e : 0)
    const cliente = partir(p.cliente, M + ANCHO - wTipo - 3 - xCliente, tCliente, true)
    const avisos = [p.notas, p.faltas && `Comprar: ${p.faltas}`].filter((x): x is string => !!x).map((x) => partir(x, ANCHO - 8, t, true))

    // Columnas que se leen de arriba abajo, primero la izquierda. Con letra pequeña caben tres.
    const columnas = e < 1 ? 3 : 2
    const paso = (ANCHO + 5) / columnas
    const ancho = paso - 5
    const lineas = p.lineas.map((l) => {
      const [cant, producto] = partesLinea(l)
      const x = lado + 2 * e + mide(cant, t, true) + 1.4 * e
      return { cant, x, nombre: partir(producto, ancho - x, t) }
    })
    const filas = Math.ceil(lineas.length / columnas)
    const enFila = (i: number) => Array.from({ length: columnas }, (_, c) => lineas[i + c * filas]).filter(Boolean)
    const altos = Array.from({ length: filas }, (_, i) => fila + (Math.max(...enFila(i).map((l) => l.nombre.length)) - 1) * renglon)

    const hCabeza = radio * 2 + (cliente.length - 1) * 6 * e + 2.5 * e
    const hAvisos = avisos.reduce((s, a) => s + a.length * renglon + 3.4 * e, 0)
    const hLineas = altos.reduce((s, a) => s + a, 0)
    const hPie = 9 * e
    return {
      alto: 4 * e + hCabeza + hAvisos + hLineas + hPie,
      pintar: (y0) => {
        let y = y0 + 4 * e
        pdf.setFillColor(0, 0, 0).circle(M + radio, y + radio, radio, 'F').setTextColor(255, 255, 255)
        texto(String(n), M + radio, y + radio + 1.7 * e, 12 * e, true, 'center')
        pdf.setTextColor(0, 0, 0)
        const base = y + radio + 1.9 * e
        if (p.horario) texto(p.horario, xHora, base, tCliente, true)
        cliente.forEach((s, i) => texto(s, xCliente, base + i * 6 * e, tCliente, true))
        if (tipo) {
          pdf.setDrawColor(0, 0, 0).setLineWidth(0.3).roundedRect(M + ANCHO - wTipo, y + radio - 3.2 * e, wTipo, 6.4 * e, 1, 1)
          texto(tipo, M + ANCHO - wTipo / 2, y + radio + 1.2 * e, 10 * e, false, 'center')
        }
        y += hCabeza
        for (const a of avisos) {
          const h = a.length * renglon + 2 * e
          pdf.setFillColor(228, 228, 228).rect(M, y, ANCHO, h, 'F').setFillColor(0, 0, 0).rect(M, y, 1.4, h, 'F')
          a.forEach((s, i) => texto(s, M + 4, y + 4.3 * e + i * renglon, t, true))
          y += h + 1.4 * e
        }
        altos.forEach((alto, i) => {
          enFila(i).forEach((l, c) => {
            const x = M + c * paso
            casilla(x, y + 4.3 * e, lado)
            texto(l.cant, x + lado + 2 * e, y + 4.3 * e, t, true)
            l.nombre.forEach((s, j) => texto(s, x + l.x, y + 4.3 * e + j * renglon, t))
          })
          y += alto
        })
        const pie = y + 5.4 * e
        pdf.setDrawColor(150, 150, 150).setLineWidth(0.2).line(M, y + 0.8 * e, M + ANCHO, y + 0.8 * e)
        let x = M
        for (const s of ['Entregado', 'Efectivo', 'Tarjeta', 'Deuda']) {
          casilla(x, pie, lado)
          texto(s, x + lado + 1.6 * e, pie, 10 * e)
          x += lado + 1.6 * e + mide(s, 10 * e) + 6 * e
        }
        texto('€', M + ANCHO, pie, 10 * e, false, 'right')
        pdf.setDrawColor(0, 0, 0).setLineWidth(0.2).line(M + ANCHO - 30, pie + 0.6, M + ANCHO - 3, pie + 0.6)
        raya(y0 + 4 * e + hCabeza + hAvisos + hLineas + hPie, 0.5)
      },
    }
  }
  const tarea = (s: string, e: number): Bloque => {
    const lineas = partir(s, ANCHO - 8, 11 * e)
    return {
      alto: 2 * e + lineas.length * 5 * e,
      pintar: (y) => { casilla(M, y + 4.3 * e, 3.4 * e); lineas.forEach((x, i) => texto(x, M + 5.4 * e, y + 4.3 * e + i * 5 * e, 11 * e)) },
    }
  }

  rutas.forEach((r, k) => {
    if (k) pdf.addPage()
    const tareas = [...r.tareas.map((t) => t.texto), ...generales]
    const bloques = (e: number): Bloque[] => [
      ...r.paradas.map((p, i) => parada(p, i + 1, e)),
      ...(tareas.length ? [{ alto: 10 * e, pintar: (y: number) => texto('Tareas', M, y + 7.5 * e, 13 * e, true) }] : []),
      ...tareas.map((t) => tarea(t, e)),
    ]
    /** En qué hoja y a qué altura va cada bloque. El título de las tareas no se queda solo al final. */
    const colocar = (lista: Bloque[]) => {
      let hoja = 1
      let y = INICIO - 3
      return lista.map((b, i) => {
        const alto = b.alto + (i === r.paradas.length && lista[i + 1] ? lista[i + 1].alto : 0)
        if (y + alto > FIN && y > INICIO) { hoja++; y = INICIO - 3 }
        y += b.alto
        return { b, hoja, y: y - b.alto }
      })
    }
    const puestos = ESCALAS.map((e) => colocar(bloques(e))).reduce((a, b) => ((b.at(-1)?.hoja ?? 1) < (a.at(-1)?.hoja ?? 1) ? b : a))

    let pagina = 1
    const cabecera = () => {
      const xe = logo ? M + 27 : M
      if (logo) pdf.addImage(logo, 'JPEG', M, 10, 24, 23, undefined, 'FAST')
      pdf.setTextColor(0, 0, 0)
      texto(`Hoja de ruta${pagina > 1 ? ' (sigue)' : ''}`, xe, 21, 21, true)
      texto(r.nombre, xe, 29, 14, true)
      texto(fechaLarga(fecha), M + ANCHO, 21, 13, true, 'right')
      if (r.paradas.length) texto(`${r.paradas.length} ${r.paradas.length === 1 ? 'parada' : 'paradas'}`, M + ANCHO, 29, 12, false, 'right')
      raya(INICIO - 3, 0.9)
    }
    cabecera()
    for (const { b, hoja, y } of puestos) {
      if (hoja > pagina) { pdf.addPage(); pagina = hoja; cabecera() }
      b.pintar(y)
    }
  })
  pdf.setProperties({ title: `Hoja de ruta ${fecha}` })
  return new Uint8Array(pdf.output('arraybuffer'))
}
