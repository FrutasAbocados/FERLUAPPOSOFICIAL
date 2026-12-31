// Registros firmados sin envío. La firma se comprueba aquí con herramientas ajenas al código: xmllint canoniza y openssl verifica.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { comprobar, firmaCorrecta, firmar, huella, leerCertificado, type Evento, type Fila, type Firmable } from '../supabase/functions/_shared/firma.ts'
import { destino, xmlRequerimiento, type Alta, type Registro } from '../supabase/functions/_shared/verifactu.ts'

const dir = mkdtempSync(join(tmpdir(), 'firma-'))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
const openssl = (...a: string[]) => execFileSync('openssl', a, { stdio: ['ignore', 'pipe', 'pipe'] })
const nuevo = (n: string, ...extra: string[]) => {
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, `${n}.key`), '-out', join(dir, `${n}.pem`), '-subj', '/C=ES/O=PRUEBA \\, SL/OU=Inventado/CN=PRUEBA ÑANDÚ', '-utf8', ...extra)
  return { cert: readFileSync(join(dir, `${n}.pem`), 'utf8'), key: readFileSync(join(dir, `${n}.key`), 'utf8') }
}
const cert = nuevo('a', '-days', '30'), otro = nuevo('b', '-days', '30')

const sistema = { productor: 'PRODUCTOR', productor_nif: '12345678Z', nombre: 'AbocadosOS', id: 'AO', version: '1.1.0', instalacion: 'AO-1', solo_verifactu: 'N' as const }
const conHuella = async <T extends Firmable>(r: T): Promise<T> => ({ ...r, huella: await huella(r) })
const alta = await conHuella<Alta>({ clase: 'alta', tipo: 'F1', nif: 'B00000000', numero: 'F2027-00001', fecha: '02-01-2027', razon_social: 'EMISOR & CÍA', fecha_operacion: null, descripcion: 'Venta "a" \'b\'\tc',
  destinatario: { nombre: 'Cliente <uno> ñ', nif: 'B12345674' }, rectifica: null, iva: [{ iva_pct: 4, base: 10, cuota: 0.4 }], cuota_total: '0.40', importe_total: '10.40', anterior: null,
  generado: '2026-12-30T08:00:00+01:00', huella: '', sistema })
const anulacion = await conHuella<Registro>({ clase: 'anulacion', nif: alta.nif, numero: alta.numero, fecha: alta.fecha, razon_social: 'EMISOR', generado: '2026-12-30T08:01:00+01:00', huella: '', sistema,
  anterior: { nif: alta.nif, numero: alta.numero, fecha: alta.fecha, huella: alta.huella } })
const fh = { nif: alta.nif, numero: alta.numero, fecha: alta.fecha, huella: alta.huella }, ea = { tipo: '01', generado: '2026-12-30T08:00:00+01:00', huella: 'A'.repeat(64) }
const evento = (tipo: string, datos: Evento['datos'], anterior: Evento['anterior'] = ea) =>
  conHuella<Evento>({ clase: 'evento', tipo, nif: 'B00000000', razon_social: 'EMISOR', generado: '2026-12-30T09:00:00+01:00', huella: '', anterior, otros: tipo === '90' ? 'Otro & más' : null, datos, sistema })
const eventos = [
  await evento('01', null, null), await evento('02', null), await evento('03', { registros: 3 }), await evento('05', { registros: 2 }),
  await evento('04', { tipo: '02', detalle: 'La firma no es correcta', factura: fh }), await evento('06', { tipo: '08', detalle: 'No enlaza', evento: ea }),
  await evento('08', { desde: ea.generado, hasta: ea.generado, numero: 2, inicial: fh, final: fh, altas: 1, cuota: '0.40', importe: '10.40', anulaciones: 1 }),
  await evento('09', { desde: ea.generado, hasta: ea.generado, numero: 2, inicial: ea, final: ea }),
  await evento('10', { tipos: [{ tipo: '01', numero: 1 }], inicial: fh, final: fh, altas: 1, cuota: '0.40', importe: '10.40', anulaciones: 0 }),
  await evento('10', { tipos: [{ tipo: '10', numero: 1 }], inicial: null, final: null, altas: 0, cuota: '0.00', importe: '0.00', anulaciones: 0 }), await evento('90', null)]
const c14n = (xml: string) => { const f = join(dir, 'x.xml'); writeFileSync(f, xml); return execFileSync('xmllint', ['--c14n', f]).toString() }
const sha = (s: string) => { const f = join(dir, 's'); writeFileSync(f, s); return openssl('dgst', '-sha256', '-binary', f).toString('base64') }

test('la firma vale fuera de aquí: xmllint canoniza y openssl la verifica', async () => {
  for (const r of [alta, anulacion, ...eventos]) {
    const { xml } = await firmar(r, cert)
    assert.equal(c14n(xml), xml, 'lo guardado ya es canónico')
    const firma = xml.match(/<ds:Signature [\s\S]*<\/ds:Signature>/)![0], ns = xml.match(/xmlns:(?:sum1|sf)="[^"]+"/)![0]
    const [doc, props] = [...firma.matchAll(/<ds:DigestValue>([^<]+)</g)].map((m) => m[1])
    assert.equal(doc, sha(c14n(xml.replace(firma, ''))), 'huella del documento')
    // El trozo suelto hereda los espacios de nombres: se le ponen y que los ordene xmllint.
    const ds = 'xmlns:ds="http://www.w3.org/2000/09/xmldsig#"', xa = 'xmlns:xades="http://uri.etsi.org/01903/v1.3.2#"'
    assert.equal(props, sha(c14n(firma.match(/<xades:SignedProperties [\s\S]*<\/xades:SignedProperties>/)![0].replace('SignedProperties ', `SignedProperties ${xa} ${ns} ${ds} `))), 'huella de las propiedades')
    writeFileSync(join(dir, 'info'), c14n(firma.match(/<ds:SignedInfo>[\s\S]*<\/ds:SignedInfo>/)![0].replace('SignedInfo>', `SignedInfo ${ns} ${ds}>`)))
    writeFileSync(join(dir, 'sig'), Buffer.from(firma.match(/<ds:SignatureValue [^>]*>([^<]+)</)![1], 'base64'))
    openssl('x509', '-in', join(dir, 'a.pem'), '-pubkey', '-noout', '-out', join(dir, 'pub'))
    assert.match(openssl('dgst', '-sha256', '-verify', join(dir, 'pub'), '-signature', join(dir, 'sig'), join(dir, 'info')).toString(), /Verified OK/)
    if (process.env.GUARDAR_XML) writeFileSync(join(process.env.GUARDAR_XML, `${r.clase}-${r.clase === 'evento' ? r.tipo + r.huella.slice(0, 4) : ''}.xml`), xml)
  }
})
test('huellas: los ejemplos oficiales de la AEAT', async () => {
  const b = { ...alta, nif: '89890001K', numero: '12345678/G33', fecha: '01-01-2024', cuota_total: '12.35', importe_total: '123.45', generado: '2024-01-01T19:20:30+01:00' }
  assert.equal(await huella(b), '3C464DAF61ACB827C65FDA19F352A4E3BDC2C640E9E9FC4CC058073F38F12F60')
  assert.equal(await huella({ ...anulacion, nif: '89890001K', numero: '12345679/G34', fecha: '01-01-2024', generado: '2024-01-01T19:20:40+01:00',
    anterior: { ...fh, huella: 'F7B94CFD8924EDFF273501B01EE5153E4CE8F259766F88CF6ACB8935802A2B97' } }), '177547C0D57AC74748561D054A9CEC14B4C4EA23D1BEFD6F2E69E3A388F90C68')
})
test('el certificado se lee igual que con openssl', () => {
  const c = leerCertificado(Buffer.from(cert.cert.replace(/-----[^-]+-----|\s/g, ''), 'base64'))
  assert.equal(c.emisor, 'CN=PRUEBA ÑANDÚ,OU=Inventado,O=PRUEBA \\, SL,C=ES')
  assert.equal(BigInt(c.serie), BigInt(`0x${openssl('x509', '-in', join(dir, 'a.pem'), '-noout', '-serial').toString().trim().split('=')[1]}`))
  assert.equal(c.hasta.getTime(), Date.parse(openssl('x509', '-in', join(dir, 'a.pem'), '-noout', '-enddate').toString().split('=')[1]))
})
test('no firma con un certificado caducado, cambiado o que falta, ni un registro alterado', async () => {
  await assert.rejects(firmar(alta, cert, new Date('2030-01-01')), /caducado/)
  await assert.rejects(firmar(alta, { cert: cert.cert, key: otro.key }), /no se corresponden/)
  await assert.rejects(firmar(alta, { cert: '', key: cert.key }), /Falta el certificado/)
  await assert.rejects(firmar(alta, { cert: cert.cert, key: 'basura' }), /no se puede leer/)
  await assert.rejects(firmar({ ...alta, importe_total: '99.00' }, cert), /huella/)
})
test('cualquier cambio posterior se detecta', async () => {
  const { xml } = await firmar(alta, cert)
  assert.ok(await firmaCorrecta(alta, xml))
  for (const x of [xml.replace('10.40', '10.41'), xml.replace('Encoding>UTF-8', 'Encoding>UTF-9'), xml.replace(/(SignatureValue Id="[^"]+">)./, '$1/'), `${xml} `, '', (await firmar(anulacion, cert)).xml]) assert.ok(!await firmaCorrecta(alta, x))
  assert.ok(!await firmaCorrecta({ ...alta, destinatario: { ...alta.destinatario, nombre: 'Otro' } }, xml), 'la base cambiada y el XML no')
})
test('la comprobación señala huella, firma, hueco, cadena y fechas', async () => {
  const ahora = new Date('2026-12-30T10:00:00+01:00')
  const f1: Fila = { seq: 1, registro: alta, huella: alta.huella, xml: (await firmar(alta, cert)).xml, previa: null }
  const f2: Fila = { seq: 2, registro: anulacion, huella: anulacion.huella, xml: (await firmar(anulacion, cert)).xml, previa: { seq: 1, huella: alta.huella, generado: alta.generado } }
  const tipos = async (...f: Fila[]) => (await comprobar(f, ahora)).map((h) => h.tipo).join()
  assert.equal(await tipos(f1, f2), '')
  assert.equal(await tipos({ ...f1, huella: 'B'.repeat(64) }), '01')
  assert.equal(await tipos({ ...f1, xml: null }), '02')
  assert.equal(await tipos({ ...f2, seq: 3 }), '04')
  assert.equal(await tipos({ ...f2, previa: { ...f2.previa!, huella: 'C'.repeat(64) } }), '08')
  assert.equal(await tipos({ ...f2, previa: { ...f2.previa!, generado: '2026-12-30T09:00:00+01:00' } }), '11')
  assert.equal((await comprobar([f1], new Date('2026-12-30T07:00:00+01:00'))).map((h) => h.tipo).join(), '13')
})
test('requerimiento: los registros van exactamente como se firmaron', async () => {
  const { xml } = await firmar(alta, cert)
  const x = xmlRequerimiento([alta], [xml], 'REQ-1', true)
  assert.ok(x.includes(`<sum:RegistroFactura>${xml}</sum:RegistroFactura>`) && x.includes('<sum1:RefRequerimiento>REQ-1<') && x.includes('<sum1:FinRequerimiento>S<') && !x.includes('RemisionVoluntaria'))
  assert.throws(() => xmlRequerimiento([alta], [''], 'REQ-1', true), /firmado/)
  assert.throws(() => xmlRequerimiento([alta], [xml], '<x>', true), /referencia/)
  assert.ok(destino('pruebas', false, 'Requerimiento').startsWith('https://prewww1.aeat.es/') && destino('pruebas', false, 'Requerimiento').endsWith('/RequerimientoSOAP'))
  if (process.env.GUARDAR_XML) writeFileSync(join(process.env.GUARDAR_XML, 'sobre.xml'), x)
})
