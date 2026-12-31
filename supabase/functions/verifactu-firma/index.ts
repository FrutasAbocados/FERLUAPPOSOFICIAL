// Edge Function: verifactu-firma (modalidad NO VERI*FACTU: los registros se guardan firmados y no se envían).
// * firmar: la llama la propia base dentro de la operación que crea la factura. Sin firma no hay factura.
// * comprobar: huellas, firmas, cadena y fechas. Cada noche, y cuando lo pide administración.
// * requerimiento: solo si Hacienda los pide y administración lo ordena; van tal y como se firmaron.
// Secretos: AEAT_CERT_PEM y AEAT_KEY_PEM (certificado de Ferlu); AEAT_CERT_SELLO=1 si es de sello de entidad.
import { comprobar, firmar, type Fila, type Firmable, type Hallazgo } from '../_shared/firma.ts'
import { destino, leerRespuesta, xmlRequerimiento, type Entorno, type Registro } from '../_shared/verifactu.ts'

const URL_BASE = Deno.env.get('SUPABASE_URL')!
const CLAVE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type' }
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } })
const POR_VUELTA = 500
type Que = 'facturas' | 'eventos'

async function rpc<T>(nombre: string, args: unknown = {}, clave = CLAVE): Promise<T> {
  const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nombre}`, {
    method: 'POST', headers: { apikey: CLAVE, authorization: `Bearer ${clave}`, 'content-type': 'application/json' },
    body: JSON.stringify(args), signal: AbortSignal.timeout(20_000),
  })
  if (!r.ok) throw new Error(`${nombre}: ${r.status}`)
  const t = await r.text()
  return (t ? JSON.parse(t) : null) as T
}

/** «sistema» es la base o el cron; «admin», una persona de administración con su sesión. */
async function quien(req: Request): Promise<'sistema' | 'admin' | null> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return null
  if (token === CLAVE) return 'sistema'
  if (await rpc<boolean>('is_admin', {}, token).catch(() => false) === true) return 'admin'
  const r = await fetch(`${URL_BASE}/auth/v1/admin/users?page=1&per_page=1`, { headers: { apikey: token, authorization: `Bearer ${token}` } })
  return r.ok ? 'sistema' : null
}

function certificado() {
  const cert = Deno.env.get('AEAT_CERT_PEM'), key = Deno.env.get('AEAT_KEY_PEM')
  if (!cert || !key) throw new Error('Falta el certificado electrónico')
  return { cert, key }
}

type Tramo = { entorno: Entorno; filas: Fila[] }
async function* tramos(que: Que, desde: string | null, hasta: string | null): AsyncGenerator<Tramo> {
  for (let tras = 0; ;) {
    const t = await rpc<Tramo>('verifactu_tramo', { p_que: que, p_desde: desde, p_hasta: hasta, p_tras: tras, p_limite: POR_VUELTA })
    if (t.filas.length) yield t
    if (t.filas.length < POR_VUELTA) return
    tras = t.filas[t.filas.length - 1].seq
  }
}

async function revisar(que: Que, desde: string | null, hasta: string | null) {
  const hallazgos: Hallazgo[] = []
  let registros = 0, primero = 0, ultimo = 0
  for await (const t of tramos(que, desde, hasta)) {
    hallazgos.push(...await comprobar(t.filas))
    registros += t.filas.length
    primero ||= t.filas[0].seq
    ultimo = t.filas[t.filas.length - 1].seq
  }
  await rpc('verifactu_comprobado', { p_que: que, p_registros: registros, p_primero: primero, p_ultimo: ultimo, p_hallazgos: hallazgos })
  return { registros, hallazgos: hallazgos.slice(0, 50), total: hallazgos.length }
}

async function requerimiento(referencia: string, desde: string, hasta: string) {
  const { cert, key } = certificado()
  const lotes: Tramo[] = []
  for await (const t of tramos('facturas', desde, hasta)) lotes.push(t)
  if (!lotes.length) throw new Error('No hay registros en esas fechas')
  const client = Deno.createHttpClient({ cert, key })
  let enviados = 0
  const rechazados: string[] = []
  try {
    for (const [i, t] of lotes.entries()) {
      const r = await fetch(destino(t.entorno, Deno.env.get('AEAT_CERT_SELLO') === '1', 'Requerimiento'), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000), client, headers: { 'content-type': 'text/xml; charset=utf-8', SOAPAction: '""' },
        body: xmlRequerimiento(t.filas.map((f) => f.registro as Registro), t.filas.map((f) => f.xml ?? ''), referencia, i === lotes.length - 1),
      } as RequestInit)
      const respuesta = leerRespuesta(await r.text())
      enviados += t.filas.length
      rechazados.push(...respuesta.lineas.filter((l) => l.estado === 'Incorrecto').map((l) => `${l.numero}: ${l.detalle ?? l.codigo ?? ''}`))
      if (i < lotes.length - 1) await new Promise((ok) => setTimeout(ok, Math.min(respuesta.espera, 60) * 1000))
    }
  } finally {
    client.close()
    if (enviados) await rpc('verifactu_evento_otros', { p_otros: `Requerimiento ${referencia}: ${enviados} registros enviados` })
  }
  return { enviados, rechazados: rechazados.slice(0, 50) }
}

const DIA = /^\d{4}-\d{2}-\d{2}$/
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405)
  const autor = await quien(req).catch(() => null)
  if (!autor) return json({ error: 'No autorizado' }, 401)
  try {
    const b = await req.json() as { accion?: string; registro?: Firmable; que?: Que; desde?: string; hasta?: string; referencia?: string }
    const desde = DIA.test(b.desde ?? '') ? b.desde! : null, hasta = DIA.test(b.hasta ?? '') ? b.hasta! : null
    if (b.accion === 'firmar' && autor === 'sistema' && b.registro) return json(await firmar(b.registro, certificado()))
    // El repaso de cada noche mira los últimos días; el que pide una persona, siempre todo.
    if (b.accion === 'comprobar') {
      const inicio = autor === 'sistema' ? desde : null
      return json({ facturas: await revisar('facturas', inicio, null), eventos: await revisar('eventos', inicio, null) })
    }
    if (b.accion === 'requerimiento' && autor === 'admin') {
      if (!desde || !hasta) throw new Error('Faltan las fechas')
      return json(await requerimiento((b.referencia ?? '').trim(), desde, hasta))
    }
    return json({ error: 'Petición no válida' }, 400)
  } catch (e) {
    // Sin detalles del certificado ni del registro.
    return json({ error: (e instanceof Error ? e.message : 'error').replace(/-----[\s\S]*/g, '').slice(0, 200) }, 503)
  }
})
