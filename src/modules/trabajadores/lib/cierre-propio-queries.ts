import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { conRed } from '@/shared/lib/cola'
import { supabase } from '@/shared/lib/supabase'
import { useEmisionPropiaActiva } from '@/modules/pedidos-wa/lib/nave'
import type {
  FormaPago,
  GastoInput,
  Jornada,
  JornadaGasto,
  JornadaLinea,
  LineaInput,
} from '@/modules/cash/lib/repartos-types'

export type MiCierre = {
  jornada: Jornada
  lineas: JornadaLinea[]
  gastos: JornadaGasto[]
} | null

// ── Cierre propio del repartidor para una fecha (origen='empleado') ──────
export const useMiCierre = (empleadoId: string | undefined, fecha: string) => useQuery(miCierreOpciones(empleadoId, fecha))

export function miCierreOpciones(empleadoId: string | undefined, fecha: string) {
  return queryOptions({
    queryKey: ['cierre-empleado', empleadoId, fecha] as const,
    enabled: !!empleadoId && !!fecha,
    queryFn: async (): Promise<MiCierre> => {
      const { data: jorn, error: e1 } = await supabase
        .from('repartos_jornada')
        .select('*')
        .eq('empleado_id', empleadoId!)
        .eq('fecha', fecha)
        .eq('origen', 'empleado')
        .maybeSingle()
      if (e1) throw e1
      if (!jorn) return null
      const jornada = jorn as Jornada

      const { data: lineas, error: e2 } = await supabase
        .from('repartos_jornada_lineas')
        .select('*')
        .eq('jornada_id', jornada.id)
        .order('orden', { ascending: true })
      if (e2) throw e2

      const { data: gastos, error: e3 } = await supabase
        .from('repartos_jornada_gastos')
        .select('*')
        .eq('jornada_id', jornada.id)
        .order('orden', { ascending: true })
      if (e3) throw e3

      return {
        jornada,
        lineas: (lineas ?? []) as JornadaLinea[],
        gastos: (gastos ?? []) as JornadaGasto[],
      }
    },
  })
}

// ── Enviar (o reenviar) el cierre del día ────────────────────────────────
export type EnviarCierreInput = {
  fecha: string
  hora_inicio: string | null
  hora_fin: string | null
  notas: string | null
  efectivo_billetes: number | null
  efectivo_monedas: number | null
  lineas: LineaInput[]
  gastos: GastoInput[]
}

export const datosCierre = (input: EnviarCierreInput) => ({
  p_fecha: input.fecha,
  p_hora_inicio: input.hora_inicio,
  p_hora_fin: input.hora_fin,
  p_notas: input.notas,
  p_efectivo_billetes: input.efectivo_billetes,
  p_efectivo_monedas: input.efectivo_monedas,
  p_lineas: input.lineas,
  p_gastos: input.gastos,
})

export function useEnviarCierre() {
  const qc = useQueryClient()
  return useMutation({
    // Sin conexión falla al momento, para apuntarlo en el móvil en vez de quedarse esperando.
    networkMode: 'always',
    mutationFn: async (input: EnviarCierreInput): Promise<string> => {
      const { data, error } = await conRed((corte) => supabase.rpc('repartos_jornada_empleado_guardar', datosCierre(input)).abortSignal(corte))
      if (error) throw error
      return data as string
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cierre-empleado'] })
      qc.invalidateQueries({ queryKey: ['repartos'] })
    },
  })
}

// ── Mis pedidos del día, para que el cierre salga prehecho (solo con facturación propia) ──
export type EntregaPrehecha = {
  contact_id: string | null
  contact_nombre: string
  importe: number | null
  numero_documento: string | null
  /** Cómo pagó la última vez. */
  habitual: FormaPago | null
  pesado: boolean
}

export async function pedirPrehecho(fecha: string, empleadoId?: string | null): Promise<EntregaPrehecha[]> {
  const { data, error } = await supabase.rpc('pedidos_wa_cierre_prehecho', { p_fecha: fecha, ...(empleadoId ? { p_empleado_id: empleadoId } : {}) })
  if (error) throw error
  return ((data ?? []) as EntregaPrehecha[]).map((e) => ({ ...e, importe: e.importe == null ? null : Number(e.importe) }))
}
export const prehechoOpciones = (fecha: string, empleadoId?: string | null) => queryOptions({
  queryKey: ['cierre-prehecho', fecha, empleadoId ?? 'yo'] as const,
  queryFn: () => pedirPrehecho(fecha, empleadoId),
})

/** Sin `empleadoId`, el propio. Administración puede pedir el de cualquiera; `null` = todavía nadie elegido. */
export function useCierrePrehecho(fecha: string, empleadoId?: string | null) {
  const { data: activa = false } = useEmisionPropiaActiva()
  return useQuery({
    ...prehechoOpciones(fecha, empleadoId),
    enabled: activa && empleadoId !== null,
    refetchInterval: 60_000,
  })
}

export type RepartoDelDia = { empleado_id: string; nombre: string; pedidos: number; pesados: number; total: number }

/** Quién lleva reparto ese día, según la hoja de ruta: para que en Caja salgan los cierres que faltan. */
export function useRepartosDelDia(fecha: string) {
  const { data: activa = false } = useEmisionPropiaActiva()
  return useQuery({
    queryKey: ['cierre-prehecho', fecha, 'quien'] as const,
    enabled: activa,
    queryFn: async (): Promise<RepartoDelDia[]> => {
      const { data, error } = await supabase.rpc('pedidos_wa_repartos_del_dia', { p_fecha: fecha })
      if (error) throw error
      return ((data ?? []) as RepartoDelDia[]).map((r) => ({ ...r, total: Number(r.total) }))
    },
  })
}

/** El cierre ya está revisado: administración recibe el aviso y lo cambia. */
export async function pedirCorreccionCierre(fecha: string, texto: string): Promise<void> {
  const { error } = await supabase.rpc('repartos_cierre_pedir_correccion', { p_fecha: fecha, p_texto: texto })
  if (error) throw error
}
