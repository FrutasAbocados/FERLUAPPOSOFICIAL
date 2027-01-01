import { useState } from 'react'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import type { AlbaranValorado } from './albaranA4'
import { compartirPdf, imprimirDocumentos } from './albaranA4Imprimir'

/** Imprimir documentos. Solo en iPhone, si el PDF tardó, `listo` pide un segundo toque que lo abre al momento. */
export function useImprimir(obtener: () => Promise<AlbaranValorado[]>) {
  const [cargando, setCargando] = useState(false)
  const [listo, setListo] = useState<File | null>(null)
  async function imprimir() {
    setCargando(true)
    try {
      if (listo) {
        if (await compartirPdf(listo)) setListo(null)
      } else setListo(await imprimirDocumentos(obtener))
    } catch (e) {
      toast({ variant: 'error', title: 'No se pudo imprimir', description: errorMessage(e) })
    } finally {
      setCargando(false)
    }
  }
  return { imprimir, cargando, listo: listo !== null }
}
