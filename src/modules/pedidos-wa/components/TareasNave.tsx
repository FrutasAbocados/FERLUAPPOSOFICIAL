import { useState } from 'react'
import { CheckCircle2, Circle, Plus, Trash2 } from 'lucide-react'
import { errorMessage } from '@/shared/lib/errors'
import { toast } from '@/shared/lib/toast'
import { useEmpleados } from '@/modules/turnos/lib/queries'
import { useAccionTareaNave, useTareasNave } from '../lib/nave'

/** Tareas del día (inventario, clasificar aguacates…) debajo de los pedidos. */
export function TareasNave({ fecha, esAdmin, soloDe }: { fecha: string; esAdmin: boolean; /** Solo las de esta persona y las de todos. */ soloDe?: string | null }) {
  const { data: todas = [], error } = useTareasNave(fecha)
  const tareas = soloDe === undefined ? todas : todas.filter((t) => !t.empleado_id || t.empleado_id === soloDe)
  const { data: equipo = [] } = useEmpleados()
  const accion = useAccionTareaNave(fecha)
  const [texto, setTexto] = useState('')
  const [quien, setQuien] = useState('')
  const alFallar = { onError: (e: unknown) => toast({ variant: 'error', title: 'No se guardó la tarea', description: errorMessage(e) }) }
  const nombre = (id: string | null) => { const e = equipo.find((x) => x.id === id); return e ? e.alias || e.nombre : 'Todos' }

  if (error) return <div className="text-xs text-[var(--amber)]">Tareas: {errorMessage(error)}</div>
  if (!tareas.length && !esAdmin) return null
  return (
    <section className="space-y-1.5">
      <h3 className="pt-2 text-xs font-semibold text-[var(--ink-dim)]">Tareas del día</h3>
      {tareas.map((t) => (
        <div key={t.id} className="ao-panel flex items-center gap-2 px-3">
          <button
            type="button"
            disabled={accion.isPending}
            onClick={() => accion.mutate({ tipo: 'marcar', id: t.id, hecha: !t.hecha_at }, alFallar)}
            className="flex min-h-12 min-w-0 flex-1 items-center gap-2 text-left text-sm text-[var(--ink)]"
          >
            {t.hecha_at ? <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--mint)]" /> : <Circle className="h-5 w-5 shrink-0 text-[var(--ink-mute)]" />}
            <span className={t.hecha_at ? 'line-through opacity-60' : ''}>{t.texto}</span>
          </button>
          <span className="shrink-0 text-xs text-[var(--ink-mute)]">{nombre(t.empleado_id)}</span>
          {esAdmin && (
            <button type="button" aria-label="Quitar tarea" onClick={() => accion.mutate({ tipo: 'borrar', id: t.id }, alFallar)} className="p-2 text-[var(--ink-mute)]">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      ))}
      {esAdmin && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (texto.trim()) accion.mutate({ tipo: 'crear', texto: texto.trim(), empleadoId: quien || null }, { ...alFallar, onSuccess: () => setTexto('') })
          }}
        >
          <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={500} placeholder="Nueva tarea" className="h-9 min-w-40 flex-1 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]" />
          <select aria-label="Para quién" value={quien} onChange={(e) => setQuien(e.target.value)} className="h-9 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-sm text-[var(--ink)]">
            <option value="">Todos</option>
            {equipo.filter((e) => e.activo && e.orden > 0).map((e) => <option key={e.id} value={e.id}>{e.alias || e.nombre}</option>)}
          </select>
          <button type="submit" disabled={!texto.trim() || accion.isPending} className="inline-flex h-9 items-center gap-1 rounded-md border border-[var(--line)] px-3 text-xs font-semibold text-[var(--ink)] disabled:opacity-40">
            <Plus className="h-3.5 w-3.5" /> Añadir
          </button>
        </form>
      )}
    </section>
  )
}
