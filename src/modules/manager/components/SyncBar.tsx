import { useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { es } from 'date-fns/locale'
import { Button } from '@/shared/components/ui/button'
import { useSyncManual, useUltimoSync } from '../lib/queries'
import { toast } from '@/shared/lib/toast'
import { useEmisionPropiaActiva } from '@/modules/pedidos-wa/lib/nave'

export function SyncBar() {
  const ultimo = useUltimoSync()
  const sync = useSyncManual()
  const propia = useEmisionPropiaActiva()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  async function onSync() {
    try {
      const r = await sync.mutateAsync(undefined)
      toast({
        variant: r.ok ? 'success' : 'error',
        title: r.ok ? 'Sync completado' : 'Sync con errores',
        description: `${r.ventas} ventas · ${r.compras} compras · ${r.lineas} líneas`,
      })
    } catch (e) {
      toast({ variant: 'error', title: 'Error de sync', description: e instanceof Error ? e.message : String(e) })
    }
  }

  // Con la facturación propia, ventas y compras entran al momento: no hay nada que esperar de Holded.
  if (propia.data) {
    return (
      <div className="ao-panel px-4 py-3 text-sm text-[var(--color-ink-2)]">
        <span className="font-medium text-[var(--color-ink)]">Datos de AbocadosOS, al momento.</span>{' '}
        Lo anterior a 2027 viene de Holded.
      </div>
    )
  }

  const last = ultimo.data
  const age = last ? now - new Date(last.started_at).getTime() : null
  const warning = ultimo.isError
    ? 'No se puede comprobar la sincronización.'
    : last?.ok === false
      ? `La última sincronización falló. ${last.error?.slice(0, 80) ?? ''}`
      : age !== null && !last?.finished_at && age > 10 * 60_000
        ? 'La sincronización lleva más de 10 minutos sin terminar.'
        : age !== null && age > 2 * 60 * 60_000
          ? 'Datos desactualizados: más de 2 horas sin sincronizar.'
          : !ultimo.isPending && !last
            ? 'No hay ninguna sincronización registrada.'
            : null
  const lastTxt = last
    ? `${last.trigger} · hace ${formatDistanceToNow(new Date(last.started_at), { locale: es })}`
    : 'sin syncs aún'

  return (
    <div className="ao-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="text-sm text-[var(--color-ink-2)]">
        <span className="font-medium text-[var(--color-ink)]">Holded → Supabase:</span>{' '}
        {lastTxt}
        {warning && <span role="alert" className="ml-2 text-red-600 dark:text-red-400">⚠ {warning}</span>}
      </div>
      <Button onClick={onSync} disabled={sync.isPending} size="sm">
        {sync.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
        Sincronizar ahora
      </Button>
    </div>
  )
}
