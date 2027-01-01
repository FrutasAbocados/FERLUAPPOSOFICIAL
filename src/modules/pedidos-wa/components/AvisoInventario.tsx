import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import * as Dialog from '@radix-ui/react-dialog'
import { Boxes } from 'lucide-react'
import { useAuth } from '@/shared/auth/useAuth'
import { hoyMadrid, useEmisionPropiaActiva, useNave } from '../lib/nave'
import { useInventarioDelDia } from '../lib/queries'
import { preparado } from '../lib/rutas'

/** Al equipo, cuando ya está todo lo de hoy pesado y nadie ha subido el inventario. */
export function AvisoInventario() {
  const hoy = hoyMadrid()
  const clave = `aviso-inventario-${hoy}`
  const navigate = useNavigate()
  const previa = useAuth().profile?.role === 'admin_full'
  const propia = useEmisionPropiaActiva().data === true
  const pedidos = useNave(hoy).data?.filter((p) => !p.aparte) ?? []
  const inventario = useInventarioDelDia(hoy)
  const [visto, setVisto] = useState(() => sessionStorage.getItem(clave))
  const toca = propia && visto !== hoy && pedidos.length > 0 && pedidos.every((p) => preparado(p) || p.cerrado) && inventario.isSuccess && !inventario.data
  function cerrar(ir: boolean) {
    sessionStorage.setItem(clave, hoy)
    setVisto(hoy)
    if (ir) navigate(`/trabajadores?tab=nave&dia=${hoy}&inventario=1${previa ? '&preview=empleado' : ''}`)
  }
  return (
    <Dialog.Root open={toca} onOpenChange={(o) => { if (!o) cerrar(false) }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
        <Dialog.Content onInteractOutside={(e) => e.preventDefault()} style={{ background: 'var(--panel)' }}
          className="ao-card fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 p-5">
          <Dialog.Title className="flex items-center gap-2 text-xl font-bold text-[var(--ink)]"><Boxes className="h-6 w-6 shrink-0 text-[var(--amber)]" /> Falta el inventario</Dialog.Title>
          <Dialog.Description className="mt-2 text-base text-[var(--ink-dim)]">Ya están todos los pedidos. Por favor, haced el inventario de la cámara y pegadlo aquí.</Dialog.Description>
          <div className="mt-5 grid gap-2">
            <button type="button" onClick={() => cerrar(true)} className="h-12 rounded-md bg-[var(--mint)] text-base font-bold text-black">Poner el inventario</button>
            <button type="button" onClick={() => cerrar(false)} className="h-11 rounded-md text-sm text-[var(--ink-dim)]">Ahora no</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
