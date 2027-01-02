import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { INCENTIVOS_TRABAJADORES_VISIBLES, esNotificacionIncentivos } from '@/modules/trabajadores/lib/features'

export type NotificacionTipo =
  | 'vacaciones_solicitada'
  | 'vacaciones_aprobada'
  | 'vacaciones_denegada'
  | 'puntos_dia'
  | 'tarea_completada'
  | 'motivacion_ia'
  | 'penalizacion_ia'
  | 'neutral_ia'
  | string

export interface Notificacion {
  id: string
  audience: 'admin' | 'empleado'
  empleado_id: string | null
  tipo: NotificacionTipo
  titulo: string
  cuerpo: string | null
  payload: Record<string, unknown>
  created_at: string
  leida: boolean
  /** Día de reparto del pedido del que habla, si sigue existiendo. */
  pedido_dia: string | null
}

const CLAVE = ['notificaciones']

export function useNotificaciones() {
  const query = useQuery({
    queryKey: CLAVE,
    queryFn: async (): Promise<Notificacion[]> => {
      const { data, error } = await supabase.rpc('notificaciones_listar')
      if (error) throw error
      return (data ?? []) as Notificacion[]
    },
    staleTime: 60_000,
  })

  if (INCENTIVOS_TRABAJADORES_VISIBLES || !query.data) return query

  return {
    ...query,
    data: query.data.filter((notificacion) => !esNotificacionIncentivos(notificacion.tipo)),
  }
}

/** Avisos al momento. Se usa una sola vez, en el armazón: el canal no admite dos suscripciones. */
export function useNotificacionesEnVivo() {
  const qc = useQueryClient()
  useEffect(() => {
    const refrescar = () => { void qc.invalidateQueries({ queryKey: CLAVE }) }
    // RLS sigue aplicando sobre el canal: cada cuenta solo recibe lo que puede leer.
    const channel = supabase
      .channel('notificaciones-rt')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notificaciones' }, refrescar)
      .subscribe()
    // Con el móvil bloqueado el canal se corta: al volver se vuelve a pedir.
    const alVolver = () => { if (document.visibilityState === 'visible') refrescar() }
    document.addEventListener('visibilitychange', alVolver)
    return () => {
      document.removeEventListener('visibilitychange', alVolver)
      void supabase.removeChannel(channel)
    }
  }, [qc])
}

/** Leído solo para quien lo marca. El aviso sigue en el historial 30 días. */
export function useMarcarLeidas() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (ids.length === 0) return
      const { error } = await supabase.rpc('notificaciones_marcar_leidas', { p_ids: ids })
      if (error) throw error
    },
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: CLAVE })
      qc.setQueryData<Notificacion[]>(CLAVE, (l) => l?.map((n) => (ids.includes(n.id) ? { ...n, leida: true } : n)))
    },
    onError: (e) => toast({ title: 'No se ha podido marcar como leída', description: errorMessage(e), variant: 'error' }),
    onSettled: () => qc.invalidateQueries({ queryKey: CLAVE }),
  })
}
