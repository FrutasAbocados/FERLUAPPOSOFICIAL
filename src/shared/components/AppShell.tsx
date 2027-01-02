import { useCallback, useState, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useEmisionPropiaActiva } from '@/modules/pedidos-wa/lib/nave'
import { CampanaAvisos } from '@/modules/dashboard/components/CampanaAvisos'
import { useNotificacionesEnVivo } from '@/modules/dashboard/lib/notificaciones'
import { useAbrirDesdeAviso } from '@/shared/lib/abrir-aviso'
import { ColaComprasBarra } from '@/modules/pedidos-wa/components/ColaComprasBarra'
import { AvisoLegalGate } from '@/modules/trabajadores/components/AvisoLegalGate'
import { ColaEnvio } from '@/modules/trabajadores/components/ColaEnvio'
import { EmpleadoNav } from '@/modules/trabajadores/components/EmpleadoNav'
import { BotonEnsayo } from '@/shared/components/BotonEnsayo'
import {
  BarChart3,
  CalendarDays,
  Banknote,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Contact,
  FileText,
  FileSpreadsheet,
  FolderLock,
  HandCoins,
  Home,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Receipt,
  ReceiptText,
  ScrollText,
  Tags,
  Users,
  UsersRound,
  Vault,
  Wallet,
  X,
} from 'lucide-react'
import { useAuth } from '@/shared/auth/useAuth'
import { canAccess, type ModuleKey } from '@/shared/types'
import { Button } from '@/shared/components/ui/button'
import { cn } from '@/shared/lib/utils'

type ModuleNav = {
  key: ModuleKey
  label: string
  to: string
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>
}

const MODULES: ModuleNav[] = [
  { key: 'manager',    label: 'Manager',  to: '/manager',    icon: BarChart3 },
  { key: 'pedidos_wa', label: 'Pedidos',  to: '/pedidos-wa', icon: MessageSquare },
  { key: 'cash',       label: 'Caja',     to: '/cash',       icon: Banknote },
  { key: 'clientes',   label: 'Clientes', to: '/clientes',   icon: Contact },
  { key: 'facturacion', label: 'Facturación', to: '/facturacion', icon: ReceiptText },
  { key: 'cobros',     label: 'Cobros',     to: '/cobros',     icon: HandCoins },
  { key: 'tesoreria',  label: 'Tesorería',  to: '/tesoreria',  icon: Vault },
  { key: 'gastos',     label: 'Gastos',     to: '/gastos',     icon: Receipt },
  { key: 'listado_precios', label: 'Listado Precios', to: '/listado-precios', icon: Tags },
  { key: 'gestoria',        label: 'Gestoría',        to: '/gestoria',        icon: FileSpreadsheet },
  { key: 'documentacion',   label: 'Documentación',   to: '/documentacion',   icon: FolderLock },
]

const DIARIAS: ModuleKey[] = ['pedidos_wa', 'facturacion', 'cobros']

const EQUIPO: ModuleNav[] = [
  { key: 'trabajadores',      label: 'Trabajadores', to: '/trabajadores',      icon: CheckSquare },
  { key: 'bbdd_trabajadores', label: 'BBDD',         to: '/bbdd-trabajadores', icon: Users },
  { key: 'nominas',           label: 'Nóminas',      to: '/nominas',           icon: FileText },
  { key: 'condiciones',       label: 'Condiciones',  to: '/condiciones',       icon: ScrollText },
]

const SOCIOS: ModuleNav[] = [
  { key: 'sueldos', label: 'Sueldos', to: '/sueldos', icon: Wallet },
  { key: 'socios_vacaciones', label: 'Vacaciones', to: '/socios-vacaciones', icon: CalendarDays },
]

const PRELOADERS: Record<string, () => void> = {
  '/socios-vacaciones': () => { void import('@/modules/sueldos/VacacionesSociosPage') },
  '/':                 () => { void import('@/pages/HomePage') },
  '/manager':          () => { void import('@/modules/manager/ManagerPage') },
  '/pedidos-wa':       () => { void import('@/modules/pedidos-wa/PedidosWaPage') },
  '/cash':             () => { void import('@/modules/cash/CashPage') },
  '/clientes':         () => { void import('@/modules/clientes/ClientesPage') },
  '/facturacion':      () => { void import('@/modules/facturacion/FacturacionPage') },
  '/cobros':           () => { void import('@/modules/cobros/CobrosPage') },
  '/tesoreria':        () => { void import('@/modules/tesoreria/TesoreriaPage') },
  '/gastos':           () => { void import('@/modules/gastos/GastosPage') },
  '/listado-precios':  () => { void import('@/modules/listado-precios/ListadoPreciosPage') },
  '/gestoria':         () => { void import('@/modules/gestoria/GestoriaPage') },
  '/documentacion':    () => { void import('@/modules/documentacion/DocumentacionPage') },
  '/trabajadores':     () => { void import('@/modules/trabajadores/TrabajadoresOpPage') },
  '/bbdd-trabajadores':() => { void import('@/modules/trabajadores/TrabajadoresPage') },
  '/nominas':          () => { void import('@/modules/nominas/NominasPage') },
  '/condiciones':      () => { void import('@/modules/condiciones/CondicionesPage') },
  '/sueldos':          () => { void import('@/modules/sueldos/SueldosPage') },
}

const BARRA = 'ao-barra-oculta'
function leerBarra(): boolean | null {
  try { const v = localStorage.getItem(BARRA); return v === null ? null : v === '1' } catch { return null }
}

function getInitials(name: string) {
  return name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()
}

function SidebarAvatar({ name }: { name: string }) {
  return (
    <div
      style={{
        width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
        background: 'linear-gradient(140deg, oklch(70% .14 158), oklch(40% .10 158))',
        display: 'grid', placeItems: 'center',
        fontFamily: 'var(--font-mono)',
        fontWeight: 600, fontSize: 11, color: '#0a1310',
      }}
    >
      {getInitials(name)}
    </div>
  )
}

function MobileDrawer({
  open,
  onOpenChange,
  title,
  Icon,
  items,
  preload,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>
  items: ModuleNav[]
  preload: (to: string) => void
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-sm md:hidden data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out data-[state=open]:fade-in" />
        <Dialog.Content className="fixed bottom-0 right-0 top-0 z-50 w-72 max-w-[85%] border-l border-[var(--line)] bg-[var(--panel)] pt-[env(safe-area-inset-top)] outline-none md:hidden data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right">
          <div className="flex h-14 items-center justify-between border-b border-[var(--line)] px-4">
            <Dialog.Title className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
              <Icon className="h-4 w-4 text-[var(--mint)]" strokeWidth={1.6} />
              {title}
            </Dialog.Title>
            <Dialog.Close
              className="rounded-[var(--radius-sm)] p-2 text-[var(--ink-dim)] transition-colors hover:bg-white/[.04] hover:text-[var(--ink)]"
              aria-label={`Cerrar menú ${title.toLowerCase()}`}
            >
              <X className="h-4 w-4" strokeWidth={1.6} />
            </Dialog.Close>
          </div>
          <nav className="space-y-0.5 p-3" aria-label={`Secciones de ${title.toLowerCase()}`}>
            {items.map((item) => (
              <NavLink
                key={item.key}
                to={item.to}
                onTouchStart={() => preload(item.to)}
                onClick={() => onOpenChange(false)}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-11 items-center justify-between gap-3 rounded-[var(--radius)] px-3 py-3 text-sm transition-colors',
                    isActive
                      ? 'bg-[var(--mint-glow)] text-[var(--mint)] font-medium'
                      : 'text-[var(--ink-dim)] hover:bg-white/[.03] hover:text-[var(--ink)]',
                  )
                }
              >
                <span className="flex items-center gap-3">
                  <item.icon className="h-4 w-4" strokeWidth={1.6} />
                  {item.label}
                </span>
                <ChevronRight className="h-4 w-4 text-[var(--ink-mute)]" strokeWidth={1.6} />
              </NavLink>
            ))}
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Hasta saber con qué se factura no se abre nada: un fallo de red no puede sacar las pantallas de antes. */
function ConConexion({ children }: { children: ReactNode }) {
  const propia = useEmisionPropiaActiva()
  if (propia.data !== undefined) return children
  const fallo = propia.isError || propia.isPaused
  return (
    <div role="status" className="flex flex-col items-center gap-3 px-4 py-16 text-center text-sm text-[var(--ink-dim)]">
      {fallo ? 'No hay conexión. Comprueba el wifi o los datos.' : 'Cargando…'}
      {fallo && <Button type="button" onClick={() => void propia.refetch()}>Reintentar</Button>}
    </div>
  )
}

export function AppShell() {
  const { profile, signOut } = useAuth()
  const location = useLocation()
  const role = profile?.role
  const isGestorGedofu = role === 'gestor_gedofu'
  const isAdmin = role === 'admin_full' || role === 'admin_op'
  const qc = useQueryClient()
  useNotificacionesEnVivo()
  useAbrirDesdeAviso()
  const preload = useCallback((to: string) => {
    PRELOADERS[to]?.()
    if (to === '/manager' && role && canAccess('manager', role)) {
      void import('@/modules/manager/lib/queries').then((m) => m.prefetchManagerResumen(qc))
    }
  }, [qc, role])
  // El equipo tiene un solo menú (EmpleadoNav); administración lo ve en la vista previa.
  const esEquipo = role === 'empleado' || role === 'gestor_cobros'
    || (role === 'admin_full' && location.pathname === '/trabajadores' && new URLSearchParams(location.search).get('preview') === 'empleado')
  const conBarra = role !== 'empleado'
  // Con la emisión propia, «Pedidos» del equipo es donde se pesa y se confirma, no la entrada de WhatsApp.
  const pedidosEquipo = useEmisionPropiaActiva().data === true && (role === 'empleado' || role === 'gestor_cobros')
  const visible = MODULES.filter((m) => role && canAccess(m.key, role))
    .map((m) => (pedidosEquipo && m.key === 'pedidos_wa' ? { ...m, to: '/trabajadores?tab=nave' } : m))
  // En el móvil, abajo solo lo de cada día; el resto, en «Más».
  const fijos = visible.filter((m) => DIARIAS.includes(m.key))
  const principales = visible.length <= 4 || fijos.length === 0 ? visible.slice(0, 4) : fijos
  const resto = visible.filter((m) => !principales.includes(m))
  const [masEn, setMasEn] = useState<string | null>(null)
  const equipo  = EQUIPO.filter((m) => role && canAccess(m.key, role) && (!isAdmin || m.key !== 'condiciones'))
  const socios  = SOCIOS.filter((m) => role && canAccess(m.key, role))
  const [menuOpen, setMenuOpen] = useState({ path: location.pathname, equipo: false, socios: false })
  const equipoOpen = menuOpen.path === location.pathname && menuOpen.equipo
  const sociosOpen = menuOpen.path === location.pathname && menuOpen.socios
  const setEquipoOpen = useCallback((open: boolean) => {
    setMenuOpen((prev) => ({
      path: location.pathname,
      equipo: open,
      socios: open ? false : (prev.path === location.pathname && prev.socios),
    }))
  }, [location.pathname])
  const setSociosOpen = useCallback((open: boolean) => {
    setMenuOpen((prev) => ({
      path: location.pathname,
      equipo: open ? false : (prev.path === location.pathname && prev.equipo),
      socios: open,
    }))
  }, [location.pathname])

  const [elegida, setElegida] = useState(leerBarra)
  const oculta = elegida ?? false
  const [toqueX, setToqueX] = useState(0)
  const ocultar = (v: boolean) => {
    setElegida(v)
    try { localStorage.setItem(BARRA, v ? '1' : '0') } catch { /* solo dura esta visita */ }
  }

  const isEquipoActive = equipo.some(m => location.pathname.startsWith(m.to))
  const isSociosActive = socios.some(m => location.pathname.startsWith(m.to))

  return (
    <div className="flex h-full overflow-x-hidden">

      {/* ── Sidebar desktop ── */}
      {conBarra && <aside
        className="app-shell-sidebar hidden w-[236px] shrink-0 flex-col transition-[margin] duration-200 motion-reduce:transition-none md:flex"
        inert={oculta}
        onTouchStart={(e) => setToqueX(e.touches[0].clientX)}
        onTouchEnd={(e) => { if (toqueX - e.changedTouches[0].clientX > 50) ocultar(true) }}
        style={{
          marginLeft: oculta ? -236 : 0,
          background: 'linear-gradient(180deg, rgba(14,21,18,.96), rgba(10,17,14,.92))',
          backdropFilter: 'blur(14px)',
          WebkitBackdropFilter: 'blur(14px)',
          borderRight: '1px solid var(--line)',
          padding: '18px 14px',
        }}
      >
        {/* Brand block */}
        <Link
          to={isGestorGedofu ? '/gestoria' : '/'}
          className="flex items-center gap-3 mb-5 px-1 group"
          style={{ textDecoration: 'none' }}
        >
          <div
            className="serif"
            style={{
              width: 34, height: 34, borderRadius: 10, flexShrink: 0,
              background: 'linear-gradient(140deg, var(--mint), var(--mint-deep))',
              display: 'grid', placeItems: 'center',
              fontSize: 24, fontWeight: 500, color: '#0a1310',
              boxShadow: '0 0 24px var(--mint-glow), inset 0 0 0 1px rgba(255,255,255,.22)',
            }}
          >
            a
          </div>
          <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', lineHeight: 1.2, letterSpacing: '-0.01em' }}>
              Abocados <span style={{ color: 'var(--ink-dim)' }}>OS</span>
            </div>
            <div className="micro-caps" style={{ color: 'var(--ink-mute)', marginTop: 2 }}>
              Centro de control
            </div>
          </div>
        </Link>

        {/* Primary nav */}
        <nav className="flex-1 overflow-y-auto" style={{ marginRight: -4, paddingRight: 4 }}>
          {!isGestorGedofu && (
            <NavLink
              to="/"
              end
              onMouseEnter={() => preload('/')}
              className={({ isActive }) => cn('sidebar-nav-item', isActive && 'sidebar-nav-active')}
            >
              <Home className="h-4 w-4 shrink-0" strokeWidth={1.6} />
              Dashboard
            </NavLink>
          )}
          {!isGestorGedofu && <CampanaAvisos enMenu />}

          {visible.map((m) => (
            <NavLink
              key={m.key}
              to={m.to}
              onMouseEnter={() => preload(m.to)}
              onFocus={() => preload(m.to)}
              onTouchStart={() => preload(m.to)}
              className={({ isActive }) => cn('sidebar-nav-item', isActive && 'sidebar-nav-active')}
            >
              <m.icon className="h-4 w-4 shrink-0" strokeWidth={1.6} />
              {m.label}
            </NavLink>
          ))}

          {equipo.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div className="label-caps" style={{ padding: '0 12px', marginBottom: 6 }}>
                Equipo
              </div>
              {equipo.map((m) => (
                <NavLink
                  key={m.key}
                  to={m.to}
                  onMouseEnter={() => preload(m.to)}
                  className={({ isActive }) => cn('sidebar-nav-item', isActive && 'sidebar-nav-active')}
                >
                  <m.icon className="h-4 w-4 shrink-0" strokeWidth={1.6} />
                  {m.label}
                </NavLink>
              ))}
            </div>
          )}

          {socios.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div className="label-caps" style={{ padding: '0 12px', marginBottom: 6 }}>
                Socios
              </div>
              {socios.map((m) => (
                <NavLink
                  key={m.key}
                  to={m.to}
                  onMouseEnter={() => preload(m.to)}
                  className={({ isActive }) => cn('sidebar-nav-item', isActive && 'sidebar-nav-active')}
                >
                  <m.icon className="h-4 w-4 shrink-0" strokeWidth={1.6} />
                  {m.label}
                </NavLink>
              ))}
            </div>
          )}
        </nav>

        {/* User card footer */}
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, marginTop: 12 }}>
          <div className="ao-panel flex items-center gap-2.5 px-2.5 py-2.5">
            <SidebarAvatar name={profile?.display_name ?? 'U'} />
            <div className="flex-1 min-w-0">
              <div
                className="truncate"
                style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}
              >
                {profile?.display_name ?? '—'}
              </div>
              <div className="micro-caps truncate" style={{ color: 'var(--mint)', marginTop: 1 }}>
                {isAdmin ? 'Administración' : isGestorGedofu ? 'Gestoría' : 'Equipo'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-[var(--radius-sm)] p-1.5 transition-colors hover:bg-[rgba(255,255,255,0.04)]"
              style={{ color: 'var(--ink-mute)' }}
              aria-label="Cerrar sesión"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </aside>}
      {conBarra && <button
        type="button"
        onClick={() => ocultar(!oculta)}
        aria-label={oculta ? 'Mostrar el menú' : 'Esconder el menú'}
        className="fixed top-1/2 z-30 hidden h-16 w-5 -translate-y-1/2 items-center justify-center rounded-r-md border border-l-0 border-[var(--line)] bg-[var(--panel)] text-[var(--ink-dim)] transition-[left] duration-200 motion-reduce:transition-none md:flex"
        style={{ left: oculta ? 0 : 236 }}
      >
        {oculta ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
      </button>}

      {/* ── Main area ── */}
      <main className="app-shell-main flex min-w-0 flex-1 flex-col">

        {/* Header móvil */}
        <div className="bg-[var(--color-panel)] pt-[env(safe-area-inset-top)] md:hidden">
          <header className="flex h-14 items-center justify-between gap-2 border-b border-[var(--line)] px-4">
            <Link
              to={isGestorGedofu ? '/gestoria' : '/'}
              className="text-base font-bold"
              style={{ color: 'var(--ink)', textDecoration: 'none' }}
            >
              Abocados
            </Link>
            {esEquipo ? <div className="flex min-w-0 items-center gap-1"><span className="truncate text-sm text-[var(--ink-dim)]">{profile?.display_name}</span><CampanaAvisos /></div> : <div className="flex items-center gap-1">
              {equipo.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEquipoOpen(true)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-[var(--radius)] px-2.5 py-1.5 text-xs font-semibold transition-colors',
                    isEquipoActive
                      ? 'bg-[var(--mint-glow)] text-[var(--mint)]'
                      : 'text-[var(--ink-dim)] hover:bg-[rgba(255,255,255,.04)]',
                  )}
                  aria-label="Abrir menú equipo"
                >
                  <UsersRound className="h-4 w-4" strokeWidth={1.6} />
                  Equipo
                </button>
              )}
              {socios.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSociosOpen(true)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-[var(--radius)] px-2.5 py-1.5 text-xs font-semibold transition-colors',
                    isSociosActive
                      ? 'bg-[var(--mint-glow)] text-[var(--mint)]'
                      : 'text-[var(--ink-dim)] hover:bg-[rgba(255,255,255,.04)]',
                  )}
                  aria-label="Abrir menú socios"
                >
                  <Wallet className="h-4 w-4" strokeWidth={1.6} />
                  Socios
                </button>
              )}
              {!isGestorGedofu && <CampanaAvisos />}
              <button
                type="button"
                onClick={() => void signOut()}
                className="rounded-[var(--radius)] p-2"
                style={{ color: 'var(--ink-dim)' }}
                aria-label="Cerrar sesión"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.6} />
              </button>
            </div>}
          </header>
        </div>

        {profile && <ColaEnvio usuario={profile.id} equipo={esEquipo} />}
        {isAdmin ? <ColaComprasBarra /> : <AvisoLegalGate />}
        <BotonEnsayo userId={profile?.id} />
        {esEquipo && <EmpleadoNav />}

        <div className="relative w-full max-w-full flex-1 overflow-y-auto overflow-x-hidden pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
          <ConConexion><Outlet key={location.pathname} /></ConConexion>
        </div>

        {/* Bottom nav móvil */}
        {!esEquipo && visible.length > 0 && (
          <nav
            className="fixed bottom-0 left-0 right-0 z-30 flex border-t pb-[env(safe-area-inset-bottom)] md:hidden"
            style={{
              borderColor: 'var(--line)',
              background: 'var(--panel)',
            }}
          >
            {!isGestorGedofu && (
              <NavLink
                to="/"
                end
                onTouchStart={() => preload('/')}
                className={({ isActive }) =>
                  cn(
                    'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] transition-colors',
                    isActive ? 'text-[var(--color-mint)]' : 'text-[var(--ink-dim)]',
                  )
                }
              >
                <Home className="h-5 w-5 shrink-0" strokeWidth={1.6} />
                <span className="w-full truncate text-center">Inicio</span>
              </NavLink>
            )}
            {principales.map((m) => (
              <NavLink
                key={m.key}
                to={m.to}
                onTouchStart={() => preload(m.to)}
                onFocus={() => preload(m.to)}
                className={({ isActive }) =>
                  cn(
                    'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] transition-colors',
                    isActive ? 'text-[var(--color-mint)]' : 'text-[var(--ink-dim)]',
                  )
                }
              >
                <m.icon className="h-5 w-5 shrink-0" strokeWidth={1.6} />
                <span className="w-full truncate text-center">{m.label}</span>
              </NavLink>
            ))}
            {resto.length > 0 && (
              <button
                type="button"
                onClick={() => setMasEn(location.pathname)}
                className={cn(
                  'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px]',
                  resto.some((m) => location.pathname.startsWith(m.to)) ? 'text-[var(--color-mint)]' : 'text-[var(--ink-dim)]',
                )}
              >
                <MoreHorizontal className="h-5 w-5 shrink-0" strokeWidth={1.6} />
                <span>Más</span>
              </button>
            )}
          </nav>
        )}

        <MobileDrawer
          open={masEn === location.pathname}
          onOpenChange={(open) => setMasEn(open ? location.pathname : null)}
          title="Más"
          Icon={MoreHorizontal}
          items={resto}
          preload={preload}
        />

        <MobileDrawer
          open={equipoOpen}
          onOpenChange={setEquipoOpen}
          title="Equipo"
          Icon={UsersRound}
          items={equipo}
          preload={preload}
        />

        <MobileDrawer
          open={sociosOpen}
          onOpenChange={setSociosOpen}
          title="Socios"
          Icon={Wallet}
          items={socios}
          preload={preload}
        />
      </main>
    </div>
  )
}
