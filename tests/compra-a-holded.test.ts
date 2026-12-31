import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const compiled = ts.transpileModule(readFileSync(new URL('../supabase/functions/compra-a-holded/index.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText

async function invocar(registro: () => Response) {
  let handler!: (req: Request) => Promise<Response>
  let holded = 0
  runInNewContext(compiled, {
    Deno: { env: { get: (n: string) => n === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'clave' }, serve: (fn: typeof handler) => { handler = fn } },
    fetch: async (input: string, init?: RequestInit) => {
      const url = new URL(input)
      if (url.hostname === 'api.holded.com') { holded++; return Response.json({ id: 'h1', invoiceNum: 'P1' }) }
      if (url.pathname.endsWith('/facturacion_compra_registrar')) return registro()
      if (init?.method === 'PATCH') return new Response(null, { status: 204 })
      if (url.pathname.endsWith('_lineas')) return Response.json([{ orden: 1, descripcion: 'Pera', cantidad: 1, unidad: 'kg', precio_unitario: 1, iva_pct: 4, importe: 1 }])
      return Response.json([{ id: 'c1', proveedor_holded_id: 'p1', num_factura: 'P1', fecha: '2026-12-24', holded_purchase_id: null }])
    },
    Request, Response, atob, console,
  })
  const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer clave' }, body: JSON.stringify({ compra_id: 'c1' }) }))
  return { status: r.status, body: await r.json() as Record<string, unknown>, holded }
}

test('apagado o sin instalar, la compra sigue yendo a Holded', async () => {
  for (const r of [() => Response.json({ activa: false }), () => Response.json({ code: 'PGRST202' }, { status: 404 })]) {
    const x = await invocar(r)
    assert.equal(x.holded, 1)
    assert.equal(x.body.holded_purchase_id, 'h1')
  }
})

test('encendido, se registra aquí y a Holded no sale nada', async () => {
  const x = await invocar(() => Response.json({ activa: true, id: 'aoc-c1', numero: 'P1' }))
  assert.equal(x.holded, 0)
  assert.equal(x.body.holded_purchase_id, 'aoc-c1')
})

test('si falla el registro se para, sin probar en Holded', async () => {
  const x = await invocar(() => Response.json({ message: 'falta el número de factura' }, { status: 400 }))
  assert.equal(x.holded, 0)
  assert.equal(x.status, 422)
  assert.match(String(x.body.error), /número/)
})
