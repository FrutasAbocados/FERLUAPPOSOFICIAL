import { htmlAlbaranesA4, type AlbaranValorado } from './albaranA4'
import { nombrePdf, pdfDocumentos } from './documentoPdf'

/** Abre la ventana en el mismo clic (si se abre después de esperar al servidor, el navegador la bloquea). */
function abrirVentanaImpresion(): Window | null {
  const w = window.open('', '_blank')
  if (w) w.document.write('<p style="font-family:Arial;padding:16px">Preparando…</p>')
  return w
}

function imprimirAlbaranesA4(albaranes: AlbaranValorado[], ventana: Window | null = null) {
  const blob = new Blob([htmlAlbaranesA4(albaranes)], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const w = ventana ?? window.open('', '_blank')
  if (!w) {
    URL.revokeObjectURL(url)
    throw new Error('El navegador bloqueó la ventana de impresión: permite ventanas emergentes')
  }
  w.location.href = url
  setTimeout(() => URL.revokeObjectURL(url), 120_000)
}

/** En iPhone y iPad una ventana nueva sale en blanco o bloqueada dentro de la app. */
const sinVentanas = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** Abre «Compartir», donde está «Imprimir». Falso si el iPhone pide otro toque porque el PDF tardó. */
export async function compartirPdf(archivo: File): Promise<boolean> {
  try {
    await navigator.share({ files: [archivo] })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotAllowedError') return false
    if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
  }
  return true
}

/** Un PDF ya hecho: en iPhone abre «Compartir»; en el resto, una pestaña con el visor. Devuelve el PDF si hace falta otro toque. */
export async function imprimirPdf(crear: () => Promise<Uint8Array>, nombre: string): Promise<File | null> {
  const w = sinVentanas() ? null : abrirVentanaImpresion()
  try {
    const archivo = new File([new Uint8Array(await crear())], nombre, { type: 'application/pdf' })
    if (sinVentanas()) {
      if (!navigator.canShare?.({ files: [archivo] })) throw new Error('Actualiza el iPhone para poder imprimir')
      return (await compartirPdf(archivo)) ? null : archivo
    }
    if (!w) throw new Error('El navegador bloqueó la ventana de impresión: permite ventanas emergentes')
    const url = URL.createObjectURL(archivo)
    w.location.href = url
    setTimeout(() => URL.revokeObjectURL(url), 120_000)
    return null
  } catch (e) {
    w?.close()
    throw e
  }
}

/** Imprime en cualquier aparato. Devuelve el PDF solo si hace falta otro toque para abrirlo. */
export async function imprimirDocumentos(cargar: () => Promise<AlbaranValorado[]>): Promise<File | null> {
  if (sinVentanas()) {
    const docs = await cargar()
    if (!docs.length) throw new Error('Todavía no hay documento que imprimir')
    const nombre = docs.length === 1 ? nombrePdf(docs[0]) : 'documentos.pdf'
    const archivo = new File([new Uint8Array(await pdfDocumentos(docs))], nombre, { type: 'application/pdf' })
    if (!navigator.canShare?.({ files: [archivo] })) throw new Error('Actualiza el iPhone para poder imprimir')
    return (await compartirPdf(archivo)) ? null : archivo
  }
  const w = abrirVentanaImpresion()
  try {
    imprimirAlbaranesA4(await cargar(), w)
    return null
  } catch (e) {
    w?.close()
    throw e
  }
}
