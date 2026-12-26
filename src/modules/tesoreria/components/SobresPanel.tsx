import { useState } from 'react'
import { Archive, ArrowUpRight, Pencil, Trash2 } from 'lucide-react'
import { format, parseISO, subDays } from 'date-fns'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { confirm } from '@/shared/lib/confirm'
import { euros } from '@/shared/lib/format'
import { toast } from '@/shared/lib/toast'
import { useArchivarSobre, useBorrarSobre, useGuardarSobre, useSobres, useSobresArchivados } from '../lib/queries'
import type { SobreResumen } from '../lib/types'
import { SobreDetalle } from './SobreDetalle'

export function SobresPanel({ desde, hasta }: { desde: string; hasta: string }) {
  const sobres = useSobres(desde, hasta)
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date())
  const ritmo = useSobres(format(subDays(parseISO(hoy), 29), 'yyyy-MM-dd'), hoy)
  const ritmoPorSobre = new Map(ritmo.data?.map(s => [s.id, s.neto_periodo / 30]))
  const guardar = useGuardarSobre()
  const borrar = useBorrarSobre()
  const archivar = useArchivarSobre()
  const archivados = useSobresArchivados()
  const [editing, setEditing] = useState<string | null>(null)
  const [nombre, setNombre] = useState('')
  const [importe, setImporte] = useState('')
  const [importeOriginal, setImporteOriginal] = useState(0)
  const [detalleId, setDetalleId] = useState<string | null>(null)
  const detalle = sobres.data?.find(s => s.id === detalleId)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!nombre.trim()) return
    const acumulado = Number(importe.replace(',', '.'))
    if (editing && (!importe.trim() || !Number.isFinite(acumulado))) return
    try {
      await guardar.mutateAsync({ id: editing ?? undefined, nombre,
        ...(editing ? { acumulado, acumuladoOriginal: importeOriginal } : {}) })
      setNombre('')
      setEditing(null)
    } catch (err) {
      toast({ variant: 'error', title: 'No se pudo guardar el sobre', description: (err as { code?: string }).code === '23505' ? 'Ya existe un sobre con ese nombre. Mira también en Archivados.' : String((err as { message?: string }).message ?? err) })
    }
  }

  async function cambiarArchivo(id: string, nombreSobre: string, archivado: boolean) {
    try {
      await archivar.mutateAsync({ id, archivado })
      toast({ variant: 'success', title: archivado ? 'Sobre archivado' : 'Sobre recuperado', description: nombreSobre })
    } catch {
      toast({ variant: 'error', title: archivado ? 'No se pudo archivar' : 'No se pudo recuperar', description: 'Vuelve a intentarlo.' })
    }
  }

  async function remove(sobre: SobreResumen) {
    if (!await confirm({ title: 'Eliminar sobre', description: `¿Eliminar el sobre «${sobre.nombre}»?`, variant: 'danger', confirmLabel: 'Eliminar' })) return
    try {
      await borrar.mutateAsync(sobre.id)
    } catch {
      toast({ variant: 'error', title: 'No se pudo eliminar', description: 'Si tiene movimientos, reasígnalos antes de eliminar el sobre.' })
    }
  }

  return (
    <section className="grid gap-2" aria-label="Sobres de Tesorería">
      <div className="ao-panel flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
        <div>
          <h2 className="text-sm font-semibold text-[var(--ink)]">Financiación</h2>
          <p className="text-xs text-[var(--ink-mute)]">Ritmo de cada sobre en 30 días y cobertura de Click &amp; Pay y pólizas.</p>
        </div>
        <Button size="sm" variant="outline" asChild>
          <a href="https://lumotechapp.vercel.app/?view=financing" target="_blank" rel="noopener noreferrer">
            Ver pagos y cobertura <ArrowUpRight aria-hidden="true" className="size-4" />
          </a>
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--ink)]">Sobres</h2>
        <form onSubmit={e => { void save(e) }} className="flex flex-wrap items-center gap-2">
          <Input aria-label="Nombre del sobre" value={nombre} maxLength={60} onChange={e => setNombre(e.target.value)} placeholder={editing ? 'Renombrar sobre' : 'Nombre del nuevo sobre'} className="h-8 w-44" required />
          {editing && <label className="flex items-center gap-2 text-xs text-[var(--ink-mute)]">Acumulado (€)<Input aria-label="Acumulado del sobre" type="number" step="0.01" value={importe} onChange={e => setImporte(e.target.value)} className="h-8 w-32 tabular-nums" required /></label>}
          <Button size="sm" disabled={guardar.isPending || !nombre.trim()}>{editing ? 'Guardar' : '+ Sobre'}</Button>
          {editing && <Button type="button" size="sm" variant="ghost" disabled={guardar.isPending} onClick={() => { setEditing(null); setNombre('') }}>Cancelar</Button>}
        </form>
      </div>
      <p className="text-xs text-[var(--ink-mute)]">Acumulado = salidas − devoluciones + ajuste manual. El lápiz permite editar nombre e importe sin cambiar la caja.</p>
      {ritmo.isError && <p role="status" className="text-xs text-[var(--ink-mute)]">Ritmo de 30 días temporalmente sin datos. <button onClick={() => { void ritmo.refetch() }} className="underline">Reintentar</button></p>}
      {sobres.isError ? (
        <div role="alert" className="text-sm text-[var(--coral)]">No se pudieron cargar los sobres. <button onClick={() => { void sobres.refetch() }} className="underline">Reintentar</button></div>
      ) : sobres.isPending ? <p className="text-xs text-[var(--ink-mute)]">Cargando sobres…</p> : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {sobres.data.map(s => (
            <div key={s.id} className="ao-panel px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <button onClick={() => setDetalleId(s.id)} className="min-w-0 flex-1 truncate text-left text-xs font-medium text-[var(--ink)] hover:underline">{s.nombre}</button>
                <div className="flex gap-2 text-[var(--ink-mute)]">
                  <button aria-label={`Editar ${s.nombre}`} disabled={guardar.isPending} onClick={() => { setEditing(s.id); setNombre(s.nombre); setImporte(String(s.acumulado)); setImporteOriginal(s.acumulado) }}><Pencil className="h-3.5 w-3.5" /></button>
                  <button aria-label={`Archivar ${s.nombre}`} disabled={s.acumulado !== 0 || archivar.isPending} title={s.acumulado !== 0 ? 'Déjalo a 0 € antes de archivarlo' : 'Archivar sobre'} className="disabled:opacity-30" onClick={() => { void cambiarArchivo(s.id, s.nombre, true) }}><Archive className="h-3.5 w-3.5" /></button>
                  <button aria-label={`Eliminar ${s.nombre}`} disabled={s.movimientos > 0 || borrar.isPending} title={s.movimientos > 0 ? 'Reasigna sus movimientos antes de eliminarlo' : 'Eliminar sobre'} className="disabled:opacity-30" onClick={() => { void remove(s) }}><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              </div>
              <button type="button" onClick={() => setDetalleId(s.id)} aria-label={`Ver movimientos de ${s.nombre}`} className="block w-full rounded text-left hover:bg-[var(--panel)] focus-visible:outline-2 focus-visible:outline-[var(--mint)]">
              <div className="tabular-nums text-lg font-semibold text-[var(--mint)]">{euros(s.acumulado)}</div>
              <div className="tabular-nums text-[11px] text-[var(--ink-mute)]">Salidas {euros(s.salidas_total)} · Devoluciones {euros(s.devoluciones_total)}</div>
              {Math.abs(s.acumulado - s.salidas_total + s.devoluciones_total) >= 0.005 && <div className="tabular-nums text-[11px] text-[var(--ink-mute)]">Ajuste manual: {euros(s.acumulado - s.salidas_total + s.devoluciones_total)}</div>}
              <div className="tabular-nums text-[11px] text-[var(--ink-mute)]">Mes seleccionado: {euros(s.neto_periodo)}</div>
              {ritmoPorSobre.has(s.id) && <div className="tabular-nums text-xs text-[var(--ink)]">Ritmo neto 30 días: {euros(ritmoPorSobre.get(s.id)!)}/día</div>}
              <div className="mt-1 text-[11px] text-[var(--mint)]">Ver movimientos →</div>
              </button>
            </div>
          ))}
          {sobres.data.length === 0 && <p className="text-xs text-[var(--ink-mute)]">Crea tu primer sobre y asígnalo al crear o editar movimientos.</p>}
        </div>
      )}
      {(archivados.data?.length ?? 0) > 0 && (
        <details className="text-xs text-[var(--ink-mute)]">
          <summary className="cursor-pointer">Archivados ({archivados.data?.length})</summary>
          <ul className="mt-1 grid gap-1">
            {archivados.data?.map(s => (
              <li key={s.id} className="flex items-center gap-3">
                <span className="text-[var(--ink)]">{s.nombre}</span>
                <button disabled={archivar.isPending} onClick={() => { void cambiarArchivo(s.id, s.nombre, false) }} className="underline disabled:opacity-30">Recuperar</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {detalle && <SobreDetalle key={detalle.id} sobre={detalle} desde={desde} hasta={hasta} onClose={() => setDetalleId(null)} />}
    </section>
  )
}
