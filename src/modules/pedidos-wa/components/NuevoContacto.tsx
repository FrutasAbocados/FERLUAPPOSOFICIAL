import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { errorMessage } from '@/shared/lib/errors'
import { supabase } from '@/shared/lib/supabase'
import { toast } from '@/shared/lib/toast'
import type { ContactoHolded } from '../lib/types'

const VACIO = { nombre_fiscal: '', nif: '', direccion: '', cp: '', poblacion: '', provincia: 'Málaga' }

/** Alta de cliente o proveedor sin pasar por Holded (solo con la emisión propia encendida). */
export function NuevoContacto({ esCliente = false, nombre, clienteId = null, onCreado }: {
  esCliente?: boolean
  nombre: string
  clienteId?: string | null
  onCreado: (c: ContactoHolded) => void
}) {
  const qc = useQueryClient()
  const [abierto, setAbierto] = useState(false)
  const [f, setF] = useState(VACIO)
  const crear = useMutation({
    mutationFn: async (): Promise<ContactoHolded> => {
      const { data, error } = await supabase.rpc('facturacion_contacto_crear', {
        p_datos: { ...f, nombre_comercial: esCliente ? nombre : null }, p_es_cliente: esCliente, p_cliente_pedidos: clienteId,
      })
      if (error) throw error
      return data as ContactoHolded
    },
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['pedidos_wa'] })
      void qc.invalidateQueries({ queryKey: ['clientes', 'fiscal'] })
      toast({ variant: 'success', title: `${c.nombre} creado` })
      setAbierto(false)
      onCreado(c)
    },
    onError: (e) => toast({ variant: 'error', title: 'No se pudo crear', description: errorMessage(e) }),
  })

  if (!abierto) {
    return (
      <Button type="button" size="sm" variant="outline" className="mt-1.5" onClick={() => { setF({ ...VACIO, nombre_fiscal: esCliente ? '' : nombre }); setAbierto(true) }}>
        <Plus className="h-3.5 w-3.5" /> {esCliente ? 'Crear cliente' : 'Crear proveedor'}
      </Button>
    )
  }
  const campo = (k: keyof typeof VACIO, texto: string, clase = '') => (
    <Input aria-label={texto} placeholder={texto} className={clase} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
  )
  // Al cliente se le factura: sin domicilio completo la factura no vale.
  const listo = f.nombre_fiscal.trim() && f.nif.trim().length >= 8
    && (!esCliente || (nombre.trim() && f.direccion.trim() && f.cp.trim() && f.poblacion.trim() && f.provincia.trim()))
  return (
    <div className="mt-1.5 grid grid-cols-2 gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] p-2">
      {campo('nombre_fiscal', 'Razón social', 'col-span-2')}
      {campo('nif', 'NIF')}
      {campo('cp', 'Código postal')}
      {campo('direccion', 'Dirección', 'col-span-2')}
      {campo('poblacion', 'Población')}
      {campo('provincia', 'Provincia')}
      <div className="col-span-2 flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => setAbierto(false)}>Cancelar</Button>
        <Button type="button" size="sm" disabled={!listo || crear.isPending} onClick={() => crear.mutate()}>
          {crear.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Crear
        </Button>
      </div>
    </div>
  )
}
