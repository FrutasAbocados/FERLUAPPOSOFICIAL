// La función entera, con la base y Hacienda simuladas: qué manda, qué guarda y qué hace cuando algo falla.
import test from 'node:test'
import assert from 'node:assert/strict'

type Llamada = { url: string; body: string; client: unknown }
const secretos: Record<string, string> = { SUPABASE_URL: 'https://base.test', SUPABASE_SERVICE_ROLE_KEY: 'clave-de-prueba' }
let atender: (r: Request) => Promise<Response> = async () => new Response()
let cerrados = 0
Object.assign(globalThis, { Deno: {
  env: { get: (k: string) => secretos[k] }, serve: (f: typeof atender) => { atender = f },
  createHttpClient: (o: object) => ({ ...o, close: () => { cerrados++ } }),
} })
const ruta = '../supabase/functions/verifactu-envio/index.ts'
await import(ruta)

const registro = { clase: 'alta', tipo: 'F1', nif: 'B00000000', numero: 'F2027-00001', fecha: '02-01-2027', razon_social: 'EMISOR', fecha_operacion: null, descripcion: 'Venta',
  destinatario: { nombre: 'Cliente', nif: 'B12345674' }, rectifica: null, iva: [{ iva_pct: 4, base: 10, cuota: 0.4 }], cuota_total: '0.40', importe_total: '10.40', anterior: null,
  generado: '2027-01-02T08:00:00+01:00', huella: 'A'.repeat(64), sistema: { productor: 'P', productor_nif: '12345678Z', nombre: 'AbocadosOS', id: 'AO', version: '1.0.0', instalacion: 'AO-1' } }
const acepta = '<e:Envelope><e:Body><r:RespuestaRegFactuSistemaFacturacion><r:CSV>CSV-1</r:CSV><r:TiempoEsperaEnvio>60</r:TiempoEsperaEnvio><r:EstadoEnvio>Correcto</r:EstadoEnvio>'
  + '<r:RespuestaLinea><r:IDFactura><t:NumSerieFactura>F2027-00001</t:NumSerieFactura></r:IDFactura><r:EstadoRegistro>Correcto</r:EstadoRegistro></r:RespuestaLinea></r:RespuestaRegFactuSistemaFacturacion></e:Body></e:Envelope>'

async function vuelta({ lote = { entorno: 'pruebas', incidencia: false, filas: [{ seq: 1, registro }] } as unknown, hacienda = acepta, token = 'clave-de-prueba' } = {}) {
  const llamadas: Llamada[] = []
  globalThis.fetch = (async (url: string, o: RequestInit & { client?: unknown }) => {
    llamadas.push({ url: String(url), body: String(o?.body ?? ''), client: o?.client })
    if (String(url).includes('/auth/v1/')) return new Response('', { status: 401 })
    if (String(url).endsWith('/rpc/verifactu_lote')) return Response.json(lote)
    if (String(url).includes('/rpc/')) return new Response('1')
    if (hacienda === 'cae') throw new Error('connection reset')
    return new Response(hacienda)
  }) as typeof fetch
  const r = await atender(new Request('https://x.test', { method: 'POST', headers: { authorization: `Bearer ${token}` } }))
  return { status: r.status, llamadas, a: (s: string) => llamadas.filter((l) => l.url.includes(s)) }
}

test('sin certificado no llama a Hacienda, lo apunta y sigue pendiente', async () => {
  const v = await vuelta()
  assert.equal(v.status, 503)
  assert.equal(v.a('aeat.es').length, 0)
  assert.match(v.a('verifactu_fallo')[0].body, /Falta el certificado/)
})
test('con certificado: va a pruebas con él y guarda lo contestado', async () => {
  Object.assign(secretos, { AEAT_CERT_PEM: 'cert', AEAT_KEY_PEM: 'privada' })
  const v = await vuelta(), envio = v.a('aeat.es')
  assert.equal(v.status, 200)
  assert.equal(new URL(envio[0].url).host, 'prewww1.aeat.es')
  assert.ok(envio.length === 1 && envio[0].client && envio[0].body.includes('F2027-00001') && !envio[0].body.includes('privada'))
  assert.deepEqual(JSON.parse(v.a('guardar_respuesta')[0].body), { p_filas: [{ seq: 1, estado: 'aceptado', codigo: null, detalle: null }], p_csv: 'CSV-1', p_espera: 60 })
  assert.equal(cerrados, 1)
})
test('Hacienda caída o en mantenimiento: nada se da por enviado', async () => {
  for (const hacienda of ['cae', '<html>mantenimiento</html>']) {
    const v = await vuelta({ hacienda })
    assert.ok(v.status === 503 && v.a('verifactu_fallo').length === 1 && v.a('guardar_respuesta').length === 0)
  }
})
test('nada que enviar, o sin permiso: ni una llamada a Hacienda', async () => {
  const vacio = await vuelta({ lote: null })
  assert.ok(vacio.status === 200 && vacio.a('aeat.es').length === 0)
  const extrano = await vuelta({ token: 'otra' })
  assert.ok(extrano.status === 401 && extrano.a('/rpc/').length === 0)
})
