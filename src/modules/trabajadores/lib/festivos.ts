import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'

export interface Festivo {
  fecha: string  // yyyy-MM-dd
  nombre: string
  ambito: string
}

const NINGUNO = new Map<string, Festivo>()

/** Festivos del año, de la misma lista que usa «Calendario de festivos» (trabajadores_festivos_catalogo). Cada año hay que cargar los nuevos. */
export function useFestivos(anio: number): Map<string, Festivo> {
  const { data } = useQuery({
    queryKey: ['festivos-catalogo', anio] as const,
    queryFn: async (): Promise<Festivo[]> => {
      const { data, error } = await supabase
        .from('trabajadores_festivos_catalogo')
        .select('fecha, nombre, ambito')
        .gte('fecha', `${anio}-01-01`)
        .lte('fecha', `${anio}-12-31`)
      if (error) throw error
      return data as Festivo[]
    },
    select: aMapa,
    staleTime: 60 * 60_000,
  })
  return data ?? NINGUNO
}

const aMapa = (filas: Festivo[]) => new Map(filas.map((f) => [f.fecha, f]))
