// NO VERI*FACTU · registros firmados (Orden HAC/1177/2024, arts. 6, 7, 9 y 14; firma AEAT v0.1.5: XAdES Enveloped EPES, política AGE 1.9).
// El XML se genera ya en su forma canónica (sin comentarios, espacios ni nodos vacíos cortos): lo que se guarda es, byte a byte, lo que se firma.
import { RAIZ, texto, xmlRegistro, type IdFactura, type Registro } from './verifactu.ts'

export type EventoAnterior = { tipo: string; generado: string; huella: string }
type Procesos = { registros: number }
type Anomalia = { tipo: string; detalle: string; factura?: IdFactura | null; evento?: EventoAnterior | null }
type FacturaHuella = IdFactura & { huella: string }
type Sumas = { altas: number; cuota: string; importe: string; anulaciones: number }
export type Exportacion = { desde: string; hasta: string; numero: number } & Partial<Sumas> & { inicial: FacturaHuella | EventoAnterior; final: FacturaHuella | EventoAnterior }
export type Resumen = Sumas & { tipos: { tipo: string; numero: number }[]; inicial: FacturaHuella | null; final: FacturaHuella | null }
export type Evento = {
  clase: 'evento'; tipo: string; nif: string; razon_social: string; generado: string; huella: string; anterior: EventoAnterior | null; otros: string | null
  datos: Procesos | Anomalia | Exportacion | Resumen | null
  sistema: { productor: string; productor_nif: string; nombre: string; id: string; version: string; instalacion: string }
}
export type Firmable = Registro | Evento

const NS_FACTURA = `xmlns:sum1="${RAIZ}SuministroInformacion.xsd"`
const NS_EVENTO = `xmlns:sf="${RAIZ}EventosSIF.xsd"`
const NS_DS = 'xmlns:ds="http://www.w3.org/2000/09/xmldsig#"'
const NS_XADES = 'xmlns:xades="http://uri.etsi.org/01903/v1.3.2#"'
const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256'
const POLITICA = { id: 'urn:oid:2.16.724.1.3.1.1.2.1.9', url: 'https://sede.administracion.gob.es/politica_de_firma_anexo_1.pdf', sha1: 'G7roucf600+f03r/o0bAOQ6WAs0=' }
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }

const n = (nombre: string, ...hijos: (string | false | null | undefined)[]) => `<sf:${nombre}>${hijos.filter(Boolean).join('')}</sf:${nombre}>`
const d = (nombre: string, v: string | number) => n(nombre, texto(String(v)))
const idFactura = (f: IdFactura) => d('IDEmisorFactura', f.nif) + d('NumSerieFactura', f.numero) + d('FechaExpedicionFactura', f.fecha)
const conHuella = (nombre: string, f: FacturaHuella) => n(nombre, idFactura(f), d('Huella', f.huella))
const idEvento = (nombre: string, e: EventoAnterior, fecha = 'FechaHoraHusoEvento') => n(nombre, d('TipoEvento', e.tipo), d(fecha, e.generado), d('HuellaEvento', e.huella))

/** Un proceso de comprobación mira siempre las cuatro cosas: huellas, firmas, cadena y fechas. */
const procesos = (que: 'Facturacion' | 'Evento', total: number) => n(`LanzamientoProcesoDeteccionAnomaliasReg${que}`,
  ...['IntegridadHuellas', 'IntegridadFirmas', 'TrazabilidadCadena', 'TrazabilidadFechas'].flatMap((p) => [
    d(`RealizadoProcesoSobre${p}Reg${que}`, 'S'), d(`NumeroDeRegistros${que}ProcesadosSobre${p}`, total)]))

function propios(e: Evento): string | null {
  if (!e.datos) return null
  switch (e.tipo) {
    case '03': return procesos('Facturacion', (e.datos as Procesos).registros)
    case '05': return procesos('Evento', (e.datos as Procesos).registros)
    case '04': case '06': {
      const a = e.datos as Anomalia
      return n(e.tipo === '04' ? 'DeteccionAnomaliasRegFacturacion' : 'DeteccionAnomaliasRegEvento', d('TipoAnomalia', a.tipo), d('OtrosDatosAnomalia', a.detalle.slice(0, 100)),
        a.factura && n('RegistroFacturacionAnomalo', idFactura(a.factura)), a.evento && idEvento('RegEventoAnomalo', a.evento))
    }
    case '08': {
      const x = e.datos as Exportacion
      return n('ExportacionRegFacturacionPeriodo', d('FechaHoraHusoInicioPeriodoExport', x.desde), d('FechaHoraHusoFinPeriodoExport', x.hasta),
        conHuella('RegistroFacturacionInicialPeriodo', x.inicial as FacturaHuella), conHuella('RegistroFacturacionFinalPeriodo', x.final as FacturaHuella),
        d('NumeroDeRegistrosFacturacionAltaExportados', x.altas!), d('SumaCuotaTotalAlta', x.cuota!), d('SumaImporteTotalAlta', x.importe!),
        d('NumeroDeRegistrosFacturacionAnulacionExportados', x.anulaciones!), d('RegistrosFacturacionExportadosDejanDeConservarse', 'N'))
    }
    case '09': {
      const x = e.datos as Exportacion
      return n('ExportacionRegEventoPeriodo', d('FechaHoraHusoInicioPeriodoExport', x.desde), d('FechaHoraHusoFinPeriodoExport', x.hasta),
        idEvento('RegistroEventoInicialPeriodo', x.inicial as EventoAnterior), idEvento('RegistroEventoFinalPeriodo', x.final as EventoAnterior),
        d('NumeroDeRegEventoExportados', x.numero), d('RegEventoExportadosDejanDeConservarse', 'N'))
    }
    case '10': {
      const r = e.datos as Resumen
      return n('ResumenEventos', ...r.tipos.map((t) => n('TipoEvento', d('TipoEvento', t.tipo), d('NumeroDeEventos', t.numero))),
        r.inicial && conHuella('RegistroFacturacionInicialPeriodo', r.inicial), r.final && conHuella('RegistroFacturacionFinalPeriodo', r.final),
        d('NumeroDeRegistrosFacturacionAltaGenerados', r.altas), d('SumaCuotaTotalAlta', r.cuota), d('SumaImporteTotalAlta', r.importe),
        d('NumeroDeRegistrosFacturacionAnulacionGenerados', r.anulaciones))
    }
    default: return null
  }
}

/** El registro sin firmar, partido por donde va la firma, con su espacio de nombres y ya canónico. */
function partes(r: Firmable): { antes: string; despues: string; ns: string } {
  if (r.clase === 'evento') {
    const datos = propios(r), s = r.sistema
    return { ns: NS_EVENTO, despues: '</sf:Evento></sf:RegistroEvento>', antes: `<sf:RegistroEvento ${NS_EVENTO}>${d('IDVersion', '1.0')}<sf:Evento>`
      + n('SistemaInformatico', d('NombreRazon', s.productor), d('NIF', s.productor_nif), d('NombreSistemaInformatico', s.nombre), d('IdSistemaInformatico', s.id),
        d('Version', s.version), d('NumeroInstalacion', s.instalacion), d('TipoUsoPosibleSoloVerifactu', 'N'), d('TipoUsoPosibleMultiOT', 'N'), d('IndicadorMultiplesOT', 'N'))
      + n('ObligadoEmision', d('NombreRazon', r.razon_social.slice(0, 120)), d('NIF', r.nif)) + d('FechaHoraHusoGenEvento', r.generado) + d('TipoEvento', r.tipo)
      + (datos ? n('DatosPropiosEvento', datos) : '') + (r.otros ? d('OtrosDatosEvento', r.otros.slice(0, 100)) : '')
      + n('Encadenamiento', r.anterior ? idEvento('EventoAnterior', r.anterior, 'FechaHoraHusoGenEvento') : d('PrimerEvento', 'S')) + d('TipoHuella', '01') + d('HuellaEvento', r.huella) }
  }
  const x = xmlRegistro(r), cierre = r.clase === 'alta' ? '</sum1:RegistroAlta>' : '</sum1:RegistroAnulacion>'
  return { ns: NS_FACTURA, despues: cierre, antes: x.slice(0, -cierre.length).replace('>', ` ${NS_FACTURA}>`) }
}

/** Huella oficial recalculada con los datos del registro (documento de huella AEAT v0.1.2). */
export async function huella(r: Firmable): Promise<string> {
  const previa = r.anterior?.huella ?? ''
  const cadena = r.clase === 'evento'
    ? `NIF=${r.sistema.productor_nif}&ID=&IdSistemaInformatico=${r.sistema.id}&Version=${r.sistema.version}&NumeroInstalacion=${r.sistema.instalacion}&NIF=${r.nif}&TipoEvento=${r.tipo}&HuellaEvento=${previa}&FechaHoraHusoGenEvento=${r.generado}`
    : r.clase === 'alta'
      ? `IDEmisorFactura=${r.nif}&NumSerieFactura=${r.numero}&FechaExpedicionFactura=${r.fecha}&TipoFactura=${r.tipo}&CuotaTotal=${r.cuota_total}&ImporteTotal=${r.importe_total}&Huella=${previa}&FechaHoraHusoGenRegistro=${r.generado}`
      : `IDEmisorFacturaAnulada=${r.nif}&NumSerieFacturaAnulada=${r.numero}&FechaExpedicionFacturaAnulada=${r.fecha}&Huella=${previa}&FechaHoraHusoGenRegistro=${r.generado}`
  return hex(await resumen(bytes(cadena)))
}

type Bytes = Uint8Array<ArrayBuffer>
const bytes = (s: string) => new TextEncoder().encode(s) as Bytes
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()
const b64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''))
const deB64 = (s: string) => Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)) as Bytes
const resumen = async (b: Bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
const pem = (s: string) => deB64(s.replace(/-----[^-]+-----/g, ''))

type Nodo = { tag: number; ini: number; fin: number; todo: number }
function nodoDer(b: Uint8Array, i: number): Nodo {
  let largo = b[i + 1], ini = i + 2
  if (largo & 0x80) { const k = largo & 0x7f; largo = 0; for (let j = 0; j < k; j++) largo = largo * 256 + b[ini++] }
  if (!Number.isSafeInteger(largo) || ini + largo > b.length) throw new Error('Certificado no válido')
  return { tag: b[i], ini, fin: ini + largo, todo: i }
}
function hijosDer(b: Uint8Array, p: Nodo): Nodo[] {
  const r: Nodo[] = []
  for (let i = p.ini; i < p.fin;) { const h = nodoDer(b, i); r.push(h); i = h.fin }
  return r
}
const OIDS: Record<string, string> = { '550403': 'CN', '550406': 'C', '550407': 'L', '550408': 'ST', '55040A': 'O', '55040B': 'OU', '550405': '2.5.4.5', '550461': '2.5.4.97' }
/** Lo que la firma necesita del certificado: emisor (RFC 2253), número de serie, vigencia y clave pública. */
export function leerCertificado(der: Uint8Array): { emisor: string; serie: string; desde: Date; hasta: Date; clave: Bytes } {
  const [tbs] = hijosDer(der, nodoDer(der, 0)), c = hijosDer(der, tbs)
  const k = c[0].tag === 0xa0 ? 1 : 0
  const crudo = (x: Nodo) => der.slice(x.ini, x.fin)
  const fecha = (x: Nodo) => {
    const s = new TextDecoder().decode(crudo(x)), t = x.tag === 0x17 ? `${Number(s.slice(0, 2)) < 50 ? '20' : '19'}${s}` : s
    return new Date(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(8, 10)}:${t.slice(10, 12)}:${t.slice(12, 14)}Z`)
  }
  const emisor = hijosDer(der, c[k + 2]).map((rdn) => hijosDer(der, rdn).map((av) => {
    const [oid, v] = hijosDer(der, av), nombre = OIDS[hex(crudo(oid))]
    if (!nombre) throw new Error('Emisor del certificado no reconocido')
    return `${nombre}=${new TextDecoder().decode(crudo(v)).replace(/([,+"\\<>;])/g, '\\$1')}`
  }).join('+')).reverse().join(',')
  const [desde, hasta] = hijosDer(der, c[k + 3])
  return { emisor, serie: BigInt(`0x${hex(crudo(c[k]))}`).toString(), desde: fecha(desde), hasta: fecha(hasta), clave: der.slice(c[k + 5].todo, c[k + 5].fin) as Bytes }
}

const digestion = (algoritmo: string, valor: string) => `<ds:DigestMethod Algorithm="${algoritmo}"></ds:DigestMethod><ds:DigestValue>${valor}</ds:DigestValue>`
/** Al canonizar un trozo suelto, C14N le añade los espacios de nombres que hereda, por orden alfabético de prefijo. */
const suelto = (x: string, etiqueta: string, nss: string[]) => x.replace(`<${etiqueta}`, `<${etiqueta} ${[...nss].sort().join(' ')}`)

export type Certificado = { cert: string; key: string }
export async function firmar(r: Firmable, c: Certificado, ahora = new Date()): Promise<{ xml: string; caduca: string }> {
  if (await huella(r) !== r.huella) throw new Error('La huella del registro no es correcta')
  const der = pem(c.cert.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/)?.[0] ?? '')
  if (!der.length) throw new Error('Falta el certificado electrónico')
  const cert = leerCertificado(der)
  if (ahora < cert.desde || ahora > cert.hasta) throw new Error('El certificado electrónico está caducado')
  const clave = await crypto.subtle.importKey('pkcs8', pem(c.key), RSA, false, ['sign']).catch(() => { throw new Error('La clave del certificado no se puede leer') })

  const { antes, despues, ns } = partes(r)
  const id = `xmldsig-${r.huella.slice(0, 32).toLowerCase()}`
  const propiedades = `<xades:SignedProperties Id="${id}-signedprops"><xades:SignedSignatureProperties><xades:SigningTime>${ahora.toISOString().slice(0, 19)}Z</xades:SigningTime>`
    + `<xades:SigningCertificate><xades:Cert><xades:CertDigest>${digestion(SHA256, b64(await resumen(der)))}</xades:CertDigest><xades:IssuerSerial>`
    + `<ds:X509IssuerName>${texto(cert.emisor)}</ds:X509IssuerName><ds:X509SerialNumber>${cert.serie}</ds:X509SerialNumber></xades:IssuerSerial></xades:Cert></xades:SigningCertificate>`
    + `<xades:SignaturePolicyIdentifier><xades:SignaturePolicyId><xades:SigPolicyId><xades:Identifier>${POLITICA.id}</xades:Identifier><xades:Description></xades:Description></xades:SigPolicyId>`
    + `<xades:SigPolicyHash>${digestion('http://www.w3.org/2000/09/xmldsig#sha1', POLITICA.sha1)}</xades:SigPolicyHash><xades:SigPolicyQualifiers><xades:SigPolicyQualifier>`
    + `<xades:SPURI>${POLITICA.url}</xades:SPURI></xades:SigPolicyQualifier></xades:SigPolicyQualifiers></xades:SignaturePolicyId></xades:SignaturePolicyIdentifier></xades:SignedSignatureProperties>`
    + `<xades:SignedDataObjectProperties><xades:DataObjectFormat ObjectReference="#${id}-ref0"><xades:MimeType>text/xml</xades:MimeType><xades:Encoding>UTF-8</xades:Encoding></xades:DataObjectFormat></xades:SignedDataObjectProperties></xades:SignedProperties>`
  const info = `<ds:SignedInfo><ds:CanonicalizationMethod Algorithm="${C14N}"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></ds:SignatureMethod>`
    + `<ds:Reference Id="${id}-ref0" URI=""><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></ds:Transform></ds:Transforms>${digestion(SHA256, b64(await resumen(bytes(antes + despues))))}</ds:Reference>`
    + `<ds:Reference Type="http://uri.etsi.org/01903#SignedProperties" URI="#${id}-signedprops"><ds:Transforms><ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms>`
    + `${digestion(SHA256, b64(await resumen(bytes(suelto(propiedades, 'xades:SignedProperties', [NS_DS, ns, NS_XADES])))))}</ds:Reference></ds:SignedInfo>`
  const valor = b64(new Uint8Array(await crypto.subtle.sign(RSA, clave, bytes(suelto(info, 'ds:SignedInfo', [NS_DS, ns])))))
  const xml = `${antes}<ds:Signature ${NS_DS} Id="${id}">${info}<ds:SignatureValue Id="${id}-sigvalue">${valor}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${b64(der)}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>`
    + `<ds:Object><xades:QualifyingProperties ${NS_XADES} Target="#${id}">${propiedades}</xades:QualifyingProperties></ds:Object></ds:Signature>${despues}`
  // Una clave que no corresponde al certificado daría una firma que nadie puede comprobar.
  if (!await firmaCorrecta(r, xml)) throw new Error('El certificado y su clave no se corresponden')
  return { xml, caduca: cert.hasta.toISOString() }
}

/** Firma correcta, hecha con el certificado que lleva dentro, y sobre los mismos datos que guarda la base. */
export async function firmaCorrecta(r: Firmable, xml: string): Promise<boolean> {
  try {
    const { antes, despues, ns } = partes(r)
    if (!xml.startsWith(`${antes}<ds:Signature `) || !xml.endsWith(`</ds:Signature>${despues}`)) return false
    const firma = xml.slice(antes.length, xml.length - despues.length)
    const trozo = (re: RegExp) => { const m = firma.match(re); if (!m) throw new Error('incompleta'); return m[1] }
    const info = trozo(/(<ds:SignedInfo>[\s\S]*<\/ds:SignedInfo>)/), props = trozo(/(<xades:SignedProperties [\s\S]*<\/xades:SignedProperties>)/)
    const der = deB64(trozo(/<ds:X509Certificate>([^<]+)</)), cert = leerCertificado(der)
    const digestos = [...info.matchAll(/<ds:DigestValue>([^<]+)</g)].map((m) => m[1])
    if (digestos.length !== 2 || digestos[0] !== b64(await resumen(bytes(antes + despues)))
      || digestos[1] !== b64(await resumen(bytes(suelto(props, 'xades:SignedProperties', [NS_DS, ns, NS_XADES]))))) return false
    if (!props.includes(`<xades:CertDigest>${digestion(SHA256, b64(await resumen(der)))}</xades:CertDigest>`)) return false
    const cuando = new Date(trozo(/<xades:SigningTime>([^<]+)</))
    if (cuando < cert.desde || cuando > cert.hasta) return false
    const clave = await crypto.subtle.importKey('spki', cert.clave, RSA, false, ['verify'])
    return await crypto.subtle.verify(RSA, clave, deB64(trozo(/<ds:SignatureValue [^>]*>([^<]+)</)), bytes(suelto(info, 'ds:SignedInfo', [NS_DS, ns])))
  } catch { return false }
}

export type Fila = { seq: number; registro: Firmable; huella: string; xml: string | null; previa: { seq: number; huella: string; generado: string } | null }
export type Hallazgo = { seq: number; tipo: string; detalle: string; factura: IdFactura | null; evento: EventoAnterior | null }
/** Huella, firma, cadena y fechas de cada registro (Orden, arts. 6 y 7). Los códigos son los de la AEAT. */
export async function comprobar(filas: Fila[], ahora = new Date()): Promise<Hallazgo[]> {
  const r: Hallazgo[] = []
  for (const f of filas) {
    const x = f.registro
    const mal = (tipo: string, detalle: string) => r.push({ seq: f.seq, tipo, detalle,
      factura: x.clase === 'evento' ? null : { nif: x.nif, numero: x.numero, fecha: x.fecha }, evento: x.clase === 'evento' ? { tipo: x.tipo, generado: x.generado, huella: x.huella } : null })
    if (await huella(x) !== x.huella || x.huella !== f.huella) mal('01', 'La huella no corresponde a los datos')
    if (!f.xml || !await firmaCorrecta(x, f.xml)) mal('02', 'La firma falta o no es correcta')
    if (f.seq > 1 && f.previa?.seq !== f.seq - 1) mal('04', 'Falta el registro anterior')
    else if ((x.anterior?.huella ?? null) !== (f.previa?.huella ?? null)) mal('08', 'No enlaza con el registro anterior')
    if (f.previa && Date.parse(x.generado) < Date.parse(f.previa.generado)) mal('11', 'Su hora es anterior a la del registro anterior')
    if (Date.parse(x.generado) > ahora.getTime() + 60_000) mal('13', 'Su hora es posterior a la actual')
  }
  return r
}
