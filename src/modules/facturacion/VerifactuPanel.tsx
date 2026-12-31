import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileText, PowerOff } from 'lucide-react'
import { Modal } from '@/shared/components/Modal'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { errorMessage } from '@/shared/lib/errors'
import { supabase } from '@/shared/lib/supabase'
import { toast } from '@/shared/lib/toast'
import { SinEnvio } from './VerifactuSinEnvio'
import { textoDeclaracion, type EstadoVerifactu } from './lib/declaracion'

const CLAVE = ['facturacion', 'verifactu', 'estado'] as const
const hora = (iso: string) => new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Madrid' }).format(new Date(iso))
const motivo = (r: { codigo: string | null; detalle: string | null }) => [r.detalle ?? 'Sin explicación', r.codigo && `(${r.codigo})`].filter(Boolean).join(' ')

async function descargar(texto: string) {
  try {
    const { jsPDF } = await import('jspdf')
    const pdf = new jsPDF({ unit: 'mm', format: 'a4' })
    pdf.setFontSize(10)
    pdf.text(pdf.splitTextToSize(texto, 170) as string[], 20, 20)
    pdf.save('declaracion-responsable-AbocadosOS.pdf')
  } catch (e) {
    toast({ variant: 'error', title: 'No se pudo descargar', description: errorMessage(e) })
  }
}

function Rechazada({ fila }: { fila: EstadoVerifactu['rechazados'][number] }) {
  const client = useQueryClient()
  const [nombre, setNombre] = useState(fila.nombre ?? '')
  const [nif, setNif] = useState(fila.nif ?? '')
  const enviar = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('verifactu_corregir', { p_seq: fila.seq, p_nombre: nombre, p_nif: nif })
      if (error) throw error
    },
    onSuccess: () => toast({ variant: 'success', title: `${fila.numero} se vuelve a enviar` }),
    onError: (e) => toast({ variant: 'error', title: 'No se pudo corregir', description: errorMessage(e) }),
    onSettled: () => client.invalidateQueries({ queryKey: CLAVE }),
  })
  return (
    <li className="grid gap-2 border-t border-[var(--line)] px-3 py-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="min-w-0 text-xs">
        <strong className="tabular-nums text-[var(--ink)]">{fila.clase === 'anulacion' ? `Anulación de ${fila.numero}` : fila.numero}</strong>
        <p className="text-[var(--coral)]">{motivo(fila)}</p>
      </div>
      {fila.clase === 'alta' && (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); enviar.mutate() }}>
          <Input value={nombre} onChange={(e) => setNombre(e.target.value)} className="h-9 min-w-0 flex-1 basis-44 text-xs md:h-8 md:w-56" aria-label={`Nombre fiscal de ${fila.numero}`} />
          <Input value={nif} onChange={(e) => setNif(e.target.value)} className="h-9 w-28 text-xs md:h-8" aria-label={`NIF de ${fila.numero}`} />
          <Button type="submit" size="sm" className="h-9 md:h-8" disabled={enviar.isPending || nombre.trim().length < 2 || !nif.trim()}>Corregir y enviar</Button>
        </form>
      )}
    </li>
  )
}

/** Estado de VERI*FACTU para administración: si llega, qué ha rechazado Hacienda y la declaración responsable. */
export function VerifactuPanel() {
  const [viendo, setViendo] = useState(false)
  const { data: e, isPending, error } = useQuery({
    queryKey: CLAVE,
    refetchInterval: 60_000,
    queryFn: async (): Promise<EstadoVerifactu | null> => {
      const { data, error: fallo } = await supabase.rpc('verifactu_estado')
      if (fallo) throw fallo
      return data as EstadoVerifactu | null
    },
  })
  if (isPending) return null
  if (error) return <p className="ao-panel p-3 text-xs text-[var(--coral)]">No se pudo comprobar VERI*FACTU: {errorMessage(error)}</p>
  if (!e) {
    return (
      <p className="ao-panel flex items-center gap-2 px-3 py-2 text-xs text-[var(--ink-mute)]">
        <PowerOff className="h-4 w-4 shrink-0" /><span><strong className="text-[var(--ink-dim)]">VERI*FACTU apagado.</strong> Las facturas no se envían a Hacienda.</span>
      </p>
    )
  }
  const declaracion = viendo && (
    <Modal size="2xl" onClose={() => setViendo(false)} ariaLabel="Declaración responsable">
      <div className="space-y-3 p-4">
        <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--ink)]">{textoDeclaracion(e)}</p>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setViendo(false)}>Cerrar</Button>
          <Button size="sm" onClick={() => void descargar(textoDeclaracion(e))}>Descargar PDF</Button>
        </div>
      </div>
    </Modal>
  )
  if (e.modalidad === 'sin_envio') return <><SinEnvio e={e} clave={CLAVE} verDeclaracion={() => setViendo(true)} />{declaracion}</>
  const mal = e.rechazados.length > 0 || !!e.fallando_desde
  const Icono = mal ? AlertTriangle : CheckCircle2
  const frase = e.rechazados.length > 0 ? `Hacienda ha rechazado ${e.rechazados.length === 1 ? 'una factura' : `${e.rechazados.length} facturas`}`
    : e.fallando_desde ? `No llega a Hacienda desde el ${hora(e.fallando_desde)}. Se reintenta solo`
      : e.pendientes > 0 ? `${e.pendientes} por enviar` : e.total > 0 ? 'Todo enviado' : 'Encendido, todavía sin facturas'
  return (
    <section className="ao-panel overflow-hidden" aria-label="VERI*FACTU">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 text-xs text-[var(--ink-mute)]">
        <span className="flex min-w-0 items-center gap-2">
          <Icono className={`h-4 w-4 shrink-0 ${mal ? 'text-[var(--coral)]' : 'text-[var(--mint)]'}`} />
          <span><strong className="text-[var(--ink)]">VERI*FACTU.</strong> {frase}</span>
        </span>
        {e.entorno === 'pruebas' && <strong className="text-[var(--amber)]">En pruebas, sin validez</strong>}
        <span className="tabular-nums">{e.total} registradas</span>
        {e.ultimo_ok_at && <span className="tabular-nums">Última respuesta: {hora(e.ultimo_ok_at)}</span>}
        <Button size="sm" variant="outline" className="ml-auto h-9 md:h-8" onClick={() => setViendo(true)}><FileText className="h-3.5 w-3.5" /> Declaración responsable</Button>
      </div>
      {e.fallando_desde && e.detalle && <p className="border-t border-[var(--line)] px-3 py-2 text-xs text-[var(--ink-mute)]">{e.detalle}</p>}
      {e.rechazados.length > 0 && <ul>{e.rechazados.map((r) => <Rechazada key={r.seq} fila={r} />)}</ul>}
      {e.con_errores.length > 0 && (
        <details className="border-t border-[var(--line)] px-3 py-2 text-xs text-[var(--ink-mute)]">
          <summary className="cursor-pointer">Aceptadas con avisos de Hacienda ({e.con_errores.length === 20 ? 'las 20 últimas' : e.con_errores.length})</summary>
          <ul className="mt-1 space-y-1">{e.con_errores.map((r) => <li key={r.seq}><strong className="tabular-nums text-[var(--ink-dim)]">{r.numero}</strong> · {motivo(r)}</li>)}</ul>
        </details>
      )}
      {declaracion}
    </section>
  )
}
