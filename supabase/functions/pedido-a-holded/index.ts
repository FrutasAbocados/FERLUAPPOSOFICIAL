// Edge Function: pedido-a-holded
// Sube un pedido WA a Holded como factura (invoice) o albarán (waybill) según
// pedidos_wa_clientes.holded_doc_type. Idempotente vía pedidos_wa.holded_invoice_id.
//
// Body: { pedido_id: uuid, dry_run?: boolean, auto?: boolean, sincronizar?: boolean }
// sincronizar: pasa a Holded lo pesado en la nave (lo puede pedir cualquier trabajador).
// Auth: admin_full | admin_op | responsable, o JWT service_role (trigger/cron).

import { siguienteNumeroFactura } from './numeracion.ts'

// ── inline de _shared/holded.ts ──────────────────────────────────────────────
const HOLDED_BASE = 'https://api.holded.com/api/invoicing/v1/documents'
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const HOLDED_KEY   = Deno.env.get('HOLDED_API_KEY') || ''
const dbHeaders = {
  apikey: SERVICE_KEY,
  authorization: `Bearer ${SERVICE_KEY}`,
  'content-type': 'application/json',
}
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
function jsonRes(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj, null, 2), {
    status, headers: { ...cors, 'content-type': 'application/json' },
  })
}
function fechaSiguienteUnixMadrid(fechaIso: string): number {
  const d = new Date(fechaIso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + 1)
  return Math.floor(d.getTime() / 1000)
}

function generarLoteAleatorio(fechaIso: string): string {
  const d = fechaIso.replace(/-/g, '')
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `LT-${d}-${rand}`
}

// El número sale del mayor de la serie entre las últimas facturas de Holded y
// las ya sincronizadas en la base (por si el listado de Holded no las trae).
async function getNextInvoiceNum(): Promise<string | null> {
  try {
    const [res, db] = await Promise.all([
      fetch(`${HOLDED_BASE}/invoice?limit=100`, { headers: { key: HOLDED_KEY, accept: 'application/json' } }),
      fetch(`${SUPABASE_URL}/rest/v1/manager_facturas?tipo=eq.VENTA&doc_number=like.F*&select=doc_number&order=fecha.desc&limit=500`, { headers: dbHeaders }),
    ])
    if (!res.ok) return null
    const docs = await res.json() as Array<{ docNumber?: string }>
    const filas = db.ok ? await db.json() as Array<{ doc_number?: string }> : []
    return siguienteNumeroFactura([...docs.map(d => d.docNumber), ...filas.map(f => f.doc_number)])
  } catch { return null }
}
function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split('.')[1]
  if (!part) throw new Error('jwt sin payload')
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/')
  const pad = (4 - b64.length % 4) % 4
  return JSON.parse(atob(b64 + '='.repeat(pad)))
}
type AppRole = 'admin_full' | 'admin_op' | 'responsable' | 'empleado'
type AuthOk = { ok: true }
type AuthFail = { ok: false; status: number; msg: string }
type AuthResult = AuthOk | AuthFail
async function checkAuth(
  req: Request,
  options: { allowedRoles: AppRole[]; allowAnon?: boolean } = { allowedRoles: ['admin_full', 'admin_op'] },
): Promise<AuthResult> {
  const header = req.headers.get('Authorization') ?? ''
  const token = header.replace(/^Bearer\s+/i, '').trim()
  if (!token) return { ok: false, status: 401, msg: 'falta Authorization' }
  let payload: Record<string, unknown>
  try { payload = decodeJwtPayload(token) }
  catch { return { ok: false, status: 401, msg: 'jwt inválido' } }
  const role = String(payload.role ?? '')
  if (role === 'service_role') return { ok: true }
  if (role === 'anon' && options.allowAnon === true) return { ok: true }
  if (role !== 'authenticated') {
    return { ok: false, status: 403, msg: `rol JWT no permitido: ${role || '—'}` }
  }
  const sub = String(payload.sub ?? '')
  if (!sub) return { ok: false, status: 403, msg: 'jwt sin sub' }
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?id=eq.${sub}&select=role`,
    { headers: dbHeaders },
  )
  if (!res.ok) return { ok: false, status: 500, msg: `profiles ${res.status}` }
  const rows = await res.json() as Array<{ role?: string }>
  const userRole = (rows[0]?.role ?? '') as AppRole
  if (!options.allowedRoles.includes(userRole)) {
    return { ok: false, status: 403, msg: `solo ${options.allowedRoles.join('|')} pueden ejecutar esta operación` }
  }
  return { ok: true }
}
// ─────────────────────────────────────────────────────────────────────────────

// Helper Sentry inline (no-op si SENTRY_EDGE_DSN vacío).
const SENTRY_DSN_HOLDED = Deno.env.get('SENTRY_EDGE_DSN') ?? ''
async function reportEdgeError(error: unknown, context: { fn: string; extra?: Record<string, unknown> } = { fn: 'unknown' }): Promise<void> {
  if (!SENTRY_DSN_HOLDED) return
  const m = SENTRY_DSN_HOLDED.match(new RegExp('^(https?):' + '//([^@]+)@([^/]+)/(\\d+)$'))
  if (!m) return
  const [, protocol, publicKey, host, projectId] = m
  const message = error instanceof Error ? error.message : String(error)
  const eventId = crypto.randomUUID().replace(/-/g, '')
  const now = new Date().toISOString()
  const event = {
    event_id: eventId, timestamp: now, platform: 'javascript', level: 'error',
    server_name: context.fn,
    environment: Deno.env.get('SENTRY_ENV') ?? 'production',
    tags: { runtime: 'deno-edge', function: context.fn, tenant: 'ferlu', app: 'abocados-os' },
    extra: context.extra ?? {},
    exception: { values: [{ type: error instanceof Error ? error.name : 'Error', value: message }] },
  }
  const body = `${JSON.stringify({ event_id: eventId, sent_at: now, dsn: SENTRY_DSN_HOLDED })}\n${JSON.stringify({ type: 'event', length: 0 })}\n${JSON.stringify(event)}\n`
  try {
    await fetch(`${protocol}://${host}/api/${projectId}/envelope/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=abocados-edge/1.0`,
      },
      body,
    })
  } catch { /* fire-and-forget */ }
}

interface PedidoRow {
  id: string
  cliente_id: string
  fecha: string
  texto_original: string | null
  notas_admin: string | null
  faltas: string | null
  estado: string
  holded_invoice_id: string | null
  holded_invoice_num: string | null
  holded_invoice_doc_type: string | null
  cliente: {
    id: string
    nombre: string
    holded_contact_id: string | null
    tipo_factura: string
    holded_doc_type: string | null
  }
}

interface PrecioResuelto {
  linea_id: string
  orden: number
  producto_normalizado: string
  cantidad: number | string
  unidad: string
  es_gratis: boolean
  iva_pct: number | string
  precio_resuelto: number | string | null
  precio_fuente:
    | 'historico_cliente'
    | 'tarifa_base'
    | 'ultima_venta_global'
    | 'margen_minimo'
    | 'no_resuelto'
    | 'gratis'
  precio_fecha: string | null
  total_estimado: number | string
  holded_product_id: string | null
  holded_product_name: string | null
  trazabilidad: string | null
}

async function writeLog(row: {
  pedido_id: string
  source: 'trigger' | 'manual' | 'retry'
  status: number | null
  ok: boolean
  doc_type?: 'invoice' | 'waybill' | null
  holded_id?: string | null
  holded_num?: string | null
  error_msg?: string | null
  request_body?: unknown
  response_body?: unknown
}) {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/pedidos_wa_holded_log`, {
      method: 'POST',
      headers: { ...dbHeaders, prefer: 'return=minimal' },
      body: JSON.stringify(row),
    })
  } catch { /* no romper la respuesta principal por un fallo de log */ }
}

function buildHoldedBody(p: PedidoRow, lineas: PrecioResuelto[], numFactura?: string | null) {
  const isInvoice = p.cliente.holded_doc_type === 'invoice'

  // Facturas y albaranes no llevan notes en Holded: las notas del pedido quedan
  // solo en Abocados OS para evitar que salgan en documentos del cliente.
  const noteParts: string[] = []

  // Facturas y albaranes: fecha = día siguiente (los pedidos de hoy son para entrega mañana).
  const fechaDoc = fechaSiguienteUnixMadrid(p.fecha)

  return {
    // approveDoc=0 → borrador (no aprobado, sin numeración oficial, no notifica al cliente)
    approveDoc: 0,
    contactId:   p.cliente.holded_contact_id,
    // NO enviar contactName cuando hay contactId: Holded usa el nombre fiscal
    // del contacto almacenado. Si lo enviamos con nombre de display pisamos
    // la razón social y la factura sería inválida fiscalmente.
    ...(!p.cliente.holded_contact_id ? { contactName: p.cliente.nombre } : {}),
    desc:        `Pedido WhatsApp ${p.fecha}`,
    date:        fechaDoc,
    ...(isInvoice ? { dueDate: fechaDoc } : {}),
    ...(isInvoice && numFactura ? { numFactura } : {}),
    ...(noteParts.length > 0 ? { notes: noteParts.join('\n\n') } : {}),
    language:    'es',
    currency:    'eur',
    items:       lineas
      .filter(l => !(l.es_gratis && Number(l.precio_resuelto ?? 0) === 0))
      .map(l => {
        const traDesc = l.trazabilidad ?? generarLoteAleatorio(p.fecha)
        // Si hay productId: name=nombre catálogo Holded, desc=solo trazabilidad.
        // Si no hay productId: name=producto_normalizado (no coincide con catálogo,
        // evita auto-vinculación que sobrescribiría el precio), desc incluye holded_product_name.
        const hasProduct = !!l.holded_product_id
        const name = hasProduct
          ? (l.holded_product_name ?? l.producto_normalizado)
          : l.producto_normalizado
        const desc = hasProduct
          ? traDesc
          : (l.holded_product_name ? `${l.holded_product_name} · ${traDesc}` : traDesc)
        return {
          name,
          desc,
          units:    Number(l.cantidad),
          // Holded ignora `price` (tanto en invoice como en waybill y purchase).
          // Usar `subtotal` como precio unitario — comportamiento verificado experimentalmente.
          subtotal: Number(l.precio_resuelto ?? 0),
          tax:      Number(l.iva_pct),
          // productId vincula la línea al catálogo → SKU + COSTE/UD se rellenan
          ...(hasProduct ? { productId: l.holded_product_id } : {}),
        }
      }),
    _meta: {
      doc_type: p.cliente.holded_doc_type === 'waybill' ? 'albarán' : 'factura',
      pedido_id: p.id,
    },
  }
}

// ── Nave: llevar a Holded lo pesado por la mañana ────────────────────────────
// Sustituye las líneas del documento que creó el trigger por las del albarán
// valorado (mismo cálculo que el papel) y comprueba que Holded da los mismos
// totales. El resultado queda en pedidos_wa_nave.holded_sync_*.
type LineaAlbaran = {
  producto: string; producto_pedido: string; holded_product_id: string | null
  cantidad: number | string; precio: number | string; iva_pct: number | string
  gratis: boolean; lote: string | null; sin_precio: boolean
}
type Albaran = { fecha_pedido: string; holded_id: string | null; tipo_holded: string | null; base: number | string; cuota: number | string; lineas: LineaAlbaran[] }

function itemsDesdeAlbaran(a: Albaran) {
  return a.lineas
    .filter(l => Number(l.cantidad) > 0 && !(l.gratis && Number(l.precio) === 0))
    .map(l => {
      const lote = l.lote ?? ''
      const conProducto = !!l.holded_product_id
      return {
        name: conProducto ? l.producto : l.producto_pedido,
        desc: conProducto || l.producto === l.producto_pedido ? lote : [l.producto, lote].filter(Boolean).join(' · '),
        units: Number(l.cantidad),
        // Holded ignora `price`: el precio unitario va en `subtotal` (igual que al crear).
        subtotal: Number(l.precio),
        tax: Number(l.iva_pct),
        ...(conProducto ? { productId: l.holded_product_id } : {}),
      }
    })
}

async function sincronizarNave(pedidoId: string): Promise<Response> {
  const anotar = async (ok: boolean, error: string | null) => {
    await fetch(`${SUPABASE_URL}/rest/v1/pedidos_wa_nave?pedido_id=eq.${pedidoId}`, {
      method: 'PATCH',
      headers: { ...dbHeaders, prefer: 'return=minimal' },
      body: JSON.stringify({ holded_sync_at: new Date().toISOString(), holded_sync_ok: ok, holded_sync_error: error }),
    }).catch(() => undefined)
  }
  const navRes = await fetch(`${SUPABASE_URL}/rest/v1/pedidos_wa_nave?pedido_id=eq.${pedidoId}&select=lineas`, { headers: dbHeaders })
  const nav = navRes.ok ? (await navRes.json() as Array<{ lineas: unknown }>)[0] : undefined
  if (!nav) return jsonRes({ error: 'el pedido no está pesado en la nave' }, 409)

  const albRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/pedidos_wa_albaran_valorado_interno`, {
    method: 'POST', headers: dbHeaders, body: JSON.stringify({ p_pedido_id: pedidoId, p_lineas: nav.lineas }),
  })
  if (!albRes.ok) {
    const msg = `albarán ${albRes.status}: ${(await albRes.text()).slice(0, 200)}`
    await anotar(false, msg)
    return jsonRes({ error: msg }, 500)
  }
  const alb = await albRes.json() as Albaran
  const fallo = async (msg: string, status: number) => {
    await anotar(false, msg)
    await writeLog({ pedido_id: pedidoId, source: 'manual', status, ok: false, error_msg: `nave: ${msg}` })
    return jsonRes({ error: msg }, status)
  }
  // Solo pedidos que se reparten hoy o mañana: nunca reescribir documentos antiguos.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(alb.fecha_pedido ?? '')) return await fallo('pedido sin fecha', 422)
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date())
  const manana = new Date(`${hoy}T12:00:00Z`); manana.setUTCDate(manana.getUTCDate() + 1)
  const reparto = new Date(`${alb.fecha_pedido}T12:00:00Z`); reparto.setUTCDate(reparto.getUTCDate() + 1)
  const repartoIso = reparto.toISOString().slice(0, 10)
  if (repartoIso < hoy || repartoIso > manana.toISOString().slice(0, 10)) {
    return await fallo(`solo se pasan a Holded pedidos que se reparten hoy o mañana (este se reparte el ${repartoIso})`, 409)
  }
  if (!alb.holded_id) return await fallo('el pedido aún no tiene documento en Holded', 409)
  if (alb.tipo_holded !== 'invoice' && alb.tipo_holded !== 'waybill') return await fallo(`tipo de documento desconocido: ${alb.tipo_holded}`, 422)
  const sinPrecio = alb.lineas.filter(l => l.sin_precio && Number(l.cantidad) > 0).map(l => l.producto)
  if (sinPrecio.length) return await fallo(`sin precio: ${sinPrecio.join(', ')}`, 422)

  const items = itemsDesdeAlbaran(alb)
  const url = `${HOLDED_BASE}/${alb.tipo_holded}/${alb.holded_id}`
  const put = await fetch(url, {
    method: 'PUT',
    headers: { key: HOLDED_KEY, accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ items }),
  })
  const putTxt = await put.text()
  if (!put.ok) return await fallo(`Holded ${put.status}: ${putTxt.slice(0, 300)}`, 502)

  const get = await fetch(url, { headers: { key: HOLDED_KEY, accept: 'application/json' } })
  const doc = get.ok ? await get.json() as { subtotal?: number; tax?: number; products?: unknown[] } : {}
  const base = Math.round(Number(doc.subtotal ?? NaN) * 100) / 100
  const cuota = Math.round(Number(doc.tax ?? NaN) * 100) / 100
  const cuadra = base === Number(alb.base) && cuota === Number(alb.cuota) && (doc.products?.length ?? -1) === items.length
  const detalle = cuadra ? null : `Holded quedó con base ${base} e IVA ${cuota} (${doc.products?.length ?? '?'} líneas); el albarán dice ${alb.base} y ${alb.cuota} (${items.length} líneas)`
  await anotar(cuadra, detalle)
  await writeLog({
    pedido_id: pedidoId, source: 'manual', status: put.status, ok: cuadra,
    doc_type: alb.tipo_holded, holded_id: alb.holded_id, error_msg: detalle ? `nave: ${detalle}` : null,
    request_body: { items }, response_body: { put: putTxt.slice(0, 500), subtotal: doc.subtotal, tax: doc.tax },
  })
  return jsonRes({ ok: cuadra, base, cuota, detalle }, cuadra ? 200 : 409)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  let body: { pedido_id?: string; dry_run?: boolean; auto?: boolean; sincronizar?: boolean } = {}
  try { body = await req.json() } catch { /* */ }
  // Pasar a Holded lo pesado en la nave lo pueden pedir todos los trabajadores.
  const auth = await checkAuth(req, {
    allowedRoles: body.sincronizar === true
      ? ['admin_full', 'admin_op', 'responsable', 'empleado']
      : ['admin_full', 'admin_op', 'responsable'],
  })
  if (!auth.ok) return jsonRes({ error: auth.msg }, auth.status)
  if (!HOLDED_KEY) return jsonRes({ error: 'HOLDED_API_KEY no configurada' }, 500)
  if (!body.pedido_id) return jsonRes({ error: 'falta pedido_id' }, 400)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.pedido_id)) return jsonRes({ error: 'pedido_id no válido' }, 400)
  // Un solo sistema: con la emisión propia encendida, a Holded no va nada.
  const ajuste = await fetch(`${SUPABASE_URL}/rest/v1/app_settings?key=eq.facturacion_emision_propia_enabled&select=value`, { headers: dbHeaders })
  if (!ajuste.ok) return jsonRes({ error: `leer ajuste de emisión ${ajuste.status}` }, 500)
  if ((await ajuste.json() as Array<{ value: string | null }>)[0]?.value?.toLowerCase() === 'true') {
    return jsonRes({ error: 'La facturación es de AbocadosOS: este pedido no se envía a Holded' }, 409)
  }
  if (body.sincronizar === true) return await sincronizarNave(body.pedido_id)
  const dryRun = body.dry_run === true
  const auto   = body.auto === true
  const source: 'trigger' | 'manual' = auto ? 'trigger' : 'manual'
  const pedidoId = body.pedido_id

  const pedRes = await fetch(
    `${SUPABASE_URL}/rest/v1/pedidos_wa?id=eq.${body.pedido_id}&select=id,cliente_id,fecha,texto_original,notas_admin,faltas,estado,holded_invoice_id,holded_invoice_num,holded_invoice_doc_type,cliente:cliente_id(id,nombre,holded_contact_id,tipo_factura,holded_doc_type)`,
    { headers: dbHeaders },
  )
  if (!pedRes.ok) return jsonRes({ error: `cargar pedido ${pedRes.status}`, detail: (await pedRes.text()).slice(0, 300) }, 500)
  const pedRows = await pedRes.json() as PedidoRow[]
  if (pedRows.length === 0) return jsonRes({ error: 'pedido no encontrado' }, 404)
  const pedido = pedRows[0]

  if (pedido.holded_invoice_id) {
    if (auto) {
      return jsonRes({
        ok: true,
        already: true,
        holded_invoice_id: pedido.holded_invoice_id,
        holded_invoice_num: pedido.holded_invoice_num,
        doc_type: pedido.holded_invoice_doc_type as 'invoice' | 'waybill' | null,
      })
    }
    return jsonRes({
      error: 'pedido ya subido a Holded',
      holded_invoice_id: pedido.holded_invoice_id,
      holded_invoice_num: pedido.holded_invoice_num,
      holded_invoice_doc_type: pedido.holded_invoice_doc_type,
    }, 409)
  }

  // Idempotencia de negocio: un cliente solo debe tener un documento por
  // fecha de pedido. Los reintentos de generación pueden crear otra fila con
  // distinto id; sin esta guarda ambas filas llegarían a Holded.
  const siblingRes = await fetch(
    `${SUPABASE_URL}/rest/v1/pedidos_wa?cliente_id=eq.${pedido.cliente_id}&fecha=eq.${pedido.fecha}&holded_invoice_id=not.is.null&id=neq.${pedido.id}&select=id,holded_invoice_id,holded_invoice_num,holded_invoice_doc_type&limit=1`,
    { headers: dbHeaders },
  )
  if (!siblingRes.ok) {
    return jsonRes({ error: `comprobar duplicado ${siblingRes.status}` }, 500)
  }
  const siblingRows = await siblingRes.json() as Array<{
    id: string
    holded_invoice_id: string
    holded_invoice_num: string | null
    holded_invoice_doc_type: string | null
  }>
  const sibling = siblingRows[0]
  if (sibling) {
    const duplicateResult = {
      ok: true,
      already: true,
      duplicate_order: true,
      duplicate_of_order_id: sibling.id,
      holded_invoice_id: sibling.holded_invoice_id,
      holded_invoice_num: sibling.holded_invoice_num,
      doc_type: sibling.holded_invoice_doc_type as 'invoice' | 'waybill' | null,
    }
    if (auto) return jsonRes(duplicateResult)
    return jsonRes({
      error: 'ya existe otro pedido del cliente y fecha subido a Holded',
      ...duplicateResult,
    }, 409)
  }

  const failValidation = async (msg: string) => {
    if (!dryRun) await writeLog({ pedido_id: pedidoId, source, status: 422, ok: false, error_msg: msg })
    return jsonRes({ error: msg }, 422)
  }

  if (!pedido.cliente) return failValidation('pedido sin cliente')
  if (pedido.cliente.tipo_factura !== 'HOLDED') {
    return failValidation(`cliente con tipo_factura=${pedido.cliente.tipo_factura}, no se sube a Holded`)
  }
  if (!pedido.cliente.holded_contact_id) {
    return failValidation('cliente sin holded_contact_id (vinculalo primero en tab Clientes)')
  }
  if (!pedido.cliente.holded_doc_type) {
    return failValidation('cliente sin holded_doc_type (elige factura o albarán en su ficha)')
  }
  if (pedido.cliente.holded_doc_type !== 'invoice' && pedido.cliente.holded_doc_type !== 'waybill') {
    return failValidation(`holded_doc_type inválido: ${pedido.cliente.holded_doc_type}`)
  }

  let rpcRes: Response
  try {
    // Only retry admission to the price calculation, never a Holded POST.
    // Two transaction-scoped slots prevent a batch exhausting the DB timeout.
    for (let attempt = 0; ; attempt++) {
      rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/pedidos_wa_resolver_holded`, {
        method: 'POST',
        headers: dbHeaders,
        body: JSON.stringify({ p_pedido_id: body.pedido_id }),
      })
      if (rpcRes.ok) break
      const failure = await rpcRes.clone().json().catch(() => null) as { code?: string } | null
      if (failure?.code !== '55P03') break
      if (attempt >= 23) {
        const msg = 'Cálculo de precios ocupado; pendiente del siguiente reintento automático'
        if (!dryRun) await writeLog({ pedido_id: pedidoId, source, status: 503, ok: false, error_msg: msg })
        return jsonRes({ error: msg }, 503)
      }
      await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 500))
    }
  } catch (e) {
    const msg = `No se pudieron resolver los precios: ${e instanceof Error ? e.message : String(e)}`
    if (!dryRun) await writeLog({ pedido_id: pedidoId, source, status: 502, ok: false, error_msg: msg })
    return jsonRes({ error: msg }, 502)
  }
  if (!rpcRes.ok) {
    const detail = (await rpcRes.text()).slice(0, 300)
    const msg = `Resolver precios y trazabilidad ${rpcRes.status}: ${detail}`
    if (!dryRun) await writeLog({ pedido_id: pedidoId, source, status: 500, ok: false, error_msg: msg })
    return jsonRes({ error: `RPC resolver_completo ${rpcRes.status}`, detail }, 500)
  }
  const lineas = await rpcRes.json() as PrecioResuelto[]
  if (lineas.length === 0) return failValidation('pedido sin líneas')

  const noResueltas = lineas.filter(l => l.precio_fuente === 'no_resuelto')
  const docType = pedido.cliente.holded_doc_type as 'invoice' | 'waybill'
  const holdedBody = buildHoldedBody(pedido, lineas)
  const endpoint = `${HOLDED_BASE}/${docType}`

  if (dryRun) {
    return jsonRes({
      ok: true,
      dry_run: true,
      holded_endpoint: endpoint,
      doc_type: docType,
      body: holdedBody,
      summary: {
        cliente:      pedido.cliente.nombre,
        fecha:        pedido.fecha,
        doc_type:     docType,
        total_lineas: lineas.length,
        resueltas:    lineas.filter(l => !l.es_gratis && l.precio_fuente !== 'no_resuelto').length,
        tarifa_base:  lineas.filter(l => l.precio_fuente === 'tarifa_base').length,
        margen_minimo: lineas.filter(l => l.precio_fuente === 'margen_minimo').length,
        no_resueltas: noResueltas.length,
        gratis:       lineas.filter(l => l.es_gratis).length,
        total_estimado: lineas.reduce((s, l) => s + Number(l.total_estimado), 0),
      },
      lineas_resueltas: lineas,
    })
  }

  // La vista previa no necesita consultar toda la lista de facturas de Holded.
  // Resolver el número solo al realizar la subida evita esa espera al confirmar.
  if (docType === 'invoice') {
    const numFactura = await getNextInvoiceNum()
    if (numFactura) Object.assign(holdedBody, { numFactura })
  }

  let holdedRes: Response
  try {
    holdedRes = await fetch(endpoint, {
      method: 'POST',
      headers: { key: HOLDED_KEY, accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(holdedBody),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await writeLog({
      pedido_id: pedidoId, source, status: null, ok: false,
      doc_type: docType, error_msg: `fetch a Holded falló: ${msg}`,
      request_body: holdedBody,
    })
    await reportEdgeError(e, { fn: 'pedido-a-holded', extra: { pedidoId, docType, source, stage: 'fetch_holded' } })
    return jsonRes({ error: 'fetch a Holded falló', detail: msg }, 502)
  }

  const holdedTxt = await holdedRes.text()
  let holdedJson: { status?: number; id?: string; invoiceNum?: string; docNumber?: string } = {}
  try { holdedJson = JSON.parse(holdedTxt) } catch { /* */ }

  if (!holdedRes.ok || !holdedJson.id) {
    await writeLog({
      pedido_id: pedidoId, source, status: holdedRes.status, ok: false,
      doc_type: docType, error_msg: holdedTxt.slice(0, 500),
      request_body: holdedBody, response_body: { raw: holdedTxt.slice(0, 1000) },
    })
    return jsonRes({
      error: `Holded ${holdedRes.status}`,
      detail: holdedTxt.slice(0, 600),
      sent_body: holdedBody,
      sent_endpoint: endpoint,
    }, 502)
  }

  const docNum = holdedJson.invoiceNum ?? holdedJson.docNumber ?? null
  const patchRes = await fetch(
    `${SUPABASE_URL}/rest/v1/pedidos_wa?id=eq.${body.pedido_id}`,
    {
      method: 'PATCH',
      headers: { ...dbHeaders, prefer: 'return=minimal' },
      body: JSON.stringify({
        holded_invoice_id:         holdedJson.id,
        holded_invoice_num:        docNum,
        holded_invoice_doc_type:   docType,
        holded_invoice_created_at: new Date().toISOString(),
      }),
    },
  )
  if (!patchRes.ok) {
    const bdErr = (await patchRes.text()).slice(0, 400)
    await writeLog({
      pedido_id: pedidoId, source, status: holdedRes.status, ok: false,
      doc_type: docType, holded_id: holdedJson.id, holded_num: docNum,
      error_msg: `update BD falló: ${bdErr}`,
      request_body: holdedBody, response_body: holdedJson as unknown,
    })
    return jsonRes({
      ok: false,
      warning: 'Subido a Holded pero update BD falló — anota el id manualmente',
      holded_invoice_id: holdedJson.id,
      holded_invoice_num: docNum,
      doc_type: docType,
      bd_error: bdErr,
    }, 207)
  }

  await writeLog({
    pedido_id: pedidoId, source, status: holdedRes.status, ok: true,
    doc_type: docType, holded_id: holdedJson.id, holded_num: docNum,
    request_body: holdedBody, response_body: holdedJson as unknown,
  })

  return jsonRes({
    ok: true,
    holded_invoice_id: holdedJson.id,
    holded_invoice_num: docNum,
    doc_type: docType,
  })
})
