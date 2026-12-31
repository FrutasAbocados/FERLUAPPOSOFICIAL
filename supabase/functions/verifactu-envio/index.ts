// Edge Function: verifactu-envio
// Envía a la Agencia Tributaria los registros pendientes, por orden y con la espera que marca cada respuesta.
// Lo despierta el cron cada minuto, solo si hay algo que enviar. Ninguna factura espera a este envío.
// Secretos: AEAT_CERT_PEM y AEAT_KEY_PEM (certificado de Ferlu); AEAT_CERT_SELLO=1 si es de sello de entidad.
import { destino, leerRespuesta, resultados, xmlEnvio, type Entorno, type Registro } from '../_shared/verifactu.ts'

const URL_BASE = Deno.env.get('SUPABASE_URL')!
const CLAVE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

async function rpc<T>(nombre: string, args: unknown = {}): Promise<T> {
  const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nombre}`, {
    method: 'POST', headers: { apikey: CLAVE, authorization: `Bearer ${CLAVE}`, 'content-type': 'application/json' },
    body: JSON.stringify(args), signal: AbortSignal.timeout(15_000),
  })
  if (!r.ok) throw new Error(`${nombre}: ${r.status}`)
  const t = await r.text()
  return (t ? JSON.parse(t) : null) as T
}

/** Solo el cron: la clave de servicio de Vault se comprueba con Auth, que no responde a ninguna otra. */
async function autorizado(req: Request): Promise<boolean> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return false
  if (token === CLAVE) return true
  const r = await fetch(`${URL_BASE}/auth/v1/admin/users?page=1&per_page=1`, { headers: { apikey: token, authorization: `Bearer ${token}` } })
  return r.ok
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405)
  if (!await autorizado(req)) return json({ error: 'No autorizado' }, 401)
  let reservado = false
  try {
    const cert = Deno.env.get('AEAT_CERT_PEM'), key = Deno.env.get('AEAT_KEY_PEM')
    const lote = await rpc<{ entorno: Entorno; incidencia: boolean; filas: { seq: number; registro: Registro }[] } | null>('verifactu_lote')
    if (!lote) return json({ enviados: 0 })
    reservado = true
    if (!cert || !key) throw new Error('Falta el certificado electrónico')
    const client = Deno.createHttpClient({ cert, key })
    try {
      const r = await fetch(destino(lote.entorno, Deno.env.get('AEAT_CERT_SELLO') === '1'), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000), client,
        headers: { 'content-type': 'text/xml; charset=utf-8', SOAPAction: '""' }, body: xmlEnvio(lote.filas.map((f) => f.registro), lote.incidencia),
      } as RequestInit)
      const respuesta = leerRespuesta(await r.text())
      const filas = resultados(lote.filas, respuesta.lineas)
      await rpc('verifactu_guardar_respuesta', { p_filas: filas, p_csv: respuesta.csv, p_espera: respuesta.espera })
      return json({ enviados: filas.length, rechazados: filas.filter((f) => f.estado === 'rechazado').length })
    } finally { client.close() }
  } catch (e) {
    // Sin detalles del certificado ni del XML. Lo pendiente sigue en la base y se reintenta solo.
    const motivo = (e instanceof Error ? e.message : 'error').replace(/-----[\s\S]*/g, '').slice(0, 200)
    if (reservado) await rpc('verifactu_fallo', { p_motivo: motivo }).catch(() => {})
    return json({ error: 'No enviado; se reintenta solo' }, 503)
  }
})
