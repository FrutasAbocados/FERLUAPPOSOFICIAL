import type { Worksheet } from 'exceljs'
import { cargarGastosGestoria, cargarGestoria, createGestoriaDocumentUrl, pdfFacturaPropia } from './queries'
import { avisos, libro, nombreArchivo, rangoMes, resumen, tieneArchivo, type Apunte, type Aviso, type GastoRuta } from './libros'
import type { GestoriaFila } from './types'

type Columna = { titulo: string; ancho: number; formato?: string }
const EUR = '#,##0.00 [$€-es-ES]'
const LIBRO: Columna[] = [
  { titulo: 'Fecha', ancho: 12 }, { titulo: 'Número', ancho: 16 }, { titulo: 'Nombre', ancho: 38 }, { titulo: 'NIF', ancho: 13 },
  { titulo: 'Base', ancho: 14, formato: EUR }, { titulo: 'IVA %', ancho: 8 }, { titulo: 'Cuota', ancho: 13, formato: EUR }, { titulo: 'Total', ancho: 14, formato: EUR },
]
const fecha = (iso: string) => iso.split('-').reverse().join('/')
const filaLibro = (a: Apunte) => [fecha(a.fecha), a.numero, a.tercero, a.nif, a.base, a.iva_pct, a.cuota, a.total]

function llenar(hoja: Worksheet, columnas: Columna[], filas: (string | number | null)[][]) {
  hoja.columns = columnas.map((c) => ({ width: c.ancho, style: c.formato ? { numFmt: c.formato } : {} }))
  const cabecera = hoja.addRow(columnas.map((c) => c.titulo))
  cabecera.eachCell((celda) => {
    celda.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4E2A' } }
  })
  filas.forEach((f) => hoja.addRow(f))
  hoja.views = [{ state: 'frozen', ySplit: 1 }]
  if (filas.length) hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: filas.length + 1, column: columnas.length } }
}

async function excelLibros(filas: GestoriaFila[], gastos: GastoRuta[], faltan: Aviso[]): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'AbocadosOS'
  const ventas = libro(filas, 'VENTA')
  const compras = libro(filas, 'COMPRA')
  llenar(wb.addWorksheet('Resumen'), [{ titulo: 'Concepto', ancho: 42 }, { titulo: 'IVA %', ancho: 8 }, { titulo: 'Base', ancho: 16, formato: EUR }, { titulo: 'Cuota', ancho: 14, formato: EUR }],
    resumen(ventas, compras, gastos).map((l) => [l.concepto, l.iva_pct, l.base, l.cuota]))
  llenar(wb.addWorksheet('Emitidas'), LIBRO, ventas.map(filaLibro))
  llenar(wb.addWorksheet('Recibidas'), LIBRO, compras.map(filaLibro))
  llenar(wb.addWorksheet('Gastos de ruta'), [{ titulo: 'Fecha', ancho: 12 }, { titulo: 'Categoría', ancho: 18 }, { titulo: 'Concepto', ancho: 40 }, { titulo: 'Pago', ancho: 12 }, { titulo: 'IVA %', ancho: 8 }, { titulo: 'Total', ancho: 13, formato: EUR }],
    gastos.map((g) => [fecha(g.fecha), g.categoria, g.concepto, g.metodo, g.iva_pct, g.total]))
  llenar(wb.addWorksheet('Avisos'), [{ titulo: 'Qué pasa', ancho: 32 }, { titulo: 'Documento', ancho: 18 }, { titulo: 'Nombre', ancho: 38 }, { titulo: 'Importe', ancho: 13, formato: EUR }],
    faltan.map((a) => [a.que, a.documento, a.tercero, a.importe]))
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer
}

async function bajar(path: string): Promise<ArrayBuffer> {
  const r = await fetch(await createGestoriaDocumentUrl(path))
  if (!r.ok) throw new Error(`no se pudo descargar (${r.status})`)
  return r.arrayBuffer()
}

/** ZIP del mes: libros en Excel y cada factura en su carpeta. Si un archivo falla, sigue y lo deja apuntado en Avisos. */
export async function crearPaquete(mes: string, onProgreso: (hecho: number, total: number) => void): Promise<{ zip: Blob; facturas: number; avisos: number; fallidos: number }> {
  const { desde, hasta } = rangoMes(mes)
  const [filas, gastos, { default: JSZip }] = await Promise.all([
    cargarGestoria({ desde, hasta, tipo: 'AMBAS', nivel: 'documentos' }), cargarGastosGestoria(desde, hasta), import('jszip'),
  ])
  if (!filas.length) throw new Error('No hay facturas en ese mes')
  const zip = new JSZip()
  const lista = avisos(filas, gastos)
  const usados = { VENTA: new Set<string>(), COMPRA: new Set<string>() }
  const cola = filas.filter(tieneArchivo)
  const total = cola.length
  let hecho = 0
  let fallidos = 0
  const trabajar = async () => {
    for (let f = cola.shift(); f; f = cola.shift()) {
      const tipo = f.tipo === 'VENTA' ? 'VENTA' : 'COMPRA'
      const carpeta = tipo === 'VENTA' ? 'Emitidas' : 'Recibidas'
      try {
        // Si hay PDF original, manda; las fotos solo van cuando no lo hay.
        const rutas = f.documento_id ? [] : f.pdf_path ? [f.pdf_path] : f.foto_paths
        if (f.documento_id) zip.file(`${carpeta}/${nombreArchivo(f, 'pdf', usados[tipo])}`, await pdfFacturaPropia(f.documento_id))
        for (const ruta of rutas) {
          const datos = await bajar(ruta)
          const ext = /\.(pdf|png|jpe?g|webp|heic)$/i.exec(ruta)?.[1].toLowerCase() ?? 'jpg'
          zip.file(`${carpeta}/${nombreArchivo(f, ext, usados[tipo])}`, datos)
        }
      } catch {
        fallidos++
        lista.push({ que: 'No se pudo descargar su archivo', documento: f.numero, tercero: f.tercero, importe: f.total ?? 0 })
      }
      onProgreso(++hecho, total)
    }
  }
  await Promise.all([trabajar(), trabajar(), trabajar(), trabajar()])
  zip.file(`Libros ${mes}.xlsx`, await excelLibros(filas, gastos, lista))
  return { zip: await zip.generateAsync({ type: 'blob' }), facturas: filas.length, avisos: lista.length, fallidos }
}
