export type FormaPago = 'efectivo' | 'tarjeta' | 'deuda'

export type Jornada = {
  id: string
  fecha: string
  empleado_id: string
  hora_inicio: string | null
  hora_fin: string | null
  notas: string | null
  origen: 'admin' | 'empleado'
  enviado_at: string | null
  revisado: boolean
  revisado_at: string | null
  efectivo_billetes: number | null
  efectivo_monedas: number | null
  created_at: string
  updated_at: string
}

export type GastoTipo = 'compras' | 'gasolina' | 'incidencia'

// 'tarjeta' = tarjeta de empresa: no sale de la caja ni resta del efectivo.
export type GastoMetodo = 'efectivo' | 'tarjeta'

export type JornadaGasto = {
  id: string
  jornada_id: string
  tipo: GastoTipo
  concepto: string
  importe: number
  orden: number
  metodo_pago: GastoMetodo
  gasto_variable_id: string | null
  created_at: string
}

export type GastoInput = {
  tipo: GastoTipo
  concepto: string
  importe: number
  orden: number
  metodo_pago: GastoMetodo
}

export type JornadaLinea = {
  id: string
  jornada_id: string
  contact_id: string | null
  contact_nombre: string
  importe: number
  forma_pago: FormaPago
  orden: number
  // Cobro de una entrega de otro día: es dinero real, pero no reparto del día.
  cobro_anterior: boolean
  // Incidencia escrita por el repartidor; al guardar se crea en Incidencias.
  incidencia_texto: string | null
  // Facturas de otros días que paga en esta línea (solo con facturación propia).
  facturas_cobradas?: string[] | null
  /** Papel de esta entrega: con dos iguales del mismo cliente dice cuál es cuál. */
  numero_documento?: string | null
  created_at: string
}

export type LineaInput = {
  contact_id: string | null
  contact_nombre: string
  importe: number
  forma_pago: FormaPago
  orden: number
  cobro_anterior: boolean
  incidencia_texto?: string | null
  facturas_cobradas?: string[] | null
  /** Papel de esta entrega: con dos iguales del mismo cliente dice cuál es cuál. */
  numero_documento?: string | null
}

export type JornadaResumen = {
  jornada: Jornada
  empleado_nombre: string
  num_lineas: number
  importe_total: number
  importe_efectivo: number
  importe_tarjeta: number
  importe_deuda: number
}

export type EmpleadoOpt = {
  id: string
  nombre: string
  mostrar_cierre_dia?: boolean
}

export type JornadaLineaResumen = Pick<JornadaLinea, 'importe' | 'forma_pago'>
export type JornadaGastoResumen = Pick<JornadaGasto, 'importe' | 'metodo_pago'>

export type JornadaConDetalle = Jornada & {
  lineas: JornadaLineaResumen[]
  gastos: JornadaGastoResumen[]
}

export type ContactoOpt = {
  id: string
  nombre: string
}
