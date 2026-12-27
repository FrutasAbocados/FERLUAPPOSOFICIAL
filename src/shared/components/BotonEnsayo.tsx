import { ClipboardCheck } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { enEnsayo } from '@/shared/lib/ensayo'

export function BotonEnsayo({ userId }: { userId?: string }) {
  if (!enEnsayo(userId)) return null
  return (
    <NavLink
      to="/ensayo"
      className={({ isActive }) => `flex min-h-11 items-center gap-2.5 border-b border-[var(--line)] px-4 py-2.5 text-sm font-semibold text-[var(--mint)] ${isActive ? '' : 'bg-[var(--mint-glow)]'}`}
    >
      <ClipboardCheck className="h-4 w-4 shrink-0" strokeWidth={1.8} />
      Pedidos (ensayo)
    </NavLink>
  )
}
