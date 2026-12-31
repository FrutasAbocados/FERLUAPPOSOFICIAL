import { useQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { FiscalCard } from '@/modules/clientes/components/FiscalCard'
import { Modal } from '@/shared/components/Modal'
import { errorMessage } from '@/shared/lib/errors'
import { supabase } from '@/shared/lib/supabase'

export type FichaPendiente = { nombre: string; contactId?: string; pedidoId?: string }

/** Los datos de factura de un cliente sin salir de Facturación: se corrigen, se validan y la factura ya puede salir. */
export function FichaFiscalModal({ ficha, onClose }: { ficha: FichaPendiente; onClose: () => void }) {
  const contacto = useQuery({
    queryKey: ['facturacion', 'contacto-pedido', ficha.pedidoId] as const,
    enabled: !ficha.contactId && !!ficha.pedidoId,
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await supabase
        .from('pedidos_wa')
        .select('cliente:pedidos_wa_clientes(holded_contact_id)')
        .eq('id', ficha.pedidoId!)
        .single()
      if (error) throw error
      const c = data.cliente as { holded_contact_id: string | null } | { holded_contact_id: string | null }[] | null
      return (Array.isArray(c) ? c[0] : c)?.holded_contact_id ?? null
    },
  })
  const id = ficha.contactId ?? contacto.data ?? null
  return (
    <Modal onClose={onClose} size="2xl" ariaLabel={`Datos de factura de ${ficha.nombre}`}>
      <div className="space-y-3 p-4">
        <header className="pr-8">
          <h3 className="truncate text-base font-semibold text-[var(--ink)]">{ficha.nombre}</h3>
          <p className="text-xs text-[var(--ink-mute)]">Rellena lo que falte, guarda y pulsa Validar.</p>
        </header>
        {contacto.isLoading ? <Loader2 className="h-4 w-4 animate-spin text-[var(--ink-mute)]" />
          : contacto.error ? <p className="text-xs text-[var(--coral)]">{errorMessage(contacto.error)}</p>
            : <FiscalCard name={ficha.nombre} contactIds={id ? [id] : []} />}
      </div>
    </Modal>
  )
}
