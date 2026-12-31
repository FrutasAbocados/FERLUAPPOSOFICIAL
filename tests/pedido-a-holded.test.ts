import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// La edge importa numeracion.ts; aquí se juntan los dos archivos como hace el despliegue.
const numeracion = readFileSync(new URL('../supabase/functions/pedido-a-holded/numeracion.ts', import.meta.url), 'utf8').replace(/^export /gm, '')
const source = numeracion + readFileSync(new URL('../supabase/functions/pedido-a-holded/index.ts', import.meta.url), 'utf8')
  .replace(/^import .*numeracion\.ts'\n/m, '')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText

async function invoke(mode: string, dryRun = false) {
  let handler!: (req: Request) => Promise<Response>
  const logs: Array<{ ok: boolean; error_msg?: string; status: number }> = []
  const holdedCalls: Array<{ method: string; body: Record<string, unknown> | null }> = []
  const token = `e30.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.test`
  const mockFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const payload = init?.body ? JSON.parse(String(init.body)) : null
    if (url.hostname === 'api.holded.com') {
      holdedCalls.push({ method: init?.method ?? 'GET', body: payload })
      return Response.json(init?.method === 'POST' ? { id: 'holded-1', docNumber: 'F100' } : [{ docNumber: 'F00099' }, { docNumber: 'F263451' }])
    }
    if (url.pathname.endsWith('/pedidos_wa_holded_log')) {
      logs.push(payload)
      return new Response(null, { status: 201 })
    }
    if (url.pathname.endsWith('/app_settings')) return Response.json(mode === 'propia' ? [{ value: 'true' }] : [])
    if (url.pathname.endsWith('/manager_facturas')) return Response.json([{ doc_number: 'F00041' }])
    if (url.pathname.endsWith('/pedidos_wa_resolver_completo') || url.pathname.endsWith('/pedidos_wa_resolver_holded')) {
      if (mode === 'network') throw new Error('connection reset')
      if (mode === 'timeout') return Response.json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 })
      return Response.json(mode === 'empty' ? [] : [{ linea_id: 'l1', orden: 1, producto_normalizado: 'tomate', cantidad: 2, unidad: 'kg', es_gratis: false, iva_pct: 4, precio_resuelto: 3, precio_fuente: 'historico_cliente', total_estimado: 6 }])
    }
    assert.ok(url.pathname.endsWith('/pedidos_wa'))
    if (init?.method === 'PATCH') return new Response(null, { status: 204 })
    if (url.searchParams.has('cliente_id')) return Response.json([])
    return Response.json([{ id: 'p1', cliente_id: 'c1', fecha: '2026-11-04', estado: 'confirmado', holded_invoice_id: mode === 'already' ? 'existing-1' : null, holded_invoice_num: null, holded_invoice_doc_type: 'invoice', cliente: { id: 'c1', nombre: 'Cliente de prueba', holded_contact_id: 'contact-1', tipo_factura: 'HOLDED', holded_doc_type: 'invoice' } }])
  }
  runInNewContext(compiled, {
    Deno: { env: { get: (name: string) => name === 'SUPABASE_URL' ? 'https://test.supabase.co' : name === 'SUPABASE_SERVICE_ROLE_KEY' ? token : name === 'HOLDED_API_KEY' ? 'test-key' : '' }, serve: (fn: typeof handler) => { handler = fn } },
    fetch: mockFetch, Request, Response, atob, crypto, console,
  })
  const response = await handler(new Request('https://test.supabase.co/functions/v1/pedido-a-holded', {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ pedido_id: '00000000-0000-4000-8000-000000000001', auto: true, dry_run: dryRun }),
  }))
  const body = await response.json() as { ok?: boolean; already?: boolean; dry_run?: boolean; summary: { total_estimado: number } }
  return { response, body, logs, holdedCalls }
}

test('un timeout de precios queda registrado y no envía nada a Holded', async () => {
  const r = await invoke('timeout')
  assert.equal(r.response.status, 500)
  assert.equal(r.logs.length, 1)
  assert.equal(r.logs[0].ok, false)
  assert.match(r.logs[0].error_msg!, /statement timeout/)
  assert.equal(r.holdedCalls.length, 0)
})

test('un corte de red al resolver precios también queda visible', async () => {
  const r = await invoke('network')
  assert.equal(r.response.status, 502)
  assert.match(r.logs[0].error_msg!, /connection reset/)
  assert.equal(r.holdedCalls.length, 0)
})

test('un pedido sin líneas queda registrado sin enviar documentos', async () => {
  const r = await invoke('empty')
  assert.equal(r.response.status, 422)
  assert.equal(r.logs[0].error_msg, 'pedido sin líneas')
  assert.equal(r.holdedCalls.length, 0)
})

test('la vista previa de factura no consulta ni modifica Holded', async () => {
  const r = await invoke('ok', true)
  assert.equal(r.body.dry_run, true)
  assert.equal(r.body.summary.total_estimado, 6)
  assert.equal(r.holdedCalls.length, 0)
  assert.equal(r.logs.length, 0)
})

test('la subida mantiene precio unitario, contacto fiscal y numeración existentes', async () => {
  const r = await invoke('ok')
  assert.equal(r.body.ok, true)
  const body = r.holdedCalls.find(c => c.method === 'POST')!.body!
  assert.equal(body.numFactura, 'F00100') // ignora la conversión F263451
  assert.equal(body.contactId, 'contact-1')
  assert.equal('contactName' in body, false)
  assert.equal(body.approveDoc, 0)
  assert.equal((body.items as Array<{ subtotal: number }>)[0].subtotal, 3)
  assert.equal(r.logs[0].ok, true)
})

test('un pedido ya subido no vuelve a crear documento', async () => {
  const r = await invoke('already')
  assert.equal(r.body.already, true)
  assert.equal(r.holdedCalls.length, 0)
})

test('con la facturación propia encendida no se envía nada a Holded', async () => {
  const r = await invoke('propia')
  assert.equal(r.response.status, 409)
  assert.equal(r.holdedCalls.length, 0)
})

// ── Nave: pasar a Holded lo pesado por la mañana ─────────────────────────────
async function sincronizar(opciones: { holdedSubtotal: number; sinPrecio?: boolean; sinDoc?: boolean; fechaPedido?: string }) {
  let handler!: (req: Request) => Promise<Response>
  const holded: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = []
  const anotado: Array<Record<string, unknown>> = []
  const token = `e30.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.test`
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date())
  const alb = {
    fecha_pedido: opciones.fechaPedido ?? hoy,
    holded_id: opciones.sinDoc ? null : 'doc-1', tipo_holded: 'waybill', base: 35.71, cuota: 1.57,
    lineas: [
      { producto: 'TOMATE KG', producto_pedido: 'Tomate', holded_product_id: 'prod-1', cantidad: '11.29', precio: '2.95', iva_pct: '4', gratis: false, lote: 'L1', sin_precio: false },
      { producto: 'LIMA KG', producto_pedido: 'Lima', holded_product_id: 'prod-2', cantidad: '0', precio: '4.95', iva_pct: '4', gratis: false, lote: null, sin_precio: false },
      { producto: 'Tomillo', producto_pedido: 'Tomillo', holded_product_id: null, cantidad: '2', precio: '1.2', iva_pct: '10', gratis: false, lote: 'L2', sin_precio: !!opciones.sinPrecio },
    ],
  }
  const mockFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const payload = init?.body ? JSON.parse(String(init.body)) : null
    if (url.hostname === 'api.holded.com') {
      holded.push({ method: init?.method ?? 'GET', url: url.pathname, body: payload })
      if (init?.method === 'PUT') return Response.json({ status: 1 })
      return Response.json({ subtotal: opciones.holdedSubtotal, tax: 1.57, products: [{}, {}] })
    }
    if (url.pathname.endsWith('/app_settings')) return Response.json([])
    if (url.pathname.endsWith('/pedidos_wa_holded_log')) return new Response(null, { status: 201 })
    if (url.pathname.endsWith('/pedidos_wa_nave')) {
      if (init?.method === 'PATCH') { anotado.push(payload); return new Response(null, { status: 204 }) }
      return Response.json([{ lineas: [{ id: 'l1', cantidad: 11.29 }] }])
    }
    if (url.pathname.endsWith('/rpc/pedidos_wa_albaran_valorado_interno')) return Response.json(alb)
    throw new Error(`inesperado ${url.pathname}`)
  }
  runInNewContext(compiled, {
    Deno: { env: { get: (name: string) => name === 'SUPABASE_URL' ? 'https://test.supabase.co' : name === 'SUPABASE_SERVICE_ROLE_KEY' ? token : name === 'HOLDED_API_KEY' ? 'test-key' : '' }, serve: (fn: typeof handler) => { handler = fn } },
    fetch: mockFetch, Request, Response, atob, crypto, console,
  })
  const response = await handler(new Request('https://test.supabase.co/functions/v1/pedido-a-holded', {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ pedido_id: '00000000-0000-4000-8000-000000000001', sincronizar: true }),
  }))
  return { response, body: await response.json() as { ok?: boolean; error?: string }, holded, anotado }
}

test('nave: sustituye las líneas en Holded sin las faltas y comprueba los totales', async () => {
  const r = await sincronizar({ holdedSubtotal: 35.71 })
  assert.equal(r.response.status, 200)
  const put = r.holded.find(h => h.method === 'PUT')!
  assert.equal(put.url, '/api/invoicing/v1/documents/waybill/doc-1')
  const items = put.body!.items as Array<Record<string, unknown>>
  assert.equal(items.length, 2)
  assert.deepEqual(items[0], { name: 'TOMATE KG', desc: 'L1', units: 11.29, subtotal: 2.95, tax: 4, productId: 'prod-1' })
  assert.equal(items[1].name, 'Tomillo')
  assert.equal('productId' in items[1], false)
  assert.equal(r.anotado.at(-1)!.holded_sync_ok, true)
})

test('nave: si Holded no da los mismos totales queda marcado como error', async () => {
  const r = await sincronizar({ holdedSubtotal: 40 })
  assert.equal(r.response.status, 409)
  assert.equal(r.anotado.at(-1)!.holded_sync_ok, false)
  assert.match(String(r.anotado.at(-1)!.holded_sync_error), /base 40/)
})

test('nave: no envía nada a Holded con productos sin precio o sin documento', async () => {
  const a = await sincronizar({ holdedSubtotal: 35.71, sinPrecio: true })
  assert.equal(a.response.status, 422)
  assert.equal(a.holded.length, 0)
  assert.match(a.body.error!, /sin precio: Tomillo/)
  const b = await sincronizar({ holdedSubtotal: 35.71, sinDoc: true })
  assert.equal(b.response.status, 409)
  assert.equal(b.holded.length, 0)
})

test('nave: no reescribe en Holded pedidos antiguos', async () => {
  const r = await sincronizar({ holdedSubtotal: 35.71, fechaPedido: '2026-10-01' })
  assert.equal(r.response.status, 409)
  assert.equal(r.holded.length, 0)
  assert.match(r.body.error!, /hoy o mañana/)
})
