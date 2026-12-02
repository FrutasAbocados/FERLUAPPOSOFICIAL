import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import type { FaltaMotivo, FaltaUnidad } from './faltas-calc'

export * from './faltas-calc'

export interface FaltaRegistro {
  id: string
  empleado_id: string | null
  empleado_nombre: string | null
  fecha: string
  referencia: string
  motivo: FaltaMotivo
  nota: string | null
  cantidad: number
  unidad: FaltaUnidad
  /** €/kg o €/unidad del formato pagado fuera. */
  precio_fuera: number | null
  /** Coste habitual de Manager al apuntar (lo pone la base de datos). */
  coste_normal: number | null
  created_at: string
}

export interface FaltaNueva {
  empleadoId: string | null
  referencia: string
  motivo: FaltaMotivo
  nota: string
  cantidad: number
  unidad: FaltaUnidad
  precio_fuera: number | null
}

export function useFaltasReferencias(enabled = true) {
  return useQuery({
    queryKey: ['trabajadores', 'faltas', 'referencias'] as const,
    enabled,
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase.rpc('faltas_referencias')
      if (error) throw error
      return ((data ?? []) as { referencia: string }[]).map(r => r.referencia)
    },
  })
}

type FilaCruda = Record<string, unknown> & {
  empleados: { nombre: string } | { nombre: string }[] | null
}

const mapRegistro = (r: FilaCruda): FaltaRegistro => {
  const emp = Array.isArray(r.empleados) ? r.empleados[0] : r.empleados
  return {
    id: String(r.id),
    empleado_id: r.empleado_id ? String(r.empleado_id) : null,
    empleado_nombre: emp?.nombre ?? null,
    fecha: String(r.fecha),
    referencia: String(r.referencia),
    motivo: r.motivo as FaltaMotivo,
    nota: (r.nota as string | null) ?? null,
    cantidad: Number(r.cantidad ?? 0),
    unidad: ((r.unidad as FaltaUnidad | null) ?? 'kg'),
    precio_fuera: r.precio_fuera === null || r.precio_fuera === undefined ? null : Number(r.precio_fuera),
    coste_normal: r.coste_normal === null || r.coste_normal === undefined ? null : Number(r.coste_normal),
    created_at: String(r.created_at),
  }
}

/**
 * Faltas entre dos fechas (incluidas). RLS limita al trabajador a las suyas.
 * El coste normal (coste de compra) solo lo puede leer administración: `conCoste`.
 */
export function useFaltasRegistros(desde: string, hasta: string, conCoste = false) {
  return useQuery({
    queryKey: ['trabajadores', 'faltas', 'registros', desde, hasta, conCoste] as const,
    queryFn: async (): Promise<FaltaRegistro[]> => {
      const [filas, costes] = await Promise.all([
        supabase
          .from('trabajadores_faltas')
          .select('id, empleado_id, fecha, referencia, motivo, nota, cantidad, unidad, precio_fuera, created_at, empleados:empleado_id(nombre)')
          .gte('fecha', desde)
          .lte('fecha', hasta)
          .order('fecha', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(3000),
        conCoste
          ? supabase.rpc('faltas_costes_normales', { p_desde: desde, p_hasta: hasta })
          : Promise.resolve({ data: [], error: null }),
      ])
      if (filas.error) throw filas.error
      if (costes.error) throw costes.error
      const coste = new Map(((costes.data ?? []) as { id: string; coste_normal: number | string | null }[]).map(c => [c.id, c.coste_normal]))
      return ((filas.data ?? []) as FilaCruda[]).map(r => mapRegistro({ ...r, coste_normal: coste.get(String(r.id)) ?? null }))
    },
  })
}

export function useGuardarFalta() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (f: FaltaNueva) => {
      const nota = f.nota.trim()
      const { error } = await supabase.from('trabajadores_faltas').insert({
        empleado_id: f.empleadoId,
        referencia: f.referencia.trim(),
        motivo: f.motivo,
        nota: nota || null,
        cantidad: f.cantidad,
        unidad: f.unidad,
        precio_fuera: f.precio_fuera,
      })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trabajadores', 'faltas', 'registros'] }),
  })
}

/** Solo administración (RLS): corregir motivo, nota, cantidad o precio de fuera. */
export function useCorregirFalta() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<Pick<FaltaRegistro, 'motivo' | 'nota' | 'precio_fuera' | 'cantidad' | 'unidad' | 'referencia'>> }) => {
      const { data, error } = await supabase.from('trabajadores_faltas').update(patch).eq('id', id).select('id')
      if (error) throw error
      if (!data?.length) throw new Error('Solo administración puede corregir una falta.')
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trabajadores', 'faltas', 'registros'] }),
  })
}

export function useBorrarFalta() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from('trabajadores_faltas').delete().eq('id', id).select('id')
      if (error) throw error
      if (!data?.length) throw new Error('Solo se puede borrar una falta del mismo día.')
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trabajadores', 'faltas', 'registros'] }),
  })
}
