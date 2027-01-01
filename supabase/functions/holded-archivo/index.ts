// Edge Function: holded-archivo
// Copia de los documentos originales de Holded al bucket privado `holded-archivo` antes de darlo
// de baja. Solo lee de Holded. Solo la puede llamar service_role (cron).
// { modo: 'listar', desde, hasta, tipos? } apunta los documentos en la tabla holded_archivo.
// { modo: 'descargar' }                    baja PDF pendientes durante unos 50 s.
// { modo: 'adjuntos' }                     baja el original del proveedor de las compras.
// { modo: 'ver', url }                     enseña qué responde Holded (solo lectura), para diagnosticar.

const V1 = 'https://api.holded.com/api/invoicing/v1/documents'
const URL_BASE = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const KEY = Deno.env.get('HOLDED_API_KEY') ?? ''
const BUCKET = 'holded-archivo'
const TIPOS = ['invoice', 'salesreceipt', 'waybill', 'creditnote', 'purchase', 'purchaserefund']
const DURACION_MS = 50_000
const RITMO_MS = 600
const PARALELO = 4

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void }

const db = { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))
const madrid = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' })

interface Doc { id: string; docNumber?: string; contactName?: string; date?: number; total?: number }
interface Fila { id: string; doc_type: string; numero: string | null; fecha: string | null }

class Frenar extends Error {}

const limites: Record<string, string> = {}
async function holded(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { key: KEY, accept: 'application/json' }, signal: AbortSignal.timeout(25_000) })
  for (const [k, v] of res.headers) if (k.startsWith('x-ratelimit') || k.startsWith('x-api-') || k === 'retry-after') limites[k] = v
  if (res.status === 429) { await res.body?.cancel(); throw new Frenar(`429 ${JSON.stringify(limites)}`) }
  return res
}

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${URL_BASE}/rest/v1/${path}`, { ...init, headers: { ...db, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`${path.split('?')[0]} ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res
}

// Holded corta en 500 por respuesta: si llega llena, se parte el rango.
async function listar(tipo: string, a: number, b: number): Promise<Doc[]> {
  const res = await holded(`${V1}/${tipo}?starttmp=${a}&endtmp=${b}&sort=created-desc`)
  const texto = await res.text()
  if (!res.ok) throw new Error(`listar ${tipo} ${res.status}: ${texto.slice(0, 120)}`)
  const docs = JSON.parse(texto)
  if (!Array.isArray(docs)) throw new Error(`listar ${tipo}: respuesta inesperada`)
  if (docs.length < 500) return docs
  if (b - a < 7200) throw new Error(`listar ${tipo}: más de 500 en dos horas`)
  const m = Math.floor((a + b) / 2)
  return [...await listar(tipo, a, m), ...await listar(tipo, m + 1, b)]
}

const limpio = (s: string) => s.normalize('NFD').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80)
const ruta = (f: Fila, carpeta: string, nombre: string) => `${carpeta}/${(f.fecha ?? 'sin-fecha').slice(0, 4)}/${nombre}`

async function guardar(path: string, bytes: Uint8Array<ArrayBuffer>, mime: string) {
  const res = await fetch(`${URL_BASE}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST', body: bytes, signal: AbortSignal.timeout(25_000),
    headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': mime, 'x-upsert': 'true' },
  })
  if (!res.ok) throw new Error(`guardar ${res.status}: ${(await res.text()).slice(0, 150)}`)
  await res.body?.cancel()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (x) => x.toString(16).padStart(2, '0')).join('')
}

const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b)
function deBase64(data: string): Uint8Array<ArrayBuffer> {
  const t = atob(data)
  const b = new Uint8Array(t.length)
  for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i)
  return b
}

// Holded pega las cabeceras del archivo delante del PDF («content-length: 172872\\naccept-ranges…%PDF-»).
// Se quitan y su content-length sirve para saber que ha llegado entero.
function soloPdf(b: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const inicio = latin(b.slice(0, 4096))
  const i = inicio.indexOf('%PDF-')
  if (i < 0) throw new Error(`no es un pdf: ${inicio.slice(0, 120)}`)
  const pdf = b.slice(i)
  const largo = i ? inicio.slice(0, i).match(/content-length: (\d+)/i) : null
  const entero = largo ? Number(largo[1]) === pdf.length : latin(pdf.slice(-1024)).includes('%%EOF')
  if (!entero) throw new Error(`pdf incompleto (${pdf.length} de ${largo?.[1] ?? '?'} bytes)`)
  return pdf
}

async function bajarPdf(f: Fila) {
  const res = await holded(`${V1}/${f.doc_type}/${f.id}/pdf`)
  const texto = await res.text()
  if (!res.ok) throw new Error(`pdf ${res.status}: ${texto.slice(0, 120)}`)
  const data = JSON.parse(texto)?.data
  if (typeof data !== 'string') throw new Error(`pdf sin contenido: ${texto.slice(0, 120)}`)
  const bytes = soloPdf(deBase64(data))
  const path = ruta(f, f.doc_type, `${limpio(f.numero || 'sin-numero')}_${f.id}.pdf`)
  const sha256 = await guardar(path, bytes, 'application/pdf')
  return { path, bytes: bytes.length, sha256, estado: 'guardado', error: null }
}

const tipoDe = (b: Uint8Array) =>
  String.fromCharCode(...b.slice(0, 5)) === '%PDF-' ? 'application/pdf'
    : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg'
      : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : 'application/octet-stream'

async function bajarAdjuntos(f: Fila) {
  const base = `${V1}/${f.doc_type}/${f.id}/attachments`
  const res = await holded(`${base}/list`)
  const texto = await res.text()
  if (!res.ok) throw new Error(`adjuntos ${res.status}: ${texto.slice(0, 120)}`)
  const nombres = JSON.parse(texto)?.attachments
  if (!Array.isArray(nombres) || nombres.some((n) => typeof n !== 'string' || !n)) throw new Error(`adjuntos: respuesta inesperada ${texto.slice(0, 160)}`)
  const adjuntos = []
  for (const nombre of nombres as string[]) {
    const r = await holded(`${base}/get?fileName=${encodeURIComponent(nombre)}`)
    const cuerpo = await r.text()
    if (!r.ok) throw new Error(`adjunto ${r.status}: ${cuerpo.slice(0, 120)}`)
    const data = JSON.parse(cuerpo)?.data
    if (typeof data !== 'string' || !data) throw new Error(`adjunto sin contenido: ${cuerpo.slice(0, 120)}`)
    let bytes = deBase64(data)
    if (/^content-length: /i.test(latin(bytes.slice(0, 20)))) bytes = soloPdf(bytes)
    const mime = tipoDe(bytes)
    const path = ruta(f, 'compras-originales', `${f.id}_${adjuntos.length + 1}_${limpio(nombre)}`)
    adjuntos.push({ nombre, mime, path, bytes: bytes.length, sha256: await guardar(path, bytes, mime) })
  }
  return { adjuntos, adjuntos_estado: adjuntos.length ? 'guardado' : 'sin_adjunto', adjuntos_error: null }
}

async function tanda(modo: 'descargar' | 'adjuntos', tope: number) {
  const fin = Date.now() + DURACION_MS
  const campo = modo === 'descargar' ? 'error' : 'adjuntos_error'
  let hechos = 0, fallos = 0, frenado: string | null = null
  const filas = await (await rest('rpc/holded_archivo_tomar', { method: 'POST', body: JSON.stringify({ p_modo: modo, p_n: tope }) })).json() as Fila[]
  const cola = [...filas]
  let turno = Date.now()
  await Promise.all(Array.from({ length: PARALELO }, async () => {
    while (cola.length && !frenado && Date.now() < fin) {
      const f = cola.shift()!
      turno = Math.max(Date.now(), turno + RITMO_MS)
      await espera(turno - Date.now())
      let cambio: Record<string, unknown>
      try {
        cambio = modo === 'descargar' ? await bajarPdf(f) : await bajarAdjuntos(f)
        hechos++
      } catch (e) {
        if (e instanceof Frenar) frenado = e.message
        else fallos++
        cambio = { [campo]: String((e as Error).message ?? e).slice(0, 300) }
      }
      await rest(`holded_archivo?id=eq.${encodeURIComponent(f.id)}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ ...cambio, tomado_at: null }) })
    }
  }))
  if (cola.length) await rest(`holded_archivo?id=in.(${cola.map((f) => `"${f.id}"`).join(',')})`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ tomado_at: null }) })
  return { tomados: filas.length, hechos, fallos, frenado, limites }
}

function rol(req: Request): string {
  try {
    const p = (req.headers.get('authorization') ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return String(JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4))).role ?? '')
  } catch { return '' }
}

Deno.serve(async (req) => {
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } })
  // PostgREST comprueba la firma del token, esté como esté verify_jwt.
  if (rol(req) !== 'service_role') return json({ error: 'no permitido' }, 403)
  const firma = await fetch(`${URL_BASE}/rest/v1/holded_archivo?select=id&limit=1`, { headers: { apikey: SERVICE, authorization: req.headers.get('authorization')! } })
  await firma.body?.cancel()
  if (!firma.ok) return json({ error: 'no permitido' }, 403)
  if (!KEY) return json({ error: 'falta la clave de Holded' }, 500)
  try {
    const b = await req.json()
    if (b.modo === 'listar') {
      const a = Math.floor(Date.parse(`${b.desde}T00:00:00Z`) / 1000) - 10800
      const z = Math.floor(Date.parse(`${b.hasta}T23:59:59Z`) / 1000) + 10800
      const cuenta: Record<string, number> = {}
      for (const tipo of (b.tipos ?? TIPOS) as string[]) {
        if (!TIPOS.includes(tipo)) continue
        const docs = await listar(tipo, a, z)
        cuenta[tipo] = docs.length
        const filas = [...new Map(docs.map((d) => [d.id, d])).values()].map((d) => ({
          id: d.id, doc_type: tipo, numero: d.docNumber || null, contacto: d.contactName || null,
          fecha: d.date ? madrid.format(new Date(d.date * 1000)) : null, total: d.total ?? null,
        }))
        for (let i = 0; i < filas.length; i += 500) {
          await rest('holded_archivo?on_conflict=id', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(filas.slice(i, i + 500)) })
        }
      }
      return json({ modo: 'listar', desde: b.desde, hasta: b.hasta, cuenta, limites })
    }
    if (b.modo === 'descargar' || b.modo === 'adjuntos') {
      const trabajo = tanda(b.modo, Math.min(Number(b.tope ?? 90), 200))
      if (b.esperar) return json({ modo: b.modo, ...await trabajo })
      // Se contesta enseguida: pg_net atiende por lotes y una llamada larga retrasaría los demás avisos de la app.
      EdgeRuntime.waitUntil(trabajo.then((x) => console.log(JSON.stringify(x)), (e) => console.error(String(e))))
      return json({ modo: b.modo, en_marcha: true }, 202)
    }
    if (b.modo === 'ver') {
      const url = String(b.url)
      if (!url.startsWith(`${V1}/`)) return json({ error: 'dirección no permitida' }, 400)
      const res = await holded(url)
      return json({ estado: res.status, tipo: res.headers.get('content-type'), texto: (await res.text()).slice(0, 600), limites })
    }
    return json({ error: 'modo desconocido' }, 400)
  } catch (e) {
    return json({ error: String((e as Error).message ?? e).slice(0, 400), limites }, 500)
  }
})
