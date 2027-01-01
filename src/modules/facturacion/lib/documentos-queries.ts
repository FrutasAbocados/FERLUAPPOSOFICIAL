import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { normalizarAlbaran, type AlbaranValorado } from '@/modules/pedidos-wa/lib/exportacion/albaranA4'
import { supabase } from '@/shared/lib/supabase'

export type DocumentoPropio = {
  id: string
  clase: 'factura' | 'albaran' | 'rectificativa'
  numero: string
  fecha_expedicion: string
  cliente: { nombre: string; comercial?: string | null }
  total: number
  corrige_id: string | null
  motivo: string | null
  mensual: boolean
  /** Número de la factura del mes que lleva este albarán. */
  factura_agrupada: string | null
  cobro: 'cobrado' | 'parte' | 'deuda' | 'cierre' | 'reparto' | null
  forma: string | null
  falta: number | null
}
export type LineaVigente = { id: string; producto: string; unidad: string; cantidad: number; precio: number; iva_pct: number; albaran: string | null }
export type DetalleDocumento = {
  documento: AlbaranValorado
  factura_agrupada: string | null
  albaranes: string[] | null
  correcciones: { id: string; numero: string; total: number; motivo: string }[]
  lineas: LineaVigente[]
}
export type AlbaranesPendientes = {
  contact_id: string
  cliente: string
  mes: string
  ficha_lista: boolean
  total: number
  albaranes: { id: string; numero: string; fecha: string; total: number }[]
}
export type PedidoSinDocumento = { pedido_id: string; fecha: string; cliente: string; total: number; motivo: MotivoSinFactura | null; bloqueo: string | null }

export const MOTIVOS_SIN_FACTURA = {
  regalo: 'Regalo o muestra',
  consumo_propio: 'Consumo propio',
  reposicion: 'Reposición de otro pedido',
  otra_factura: 'Va en otra factura',
} as const
export type MotivoSinFactura = keyof typeof MOTIVOS_SIN_FACTURA

const RAIZ = ['facturacion', 'propios'] as const

async function rpc<T>(nombre: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(nombre, args)
  if (error) throw error
  return data as T
}

export const POR_PAGINA = 50
export type PaginaDocumentos = { cuantos: number; total: number; falta: number; filas: DocumentoPropio[] }
type Pedida = { desde: string; hasta: string; que: 'facturas' | 'facturados' | 'estos'; texto?: string; pagina?: number; ids?: string[] }

/** De 50 en 50; busca y suma en todo el periodo, no solo en lo que se ve. */
export function useDocumentosPagina({ desde, hasta, que, texto = '', pagina = 1, ids }: Pedida) {
  return useQuery({
    queryKey: [...RAIZ, 'lista', que, desde, hasta, texto, pagina, ids ?? null] as const,
    enabled: !!desde && !!hasta && (que !== 'estos' || !!ids?.length),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<PaginaDocumentos> => {
      const r = await rpc<PaginaDocumentos>('facturacion_documentos_pagina', { p_desde: desde, p_hasta: hasta, p_que: que, p_texto: texto || null, p_pagina: pagina, p_ids: ids ?? null })
      return { cuantos: r.cuantos, total: Number(r.total), falta: Number(r.falta), filas: r.filas.map((d) => ({ ...d, total: Number(d.total), falta: d.falta === null ? null : Number(d.falta) })) }
    },
  })
}

export async function detalleDocumento(id: string): Promise<DetalleDocumento> {
  const d = await rpc<DetalleDocumento>('facturacion_documento_detalle', { p_documento_id: id })
  return { ...d, documento: normalizarAlbaran(d.documento as unknown as Record<string, unknown>) }
}

export function useDetalleDocumento(id: string) {
  return useQuery({ queryKey: [...RAIZ, 'detalle', id] as const, queryFn: () => detalleDocumento(id) })
}

export function useAlbaranesPendientes(hasta: string) {
  return useQuery({
    queryKey: [...RAIZ, 'pendientes', hasta] as const,
    enabled: !!hasta,
    queryFn: async () => (await rpc<AlbaranesPendientes[]>('facturacion_mensual_pendientes', { p_hasta: hasta })).map((g) => ({ ...g, total: Number(g.total) })),
  })
}

export function useSinDocumento(desde: string, hasta: string) {
  return useQuery({
    queryKey: [...RAIZ, 'sin-documento', desde, hasta] as const,
    enabled: !!desde && !!hasta,
    queryFn: async () => (await rpc<PedidoSinDocumento[]>('facturacion_sin_documento', { p_desde: desde, p_hasta: hasta })).map((p) => ({ ...p, total: Number(p.total) })),
  })
}

function useAccion<T>(fn: (input: T) => Promise<Record<string, unknown>>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      for (const queryKey of [RAIZ, ['pedidos-wa', 'nave'], ['cobros'], ['manager'], ['gestoria']]) void qc.invalidateQueries({ queryKey })
    },
  })
}

export const useRectificar = () => useAccion((i: {
  id: string
  lineas: { id: string; cantidad: number; precio: number }[]
  motivo: string
  descuento: { concepto: string; base: number; iva_pct: number } | null
}) => rpc('facturacion_rectificar', { p_documento_id: i.id, p_lineas: i.lineas, p_motivo: i.motivo, p_descuento: i.descuento }))

export const useFacturarAlbaranes = () => useAccion((i: { albaranes: string[]; total: number }) =>
  rpc('facturacion_mensual_emitir', { p_albaranes: i.albaranes, p_total: i.total }))

/** Con motivo queda sin factura; con null vuelve a llevar documento y, si ya está pesado, se emite. */
export const useMarcarSinFactura = () => useAccion((i: { pedidoId: string; motivo: MotivoSinFactura | null }) =>
  rpc('pedidos_wa_marcar_sin_factura', { p_pedido_id: i.pedidoId, p_motivo: i.motivo }))

export type HistoriaDocumento = {
  numero: string
  cobrado: number
  a_cobrar: number
  eventos: { cuando: string; que: string; texto: string; quien: string | null; importe: number | null }[]
  lineas: {
    producto: string; unidad: string; cantidad: number; albaran: string | null
    compras: { proveedor: string; factura: string | null; fecha: string; lote: string | null; origen: string | null; producto: string | null; archivo: boolean }[]
  }[]
}
export type FilaControl = { tipo: string; referencia: string; fecha: string | null; detalle: string; importe: number | null }

export function useHistoriaDocumento(id: string) {
  return useQuery({ queryKey: [...RAIZ, 'historia', id] as const, queryFn: () => rpc<HistoriaDocumento>('facturacion_documento_historia', { p_documento_id: id }) })
}

export function useControl(desde: string, hasta: string) {
  return useQuery({
    queryKey: [...RAIZ, 'control', desde, hasta] as const,
    enabled: !!desde && !!hasta && desde <= hasta,
    queryFn: async () => (await rpc<FilaControl[]>('facturacion_control', { p_desde: desde, p_hasta: hasta }))
      .map((f) => ({ ...f, importe: f.importe === null ? null : Number(f.importe) })),
  })
}

export function useNombresParecidos(producto: string, activo: boolean) {
  return useQuery({
    queryKey: [...RAIZ, 'parecidos', producto] as const,
    enabled: activo,
    queryFn: () => rpc<{ compra: string; ultima: string; proveedor: string | null }[]>('facturacion_nombres_parecidos', { p_producto: producto }),
  })
}

export function useEnlazarNombre() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (i: { producto: string; compra: string }) => rpc<number>('facturacion_enlazar_nombre', { p_producto: i.producto, p_compra: i.compra }),
    onSettled: () => void qc.invalidateQueries({ queryKey: RAIZ }),
  })
}
