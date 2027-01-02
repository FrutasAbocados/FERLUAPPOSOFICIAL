import { Link, NavLink } from 'react-router-dom'
import { Bell } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { useNotificaciones } from '../lib/notificaciones'

/** La campana, con lo que falta por leer: en el menú del ordenador o en la cabecera del móvil. */
export function CampanaAvisos({ enMenu }: { enMenu?: boolean }) {
  const { data } = useNotificaciones()
  const n = data?.filter((x) => !x.leida).length ?? 0
  const cuenta = n > 0 && (
    <span className={cn('grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[var(--mint)] px-1 text-[11px] font-bold leading-none text-[#0a1310]',
      enMenu ? 'ml-auto' : 'absolute right-0.5 top-0.5')}>
      {n > 99 ? '99+' : n}
    </span>
  )
  const nombre = n > 0 ? `Notificaciones, ${n} sin leer` : 'Notificaciones'
  if (enMenu) {
    return (
      <NavLink to="/notificaciones" aria-label={nombre} className={({ isActive }) => cn('sidebar-nav-item', isActive && 'sidebar-nav-active')}>
        <Bell className="h-4 w-4 shrink-0" strokeWidth={1.6} />
        Notificaciones
        {cuenta}
      </NavLink>
    )
  }
  return (
    <Link to="/notificaciones" aria-label={nombre} className="relative grid h-11 w-11 shrink-0 place-items-center rounded-[var(--radius)] text-[var(--ink-dim)]">
      <Bell className="h-5 w-5" strokeWidth={1.6} />
      {cuenta}
    </Link>
  )
}
