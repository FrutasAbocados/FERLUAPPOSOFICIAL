import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'

/** Facturas y albaranes propios sin cobrar que aún no han pasado por un cierre, o que nadie metió en ninguno. */
export type DocumentoEnReparto = {
  numero: string
  fecha: string
  contact_nombre: string
  importe: number
  repartidor: string | null
  estado: 'reparto' | 'cierre' | 'otro_importe' | 'sin_cierre'
  en_cobros: boolean
}

export function useEnReparto() {
  return useQuery({
    queryKey: ['cobros', 'en-reparto'] as const,
    queryFn: async (): Promise<DocumentoEnReparto[]> => {
      const { data, error } = await supabase.rpc('cobros_en_reparto')
      if (error) throw error
      return ((data ?? []) as DocumentoEnReparto[]).map((r) => ({ ...r, importe: Number(r.importe ?? 0) }))
    },
  })
}

export function useSinCierreVisto() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (numero: string) => {
      const { error } = await supabase.rpc('cobros_sin_cierre_visto', { p_numero: numero })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cobros', 'en-reparto'] }),
  })
}
