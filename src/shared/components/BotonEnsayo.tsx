import { ClipboardCheck, ExternalLink } from 'lucide-react'

// Ensayo de pedidos del 28 al 30-12-2026 (web y base aparte, sin Holded). Desaparece solo el 31.
const FIN = Date.parse('2026-12-31T00:00:00+01:00')
const QUIEN = new Set(['99ce0328', 'f4af36ef', 'cb180d24', 'b6c43e31', 'a35291cc'])

export function BotonEnsayo({ userId }: { userId?: string }) {
  if (!userId || !QUIEN.has(userId.slice(0, 8)) || new Date().getTime() >= FIN) return null
  return (
    <a
      href="https://abocados-ensayo.vercel.app/trabajadores"
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-11 items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--mint-glow)] px-4 py-2.5 text-sm font-semibold text-[var(--mint)]"
    >
      <span className="flex items-center gap-2.5">
        <ClipboardCheck className="h-4 w-4 shrink-0" strokeWidth={1.8} />
        Ensayo de pedidos
      </span>
      <ExternalLink className="h-4 w-4 shrink-0" strokeWidth={1.8} />
    </a>
  )
}
