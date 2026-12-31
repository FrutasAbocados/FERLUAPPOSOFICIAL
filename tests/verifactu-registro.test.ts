import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { destino, leerRespuesta, resultados, xmlEnvio, xmlRegistro, type Alta } from '../supabase/functions/_shared/verifactu.ts'
import { htmlAlbaranesA4, normalizarAlbaran } from '../src/modules/pedidos-wa/lib/exportacion/albaranA4.ts'
import { textoDeclaracion, type EstadoVerifactu } from '../src/modules/facturacion/lib/declaracion.ts'
import { pdfDocumento } from '../src/modules/pedidos-wa/lib/exportacion/documentoPdf.ts'

const f1: Alta = {
  clase: 'alta', tipo: 'F1', nif: 'B00000000', numero: 'F2027-00001', fecha: '02-01-2027', razon_social: 'EMISOR & CÍA', fecha_operacion: null, descripcion: 'Venta',
  destinatario: { nombre: 'Cliente <uno>', nif: 'B12345674' }, rectifica: null, iva: [{ iva_pct: 4, base: 10, cuota: 0.4 }], cuota_total: '0.40', importe_total: '10.40',
  anterior: null, generado: '2027-01-02T08:00:00+01:00', huella: 'A'.repeat(64),
  sistema: { productor: 'PRODUCTOR', productor_nif: '12345678Z', nombre: 'AbocadosOS', id: 'AO', version: '1.0.0', instalacion: 'AO-1' },
}
const r1: Alta = { ...f1, tipo: 'R1', numero: 'R2027-00001', rectifica: { nif: f1.nif, numero: f1.numero, fecha: f1.fecha }, iva: [{ iva_pct: 4, base: -2, cuota: -0.08 }],
  cuota_total: '-0.08', importe_total: '-2.08', anterior: { nif: f1.nif, numero: f1.numero, fecha: f1.fecha, huella: f1.huella } }
const orden = (xml: string) => [...xml.matchAll(/<sum1:(\w+)>/g)].map((m) => m[1])
const linea = (n: string, estado: string, extra = '') => `<tikR:RespuestaLinea><tikR:IDFactura><tik:NumSerieFactura>${n}</tik:NumSerieFactura></tikR:IDFactura><tikR:EstadoRegistro>${estado}</tikR:EstadoRegistro>${extra}</tikR:RespuestaLinea>`
const resp = (...l: string[]) => `<env:Envelope><env:Body><tikR:RespuestaRegFactuSistemaFacturacion><tikR:CSV>A-1</tikR:CSV><tikR:TiempoEsperaEnvio>60</tikR:TiempoEsperaEnvio><tikR:EstadoEnvio>ParcialmenteCorrecto</tikR:EstadoEnvio>${l.join('')}</tikR:RespuestaRegFactuSistemaFacturacion></env:Body></env:Envelope>`

test('factura: orden de nodos del esquema, escapes y primer registro', () => {
  const x = xmlRegistro(f1)
  assert.deepEqual(orden(x), ['RegistroAlta', 'IDVersion', 'IDFactura', 'IDEmisorFactura', 'NumSerieFactura', 'FechaExpedicionFactura', 'NombreRazonEmisor', 'TipoFactura',
    'DescripcionOperacion', 'Destinatarios', 'IDDestinatario', 'NombreRazon', 'NIF', 'Desglose', 'DetalleDesglose', 'Impuesto', 'ClaveRegimen', 'CalificacionOperacion',
    'TipoImpositivo', 'BaseImponibleOimporteNoSujeto', 'CuotaRepercutida', 'CuotaTotal', 'ImporteTotal', 'Encadenamiento', 'PrimerRegistro', 'SistemaInformatico',
    'NombreRazon', 'NIF', 'NombreSistemaInformatico', 'IdSistemaInformatico', 'Version', 'NumeroInstalacion', 'TipoUsoPosibleSoloVerifactu', 'TipoUsoPosibleMultiOT',
    'IndicadorMultiplesOT', 'FechaHoraHusoGenRegistro', 'TipoHuella', 'Huella'])
  assert.ok(x.includes('EMISOR &amp; CÍA') && x.includes('Cliente &lt;uno&gt;') && x.includes('<sum1:TipoImpositivo>4.00<'))
})
test('rectificativa por diferencias, encadenada, y corrección de un rechazo', () => {
  const x = xmlRegistro({ ...r1, subsanacion: true, rechazo_previo: 'X' })
  assert.match(x, /<sum1:Subsanacion>S<.*<sum1:RechazoPrevio>X<.*<sum1:TipoFactura>R1<.*<sum1:TipoRectificativa>I<.*<sum1:IDFacturaRectificada>/)
  assert.ok(x.includes('<sum1:CuotaRepercutida>-0.08<') && x.includes(`<sum1:Huella>${f1.huella}</sum1:Huella></sum1:RegistroAnterior>`))
  assert.ok(xmlEnvio([f1, r1], true).includes('<sum1:Incidencia>S<') && !xmlEnvio([f1], false).includes('Incidencia'))
  assert.throws(() => xmlEnvio([], false))
})
test('anulación: orden de nodos del esquema', () => {
  const { nif, numero, fecha, razon_social, generado, huella, sistema } = f1
  const x = xmlRegistro({ clase: 'anulacion', nif, numero, fecha, razon_social, generado, huella, sistema, anterior: r1.anterior })
  assert.deepEqual(orden(x).slice(0, 8), ['RegistroAnulacion', 'IDVersion', 'IDFactura', 'IDEmisorFacturaAnulada', 'NumSerieFacturaAnulada', 'FechaExpedicionFacturaAnulada', 'Encadenamiento', 'RegistroAnterior'])
  assert.ok(!/Destinatarios|Desglose|undefined/.test(x))
})
const NADA = { ultima_at: null, registros: null, alarma_seq: null, alarma_at: null, alarma_detalle: null }
test('declaración responsable: los doce apartados, y borrador en pruebas', () => {
  const e = { entorno: 'pruebas' as const, instalacion: 'AO-1', productor: 'PRODUCTOR', productor_nif: '12345678Z', productor_direccion: 'Calle 1', activado_at: '2027-01-02T08:00:00Z', sistema: f1.sistema,
    fallando_desde: null, detalle: null, ultimo_ok_at: null, total: 0, pendientes: 0, con_errores: [], rechazados: [], modalidad: 'sin_envio' as const, certificado_caduca: null, eventos: 1,
    comprobaciones: { facturas: NADA, eventos: NADA } } satisfies EstadoVerifactu
  const t = textoDeclaracion(e)
  assert.deepEqual([...t.matchAll(/^([a-l])\) /gm)].map((m) => m[1]).join(''), 'abcdefghijkl')
  assert.ok(t.startsWith('BORRADOR') && !textoDeclaracion({ ...e, entorno: 'produccion' }).includes('BORRADOR') && !/undefined|null/.test(t))
})
test('la respuesta se empareja; lo no contestado sigue pendiente y lo raro no se da por enviado', () => {
  const filas = [{ seq: 1, registro: f1 }, { seq: 2, registro: r1 }, { seq: 3, registro: { ...f1, numero: 'F2027-00002' } }]
  const l = leerRespuesta(resp(linea('F2027-00001', 'Incorrecto', '<tikR:CodigoErrorRegistro>3000</tikR:CodigoErrorRegistro><tikR:RegistroDuplicado><tik:EstadoRegistroDuplicado>Correcta</tik:EstadoRegistroDuplicado><tik:CodigoErrorRegistro>9</tik:CodigoErrorRegistro></tikR:RegistroDuplicado>'),
    linea('R2027-00001', 'Incorrecto', '<tikR:CodigoErrorRegistro>1110</tikR:CodigoErrorRegistro><tikR:DescripcionErrorRegistro>NIF no v&#225;lido</tikR:DescripcionErrorRegistro>')))
  assert.deepEqual(resultados(filas, l.lineas).map((r) => [r.seq, r.estado, r.codigo]), [[1, 'aceptado', '3000'], [2, 'rechazado', '1110']])
  assert.equal(l.lineas[1].detalle, 'NIF no válido')
  assert.throws(() => leerRespuesta('<html>mantenimiento</html>'), /no aceptó/)
  assert.throws(() => leerRespuesta(resp(linea('X', 'Otro'))), /incompleta/)
  assert.throws(() => resultados(filas, []), /no corresponde/)
})
test('pruebas y producción no se cruzan', () => {
  assert.equal(new URL(destino('pruebas', false)).host, 'prewww1.aeat.es')
  assert.equal(new URL(destino('produccion', true)).host, 'www10.agenciatributaria.gob.es')
})
test('el papel lleva QR solo si la factura lo trae', async () => {
  const doc = { numero: 'F2027-00001', clase: 'factura', fecha_documento: '2027-01-02', cliente: { nombre: 'Cliente de prueba SL', comercial: 'Bar Prueba', nif: 'B12345674', direccion: 'Calle Inventada 1', cp: '29640', poblacion: 'Fuengirola', provincia: 'Málaga' },
    lineas: [{ id: '1', producto: 'Tomate', unidad: 'kg', cantidad_pedida: 5, cantidad: 5, precio: 2, iva_pct: 4, base: 10 }], iva: [{ iva_pct: 4, base: 10, cuota: 0.4 }], base: 10, cuota: 0.4, total: 10.4 }
  const qr = 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR?nif=B22560510&numserie=F2027-00001&fecha=02-01-2027&importe=10.40'
  const con = normalizarAlbaran({ ...doc, verifactu: { entorno: 'pruebas', qr } }), sin = normalizarAlbaran(doc)
  const html = htmlAlbaranesA4([con])
  assert.ok(html.includes('QR tributario:') && html.includes('VERI*FACTU') && !htmlAlbaranesA4([sin]).includes('QR tributario:'))
  const sinEnvio = htmlAlbaranesA4([normalizarAlbaran({ ...doc, verifactu: { entorno: 'pruebas', modalidad: 'sin_envio', qr } })])
  assert.ok(sinEnvio.includes('QR tributario:') && !sinEnvio.includes('VERI*FACTU'), 'sin envío, la frase no puede salir')
  assert.ok(!/PRUEBA/.test(htmlAlbaranesA4([sin])), 'sin marcas del ensayo')
  const pdf = await pdfDocumento(con)
  if (process.env.SALIDA) { writeFileSync(`${process.env.SALIDA}/vf.pdf`, pdf); writeFileSync(`${process.env.SALIDA}/vf.html`, html.replace(/<script>.*<\/script>/, '')) }
  assert.ok(pdf.length > (await pdfDocumento(sin)).length)
})
