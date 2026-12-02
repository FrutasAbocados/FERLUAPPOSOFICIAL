import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import type { FaltaMotivo } from './faltas-calc'

export * from './faltas-calc'

export interface FaltaRegistro {
  id: string
  empleado_id: string | null
  empleado_nombre: string | null
  fecha: string
  referencia: string
  motivo: FaltaMotivo
  nota: string | null
  importe: number | null
  created_at: string
}

export interface FaltaNueva {
  empleadoId: string | null
  referencia: string
  motivo: FaltaMotivo
  nota: string
  importe: number | null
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
    importe: r.importe === null || r.importe === undefined ? null : Number(r.importe),
    created_at: String(r.created_at),
  }
}

/** Faltas entre dos fechas (incluidas). RLS limita al trabajador a las suyas. */
export function useFaltasRegistros(desde: string, hasta: string) {
  return useQuery({
    queryKey: ['trabajadores', 'faltas', 'registros', desde, hasta] as const,
    queryFn: async (): Promise<FaltaRegistro[]> => {
      const { data, error } = await supabase
        .from('trabajadores_faltas')
        .select('id, empleado_id, fecha, referencia, motivo, nota, importe, created_at, empleados:empleado_id(nombre)')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(3000)
      if (error) throw error
      return ((data ?? []) as FilaCruda[]).map(mapRegistro)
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
        importe: f.importe,
      })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trabajadores', 'faltas', 'registros'] }),
  })
}

/** Solo administración (RLS): corregir motivo, nota o importe. */
export function useCorregirFalta() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<Pick<FaltaRegistro, 'motivo' | 'nota' | 'importe' | 'referencia'>> }) => {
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
