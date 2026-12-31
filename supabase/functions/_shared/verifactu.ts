// VERI*FACTU · formato oficial de los registros (Orden HAC/1177/2024; servicio web AEAT v1.0.3). Solo texto: ni base ni red.
// Mismo motor que LumoTPV. Los datos de cada registro ya vienen calculados e inalterables de `verifactu_registros`.
export const MAXIMO_POR_ENVIO = 1000
export type Entorno = 'pruebas' | 'produccion'
export type IdFactura = { nif: string; numero: string; fecha: string }
type Comun = IdFactura & {
  razon_social: string; anterior: (IdFactura & { huella: string }) | null; generado: string; huella: string
  sistema: { productor: string; productor_nif: string; nombre: string; id: string; version: string; instalacion: string; solo_verifactu?: 'S' | 'N' }
}
export type Alta = Comun & {
  clase: 'alta'; tipo: 'F1' | 'R1'; fecha_operacion: string | null; descripcion: string
  destinatario: { nombre: string; nif: string }
  rectifica: IdFactura | null
  iva: { iva_pct: number; base: number; cuota: number }[]
  cuota_total: string; importe_total: string
  subsanacion?: boolean; rechazo_previo?: string
}
export type Registro = Alta | (Comun & { clase: 'anulacion' })

/** Dirección fija por entorno: nunca llega de fuera. */
export function destino(entorno: Entorno, sello: boolean, servicio: 'Verifactu' | 'Requerimiento' = 'Verifactu'): string {
  const n = sello ? '10' : '1'
  return `${entorno === 'produccion' ? `https://www${n}.agenciatributaria.gob.es` : `https://prewww${n}.aeat.es`}/wlpl/TIKE-CONT/ws/SistemaFacturacion/${servicio}SOAP`
}

export const RAIZ = 'https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/'
// Un carácter de control en un nombre haría rechazar el envío entero.
// eslint-disable-next-line no-control-regex
export const texto = (v: string) => v.replace(/[\x00-\x1f\ufffe\uffff]/g, ' ').trim()
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const nodo = (nombre: string, ...hijos: (string | false | null | undefined)[]) => `<sum1:${nombre}>${hijos.filter(Boolean).join('')}</sum1:${nombre}>`
const dato = (nombre: string, v: string) => nodo(nombre, texto(v))
const id = (f: IdFactura, fin = '') => dato(`IDEmisorFactura${fin}`, f.nif) + dato(`NumSerieFactura${fin}`, f.numero) + dato(`FechaExpedicionFactura${fin}`, f.fecha)
const importe = (v: number) => {
  const c = Math.round(Number(v) * 100)
  if (!Number.isSafeInteger(c)) throw new Error('Importe no válido')
  return (c / 100).toFixed(2)
}

/** El orden de los nodos lo fija el esquema: cambiarlo hace que Hacienda rechace el envío. */
export function xmlRegistro(r: Registro): string {
  const cola = [
    nodo('Encadenamiento', r.anterior ? nodo('RegistroAnterior', id(r.anterior), dato('Huella', r.anterior.huella)) : dato('PrimerRegistro', 'S')),
    nodo('SistemaInformatico',
      dato('NombreRazon', r.sistema.productor), dato('NIF', r.sistema.productor_nif), dato('NombreSistemaInformatico', r.sistema.nombre),
      dato('IdSistemaInformatico', r.sistema.id), dato('Version', r.sistema.version), dato('NumeroInstalacion', r.sistema.instalacion),
      dato('TipoUsoPosibleSoloVerifactu', r.sistema.solo_verifactu ?? 'S'), dato('TipoUsoPosibleMultiOT', 'N'), dato('IndicadorMultiplesOT', 'N')),
    dato('FechaHoraHusoGenRegistro', r.generado), dato('TipoHuella', '01'), dato('Huella', r.huella),
  ]
  if (r.clase === 'anulacion') return nodo('RegistroAnulacion', dato('IDVersion', '1.0'), nodo('IDFactura', id(r, 'Anulada')), ...cola)
  return nodo('RegistroAlta', dato('IDVersion', '1.0'), nodo('IDFactura', id(r)), dato('NombreRazonEmisor', r.razon_social.slice(0, 120)),
    r.subsanacion && dato('Subsanacion', 'S'), r.rechazo_previo && dato('RechazoPrevio', r.rechazo_previo),
    dato('TipoFactura', r.tipo), r.tipo === 'R1' && dato('TipoRectificativa', 'I'),
    r.rectifica && nodo('FacturasRectificadas', nodo('IDFacturaRectificada', id(r.rectifica))),
    r.fecha_operacion && dato('FechaOperacion', r.fecha_operacion),
    dato('DescripcionOperacion', r.descripcion.slice(0, 500)),
    nodo('Destinatarios', nodo('IDDestinatario', dato('NombreRazon', r.destinatario.nombre.slice(0, 120)), dato('NIF', r.destinatario.nif))),
    nodo('Desglose', ...r.iva.map((b) => nodo('DetalleDesglose', dato('Impuesto', '01'), dato('ClaveRegimen', '01'), dato('CalificacionOperacion', 'S1'),
      dato('TipoImpositivo', importe(b.iva_pct)), dato('BaseImponibleOimporteNoSujeto', importe(b.base)), dato('CuotaRepercutida', importe(b.cuota))))),
    dato('CuotaTotal', r.cuota_total), dato('ImporteTotal', r.importe_total),
    ...cola)
}

export function xmlEnvio(registros: Registro[], incidencia: boolean): string {
  return sobre(registros, registros.map(xmlRegistro), incidencia ? nodo('RemisionVoluntaria', dato('Incidencia', 'S')) : '')
}

/** Respuesta a un requerimiento (RD 1007/2023, art. 14): los registros van tal y como se firmaron, sin tocar una letra. */
export function xmlRequerimiento(registros: Registro[], firmados: string[], referencia: string, fin: boolean): string {
  if (!/^[A-Za-z0-9-]{1,18}$/.test(referencia)) throw new Error('La referencia del requerimiento no es válida')
  if (firmados.length !== registros.length || firmados.some((x) => !x)) throw new Error('Falta algún registro firmado')
  return sobre(registros, firmados, nodo('RemisionRequerimiento', dato('RefRequerimiento', referencia), dato('FinRequerimiento', fin ? 'S' : 'N')))
}

function sobre(registros: Registro[], xmls: string[], remision: string): string {
  if (!registros.length || registros.length > MAXIMO_POR_ENVIO) throw new Error('Un envío lleva entre 1 y 1.000 registros')
  const emisor = registros[registros.length - 1]
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:sum="${RAIZ}SuministroLR.xsd" xmlns:sum1="${RAIZ}SuministroInformacion.xsd">`
    + '<soapenv:Header/><soapenv:Body><sum:RegFactuSistemaFacturacion><sum:Cabecera>'
    + nodo('ObligadoEmision', dato('NombreRazon', emisor.razon_social.slice(0, 120)), dato('NIF', emisor.nif))
    + remision
    + `</sum:Cabecera>${xmls.map((x) => `<sum:RegistroFactura>${x}</sum:RegistroFactura>`).join('')}`
    + '</sum:RegFactuSistemaFacturacion></soapenv:Body></soapenv:Envelope>'
}

type Linea = { numero: string; estado: string; codigo: string | null; detalle: string | null; duplicado: string | null }
const sinEscapar = (s: string) => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
  ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[e.toLowerCase()]
    ?? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))))
const hijo = (xml: string, nombre: string) =>
  new RegExp(`<(?:[\\w.-]+:)?${nombre}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${nombre}\\s*>`).exec(xml)?.[1].trim() ?? null
const valor = (xml: string, nombre: string) => { const v = hijo(xml, nombre); return v === null ? null : sinEscapar(v) }

/** Lanza si la respuesta no está completa: sin ella no se sabe qué quedó registrado y nada se da por enviado. */
export function leerRespuesta(xml: string): { csv: string | null; espera: number; lineas: Linea[] } {
  const cuerpo = hijo(xml, 'RespuestaRegFactuSistemaFacturacion')
  if (!cuerpo) throw new Error(`Hacienda no aceptó el envío: ${valor(xml, 'faultstring')?.slice(0, 200) ?? 'respuesta no reconocida'}`)
  const espera = Number(valor(cuerpo, 'TiempoEsperaEnvio') || NaN)
  if (!['Correcto', 'ParcialmenteCorrecto', 'Incorrecto'].includes(valor(cuerpo, 'EstadoEnvio') ?? '') || !Number.isFinite(espera) || espera < 0) throw new Error('Respuesta de Hacienda incompleta')
  const lineas = [...cuerpo.matchAll(/<(?:[\w.-]+:)?RespuestaLinea(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?RespuestaLinea\s*>/g)].map(([, l]) => {
    // El duplicado trae dentro su propio código de error: se aparta para no confundirlo con el del registro enviado.
    const doble = hijo(l, 'RegistroDuplicado'), propia = doble === null ? l : l.replace(doble, '')
    const numero = valor(propia, 'NumSerieFactura'), estado = valor(propia, 'EstadoRegistro')
    if (!numero || !estado || !['Correcto', 'AceptadoConErrores', 'Incorrecto'].includes(estado)) throw new Error('Respuesta de Hacienda incompleta')
    return { numero, estado, codigo: valor(propia, 'CodigoErrorRegistro'), detalle: valor(propia, 'DescripcionErrorRegistro'), duplicado: doble === null ? null : valor(doble, 'EstadoRegistroDuplicado') }
  })
  return { csv: valor(cuerpo, 'CSV'), espera, lineas }
}

export type Resultado = { seq: number; estado: 'aceptado' | 'con_errores' | 'rechazado'; codigo: string | null; detalle: string | null }
/** Empareja la respuesta con lo enviado. Una factura y su corrección comparten número: van por orden. Sin respuesta, sigue pendiente. */
export function resultados(filas: { seq: number; registro: Registro }[], lineas: Linea[]): Resultado[] {
  const quedan = [...lineas]
  const r = filas.flatMap(({ seq, registro }): Resultado[] => {
    const i = quedan.findIndex((l) => l.numero === registro.numero)
    if (i < 0) return []
    const [l] = quedan.splice(i, 1)
    // Duplicado: ya lo tenían de un envío cuya respuesta se perdió.
    const estado = l.estado === 'Correcto' || l.duplicado === 'Correcta' ? 'aceptado'
      : l.estado === 'AceptadoConErrores' || l.duplicado === 'AceptadaConErrores' ? 'con_errores' : 'rechazado'
    return [{ seq, estado, codigo: l.codigo, detalle: l.detalle?.slice(0, 500) ?? null }]
  })
  if (!r.length) throw new Error('La respuesta de Hacienda no corresponde a lo enviado')
  return r
}
