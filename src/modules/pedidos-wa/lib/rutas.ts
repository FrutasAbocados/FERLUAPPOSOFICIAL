import { useEmpleadoPropio } from '@/modules/trabajadores/lib/useEmpleadoPropio'
import { useEmpleados } from '@/modules/turnos/lib/queries'
import { diaInicial, rutasPorPersona, sumarDias } from './hojaRuta'
import { hoyMadrid, useNave, useTareasNave, type NavePedido } from './nave'

export const preparado = (p: NavePedido) => !!p.guardado_at && p.lineas.every((l) => l.servido !== null && !l.sin_precio)

export function useRutas(fecha: string) {
  const nave = useNave(fecha)
  const tareas = useTareasNave(fecha)
  const { data: equipo = [] } = useEmpleados()
  const { data: yo } = useEmpleadoPropio()
  const rutas = rutasPorPersona(nave.data ?? [], tareas.data ?? [], equipo, yo?.id ?? null)
  const generales = (tareas.data ?? []).filter((t) => !t.empleado_id).map((t) => t.texto)
  return { rutas, generales, yo: yo?.id ?? null, cargando: nave.isLoading, error: nave.error }
}

/** Lo que cabe en los botones del Inicio: la ruta que toca (la de mañana desde las 15:00) y lo que falta por preparar. */
export function useResumenRuta() {
  const dia = diaInicial(new Date())
  const { rutas, cargando, error } = useRutas(sumarDias(hoyMadrid(), dia))
  const mias = rutas.find((r) => r.mia)?.paradas ?? []
  return { cargando, error, cuando: dia ? 'Mañana' : 'Hoy', paradas: mias.length, primera: mias[0]?.horario ?? null, faltan: mias.filter((p) => !p.aparte && !p.cerrado && !preparado(p)).length }
}
