import { lazy, Suspense, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageTopbar } from '@/shared/components/PageTopbar'
import { ClipboardList, Coins, FileText, MessageSquareText, MoreHorizontal, Package, Repeat, ShoppingCart, Truck, Users, Weight, Zap, type LucideIcon } from 'lucide-react'
import { addDays, format } from 'date-fns'
import { es } from 'date-fns/locale'
import { cn, getBusinessDate } from '@/shared/lib/utils'
import { useEmisionPropiaActiva } from './lib/nave'

const WhatsappAuto = lazy(() => import('./components/WhatsappAuto').then(m => ({ default: m.WhatsappAuto })))
const CapturaRapida = lazy(() => import('./components/CapturaRapida').then(m => ({ default: m.CapturaRapida })))
const Compra = lazy(() => import('./components/Compra').then(m => ({ default: m.Compra })))
const Compras = lazy(() => import('./components/Compras').then(m => ({ default: m.Compras })))
const MapeoCostes = lazy(() => import('./components/MapeoCostes').then(m => ({ default: m.MapeoCostes })))
const HojaRuta = lazy(() => import('./components/HojaRuta').then(m => ({ default: m.HojaRuta })))
const HojaRutaDia = lazy(() => import('./components/HojaRutaDia').then(m => ({ default: m.HojaRutaDia })))
const ListaClientes = lazy(() => import('./components/ListaClientes').then(m => ({ default: m.ListaClientes })))
const ListaPedidosHoy = lazy(() => import('./components/ListaPedidosHoy').then(m => ({ default: m.ListaPedidosHoy })))
const Productos = lazy(() => import('./components/Productos').then(m => ({ default: m.Productos })))
const Recurrentes = lazy(() => import('./components/Recurrentes').then(m => ({ default: m.Recurrentes })))

const NaveView = lazy(() => import('./components/NaveView').then(m => ({ default: m.NaveView })))

type Tab = 'pesar' | 'wa-auto' | 'captura' | 'hoy' | 'compra' | 'compras-prov' | 'mapeo-costes' | 'ruta' | 'clientes' | 'productos' | 'recurrentes'

type Entrada = [Tab, string, LucideIcon]
/** Lo de cada día, en el orden en que se hace. */
const DIARIO: Entrada[] = [
  ['wa-auto', 'WhatsApp', MessageSquareText],
  ['captura', 'Escribir', Zap],
  ['hoy', 'Del día', ClipboardList],
  ['ruta', 'Ruta', Truck],
  ['compra', 'Compra', ShoppingCart],
]
const PESAR: Entrada = ['pesar', 'Pesar', Weight]
const MAS: Entrada[] = [
  ['compras-prov', 'Facturas de compra', FileText],
  ['recurrentes', 'Pedidos fijos', Repeat],
  ['clientes', 'Clientes', Users],
  ['productos', 'Productos', Package],
  ['mapeo-costes', 'Costes por producto', Coins],
]
const BOTON = 'flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius)] border px-1 text-[13px] font-medium md:min-h-9 md:px-3.5'
const ACTIVO = 'border-[var(--mint)] bg-[var(--mint-glow)] text-[var(--mint)]'
const INACTIVO = 'border-[var(--line)] text-[var(--ink-dim)] hover:border-[var(--line-2)] hover:text-[var(--ink)]'

export function PedidosWaPage() {
  // `?tab=compras-prov` llega desde la barra de la cola y la notificación.
  const [params] = useSearchParams()
  // Con la emisión propia, la hoja de ruta se hace sola y es la misma que ven los repartidores.
  const propia = useEmisionPropiaActiva().data === true
  const [tab, setTab] = useState<Tab>(params.get('tab') === 'compras-prov' ? 'compras-prov' : 'wa-auto')
  const [mas, setMas] = useState(false)
  const diario = propia ? [...DIARIO, PESAR] : DIARIO
  const enMas = MAS.some(([k]) => k === tab)
  const elegir = (k: Tab) => { setTab(k); setMas(false) }

  return (
    <div className="flex h-full flex-col overflow-x-hidden">
      <PageTopbar
        breadcrumb="OPERACIONES · PEDIDOS"
        title="Pedidos"
        subtitle={`Lo que metas ahora se reparte el ${format(addDays(getBusinessDate(), 1), "EEEE d 'de' MMMM", { locale: es })}`}
      />

      <nav className="border-b border-[var(--line)] px-4 py-3 sm:px-9" aria-label="Pedidos">
        <div className="grid grid-cols-4 gap-1.5 md:flex md:flex-wrap" role="tablist">
          {diario.map(([k, l, Icon]) => <TabBtn key={k} active={tab === k} onClick={() => elegir(k)}><Icon className="hidden h-4 w-4 shrink-0 md:block" /> {l}</TabBtn>)}
          <button type="button" aria-expanded={mas || enMas} onClick={() => setMas((v) => !v)} className={cn(BOTON, propia ? 'col-span-2' : 'col-span-3', enMas ? ACTIVO : INACTIVO)}>
            <MoreHorizontal className="h-4 w-4 shrink-0" /> {enMas ? MAS.find(([k]) => k === tab)![1] : 'Más'}
          </button>
        </div>
        {mas && (
          <div className="mt-1.5 grid grid-cols-2 gap-1.5 md:flex md:flex-wrap" role="tablist" aria-label="Más">
            {MAS.map(([k, l, Icon]) => <TabBtn key={k} active={tab === k} onClick={() => elegir(k)}><Icon className="h-4 w-4 shrink-0" /> {l}</TabBtn>)}
          </div>
        )}
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="ao-page max-w-none">
        <Suspense fallback={<TabFallback />}>
          {tab === 'wa-auto'      && <WhatsappAuto />}
          {tab === 'captura'      && <CapturaRapida />}
          {tab === 'hoy'          && <ListaPedidosHoy />}
          {tab === 'compra'       && <Compra />}
          {tab === 'compras-prov' && <Compras />}
          {tab === 'mapeo-costes' && <MapeoCostes />}
          {tab === 'ruta'         && (propia ? <HojaRutaDia /> : <HojaRuta />)}
          {tab === 'pesar'        && <NaveView />}
          {tab === 'clientes'     && <ListaClientes />}
          {tab === 'productos'    && <Productos />}
          {tab === 'recurrentes'  && <Recurrentes />}
        </Suspense>
        </div>
      </div>
    </div>
  )
}

function TabFallback() {
  return (
    <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center text-sm text-[var(--color-ink-3)]">
      Cargando…
    </div>
  )
}

function TabBtn({ active, onClick, children }: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(BOTON, active ? ACTIVO : INACTIVO)}
    >
      {children}
    </button>
  )
}
