import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import type {
  ContactoOpt,
  EmpleadoOpt,
  GastoInput,
  Jornada,
  JornadaConDetalle,
  JornadaGasto,
  JornadaGastoResumen,
  JornadaLinea,
  JornadaLineaResumen,
  LineaInput,
} from './repartos-types'

// ── Empleados activos para el selector ───────────────────────────────────
export function useEmpleadosActivos() {
  return useQuery({
    queryKey: ['repartos', 'empleados-activos'] as const,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<EmpleadoOpt[]> => {
      const { data, error } = await supabase
        .from('empleados_equipo')
        .select('id, nombre, activo, mostrar_cierre_dia')
        .eq('activo', true)
        .order('nombre', { ascending: true })
      if (error) throw error
      return (data ?? []).map((r) => ({
        id: String(r.id),
        nombre: String(r.nombre),
        mostrar_cierre_dia: Boolean(r.mostrar_cierre_dia),
      }))
    },
  })
}

// ── Empleados que siempre deben aparecer en CierreDia (mostrar_cierre_dia=true) ──
export function useEmpleadosSiempreCierre() {
  return useQuery({
    queryKey: ['repartos', 'empleados-siempre-cierre'] as const,
    queryFn: async (): Promise<EmpleadoOpt[]> => {
      const { data, error } = await supabase
        .from('empleados_equipo')
        .select('id, nombre')
        .eq('activo', true)
        .eq('mostrar_cierre_dia', true)
        .order('nombre', { ascending: true })
      if (error) throw error
      return (data ?? []).map((r) => ({ id: String(r.id), nombre: String(r.nombre) }))
    },
  })
}

// ── Buscador de clientes (manager_contactos) ─────────────────────────────
export function useBuscarContactos(query: string) {
  const q = query.trim()
  return useQuery({
    queryKey: ['repartos', 'contactos-search', q] as const,
    enabled: q.length >= 2,
    queryFn: async (): Promise<ContactoOpt[]> => {
      const { data, error } = await supabase
        .from('manager_contactos')
        .select('id, nombre')
        .ilike('nombre', `%${q}%`)
        .order('nombre', { ascending: true })
        .limit(20)
      if (error) throw error
      return (data ?? []).map((r) => ({ id: String(r.id), nombre: String(r.nombre) }))
    },
  })
}

// ── Importe de la última factura de venta de un cliente ────────────────
// Si es un abono (albarán en negativo por una devolución) solo cabe como deuda.
export const pagoSiAbono = (importe: number) => (importe < 0 ? { forma_pago: 'deuda' as const } : {})

export async function getUltimaFacturaImporte(contactId: string): Promise<number> {
  const { data, error } = await supabase
    .from('manager_facturas')
    .select('total')
    .eq('tipo', 'VENTA')
    .eq('contact_id', contactId)
    .in('subtipo', ['waybill', 'invoice', 'salesreceipt'])
    .order('fecha', { ascending: false })
    .order('updated_at', { ascending: false })
    .limit(1)
  if (error) throw error
  return Number(data?.[0]?.total ?? 0)
}

// ── Jornadas de un día (todas las del repartidor + cabecera) ─────────────
export function useJornadasDia(fecha: string) {
  return useQuery({
    queryKey: ['repartos', 'jornadas-dia', fecha] as const,
    enabled: !!fecha,
    queryFn: async (): Promise<Jornada[]> => {
      const { data, error } = await supabase
        .from('repartos_jornada')
        .select('*')
        .eq('fecha', fecha)
        .order('created_at', { ascending: true })
      if (error) throw error
      return (data ?? []) as Jornada[]
    },
  })
}

// ── Jornadas del día con líneas y gastos embebidos (1 sola petición) ─────
// Elimina la cascada N+1 de CierreDiaPage (antes 1 + 2N + 3 queries por día).
export function useJornadasDiaConDetalle(fecha: string) {
  return useQuery({
    queryKey: ['repartos', 'jornadas-dia-detalle', fecha] as const,
    enabled: !!fecha,
    queryFn: async (): Promise<JornadaConDetalle[]> => {
      const { data, error } = await supabase
        .from('repartos_jornada')
        .select('*, repartos_jornada_lineas(importe, forma_pago), repartos_jornada_gastos(importe, metodo_pago)')
        .eq('fecha', fecha)
        .order('created_at', { ascending: true })
      if (error) throw error
      type RawRow = Jornada & {
        repartos_jornada_lineas?: JornadaLineaResumen[] | null
        repartos_jornada_gastos?: JornadaGastoResumen[] | null
      }
      return ((data ?? []) as RawRow[]).map(({ repartos_jornada_lineas, repartos_jornada_gastos, ...jornada }) => ({
        ...jornada,
        lineas: repartos_jornada_lineas ?? [],
        gastos: repartos_jornada_gastos ?? [],
      }))
    },
  })
}

// ── Líneas de una jornada ───────────────────────────────────────────────
export function useJornadaLineas(jornadaId: string | null) {
  return useQuery({
    queryKey: ['repartos', 'jornada-lineas', jornadaId] as const,
    enabled: !!jornadaId,
    queryFn: async (): Promise<JornadaLinea[]> => {
      if (!jornadaId) return []
      const { data, error } = await supabase
        .from('repartos_jornada_lineas')
        .select('*')
        .eq('jornada_id', jornadaId)
        .order('orden', { ascending: true })
      if (error) throw error
      return (data ?? []) as JornadaLinea[]
    },
  })
}

// ── Resumen agregado del día (todas las jornadas) ───────────────────────
export type ResumenDia = {
  count: number
  total: number
  efectivo: number
  gastos: number
  efectivoNeto: number
  monedas: number
  efectivoNetoSinMonedas: number
  tarjeta: number
  deuda: number
}

export function useResumenDia(fecha: string) {
  return useQuery({
    queryKey: ['repartos', 'resumen-dia', fecha] as const,
    enabled: !!fecha,
    queryFn: async (): Promise<ResumenDia> => {
      const [lineasRes, gastosRes, jornadasRes] = await Promise.all([
        supabase
          .from('repartos_jornada_lineas')
          .select('importe, forma_pago, repartos_jornada!inner(fecha)')
          .eq('repartos_jornada.fecha', fecha),
        supabase
          .from('repartos_jornada_gastos')
          .select('importe, repartos_jornada!inner(fecha)')
          .eq('repartos_jornada.fecha', fecha)
          .eq('metodo_pago', 'efectivo'),
        supabase
          .from('repartos_jornada')
          .select('efectivo_monedas')
          .eq('fecha', fecha),
      ])
      if (lineasRes.error) throw lineasRes.error
      if (gastosRes.error) throw gastosRes.error
      if (jornadasRes.error) throw jornadasRes.error
      const list = (lineasRes.data ?? []) as Array<{ importe: number; forma_pago: 'efectivo' | 'tarjeta' | 'deuda' }>
      const gastosList = (gastosRes.data ?? []) as Array<{ importe: number }>
      const jornadasList = (jornadasRes.data ?? []) as Array<{ efectivo_monedas: number | null }>
      const monedas = jornadasList.reduce((s, j) => s + Number(j.efectivo_monedas ?? 0), 0)
      const total = list.reduce((s, l) => s + Number(l.importe), 0)
      const efectivo = list
        .filter((l) => l.forma_pago === 'efectivo')
        .reduce((s, l) => s + Number(l.importe), 0)
      const tarjeta = list
        .filter((l) => l.forma_pago === 'tarjeta')
        .reduce((s, l) => s + Number(l.importe), 0)
      const deuda = list
        .filter((l) => l.forma_pago === 'deuda')
        .reduce((s, l) => s + Number(l.importe), 0)
      const gastos = gastosList.reduce((s, g) => s + Number(g.importe), 0)
      return {
        count: list.length,
        total,
        efectivo,
        gastos,
        efectivoNeto: efectivo - gastos,
        monedas,
        efectivoNetoSinMonedas: efectivo - gastos - monedas,
        tarjeta,
        deuda,
      }
    },
  })
}

// ── Crear jornada (cabecera) ────────────────────────────────────────────
export type CrearJornadaInput = {
  fecha: string
  empleado_id: string
  hora_inicio: string | null
  hora_fin: string | null
  notas: string | null
  efectivo_monedas?: number | null
}

export function useCrearJornada() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: CrearJornadaInput): Promise<Jornada> => {
      const { data, error } = await supabase
        .from('repartos_jornada')
        .insert(input)
        .select('*')
        .single()
      if (error) throw error
      return data as Jornada
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['repartos'] })
      qc.invalidateQueries({ queryKey: ['facturacion', 'propios'] })
    },
  })
}

// ── Actualizar jornada ──────────────────────────────────────────────────
export type ActualizarJornadaInput = Partial<CrearJornadaInput> & { id: string }

export function useActualizarJornada() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...rest }: ActualizarJornadaInput): Promise<Jornada> => {
      const { data, error } = await supabase
        .from('repartos_jornada')
        .update(rest)
        .eq('id', id)
        .select('*')
        .single()
      if (error) throw error
      return data as Jornada
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['repartos'] })
      qc.invalidateQueries({ queryKey: ['facturacion', 'propios'] })
    },
  })
}

// ── Borrar jornada (cascade líneas) ─────────────────────────────────────
export function useBorrarJornada() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const { error } = await supabase.from('repartos_jornada').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['repartos'] })
      qc.invalidateQueries({ queryKey: ['facturacion', 'propios'] })
    },
  })
}

// ── Gastos de una jornada (cierre del repartidor) ───────────────────────
export function useJornadaGastos(jornadaId: string | null) {
  return useQuery({
    queryKey: ['repartos', 'jornada-gastos', jornadaId] as const,
    enabled: !!jornadaId,
    queryFn: async (): Promise<JornadaGasto[]> => {
      if (!jornadaId) return []
      const { data, error } = await supabase
        .from('repartos_jornada_gastos')
        .select('*')
        .eq('jornada_id', jornadaId)
        .order('orden', { ascending: true })
      if (error) throw error
      return (data ?? []) as JornadaGasto[]
    },
  })
}

// ── Aprobar/revisar cierre del repartidor (admin) ───────────────────────
/** Resultado de pasar la deuda de un cierre aprobado a Cobros. */
export type ResumenDeudaCobros = { nuevas: number; ya_estaban: number; descuadres: number }

const resumenDeuda = (data: unknown): ResumenDeudaCobros => {
  const r = (data ?? {}) as Partial<Record<keyof ResumenDeudaCobros, number | string>>
  return { nuevas: Number(r.nuevas ?? 0), ya_estaban: Number(r.ya_estaban ?? 0), descuadres: Number(r.descuadres ?? 0) }
}

/** Texto corto para el toast tras aprobar o corregir un cierre. */
export function describirResumenDeuda(r: ResumenDeudaCobros): string {
  const partes = [`${r.nuevas} deuda${r.nuevas === 1 ? '' : 's'} pasada${r.nuevas === 1 ? '' : 's'} a Cobros`]
  if (r.ya_estaban > 0) partes.push(`${r.ya_estaban} ya estaba${r.ya_estaban === 1 ? '' : 'n'}`)
  if (r.descuadres > 0) partes.push(`⚠️ ${r.descuadres} sin cuadrar: revísalo en Cobros`)
  return partes.join(' · ')
}

// Aprobar marca revisado, vuelca gastos y pasa la deuda a Cobros.
export function useRevisarCierre() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (jornadaId: string): Promise<ResumenDeudaCobros> => {
      const { data, error } = await supabase.rpc('repartos_jornada_revisar', {
        p_jornada_id: jornadaId,
      })
      if (error) throw error
      return resumenDeuda(data)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['repartos'] })
      qc.invalidateQueries({ queryKey: ['facturacion', 'propios'] })
      qc.invalidateQueries({ queryKey: ['cobros'] })
    },
  })
}

// Corrección de un cierre ya aprobado: vuelve a pasar la deuda (idempotente).
export function useVolcarDeudaCierre() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (jornadaId: string): Promise<ResumenDeudaCobros> => {
      const { data, error } = await supabase.rpc('repartos_jornada_volcar_deuda', {
        p_jornada_id: jornadaId,
      })
      if (error) throw error
      return resumenDeuda(data)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cobros'] })
    },
  })
}

// ── Estadísticas Caja (RPC cash_stats_semanas) ──────────────────────────
export type StatsSemana = {
  semana_inicio: string  // 'YYYY-MM-DD' (lunes ISO)
  empleado_id: string
  empleado_nombre: string
  horas: number
  total: number
  efectivo: number
  gastos: number
  efectivoNeto: number
  monedas: number
  efectivoNetoSinMonedas: number
  tarjeta: number
  deuda: number
  jornadas: number
  cobrosAnteriores: number
}

export function useCashStatsSemanas(from: string, to: string) {
  return useQuery({
    queryKey: ['repartos', 'stats-semanas', from, to] as const,
    enabled: !!from && !!to,
    queryFn: async (): Promise<StatsSemana[]> => {
      const { data, error } = await supabase.rpc('cash_stats_semanas', {
        p_from: from,
        p_to: to,
      })
      if (error) throw error
      type Raw = Omit<
        StatsSemana,
        | 'horas'
        | 'total'
        | 'efectivo'
        | 'gastos'
        | 'efectivoNeto'
        | 'monedas'
        | 'efectivoNetoSinMonedas'
        | 'tarjeta'
        | 'deuda'
        | 'jornadas'
        | 'cobrosAnteriores'
      > & {
        horas: number | string
        total: number | string
        efectivo: number | string
        gastos: number | string
        efectivo_neto: number | string
        monedas: number | string
        efectivo_neto_sin_monedas: number | string
        tarjeta: number | string
        deuda: number | string
        jornadas: number | string
        cobros_anteriores: number | string
      }
      return (data ?? []).map((r: Raw) => ({
        semana_inicio: r.semana_inicio,
        empleado_id: r.empleado_id,
        empleado_nombre: r.empleado_nombre,
        horas: Number(r.horas),
        total: Number(r.total),
        efectivo: Number(r.efectivo),
        gastos: Number(r.gastos),
        efectivoNeto: Number(r.efectivo_neto),
        monedas: Number(r.monedas),
        efectivoNetoSinMonedas: Number(r.efectivo_neto_sin_monedas),
        tarjeta: Number(r.tarjeta),
        deuda: Number(r.deuda),
        jornadas: Number(r.jornadas),
        cobrosAnteriores: Number(r.cobros_anteriores),
      }))
    },
  })
}

// ── Reemplazar todas las líneas de una jornada (delete + insert) ────────
export function useGuardarLineas() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      jornadaId,
      lineas,
    }: {
      jornadaId: string
      lineas: LineaInput[]
    }): Promise<void> => {
      const { error: errDel } = await supabase
        .from('repartos_jornada_lineas')
        .delete()
        .eq('jornada_id', jornadaId)
      if (errDel) throw errDel
      if (lineas.length > 0) {
        const conFacturas = lineas.some((l) => l.facturas_cobradas?.length)
        const rows = lineas.map((l, i) => ({
          jornada_id: jornadaId,
          contact_id: l.contact_id,
          contact_nombre: l.contact_nombre,
          importe: l.importe,
          forma_pago: l.forma_pago,
          orden: i,
          cobro_anterior: l.cobro_anterior,
          incidencia_texto: l.incidencia_texto?.trim() || null,
          ...(conFacturas ? { facturas_cobradas: l.cobro_anterior && l.facturas_cobradas?.length ? l.facturas_cobradas : null } : {}),
        }))
        const { error: errIns } = await supabase.from('repartos_jornada_lineas').insert(rows)
        if (errIns) throw errIns
      }
      // Crea, actualiza o retira las incidencias que salen de las líneas.
      const { error: errInc } = await supabase.rpc('repartos_jornada_sync_incidencias', {
        p_jornada_id: jornadaId,
      })
      if (errInc) throw errInc
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['repartos'] })
      qc.invalidateQueries({ queryKey: ['facturacion', 'propios'] })
      qc.invalidateQueries({ queryKey: ['incidencias', 'lista'] })
    },
  })
}

// ── Reemplazar gastos de una jornada (admin, RPC security definer) ───────
export function useGuardarGastos() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      jornadaId,
      gastos,
    }: {
      jornadaId: string
      gastos: GastoInput[]
    }): Promise<void> => {
      const { error } = await supabase.rpc('repartos_jornada_gastos_guardar', {
        p_jornada_id: jornadaId,
        p_gastos: gastos,
      })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['repartos'] })
      qc.invalidateQueries({ queryKey: ['facturacion', 'propios'] })
    },
  })
}
