import { lazy, Suspense, useMemo, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Award, BarChart3, CalendarClock, CalendarOff, ClipboardList, Clock4, Fingerprint, PackageX, ReceiptText, Scale, ShieldAlert, ShoppingBasket, Sparkles, Target, Weight } from 'lucide-react'
import { useAuth } from '@/shared/auth/useAuth'
import { useEmpleadoPropio } from './lib/useEmpleadoPropio'
import { INCENTIVOS_TRABAJADORES_VISIBLES, esTabIncentivos } from './lib/features'
import { useMermaActiva } from './lib/merma-queries'
import { useEmisionPropiaActiva } from '@/modules/pedidos-wa/lib/nave'

const TurnosPage = lazy(() => import('@/modules/turnos/TurnosPage').then(m => ({ default: m.TurnosPage })))
const CreditoView = lazy(() => import('./components/CreditoView').then(m => ({ default: m.CreditoView })))
const VacacionesView = lazy(() => import('./components/VacacionesView').then(m => ({ default: m.VacacionesView })))
const PuntosView = lazy(() => import('./components/PuntosView').then(m => ({ default: m.PuntosView })))
const DashboardView = lazy(() => import('./components/DashboardView').then(m => ({ default: m.DashboardView })))
const HorasExtrasView = lazy(() => import('./components/HorasExtrasView').then(m => ({ default: m.HorasExtrasView })))
const RuletaAdminView = lazy(() => import('./components/RuletaAdminView').then(m => ({ default: m.RuletaAdminView })))
const FichajesView = lazy(() => import('./components/FichajesView').then(m => ({ default: m.FichajesView })))
const EmpleadoPuntosView = lazy(() => import('./components/EmpleadoPuntosView').then(m => ({ default: m.EmpleadoPuntosView })))
const EmpleadoCreditoView = lazy(() => import('./components/EmpleadoCreditoView').then(m => ({ default: m.EmpleadoCreditoView })))
const EmpleadoColabView = lazy(() => import('./components/EmpleadoColabView').then(m => ({ default: m.EmpleadoColabView })))
const EmpleadoVacacionesView = lazy(() => import('./components/EmpleadoVacacionesView').then(m => ({ default: m.EmpleadoVacacionesView })))
const EmpleadoCierreView = lazy(() => import('./components/EmpleadoCierreView').then(m => ({ default: m.EmpleadoCierreView })))
const EmpleadoTurnosView = lazy(() => import('./components/EmpleadoTurnosView').then(m => ({ default: m.EmpleadoTurnosView })))
const EmpleadoHorasExtrasView = lazy(() => import('./components/EmpleadoHorasExtrasView').then(m => ({ default: m.EmpleadoHorasExtrasView })))
const AvisoInventario = lazy(() => import('@/modules/pedidos-wa/components/AvisoInventario').then(m => ({ default: m.AvisoInventario })))
const HojaRutaEquipo = lazy(() => import('@/modules/pedidos-wa/components/HojaRutaDia').then(m => ({ default: m.HojaRutaEquipo })))
const InicioEquipo = lazy(() => import('./components/InicioEquipo').then(m => ({ default: m.InicioEquipo })))
const RuletaPremiosSelfCard = lazy(() => import('./components/RuletaPremiosSelfCard').then(m => ({ default: m.RuletaPremiosSelfCard })))
const ObjetivosAdminView = lazy(() => import('./components/ObjetivosAdminView').then(m => ({ default: m.ObjetivosAdminView })))
const IncidenciasView = lazy(() => import('./components/IncidenciasView').then(m => ({ default: m.IncidenciasView })))
const DisciplinaView = lazy(() => import('./components/DisciplinaView').then(m => ({ default: m.DisciplinaView })))
const PedidosTardeView = lazy(() => import('./components/PedidosTardeView').then(m => ({ default: m.PedidosTardeView })))
const MermaView = lazy(() => import('./components/MermaView').then(m => ({ default: m.MermaView })))
const FaltasView = lazy(() => import('./components/FaltasView').then(m => ({ default: m.FaltasView })))
const NaveView = lazy(() => import('@/modules/pedidos-wa/components/NaveView').then(m => ({ default: m.NaveView })))

type Tab = 'dashboard' | 'puntos' | 'premios' | 'vacaciones' | 'credito' | 'horas_extras' | 'fichajes' | 'turnos' | 'ruleta' | 'productividad' | 'incidencias' | 'disciplina' | 'colab' | 'cierre' | 'pedidos_tarde' | 'merma' | 'faltas' | 'nave' | 'ruta'

const TABS: Array<{ k: Tab; l: string; Icon: typeof Award }> = [
  { k: 'dashboard',     l: 'Dashboard',          Icon: BarChart3 },
  { k: 'nave',          l: 'Pedidos',            Icon: Weight },
  { k: 'puntos',        l: 'Puntos',             Icon: Award },
  { k: 'vacaciones',    l: 'Vacaciones',         Icon: CalendarOff },
  { k: 'credito',       l: 'Crédito frutas',     Icon: ShoppingBasket },
  { k: 'horas_extras',  l: 'Horas extras',       Icon: Clock4 },
  { k: 'fichajes',      l: 'Fichajes',           Icon: Fingerprint },
  { k: 'turnos',        l: 'Turnos',             Icon: CalendarClock },
  { k: 'ruleta',        l: 'Ruleta',             Icon: Sparkles },
  { k: 'productividad', l: 'Plus productividad', Icon: Target },
  { k: 'incidencias',   l: 'Incidencias',        Icon: ClipboardList },
  { k: 'disciplina',    l: 'Disciplina',         Icon: ShieldAlert },
  { k: 'faltas',        l: 'Faltas',             Icon: PackageX },
]

const MERMA_ADMIN_TAB: { k: Tab; l: string; Icon: typeof Award } = { k: 'merma', l: 'Merma', Icon: Scale }

const PEDIDOS_TARDE_ADMIN_TAB: { k: Tab; l: string; Icon: typeof Award } = {
  k: 'pedidos_tarde',
  l: 'Pedidos Tarde',
  Icon: ReceiptText,
}

const TABS_EMPLEADO: Tab[] = ['dashboard', 'ruta', 'nave', 'turnos', 'cierre', 'incidencias', 'disciplina', 'puntos', 'premios', 'vacaciones', 'horas_extras', 'credito', 'colab', 'merma', 'faltas']
const NECESITA_FICHA = new Set<Tab>(['turnos', 'cierre', 'puntos', 'credito', 'vacaciones', 'horas_extras', 'colab'])
const TAB_KEYS = new Set<string>([...TABS.map(t => t.k), ...TABS_EMPLEADO])

const isTab = (v: string | null | undefined): v is Tab =>
  !!v && TAB_KEYS.has(v)

export function TrabajadoresOpPage() {
  const { profile } = useAuth()
  const role = profile?.role
  const isAdmin = role === 'admin_full' || role === 'admin_op'
  const tabsVisibles = useMemo(
    () => (isAdmin ? [...TABS, PEDIDOS_TARDE_ADMIN_TAB, MERMA_ADMIN_TAB] : TABS)
      .filter(({ k }) => INCENTIVOS_TRABAJADORES_VISIBLES || !esTabIncentivos(k)),
    [isAdmin],
  )
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab: Tab = isTab(searchParams.get('tab')) ? (searchParams.get('tab') as Tab) : 'dashboard'
  const [tab, setTabActual] = useState<Tab>(initialTab)
  // Un enlace interno (parada de la hoja de ruta) cambia de pestaña sin volver a montar la página.
  const enlace = searchParams.toString()
  const [visto, setVisto] = useState(enlace)
  if (enlace !== visto) {
    setVisto(enlace)
    if (isTab(searchParams.get('tab'))) setTabActual(searchParams.get('tab') as Tab)
  }
  const setTab = (t: Tab) => {
    setTabActual(t)
    if (enlace) setSearchParams((p) => { for (const k of ['tab', 'pedido', 'dia', 'hecho', 'inventario']) p.delete(k); return p }, { replace: true })
  }
  const previewEmpleado = role === 'admin_full' && searchParams.get('preview') === 'empleado'
  const activeTab = ((tab === 'pedidos_tarde' || tab === 'merma') && !isAdmin)
    || (!INCENTIVOS_TRABAJADORES_VISIBLES && esTabIncentivos(tab))
    ? 'dashboard'
    : tab

  /* ── Vista del equipo: el menú lo pone AppShell ── */
  if (role === 'empleado' || role === 'gestor_cobros' || previewEmpleado) {
    return <EmpleadoContent tab={tab} />
  }

  /* ── Vista admin/responsable: tab bar estándar ── */
  return (
    <div>
      <div className="border-b border-[var(--line)] bg-[var(--surface)] px-4 py-3 md:px-6">
        <div className="ao-tabbar max-w-full overflow-x-auto no-scrollbar">
          {tabsVisibles.map(t => (
            <button
              key={t.k}
              type="button"
              onClick={() => setTab(t.k)}
              data-active={activeTab === t.k}
              className={activeTab === t.k ? 'ao-tab ao-tab-active' : 'ao-tab'}
            >
              <t.Icon className="h-3.5 w-3.5" /> {t.l}
            </button>
          ))}
        </div>
      </div>

      <Suspense fallback={<TabFallback />}>
        {activeTab === 'dashboard'    && <DashboardView />}
        {activeTab === 'nave'         && <NaveView />}
        {activeTab === 'puntos'       && <PuntosView />}
        {activeTab === 'vacaciones'   && <VacacionesView />}
        {activeTab === 'credito'      && <CreditoView />}
        {activeTab === 'horas_extras' && <HorasExtrasView />}
        {activeTab === 'fichajes'     && <FichajesView />}
        {activeTab === 'turnos'       && <TurnosPage />}
        {activeTab === 'ruleta'       && <RuletaAdminView />}
        {activeTab === 'productividad' && <ObjetivosAdminView />}
        {activeTab === 'incidencias'  && <IncidenciasView autorEmpleadoId={null} />}
        {activeTab === 'disciplina'   && <DisciplinaView />}
        {activeTab === 'pedidos_tarde' && isAdmin && <PedidosTardeView modoSupervision />}
        {activeTab === 'merma' && isAdmin && <MermaView modoSupervision />}
        {activeTab === 'faltas'       && (isAdmin ? <FaltasView modoSupervision /> : <FaltasPropias />)}
      </Suspense>
    </div>
  )
}

function EmpleadoContent({ tab }: { tab: Tab }) {
  const { profile } = useAuth()
  const { data: empleado, isLoading } = useEmpleadoPropio()
  const { data: showMerma = false } = useMermaActiva()
  const { data: emisionPropia = false } = useEmisionPropiaActiva()
  // Desde el aviso se entra de nuevo en «Pedidos», con el cuadro del inventario abierto.
  const avisoInventario = useSearchParams()[0].get('inventario') ?? ''
  // Apagada, solo administración la ve en la vista previa: nunca dos sistemas a la vez.
  const showNave = emisionPropia || profile?.role === 'admin_full'
  const empTab = TABS_EMPLEADO.includes(tab)
    && (tab !== 'merma' || showMerma)
    && ((tab !== 'nave' && tab !== 'ruta') || showNave)
    && (INCENTIVOS_TRABAJADORES_VISIBLES || !esTabIncentivos(tab))
    ? tab
    : 'dashboard'

  // El Inicio del equipo está en «/»; aquí solo se ve en la vista previa.
  if (empTab === 'dashboard' && profile?.role !== 'admin_full') return <Navigate to="/" replace />
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[var(--color-ink-3)]">
        Cargando…
      </div>
    )
  }

  return (
    <div>
      <Suspense fallback={<TabFallback />}>
        {showNave && empleado && empTab !== 'dashboard' && <AvisoInventario />}
        {(empTab === 'dashboard' || (!empleado && NECESITA_FICHA.has(empTab))) && <div className="ao-page max-w-3xl py-4"><InicioEquipo /></div>}
        {empTab === 'ruta'         && <div className="ao-page max-w-3xl py-4"><HojaRutaEquipo /></div>}
        {empTab === 'nave'         && <NaveView key={avisoInventario} />}
        {empTab === 'turnos'       && empleado && <EmpleadoTurnosView empleado={empleado} />}
        {empTab === 'cierre'       && empleado && <EmpleadoCierreView empleado={empleado} />}
        {empTab === 'incidencias'  && <IncidenciasView autorEmpleadoId={empleado?.id ?? null} />}
        {empTab === 'disciplina'   && <DisciplinaView modoEmpleado />}
        {empTab === 'puntos'       && empleado && <EmpleadoPuntosView empleado={empleado} />}
        {empTab === 'premios'      && <EmpleadoPremiosView />}
        {empTab === 'credito'      && empleado && <EmpleadoCreditoView empleado={empleado} />}
        {empTab === 'vacaciones'   && empleado && <EmpleadoVacacionesView empleado={empleado} />}
        {empTab === 'horas_extras' && empleado && <EmpleadoHorasExtrasView empleado={empleado} />}
        {empTab === 'colab'        && empleado && <EmpleadoColabView empleado={empleado} />}
        {empTab === 'merma'        && showMerma && <MermaView empleado={empleado} />}
        {empTab === 'faltas'       && <FaltasView empleado={empleado} />}
      </Suspense>
    </div>
  )
}

/** Roles con barra estándar que no son administración (p. ej. responsable): apuntan las suyas. */
function FaltasPropias() {
  const { data: empleado } = useEmpleadoPropio()
  return <FaltasView empleado={empleado} />
}

function EmpleadoPremiosView() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-5 pb-28 md:px-6 md:py-8">
      <RuletaPremiosSelfCard />
    </div>
  )
}

function TabFallback() {
  return (
    <div className="mx-auto my-8 max-w-3xl rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center text-sm text-[var(--color-ink-3)]">
      Cargando...
    </div>
  )
}
