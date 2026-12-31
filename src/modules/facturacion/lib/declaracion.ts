export type SistemaVerifactu = { nombre: string; id: string; version: string }
export type Comprobacion = { ultima_at: string | null; registros: number | null; alarma_seq: number | null; alarma_at: string | null; alarma_detalle: string | null }
export type EstadoVerifactu = {
  modalidad: 'con_envio' | 'sin_envio'
  certificado_caduca: string | null
  eventos: number
  comprobaciones: Record<'facturas' | 'eventos', Comprobacion>
  entorno: 'pruebas' | 'produccion'
  instalacion: string
  productor: string
  productor_nif: string
  productor_direccion: string
  activado_at: string
  fallando_desde: string | null
  detalle: string | null
  ultimo_ok_at: string | null
  sistema: SistemaVerifactu | null
  total: number
  pendientes: number
  con_errores: { seq: number; numero: string; codigo: string | null; detalle: string | null }[]
  rechazados: { seq: number; clase: 'alta' | 'anulacion'; numero: string; codigo: string | null; detalle: string | null; nombre: string | null; nif: string | null }[]
}

/** Declaración responsable (Orden HAC/1177/2024, art. 15). La firma quien produce el programa: en pruebas sale como borrador. */
export function textoDeclaracion(e: EstadoVerifactu): string {
  const s = e.sistema ?? { nombre: 'AbocadosOS', id: 'AO', version: '1.1.0' }
  const fecha = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeZone: 'Europe/Madrid' }).format(new Date(e.activado_at))
  return [
    ...(e.entorno === 'produccion' ? [] : ['BORRADOR DEL ENTORNO DE PRUEBAS. NO TIENE VALIDEZ.', '']),
    'DECLARACIÓN RESPONSABLE DEL SISTEMA INFORMÁTICO DE FACTURACIÓN', '',
    `a) Nombre del sistema informático: ${s.nombre}`,
    `b) Código identificador: ${s.id}`,
    `c) Versión: ${s.version}`,
    'd) Componentes y funciones: aplicación web con base de datos en la nube, que se usa desde el navegador. Gestiona pedidos, pesaje, facturas, '
      + 'albaranes y cobros, y genera, encadena y conserva los registros de facturación. Puede remitirlos a la Agencia Tributaria al emitirlos («VERI*FACTU») '
      + 'o guardarlos firmados junto con su registro de eventos, con comprobación, alarma y exportación («NO VERI*FACTU»).',
    'e) Funciona exclusivamente como «VERI*FACTU»: No',
    'f) Permite la facturación de varios obligados tributarios: No',
    'g) Firma de los registros de facturación y de evento cuando no se usa como «VERI*FACTU»: XAdES Enveloped (clase EPES, ETSI EN 319 132), con RSA y SHA-256 '
      + 'y certificado electrónico cualificado del obligado a facturar',
    `h) Productor: ${e.productor}`,
    `i) NIF del productor: ${e.productor_nif}`,
    `j) Dirección postal del productor: ${e.productor_direccion}`,
    'k) El productor hace constar que este sistema informático, en la versión indicada, cumple con lo dispuesto en el artículo 29.2.j) de la '
      + 'Ley 58/2003, de 17 de diciembre, General Tributaria, en el Reglamento aprobado por el Real Decreto 1007/2023, de 5 de diciembre, '
      + 'en la Orden HAC/1177/2024, de 17 de octubre, y en la sede electrónica de la Agencia Estatal de Administración Tributaria para todo '
      + 'aquello que complete las especificaciones de dicha orden.',
    `l) Fecha y lugar: ${fecha}, ${e.productor_direccion}`,
  ].join('\n')
}
