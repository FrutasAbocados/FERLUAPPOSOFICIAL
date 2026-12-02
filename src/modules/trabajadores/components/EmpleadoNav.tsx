import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Award,
  BarChart3,
  CalendarClock,
  CalendarOff,
  ClipboardCheck,
  ClipboardList,
  Clock4,
  Gift,
  Handshake,
  MoreHorizontal,
  PackageX,
  ReceiptText,
  Scale,
  ShieldAlert,
  ShoppingBasket,
  X,
} from 'lucide-react'
import { INCENTIVOS_TRABAJADORES_VISIBLES, esTabIncentivos } from '../lib/features'

export type EmpleadoTab = 'dashboard' | 'turnos' | 'puntos' | 'premios' | 'credito' | 'colab' | 'vacaciones' | 'cierre' | 'horas_extras' | 'incidencias' | 'disciplina' | 'pedidos_tarde' | 'merma' | 'faltas'

const ALL_TABS = [
  { k: 'dashboard',   l: 'Inicio',      Icon: BarChart3 },
  { k: 'turnos',      l: 'Turnos',      Icon: CalendarClock },
  { k: 'cierre',      l: 'Mi cierre',   Icon: ClipboardCheck },
  { k: 'faltas',      l: 'Faltas',      Icon: PackageX },
  { k: 'incidencias', l: 'Incidencias', Icon: ClipboardList },
  { k: 'disciplina',  l: 'Disciplina',  Icon: ShieldAlert },
  { k: 'puntos',      l: 'Puntos',      Icon: Award },
  { k: 'premios',     l: 'Premios',     Icon: Gift },
  { k: 'vacaciones',  l: 'Vacaciones',  Icon: CalendarOff },
  { k: 'horas_extras', l: 'Horas extras', Icon: Clock4 },
  { k: 'credito',     l: 'Crédito',     Icon: ShoppingBasket },
  { k: 'colab',       l: 'Colab',       Icon: Handshake },
  { k: 'pedidos_tarde', l: 'Pedidos Tarde', Icon: ReceiptText, soloRepartidorTarde: true },
  { k: 'merma',       l: 'Merma',       Icon: Scale, soloMerma: true },
] as const

// Barra inferior: las 5 primeras visibles en este orden; el resto va a «Más».
const MOBILE_PRIORIDAD = ['dashboard', 'turnos', 'cierre', 'merma', 'faltas', 'incidencias'] as const
const MOBILE_MAX = 5

export function EmpleadoNav({
  tab,
  setTab,
  showPedidosTarde = false,
  showMerma = false,
}: {
  tab: EmpleadoTab
  setTab: (t: EmpleadoTab) => void
  showPedidosTarde?: boolean
  showMerma?: boolean
}) {
  const [moreOpen, setMoreOpen] = useState(false)
  const visibleTabs = ALL_TABS.filter(t =>
    (!('soloRepartidorTarde' in t) || showPedidosTarde)
    && (!('soloMerma' in t) || showMerma)
    && (INCENTIVOS_TRABAJADORES_VISIBLES || !esTabIncentivos(t.k))
  )
  const mobilePrimaryKeys = new Set<string>(
    MOBILE_PRIORIDAD.filter(k => visibleTabs.some(t => t.k === k)).slice(0, MOBILE_MAX),
  )
  const mobilePrimaryTabs = visibleTabs.filter(t => mobilePrimaryKeys.has(t.k))
  const mobileMoreTabs = visibleTabs.filter(t => !mobilePrimaryKeys.has(t.k))
  const moreActive = mobileMoreTabs.some(t => t.k === tab)

  const selectTab = (nextTab: EmpleadoTab) => {
    setTab(nextTab)
    setMoreOpen(false)
  }

  return (
    <>
      {/* Desktop: pill tab bar */}
      <div className="emp-desktop-nav hidden md:block">
        <div className="ao-tabbar max-w-full overflow-x-auto no-scrollbar">
          {visibleTabs.map(t => (
            <button
              key={t.k}
              type="button"
              onClick={() => setTab(t.k as EmpleadoTab)}
              data-active={tab === t.k}
              className={tab === t.k ? 'ao-tab ao-tab-active' : 'ao-tab'}
            >
              <t.Icon className="h-3.5 w-3.5" />
              {t.l}
            </button>
          ))}
        </div>
      </div>

      {/* Mobile: fixed bottom navigation */}
      <nav className="emp-bottom-nav md:hidden" aria-label="Navegación personal">
        {mobilePrimaryTabs.map(t => (
          <button
            key={t.k}
            type="button"
            onClick={() => selectTab(t.k as EmpleadoTab)}
            className={`emp-bottom-nav-item${tab === t.k ? ' active' : ''}`}
            aria-current={tab === t.k ? 'page' : undefined}
          >
            <t.Icon className="h-[22px] w-[22px]" />
            <span>{t.l}</span>
          </button>
        ))}

        <Dialog.Root open={moreOpen} onOpenChange={setMoreOpen}>
          <Dialog.Trigger asChild>
            <button
              type="button"
              className={`emp-bottom-nav-item${moreActive ? ' active' : ''}`}
              aria-label="Abrir más secciones"
              aria-current={moreActive ? 'page' : undefined}
            >
              <MoreHorizontal className="h-[22px] w-[22px]" />
              <span>Más</span>
            </button>
          </Dialog.Trigger>

          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out data-[state=open]:fade-in" />
            <Dialog.Content className="fixed inset-x-2 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-50 rounded-[var(--radius-xl)] border border-[var(--line-2)] bg-[var(--panel)] p-3 shadow-2xl outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom-4 data-[state=open]:slide-in-from-bottom-4">
              <div className="mb-2 flex items-center justify-between gap-3 px-1">
                <Dialog.Title className="text-sm font-semibold text-[var(--ink)]">
                  Más secciones
                </Dialog.Title>
                <Dialog.Close
                  className="grid h-9 w-9 place-items-center rounded-[var(--radius)] text-[var(--ink-dim)] hover:bg-white/5 hover:text-[var(--ink)]"
                  aria-label="Cerrar más secciones"
                >
                  <X className="h-4 w-4" />
                </Dialog.Close>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {mobileMoreTabs.map(t => (
                  <button
                    key={t.k}
                    type="button"
                    onClick={() => selectTab(t.k as EmpleadoTab)}
                    className={`flex min-h-12 items-center gap-2.5 rounded-[var(--radius)] border px-3 py-2.5 text-left text-sm transition-colors ${
                      tab === t.k
                        ? 'border-[var(--mint)] bg-[var(--mint-glow)] text-[var(--mint)]'
                        : 'border-[var(--line)] bg-white/[.02] text-[var(--ink-dim)] hover:border-[var(--line-2)] hover:text-[var(--ink)]'
                    }`}
                    aria-current={tab === t.k ? 'page' : undefined}
                  >
                    <t.Icon className="h-4 w-4 shrink-0" />
                    <span>{t.l}</span>
                  </button>
                ))}
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </nav>
    </>
  )
}
