import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { Fingerprint, LogOut, Loader2 } from 'lucide-react'
import { supabase } from '@/shared/lib/supabase'
import { toast } from '@/shared/lib/toast'
import { KEY_MIS_INCIDENCIAS } from '../lib/fichajesKeys'

interface FichajeAbierto {
  id: string
  ts_in: string
}

// Pide la ubicación sin bloquear el fichaje: si el empleado deniega el permiso
// o tarda, seguimos adelante con lat/lng nulos.
async function pedirGeo(): Promise<{ lat: number; lng: number } | null> {
  if (!('geolocation' in navigator)) return null
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 60_000 },
    )
  })
}

function useFichajeActual(empleadoId: string) {
  return useQuery({
    queryKey: ['fichar-hoy', empleadoId] as const,
    refetchInterval: 30_000,
    queryFn: async (): Promise<FichajeAbierto | null> => {
      const { data, error } = await supabase.rpc('trabajadores_fichaje_actual')
      if (error) throw error
      const row = (data ?? [])[0] as Record<string, unknown> | undefined
      if (!row) return null
      return { id: String(row.id ?? ''), ts_in: String(row.ts_in ?? '') }
    },
  })
}

function elapsed(tsIn: string): string {
  const diff = Math.max(0, Date.now() - new Date(tsIn).getTime())
  const h = Math.floor(diff / 3_600_000)
  const m = Math.floor((diff % 3_600_000) / 60_000)
  if (h === 0) return `${m}min`
  return `${h}h ${String(m).padStart(2, '0')}min`
}

export function FicharButton({ empleadoId }: { empleadoId: string }) {
  const qc = useQueryClient()
  const { data: abierto, isLoading } = useFichajeActual(empleadoId)

  const [, setTick] = useState(0)
  useEffect(() => {
    if (!abierto) return
    const t = setInterval(() => setTick(n => n + 1), 30_000)
    return () => clearInterval(t)
  }, [abierto])

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['fichar-hoy', empleadoId] })
    void qc.invalidateQueries({ queryKey: ['trabajadores', 'fichaje-actual'] })
    void qc.invalidateQueries({ queryKey: ['fichajes'] })
    void qc.invalidateQueries({ queryKey: KEY_MIS_INCIDENCIAS })
  }

  const entrada = useMutation({
    mutationFn: async () => {
      const geo = await pedirGeo()
      const { error } = await supabase.rpc('trabajadores_fichaje_abrir', {
        p_lat: geo?.lat ?? null,
        p_lng: geo?.lng ?? null,
      })
      if (error) throw error
      return geo
    },
    onSuccess: (geo) => {
      toast({
        title: 'Fichaje de entrada registrado',
        description: geo ? 'Con ubicación' : 'Sin ubicación',
        variant: 'success',
      })
      invalidate()
    },
    onError: (e) => { invalidate(); toast({ title: 'Error al fichar', description: e instanceof Error ? e.message : '', variant: 'error' }) },
  })

  const salida = useMutation({
    mutationFn: async () => {
      const geo = await pedirGeo()
      const { error } = await supabase.rpc('trabajadores_fichaje_cerrar', {
        p_lat: geo?.lat ?? null,
        p_lng: geo?.lng ?? null,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast({ title: 'Fichaje de salida registrado', variant: 'success' })
      invalidate()
    },
    onError: (e) => { invalidate(); toast({ title: 'Error al fichar salida', description: e instanceof Error ? e.message : '', variant: 'error' }) },
  })

  const isPending = entrada.isPending || salida.isPending

  const Icono = isPending || isLoading ? Loader2 : abierto ? LogOut : Fingerprint
  return (
    <button type="button" disabled={isPending || isLoading} onClick={() => (abierto ? salida : entrada).mutate()} className={`emp-boton ${abierto ? 'emp-boton-fichado' : ''}`}>
      <Icono className={isPending || isLoading ? 'animate-spin' : ''} aria-hidden />
      <strong>{abierto ? 'Fichar salida' : 'Fichar entrada'}</strong>
      <span>{abierto ? `Desde las ${format(new Date(abierto.ts_in), 'HH:mm')}, ${elapsed(abierto.ts_in)}` : isLoading ? 'Un momento' : 'No estás fichado'}</span>
    </button>
  )
}
