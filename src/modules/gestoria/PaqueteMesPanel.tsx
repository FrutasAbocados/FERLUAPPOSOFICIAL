import { useState } from 'react'
import { Loader2, Package } from 'lucide-react'
import { hoyMadrid } from '@/modules/pedidos-wa/lib/nave'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { mesAnterior } from './lib/libros'
import { crearPaquete } from './lib/paquete'

/** Todo lo del mes en un archivo. Lo descarga quien pulsa: no se envía solo. */
export function PaqueteMesPanel() {
  const actual = hoyMadrid().slice(0, 7)
  const [mes, setMes] = useState(() => mesAnterior(hoyMadrid()))
  const [paso, setPaso] = useState<{ hecho: number; total: number } | null>(null)

  async function descargar() {
    setPaso({ hecho: 0, total: 0 })
    try {
      const r = await crearPaquete(mes, (hecho, total) => setPaso({ hecho, total }))
      const url = URL.createObjectURL(r.zip)
      const a = document.createElement('a')
      a.href = url
      a.download = `Abocados ${mes}.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      toast({
        variant: r.fallidos ? 'error' : 'success',
        title: r.fallidos ? `Descargado, pero faltan ${r.fallidos} archivos` : 'Paquete descargado',
        description: `${r.facturas} facturas. ${r.avisos ? `Mira la hoja «Avisos»: ${r.avisos}.` : 'Sin avisos.'}`,
      })
    } catch (e) {
      toast({ variant: 'error', title: 'No se creó el paquete', description: errorMessage(e) })
    } finally {
      setPaso(null)
    }
  }

  return (
    <section className="ao-panel flex flex-wrap items-center gap-3 p-4">
      <Package className="h-5 w-5 shrink-0 text-[var(--mint)]" />
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-sm font-semibold text-[var(--ink)]">Paquete del mes</h2>
        <p className="text-xs text-[var(--ink-mute)]">Libros de facturas emitidas y recibidas con su IVA, gastos de ruta y cada factura en su carpeta.{mes === actual && <b className="text-[var(--amber)]"> Este mes no ha terminado.</b>}</p>
      </div>
      <Input type="month" value={mes} max={actual} onChange={(e) => setMes(e.target.value)} aria-label="Mes del paquete" className="h-10 w-40 text-sm" />
      <Button disabled={!!paso || !/^\d{4}-\d{2}$/.test(mes) || mes > actual} onClick={() => void descargar()}>
        {paso && <Loader2 className="h-4 w-4 animate-spin" />}
        {paso ? (paso.total ? `Archivo ${paso.hecho} de ${paso.total}` : 'Preparando…') : 'Descargar'}
      </Button>
    </section>
  )
}
