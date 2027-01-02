export interface AvisoConDestino {
  tipo: string
  payload: Record<string, unknown> | null
  pedido_dia?: string | null
}
export interface Destino { texto: string; to: string }

const POR_TIPO: Record<string, Destino> = {
  cierre_enviado: { texto: 'Ver Caja', to: '/cash' },
  cierre_correccion: { texto: 'Ver Caja', to: '/cash' },
  cobros_sin_cierre: { texto: 'Ver Caja', to: '/cash' },
  cobros_ficha_nueva: { texto: 'Ver Cobros', to: '/cobros' },
  gestoria_mes: { texto: 'Ver Gestoría', to: '/gestoria' },
  holded_fuera: { texto: 'Ver Facturación', to: '/facturacion' },
  verifactu_fallo: { texto: 'Ver Facturación', to: '/facturacion' },
  verifactu_rechazo: { texto: 'Ver Facturación', to: '/facturacion' },
  verifactu_alarma: { texto: 'Ver Facturación', to: '/facturacion' },
  verifactu_certificado: { texto: 'Ver Facturación', to: '/facturacion' },
  vacaciones_solicitada: { texto: 'Ver vacaciones', to: '/trabajadores?tab=vacaciones' },
  vacaciones_aprobada: { texto: 'Ver vacaciones', to: '/trabajadores?tab=vacaciones' },
  vacaciones_denegada: { texto: 'Ver vacaciones', to: '/trabajadores?tab=vacaciones' },
}

/** A dónde lleva cada aviso. Vacío si no hay nada que abrir (por ejemplo, el pedido ya no existe). */
export function destinosAviso({ tipo, payload, pedido_dia }: AvisoConDestino): Destino[] {
  const p = payload ?? {}
  if (typeof p.pedido_id === 'string') {
    return pedido_dia ? [{ texto: 'Ver pedido', to: `/trabajadores?tab=nave&dia=${pedido_dia}&pedido=${p.pedido_id}&hecho=1` }] : []
  }
  if (tipo === 'pedidos_esperados' && Array.isArray(p.clientes)) {
    return (p.clientes as { nombre?: unknown }[]).flatMap(({ nombre }) =>
      typeof nombre === 'string' && nombre ? [{ texto: nombre, to: `/clientes?tab=bbdd&cliente=${encodeURIComponent(nombre)}` }] : [])
  }
  // Solo direcciones de la propia app.
  if (typeof p.url === 'string' && /^\/[^/\\]/.test(p.url)) return [{ texto: 'Abrir', to: p.url }]
  return POR_TIPO[tipo] ? [POR_TIPO[tipo]] : []
}
