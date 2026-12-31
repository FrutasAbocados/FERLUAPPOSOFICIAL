import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Link, useLocation } from 'react-router-dom'
import {
  BarChart3, CalendarClock, CalendarOff, ClipboardCheck, ClipboardList, Clock4, Contact, HandCoins, Handshake, Home, LogOut,
  MoreHorizontal, PackageX, Scale, ScrollText, ShieldAlert, ShoppingBasket, Tags, Truck, Weight, X, type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/shared/auth/useAuth'
import { useEmisionPropiaActiva } from '@/modules/pedidos-wa/lib/nave'
import { canAccess } from '@/shared/types'
import { useMermaActiva } from '../lib/merma-queries'

type Entrada = { l: string; Icon: LucideIcon; to: string }

/**
 * El único menú del equipo, igual en todas las pantallas: abajo en el móvil y arriba en la tableta.
 * Fuera lo de cada día; el resto, en «Más». Lo que no se usa no sale (31-12-2026).
 */
export function EmpleadoNav() {
  const { profile, signOut } = useAuth()
  const { pathname, search } = useLocation()
  const [abierto, setAbierto] = useState(false)
  const { data: merma = false } = useMermaActiva()
  const { data: emisionPropia = false } = useEmisionPropiaActiva()
  const role = profile?.role
  if (!role) return null

  // Vista previa de administración: todo se queda dentro de /trabajadores.
  const previa = role === 'admin_full'
  const tab = (k: string) => `/trabajadores?tab=${k}${previa ? '&preview=empleado' : ''}`
  const conRuta = emisionPropia || previa
  const diario: Entrada[] = [
    { l: 'Inicio', Icon: Home, to: previa ? tab('dashboard') : '/' },
    ...(conRuta ? [{ l: 'Ruta', Icon: Truck, to: tab('ruta') }] : []),
    // Antes del cambio a la facturación propia, «Pedidos» es la entrada de siempre.
    { l: 'Pedidos', Icon: Weight, to: conRuta ? tab('nave') : '/pedidos-wa' },
    { l: 'Mi cierre', Icon: ClipboardCheck, to: tab('cierre') },
  ]
  const grupos: { titulo: string; entradas: Entrada[] }[] = [
    { titulo: 'Reparto', entradas: [
      { l: 'Incidencias', Icon: ClipboardList, to: tab('incidencias') },
      { l: 'Faltas', Icon: PackageX, to: tab('faltas') },
      ...(merma ? [{ l: 'Merma', Icon: Scale, to: tab('merma') }] : []),
      { l: 'Clientes', Icon: Contact, to: '/clientes' },
      { l: 'Precios', Icon: Tags, to: '/listado-precios' },
      ...(!previa && canAccess('cobros', role) ? [{ l: 'Cobros', Icon: HandCoins, to: '/cobros' }] : []),
      ...(!previa && canAccess('manager', role) ? [{ l: 'Manager', Icon: BarChart3, to: '/manager' }] : []),
    ] },
    { titulo: 'Lo mío', entradas: [
      { l: 'Turnos', Icon: CalendarClock, to: tab('turnos') },
      { l: 'Vacaciones', Icon: CalendarOff, to: tab('vacaciones') },
      { l: 'Horas extra', Icon: Clock4, to: tab('horas_extras') },
      { l: 'Crédito frutas', Icon: ShoppingBasket, to: tab('credito') },
      { l: 'Comisiones', Icon: Handshake, to: tab('colab') },
      { l: 'Disciplina', Icon: ShieldAlert, to: tab('disciplina') },
      { l: 'Condiciones', Icon: ScrollText, to: '/condiciones' },
    ] },
  ]
  const actual = new URLSearchParams(search).get('tab') ?? 'dashboard'
  const activa = ({ to }: Entrada) => {
    const [ruta, params] = to.split('?')
    return pathname === ruta && (!params || new URLSearchParams(params).get('tab') === actual)
  }
  const enMas = grupos.some((g) => g.entradas.some(activa))
  const boton = 'emp-nav-item'

  return (
    <nav className="emp-nav" aria-label="Menú">
      {diario.map((e) => (
        <Link key={e.l} to={e.to} className={`${boton}${activa(e) ? ' active' : ''}`} aria-current={activa(e) ? 'page' : undefined}>
          <e.Icon aria-hidden />
          <span>{e.l}</span>
        </Link>
      ))}
      <Dialog.Root open={abierto} onOpenChange={setAbierto}>
        <Dialog.Trigger className={`${boton}${enMas ? ' active' : ''}`}>
          <MoreHorizontal aria-hidden />
          <span>Más</span>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
          <Dialog.Content aria-describedby={undefined}
            className="fixed inset-x-0 bottom-0 z-50 max-h-[88dvh] overflow-y-auto rounded-t-[var(--radius-xl)] border-t border-[var(--line-2)] bg-[var(--panel)] px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 outline-none md:inset-x-auto md:bottom-auto md:right-4 md:top-16 md:w-96 md:rounded-[var(--radius-xl)] md:border">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-lg font-semibold text-[var(--ink)]">{profile?.display_name}</Dialog.Title>
              <Dialog.Close className="grid h-11 w-11 place-items-center rounded-[var(--radius)] text-[var(--ink-dim)]" aria-label="Cerrar">
                <X className="h-5 w-5" />
              </Dialog.Close>
            </div>
            {grupos.map((g) => (
              <section key={g.titulo} aria-label={g.titulo} className="mt-2">
                <h2 className="mb-1.5 text-sm text-[var(--ink-mute)]">{g.titulo}</h2>
                <div className="grid grid-cols-2 gap-2">
                  {g.entradas.map((e) => (
                    <Link key={e.l} to={e.to} onClick={() => setAbierto(false)} aria-current={activa(e) ? 'page' : undefined}
                      className={`flex min-h-12 items-center gap-2.5 rounded-[var(--radius)] border px-3 text-[15px] ${activa(e) ? 'border-[var(--mint)] text-[var(--mint)]' : 'border-[var(--line)] text-[var(--ink)]'}`}>
                      <e.Icon className="h-5 w-5 shrink-0 text-[var(--ink-dim)]" aria-hidden />
                      {e.l}
                    </Link>
                  ))}
                </div>
              </section>
            ))}
            <button type="button" onClick={() => void signOut()} className="mt-4 flex min-h-12 w-full items-center gap-2.5 rounded-[var(--radius)] px-3 text-[15px] text-[var(--ink-dim)]">
              <LogOut className="h-5 w-5" aria-hidden /> Cerrar sesión
            </button>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </nav>
  )
}
