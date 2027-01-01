import { useCallback, useEffect, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { CloudOff, Loader2 } from 'lucide-react'
import { catalogoOpciones, hoyMadrid, naveOpciones, tareasOpciones } from '@/modules/pedidos-wa/lib/nave'
import { sumarDias } from '@/modules/pedidos-wa/lib/hojaRuta'
import { Button } from '@/shared/components/ui/button'
import { conRed, marcarFallo, pendientes, quitar, useEnLinea, usePendientes } from '@/shared/lib/cola'
import { esDeRed, siguiente, type Pendiente } from '@/shared/lib/cola-calc'
import { confirm } from '@/shared/lib/confirm'
import { errorMessage } from '@/shared/lib/errors'
import { supabase } from '@/shared/lib/supabase'
import { toast } from '@/shared/lib/toast'
import { claveEntrega } from '../lib/cierre-ajuste'
import { miCierreOpciones, pedirPrehecho, prehechoOpciones } from '../lib/cierre-propio-queries'
import { useEmpleadoPropio } from '../lib/useEmpleadoPropio'

async function enviar(p: Pendiente) {
  if (p.tipo === 'peso') {
    const { data, error } = await conRed((corte) => supabase.rpc('pedidos_wa_nave_guardar', { p_pedido_id: p.pedidoId, p_lineas: p.lineas, p_veces: p.veces }).abortSignal(corte))
    if (error) throw error
    return (data as { numero?: string | null } | null)?.numero ?? null
  }
  // Si el reparto cambió mientras no había conexión, el cierre apuntado ya no es el bueno.
  const ahora = (await pedirPrehecho(p.fecha)).filter((e) => e.pesado).map(claveEntrega)
  if ([...ahora].sort().join() !== [...p.reparto].sort().join()) throw { code: 'AO001', message: 'El reparto ha cambiado mientras tanto: ábrelo, revísalo y envíalo otra vez.' }
  const { error } = await conRed((corte) => supabase.rpc('repartos_jornada_empleado_guardar', p.datos).abortSignal(corte))
  if (error) throw error
  localStorage.removeItem(p.borrador)
  return null
}

let enviando = false
async function vaciar(usuario: string, qc: QueryClient) {
  if (enviando) return
  enviando = true
  try {
    // Sin la sesión renovada la base diría que no hay permiso: se espera.
    const { data } = await supabase.auth.getSession()
    if (data.session?.user.id !== usuario) return
    for (let p = siguiente(pendientes(), usuario); p; p = siguiente(pendientes(), usuario)) {
      try {
        const numero = await enviar(p)
        quitar(p)
        toast({ variant: 'success', title: p.tipo === 'peso' ? `${p.nombre}: enviado` : 'Cierre enviado', description: numero ? `${numero}. Ya puedes imprimirlo.` : undefined })
      } catch (e) {
        if (esDeRed(e)) return
        marcarFallo(p, errorMessage(e) ?? 'Revísalo.')
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['pedidos-wa', 'nave'] }),
        qc.invalidateQueries({ queryKey: ['cierre-prehecho'] }),
        qc.invalidateQueries({ queryKey: ['cierre-empleado'] }),
      ])
    }
  } finally {
    enviando = false
  }
}

/** Dos pestañas abiertas no lo envían a la vez. */
const conTurno = (f: () => Promise<void>) => (navigator.locks ? navigator.locks.request('ao:cola', { ifAvailable: true }, async (l) => { if (l) await f() }) : f())

/** Envía solo lo apuntado sin conexión y avisa de lo que falta por salir. */
export function ColaEnvio({ usuario, equipo }: { usuario: string; equipo: boolean }) {
  const qc = useQueryClient()
  const enLinea = useEnLinea()
  const mias = usePendientes().filter((p) => p.usuario === usuario)
  const fallidas = mias.filter((p) => p.fallo)
  const esperan = mias.length - fallidas.length
  const [ocupado, setOcupado] = useState(false)
  const intentar = useCallback(() => conTurno(() => vaciar(usuario, qc)), [usuario, qc])

  useEffect(() => {
    if (!esperan || !enLinea) return
    void intentar()
    const t = setInterval(() => void intentar(), 30_000)
    return () => clearInterval(t)
  }, [esperan, enLinea, intentar])

  async function descartar(p: Pendiente) {
    if (await confirm({ title: `¿Descartar ${p.tipo === 'peso' ? `lo que pesaste de ${p.nombre}` : 'este cierre apuntado'}?`, description: 'Se queda como está ahora en la app.', confirmLabel: 'Descartar', cancelLabel: 'No' })) quitar(p)
  }

  return (
    <>
      {equipo && <TraerReparto />}
      {(!enLinea || mias.length > 0) && (
        <div role="status" className="space-y-1 border-b border-[var(--line)] bg-[var(--amber)]/12 px-4 py-2 text-sm text-[var(--amber)]">
          {(!enLinea || esperan > 0) && (
            <div className="flex items-center gap-2">
              <CloudOff className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">
                {enLinea ? '' : 'Sin conexión. '}
                {esperan ? `${esperan === 1 ? '1 cosa guardada' : `${esperan} cosas guardadas`} en el móvil: se ${esperan === 1 ? 'envía sola' : 'envían solas'} al volver.` : 'Puedes ver la ruta, pesar y rellenar el cierre.'}
              </span>
              {enLinea && <Button size="sm" variant="outline" disabled={ocupado} onClick={() => { setOcupado(true); void intentar().finally(() => setOcupado(false)) }}>{ocupado && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Enviar ya</Button>}
            </div>
          )}
          {fallidas.map((p) => (
            <div key={p.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1"><b>{p.tipo === 'peso' ? p.nombre : 'Cierre'}</b> no se ha enviado. {p.fallo}</span>
              <Button size="sm" variant="outline" onClick={() => void descartar(p)}>Descartar</Button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

/** Con conexión, deja en el móvil lo de hoy y mañana aunque no se haya abierto cada pantalla. */
function TraerReparto() {
  const qc = useQueryClient()
  const empleado = useEmpleadoPropio().data?.id
  useEffect(() => {
    if (!empleado) return
    const hoy = hoyMadrid()
    const t = setTimeout(() => {
      const staleTime = 10 * 60_000
      for (const f of [hoy, sumarDias(hoy, 1)]) {
        void qc.prefetchQuery({ ...naveOpciones(f), staleTime })
        void qc.prefetchQuery({ ...tareasOpciones(f), staleTime })
      }
      void qc.prefetchQuery({ ...catalogoOpciones, staleTime })
      void qc.prefetchQuery({ ...miCierreOpciones(empleado, hoy), staleTime })
      void qc.prefetchQuery({ ...prehechoOpciones(hoy), staleTime })
    }, 3000)
    return () => clearTimeout(t)
  }, [empleado, qc])
  return null
}
