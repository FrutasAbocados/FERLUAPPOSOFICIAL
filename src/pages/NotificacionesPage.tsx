import { useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { format, isToday, isYesterday, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import { AvisoItem } from '@/modules/dashboard/components/AvisoItem'
import { PushCTA } from '@/modules/dashboard/components/NotificacionesPanel'
import { useMarcarLeidas, useNotificaciones, type Notificacion } from '@/modules/dashboard/lib/notificaciones'
import { PageTopbar } from '@/shared/components/PageTopbar'
import { Button } from '@/shared/components/ui/button'

function dia(iso: string): string {
  const d = parseISO(iso)
  return isToday(d) ? 'Hoy' : isYesterday(d) ? 'Ayer' : format(d, "EEEE d 'de' MMMM", { locale: es })
}

/** Todos los avisos de los últimos 30 días. Desde el móvil se llega con `?aviso=` (el título) al que se ha tocado. */
export function NotificacionesPage() {
  const [params] = useSearchParams()
  const titulo = params.get('aviso')
  const { key: clave } = useLocation()
  const { data, isPending, isError, refetch } = useNotificaciones()
  const { mutate: marcar } = useMarcarLeidas()
  const [soloSinLeer, setSoloSinLeer] = useState(false)
  const todas = data ?? []
  const sinLeer = todas.filter((n) => !n.leida)
  const [abierto, setAbierto] = useState<{ clave: string; id: string | null } | null>(null)
  const id = abierto?.clave === clave ? abierto.id : null
  const elegido = id ? todas.find((n) => n.id === id) : undefined
  const hayElegido = !!elegido
  const porLeer = !!elegido && !elegido.leida

  // Se busca en una lista recién pedida: en la guardada puede faltar, o haber otro más viejo con el mismo título.
  useEffect(() => {
    if (!titulo) return
    let sigue = true
    void refetch().then((r) => { if (sigue) setAbierto({ clave, id: r.data?.find((n) => n.titulo === titulo)?.id ?? null }) })
    return () => { sigue = false }
  }, [titulo, clave, refetch])
  useEffect(() => {
    if (id && hayElegido) document.getElementById(`aviso-${id}`)?.scrollIntoView({ block: 'center' })
  }, [id, hayElegido])
  useEffect(() => { if (id && porLeer) marcar([id]) }, [id, porLeer, marcar])

  // El que se ha tocado se ve siempre, aunque ya esté leído.
  const visibles = soloSinLeer ? todas.filter((n) => !n.leida || n.id === id) : todas
  const dias: { titulo: string; avisos: Notificacion[] }[] = []
  for (const n of visibles) {
    const cuando = dia(n.created_at)
    if (dias.at(-1)?.titulo === cuando) dias.at(-1)!.avisos.push(n)
    else dias.push({ titulo: cuando, avisos: [n] })
  }

  return (
    <div>
      <PageTopbar title="Notificaciones" subtitle="Lo que ha avisado la app en los últimos 30 días"
        actions={sinLeer.length > 0 && <Button type="button" variant="outline" onClick={() => marcar(sinLeer.map((n) => n.id))}>Marcar todas como leídas</Button>} />
      <div className="ao-page max-w-3xl space-y-4">
        <div className="flex gap-2" role="group" aria-label="Qué avisos ver">
          {[{ t: 'Todas', v: false }, { t: `Sin leer (${sinLeer.length})`, v: true }].map(({ t, v }) => (
            <button key={t} type="button" aria-pressed={soloSinLeer === v} onClick={() => setSoloSinLeer(v)}
              className={`min-h-11 rounded-[var(--radius)] border px-4 text-sm ${soloSinLeer === v ? 'border-[var(--mint)] text-[var(--mint)]' : 'border-[var(--line)] text-[var(--ink-dim)]'}`}>
              {t}
            </button>
          ))}
        </div>
        {titulo && abierto?.clave === clave && !hayElegido && <p role="status" className="text-sm text-[var(--amber)]">Ese aviso ya no está: tiene más de 30 días o ya se resolvió.</p>}
        {isPending && <p role="status" className="text-sm text-[var(--ink-dim)]">Cargando…</p>}
        {isError && !data && (
          <div role="alert" className="flex items-center gap-3 text-sm text-[var(--ink-dim)]">
            No se han podido cargar. <Button type="button" onClick={() => void refetch()}>Reintentar</Button>
          </div>
        )}
        {data && visibles.length === 0 && <p className="py-8 text-center text-sm text-[var(--ink-dim)]">{soloSinLeer ? 'Está todo leído.' : 'No hay avisos en los últimos 30 días.'}</p>}
        {dias.map((d) => (
          <section key={d.titulo}>
            <h2 className="label-caps mb-2">{d.titulo}</h2>
            <ul className="space-y-1.5">
              {d.avisos.map((n) => <AvisoItem key={n.id} n={n} elegido={n.id === id} onLeida={() => marcar([n.id])} />)}
            </ul>
          </section>
        ))}
        <PushCTA />
      </div>
    </div>
  )
}
