import { useQuery } from '@tanstack/react-query'
import { format, startOfMonth } from 'date-fns'
import { ChevronRight, ClipboardCheck, ClipboardList, PackageX, Plus, Scale, ShoppingBasket, Truck, Weight, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AvisoInventario } from '@/modules/pedidos-wa/components/AvisoInventario'
import { useResumenRuta } from '@/modules/pedidos-wa/lib/rutas'
import { useEmisionPropiaActiva } from '@/modules/pedidos-wa/lib/nave'
import { useAuth } from '@/shared/auth/useAuth'
import { euros } from '@/shared/lib/format'
import { supabase } from '@/shared/lib/supabase'
import { useMermaActiva } from '../lib/merma-queries'
import { useEmpleadoPropio } from '../lib/useEmpleadoPropio'
import { FichajeIncidenciasAviso } from './FichajeIncidenciasAviso'
import { FicharButton } from './FicharButton'
import { TurnoHoyBanner } from './TurnoHoyBanner'

/** Inicio del equipo (Luis, 31-12): hoja de ruta, pedidos, fichar y cierre, cada uno de un botón. Lo demás, pequeño y debajo. */
export function InicioEquipo() {
  const { profile } = useAuth()
  const { data: empleado, isPending } = useEmpleadoPropio()
  const { data: merma = false } = useMermaActiva()
  const { data: emisionPropia = false } = useEmisionPropiaActiva()
  const previa = profile?.role === 'admin_full'
  const ir = (k: string) => `/trabajadores?tab=${k}${previa ? '&preview=empleado' : ''}`
  if (isPending) return <div className="ao-card h-40 animate-pulse" />
  if (!empleado) return <p className="ao-panel px-4 py-5 text-sm text-[var(--ink-dim)]">Tu cuenta no está vinculada a un trabajador. Avisa a Luis o a Álvaro.</p>
  const pequenos: [string, LucideIcon, string][] = [
    ['Incidencia', ClipboardList, 'incidencias'], ['Falta', PackageX, 'faltas'], ...(merma ? [['Merma', Scale, 'merma'] as [string, LucideIcon, string]] : []),
  ]
  return (
    <div className="space-y-3">
      <AvisoInventario />
      <FichajeIncidenciasAviso />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {emisionPropia || previa ? <RutaYPedidos ir={ir} /> : <Boton to="/pedidos-wa" Icon={Weight} titulo="Pedidos" detalle="Ver los pedidos" />}
        <FicharButton empleadoId={empleado.id} />
        <Boton to={ir('cierre')} Icon={ClipboardCheck} titulo="Mi cierre" detalle="Al acabar el reparto" />
      </div>
      {(emisionPropia || previa) && (
        <Link to={`${ir('nave')}&nueva=1`} className="flex min-h-12 items-center justify-center gap-2 rounded-[var(--radius)] border border-[var(--mint)] px-4 text-sm font-bold text-[var(--mint)]">
          <Plus className="h-5 w-5" aria-hidden /> Nueva factura o albarán
        </Link>
      )}
      <TurnoHoyBanner empleadoId={empleado.id} />
      <div className="flex gap-2">
        {pequenos.map(([l, Icon, k]) => (
          <Link key={k} to={ir(k)} className="ao-panel flex min-h-12 flex-1 items-center justify-center gap-2 px-2 text-sm text-[var(--ink)]">
            <Icon className="h-[18px] w-[18px] shrink-0 text-[var(--ink-dim)]" aria-hidden /> {l}
          </Link>
        ))}
      </div>
      {(empleado.pack === 1 || empleado.pack === 3) && <Credito empleadoId={empleado.id} to={ir('credito')} />}
    </div>
  )
}

function Boton({ to, Icon, titulo, detalle, fuerte }: { to: string; Icon: LucideIcon; titulo: string; detalle: string; fuerte?: boolean }) {
  return (
    <Link to={to} className={`emp-boton ${fuerte ? 'emp-boton-fuerte' : ''}`}>
      <Icon aria-hidden />
      <strong>{titulo}</strong>
      <span>{detalle}</span>
    </Link>
  )
}

function RutaYPedidos({ ir }: { ir: (k: string) => string }) {
  const { cargando, error, cuando, paradas, primera, faltan } = useResumenRuta()
  const sin = cargando ? 'Cargando' : error ? 'Sin conexión, toca para ver' : null
  return (
    <>
      <Boton fuerte to={ir('ruta')} Icon={Truck} titulo="Hoja de ruta" detalle={sin ?? (paradas ? `${cuando}: ${paradas} ${paradas === 1 ? 'parada' : 'paradas'}, desde ${primera}` : `${cuando}: sin paradas aún`)} />
      <Boton fuerte to={ir('nave')} Icon={Weight} titulo="Pedidos" detalle={sin ?? (!paradas ? 'Ver los pedidos' : faltan ? `${faltan} por preparar` : 'Todo preparado')} />
    </>
  )
}

function Credito({ empleadoId, to }: { empleadoId: string; to: string }) {
  const mes = format(startOfMonth(new Date()), 'yyyy-MM-dd')
  const { data } = useQuery({
    queryKey: ['dash-trab-self-credito', empleadoId, mes] as const,
    queryFn: async (): Promise<{ limite_base: number; disponible: number } | null> => {
      const { data: filas, error } = await supabase.rpc('trabajadores_credito_estado_mes', { p_empleado_id: empleadoId, p_mes: mes })
      if (error) throw error
      return filas?.[0] ?? null
    },
  })
  if (!data) return null
  const quedan = Number(data.disponible)
  return (
    <Link to={to} className="ao-panel flex min-h-12 items-center gap-3 px-3 py-2.5 text-sm text-[var(--ink-dim)]">
      <ShoppingBasket className="h-5 w-5 shrink-0" aria-hidden />
      <span className="flex-1">Crédito frutas</span>
      <span className="tabular-nums"><strong className={`text-base ${quedan < 0 ? 'text-[var(--coral)]' : 'text-[var(--ink)]'}`}>{euros(quedan)}</strong> de {euros(Number(data.limite_base))}</span>
      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
    </Link>
  )
}
