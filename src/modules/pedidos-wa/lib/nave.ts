import type { ListaCamara } from './camara'
import type { Habitual } from './pesoRaro'
import { useMemo } from 'react'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/shared/auth/useAuth'
import { conRed, usePendientes } from '@/shared/lib/cola'
import type { PesoPendiente } from '@/shared/lib/cola-calc'
import { conPendientes } from './conPendientes'
import { errorMessage } from '@/shared/lib/errors'
import { supabase } from '@/shared/lib/supabase'
import { toast } from '@/shared/lib/toast'
import type { MotivoSinFactura } from '@/modules/facturacion/lib/documentos-queries'
import type { InventarioLeido } from './inventario'
import type { ProveedorCompra } from './queries'
import { normalizarAlbaran, type AlbaranValorado } from './exportacion/albaranA4'

export type NaveLinea = {
  id: string
  producto: string
  cantidad: number
  /** Lo que sale ya puesto al preparar; null = va por kilo y hay que pesarlo. */
  sugerida: number | null
  /** Lo que pesa siempre ese producto; sirve para preguntar «¿seguro?». */
  habitual?: Habitual | null
  unidad: string
  /** Cómo se cobra: es lo que va en la casilla, aunque se pidiera por cajas o piezas. */
  medida?: 'kg' | 'ud' | 'doc'
  /** La añadió el equipo, no el cliente. */
  anadida?: boolean
  notas: string | null
  gratis: boolean
  subseccion: string | null
  servido: number | null
  /** Guardado sin precio: hay que ponerlo para que salga el número. */
  sin_precio?: boolean
  /** Lo que se cobra ahora mismo; null = no se sabe o va gratis; 0 = se ha puesto a cero. */
  precio?: number | null
  /** «bajo»: por debajo de lo que costó; «justo»: casi sin margen. Nunca llega el coste. */
  precio_flojo?: 'bajo' | 'justo' | null
  precio_manual: number | null
}

export type Papel = 'factura' | 'albaran'
export const PAPEL: Record<Papel, string> = { factura: 'Factura', albaran: 'Albarán' }

export type NavePedido = {
  id: string
  cliente: string
  /** No se factura por aquí (El Abuelo, a mano): se lleva, pero no hay que confirmarlo. */
  aparte?: boolean
  /** Persona que lo lleva ese día (de Turnos), no la etiqueta de ruta. */
  repartidor: string | null
  repartidor_id: string | null
  repartidor_manual: boolean
  mio: boolean
  salida: string | null
  horario: string | null
  /** La hora la calcula la app; falso si la puso administración. */
  horario_aprox?: boolean
  /** Puesto en la ruta de quien lo lleva. */
  orden?: number
  orden_manual?: boolean
  notas: string | null
  /** Lo que hay que comprar para este cliente (null = nada o sin inventario del día). */
  faltas: string | null
  numero: string | null
  /** Número del documento propio ya emitido (null mientras emite Holded). */
  documento: string | null
  /** Sin papel, o con uno de hoy que aún se puede rehacer: deja cambiar y quitar productos. */
  abierto?: boolean
  /** Quien lo lleva ya envió su cierre, o ha pasado el día: el equipo solo lo mira y lo imprime. */
  cerrado?: boolean
  /** Motivo por el que administración decidió que va sin factura. */
  sin_factura?: MotivoSinFactura | null
  tipo_holded: string | null
  /** Lo que saldrá al confirmar; null = este cliente va sin papel de aquí. */
  papel?: Papel | null
  en_holded: boolean
  guardado_at: string | null
  veces: number
  total: number | null
  holded_sync_ok: boolean | null
  holded_sync_error: string | null
  /** Confirmado sin conexión: está en el móvil y todavía no tiene papel. Con `fallo`, no entró y hay que revisarlo. */
  pendiente?: PesoPendiente
  lineas: NaveLinea[]
}

export type LineaServida = { id: string; cantidad: number; precio?: number | null }

const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))

export function hoyMadrid(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date())
}

export { leerCantidad } from './servido'

export const naveKey = (fecha: string) => ['pedidos-wa', 'nave', fecha] as const

export function useNave(fechaReparto: string) {
  const q = useQuery({ ...naveOpciones(fechaReparto), enabled: !!fechaReparto, refetchInterval: 60_000 })
  const cola = usePendientes()
  const usuario = useAuth().profile?.id
  // Solo lo propio: en un móvil compartido, lo de otra persona espera a que vuelva a entrar.
  const data = useMemo(() => q.data && conPendientes(q.data, cola.filter((p) => p.usuario === usuario)), [q.data, cola, usuario])
  // Con la copia del móvil a la vista, un fallo de red no la tapa.
  const error = data ? null : q.isPaused ? new Error('No hay conexión y este día no está guardado en el móvil.') : q.error
  return { data, error, isLoading: q.isLoading }
}

export function naveOpciones(fechaReparto: string) {
  return queryOptions({
    queryKey: naveKey(fechaReparto),
    queryFn: async (): Promise<NavePedido[]> => {
      const { data, error } = await supabase.rpc('pedidos_wa_nave_listar', { p_fecha_reparto: fechaReparto })
      if (error) throw error
      return ((data ?? []) as Record<string, unknown>[]).map((p) => ({
        ...(p as unknown as NavePedido),
        total: n(p.total),
        lineas: ((p.lineas ?? []) as Record<string, unknown>[]).map((l) => ({
          ...(l as unknown as NaveLinea),
          cantidad: Number(l.cantidad ?? 0),
          sugerida: n(l.sugerida),
          habitual: l.habitual as Habitual | null | undefined,
          servido: n(l.servido),
          precio_manual: n(l.precio_manual),
          precio: n(l.precio),
        })),
      }))
    },
  })
}

/** Qué precios de los que se van a cobrar hay que revisar. Sin red no frena: el pedido se confirma igual. */
export async function revisarPrecios(pedidoId: string, lineas: { id: string; precio: number }[]): Promise<Record<string, 'bajo' | 'justo'>> {
  if (!lineas.length) return {}
  try {
    const { data, error } = await conRed((corte) => supabase.rpc('pedidos_wa_nave_revisar_precios', { p_pedido_id: pedidoId, p_lineas: lineas }).abortSignal(corte), 4000)
    return error ? {} : (data ?? {}) as Record<string, 'bajo' | 'justo'>
  } catch { return {} }
}

/** Antes de pesar, el precio que pone administración queda en el pedido al momento. Después va con «Confirmar», que rehace el papel. */
export const precioAlMomento = (p: NavePedido) => !p.guardado_at && !p.documento && !p.pendiente

export function usePonerPrecio(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: async (input: { lineaId: string; precio: number }) => {
      const { data, error } = await conRed((corte) => supabase.from('pedidos_wa_lineas').update({ precio_puesto: input.precio }).eq('id', input.lineaId).select('id').abortSignal(corte), 8000)
      if (error) throw error
      if (!data?.length) throw new Error('El pedido ha cambiado: míralo otra vez.')
    },
    onSuccess: (_d, { lineaId, precio }) => {
      qc.setQueryData(naveKey(fechaReparto), (ps: NavePedido[] | undefined) => ps?.map((p) => ({ ...p, lineas: p.lineas.map((l) => (l.id === lineaId ? { ...l, precio, precio_flojo: null } : l)) })))
      void qc.invalidateQueries({ queryKey: ['pedidos-wa', 'nave'] })
    },
  })
}

export function useGuardarNave(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    // Sin conexión falla al momento, para apuntarlo en el móvil en vez de quedarse esperando.
    networkMode: 'always',
    mutationFn: async (input: { pedidoId: string; lineas: LineaServida[]; veces: number }): Promise<AlbaranValorado> => {
      const { data, error } = await conRed((corte) => supabase.rpc('pedidos_wa_nave_guardar', {
        p_pedido_id: input.pedidoId,
        p_lineas: input.lineas,
        p_veces: input.veces,
      }).abortSignal(corte))
      if (error) throw error
      return normalizarAlbaran(data as Record<string, unknown>)
    },
    // También si falla: puede que el pedido haya cambiado o que otro lo haya confirmado.
    onSettled: (_d, fallo) => {
      const pedir = qc.invalidateQueries({ queryKey: naveKey(fechaReparto) })
      return fallo ? undefined : pedir
    },
  })
}

export const catalogoOpciones = queryOptions({
  queryKey: ['pedidos-wa', 'nave-catalogo'] as const,
  staleTime: 10 * 60_000,
  queryFn: async () => {
    const { data, error } = await supabase.rpc('pedidos_wa_nave_catalogo')
    if (error) throw error
    return data as { clientes: { id: string; nombre: string; papel?: Papel | null }[]; productos: { nombre: string; unidad: string }[] }
  },
})
export const useCatalogoNave = () => useQuery(catalogoOpciones)

/** Lo que se le cobra a ese cliente por un producto y por qué se cuenta (kilo, unidad…). Sin precio conocido, null. */
export function usePrecioDeCliente(quien: { pedidoId: string | null; clienteId: string | null }, producto: string, unidad: string) {
  return useQuery({
    queryKey: ['pedidos-wa', 'nave-precio', quien.pedidoId ?? quien.clienteId, producto, unidad] as const,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('pedidos_wa_nave_precio', { p_pedido_id: quien.pedidoId, p_cliente_id: quien.clienteId, p_producto: producto, p_unidad: unidad })
      if (error) throw error
      const r = data as { precio: unknown; medida: string }
      return { precio: n(r.precio), medida: r.medida }
    },
  })
}

/** Devuelve el id del pedido al que se añadió. */
export function useAnadirVenta(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { pedidoId: string | null; clienteId: string | null; papel?: Papel | null; lineas: { producto: string; cantidad: number; unidad: string; precio?: number }[] }): Promise<string> => {
      const { data, error } = await supabase.rpc('pedidos_wa_nave_anadir', {
        p_pedido_id: input.pedidoId, p_cliente_id: input.clienteId, p_fecha_reparto: fechaReparto, p_lineas: input.lineas,
      })
      if (error) throw error
      if (input.papel) {
        const { error: e } = await supabase.rpc('pedidos_wa_cambiar_papel', { p_pedido_id: data as string, p_clase: input.papel })
        // La venta ya está: se abre y ahí se ve, y se cambia, lo que va a salir.
        if (e) toast({ variant: 'error', title: 'Añadida, pero con el papel de siempre', description: errorMessage(e) })
      }
      return data as string
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: naveKey(fechaReparto) }),
  })
}

/** Factura o albarán, solo para esa venta. Administración, y antes de que salga. */
export function useCambiarPapel(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { pedidoId: string; papel: Papel }) => {
      const { error } = await supabase.rpc('pedidos_wa_cambiar_papel', { p_pedido_id: input.pedidoId, p_clase: input.papel })
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: naveKey(fechaReparto) }),
  })
}

/** Cambia un producto por otro, o lo quita si no se da ninguno. Devuelve el id de la línea nueva. */
export function useCambiarLinea(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { lineaId: string; producto: string | null; unidad?: string }): Promise<string | null> => {
      const { data, error } = await supabase.rpc('pedidos_wa_nave_linea', { p_linea_id: input.lineaId, p_producto: input.producto, ...(input.unidad ? { p_unidad: input.unidad } : {}) })
      if (error) throw error
      return data as string | null
    },
    // Se ve cambiado sin esperar a recargar la lista; el precio y la medida llegan con ella.
    onSuccess: (id, { lineaId, producto, unidad }) => qc.setQueryData<NavePedido[]>(naveKey(fechaReparto), (lista) => lista?.map((p) => ({
      ...p,
      lineas: producto === null
        ? p.lineas.filter((l) => l.id !== lineaId)
        : p.lineas.map((l) => (l.id === lineaId && id !== lineaId ? { ...l, id: id ?? l.id, producto, unidad: unidad ?? l.unidad, precio: null, precio_manual: null, sugerida: null } : l)),
    }))),
    onSettled: () => { void qc.invalidateQueries({ queryKey: naveKey(fechaReparto) }) },
  })
}

/** Cambia quién lleva el pedido; null = volver al automático por turnos. */
export function useAsignarRepartidor(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { pedidos: string[]; empleadoId: string | null }) => {
      await Promise.all(input.pedidos.map(async (id) => {
        const { error } = await supabase.rpc('pedidos_wa_nave_asignar', { p_pedido_id: id, p_empleado_id: input.empleadoId })
        if (error) throw error
      }))
    },
    // También si falla a medias: que se vea quién lleva cada uno. El cierre de los dos cambia con él.
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: naveKey(fechaReparto) }),
      qc.invalidateQueries({ queryKey: ['cierre-prehecho', fechaReparto] }),
      qc.invalidateQueries({ queryKey: ['pedidos-wa', 'reparto-cambios', fechaReparto] }),
    ]),
  })
}

export type CambioReparto = { id: number; cuando: string; cliente: string; de: string | null; a: string | null; por: string | null }

/** Quién ha cambiado un pedido de repartidor ese día. Solo administración. */
export function useCambiosReparto(fechaReparto: string, activo: boolean) {
  return useQuery({
    queryKey: ['pedidos-wa', 'reparto-cambios', fechaReparto] as const,
    enabled: activo,
    refetchInterval: 60_000,
    queryFn: async (): Promise<CambioReparto[]> => {
      const { data, error } = await supabase.rpc('pedidos_wa_reparto_cambios_dia', { p_fecha: fechaReparto })
      if (error) throw error
      return (data ?? []) as CambioReparto[]
    },
  })
}

/** Fija el orden de la ruta de una persona; lo que entre después se coloca solo. */
export function useOrdenarRuta(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { empleadoId: string; pedidos: string[]; movido: string }) => {
      const { error } = await supabase.rpc('pedidos_wa_ruta_ordenar', {
        p_fecha_reparto: fechaReparto, p_empleado_id: input.empleadoId, p_pedidos: input.pedidos, p_movido: input.movido,
      })
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: naveKey(fechaReparto) }),
  })
}

/** Lo que administración escribe en una parada. Vacío = vuelve a ponerlo la app. */
export function useCambiarParadas(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { pedidos: string[]; cambio: { override_horario?: string | null; override_orden?: null; faltas?: string | null } }) => {
      const { error } = await supabase.from('pedidos_wa').update(input.cambio).in('id', input.pedidos)
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: naveKey(fechaReparto) }),
  })
}

/** El documento del pedido y sus correcciones, en el orden en que se imprimen. */
export async function documentosDelPedido(pedidoId: string): Promise<AlbaranValorado[]> {
  const { data, error } = await supabase.rpc('pedidos_wa_nave_documentos', { p_pedido_id: pedidoId })
  if (error) throw error
  return (data as Record<string, unknown>[]).map(normalizarAlbaran)
}

const PROPIA = 'ao:emision-propia'
const recordada = () => { try { return localStorage.getItem(PROPIA) === '1' } catch { return false } }

/** Interruptor único: encendido, factura AbocadosOS y el equipo ve «Pedidos»; apagado, factura Holded. */
export function useEmisionPropiaActiva() {
  return useQuery({
    queryKey: ['facturacion', 'emision-propia-activa'] as const,
    staleTime: 5 * 60_000,
    // Una vez encendida no se olvida: sin conexión nunca se vuelve a las pantallas de Holded.
    ...(recordada() ? { initialData: true, initialDataUpdatedAt: 0 } : {}),
    queryFn: async (): Promise<boolean> => {
      const { data, error } = await supabase.rpc('facturacion_emision_propia_activa')
      if (error) throw error
      try { localStorage.setItem(PROPIA, data === true ? '1' : '0') } catch { /* sin sitio: se pregunta cada vez */ }
      return data === true
    },
  })
}

export type TareaNave = { id: string; empleado_id: string | null; texto: string; hecha_at: string | null }
const tareasKey = (fecha: string) => ['pedidos-wa', 'tareas-nave', fecha] as const

export const useTareasNave = (fecha: string) => useQuery({ ...tareasOpciones(fecha), refetchInterval: 60_000 })

export function tareasOpciones(fecha: string) {
  return queryOptions({
    queryKey: tareasKey(fecha),
    queryFn: async (): Promise<TareaNave[]> => {
      const { data, error } = await supabase
        .from('pedidos_wa_tareas')
        .select('id, empleado_id, texto, hecha_at')
        .eq('fecha', fecha)
        .order('created_at')
      if (error) throw error
      return (data ?? []) as TareaNave[]
    },
  })
}

export function useAccionTareaNave(fecha: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (a:
      | { tipo: 'crear'; texto: string; empleadoId: string | null }
      | { tipo: 'marcar'; id: string; hecha: boolean }
      | { tipo: 'borrar'; id: string }) => {
      const { error } = a.tipo === 'crear'
        ? await supabase.from('pedidos_wa_tareas').insert({ fecha, texto: a.texto, empleado_id: a.empleadoId })
        : a.tipo === 'marcar'
          ? await supabase.rpc('pedidos_wa_tarea_marcar', { p_id: a.id, p_hecha: a.hecha })
          : await supabase.from('pedidos_wa_tareas').delete().eq('id', a.id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: tareasKey(fecha) }),
  })
}

/** Aviso para el equipo en un pedido («las bananas, amarillas»). Solo administración. */
export function useGuardarAviso(fechaReparto: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { pedidoId: string; aviso: string }) => {
      const { error } = await supabase.from('pedidos_wa').update({ notas_admin: input.aviso.trim() || null }).eq('id', input.pedidoId)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: naveKey(fechaReparto) }),
  })
}

/** Lo que hay que sacar de la cámara para un reparto. */
export async function leerListaCamara(fecha: string): Promise<ListaCamara> {
  const { data, error } = await supabase.rpc('pedidos_wa_lista_camara', { p_fecha_reparto: fecha })
  if (error) throw error
  return data as ListaCamara
}

export function useGuardarInventarioNave(fecha: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { texto: string; lineas: InventarioLeido['lineas'] }) => {
      const { error } = await supabase.rpc('pedidos_wa_inventario_guardar', { p_fecha: fecha, p_texto: input.texto, p_lineas: input.lineas })
      if (error) throw error
    },
    // Cambia la lista de compra y las faltas del reparto siguiente.
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['pedidos_wa'] }),
      qc.invalidateQueries({ queryKey: ['pedidos-wa', 'nave'] }),
    ]),
  })
}

export type FilaCompra = {
  producto_key: string
  producto: string
  proveedor: ProveedorCompra
  estado: 'comprar' | 'cubierto' | 'revisar'
  base: string | null
  pedido: string | null
  inventario: string | null
  sin_peso: string[] | null
  cantidad: number | null
  unidad: string | null
  ajustado: boolean
}
const compraKey = (fecha: string) => ['pedidos_wa', 'lista-compra', fecha] as const

export function useListaCompra(fecha: string) {
  return useQuery({
    queryKey: compraKey(fecha),
    queryFn: async (): Promise<FilaCompra[]> => {
      const { data, error } = await supabase.rpc('pedidos_wa_lista_compra', { p_fecha: fecha })
      if (error) throw error
      return (data ?? []) as FilaCompra[]
    },
  })
}

export function useAccionCompra(fecha: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (a:
      | { tipo: 'ajustar'; producto: string; cantidad: number | null; unidad: string }
      | { tipo: 'proveedor'; key: string; proveedor: ProveedorCompra }
      | { tipo: 'peso'; key: string; unidad: string; equivale: number }) => {
      const { error } = a.tipo === 'ajustar'
        ? await supabase.rpc('pedidos_wa_compra_ajustar', { p_fecha: fecha, p_producto: a.producto, p_cantidad: a.cantidad, p_unidad: a.unidad })
        : a.tipo === 'proveedor'
          ? await supabase.from('pedidos_wa_producto_proveedor').upsert({ producto_key: a.key, proveedor: a.proveedor }, { onConflict: 'producto_key' })
          : await supabase.from('pedidos_wa_pesos').upsert({ producto_key: a.key, unidad: a.unidad, equivale: a.equivale, origen: 'manual' }, { onConflict: 'producto_key,unidad' })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: compraKey(fecha) }),
  })
}
