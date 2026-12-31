import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const compiled = ts.transpileModule(readFileSync(new URL('../supabase/functions/holded-sync/index.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
const seg = (s: string) => Date.parse(s) / 1000
const clave = `x.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.x`
// 31-12 a las 23:30 y 1-1 a las 00:30, hora de Madrid.
const docs = [['v', 'F1', '2026-12-31T22:30:00Z'], ['n', 'F2', '2026-12-31T23:30:00Z']]
  .map(([id, docNumber, f]) => ({ id, docNumber, date: seg(f), contact: 'c1', contactName: 'Bar', subtotal: 1, total: 1, products: [{ name: 'Pera', units: 1, price: 1 }] }))

async function sincronizar(propia: () => Response, yaAvisado = false) {
  let handler!: (req: Request) => Promise<Response>
  const escrito: { tabla: string; filas: Record<string, unknown>[] }[] = []
  let sinRango = 0
  runInNewContext(compiled, {
    Deno: { env: { get: (n: string) => n === 'SUPABASE_URL' ? 'https://test.supabase.co' : clave }, serve: (fn: typeof handler) => { handler = fn } },
    fetch: async (input: string, init?: RequestInit) => {
      const url = new URL(input), tabla = url.pathname.split('/').pop()!
      if (url.hostname === 'api.holded.com') {
        if (!url.searchParams.has('starttmp')) { sinRango++; return Response.json([]) }
        return Response.json(tabla === 'invoice' ? docs : [])
      }
      if (tabla === 'facturacion_emision_propia_activa') return propia()
      if (tabla === 'notificaciones' && init?.method !== 'POST') return Response.json(yaAvisado ? [{ id: 1 }] : [])
      if (init?.method === 'POST') { const b = JSON.parse(String(init.body)); escrito.push({ tabla, filas: Array.isArray(b) ? b : [b] }) }
      return init?.method === 'POST' ? Response.json([{ id: 1 }], { status: 201 }) : new Response(null, { status: 204 })
    },
    Request, Response, URL, AbortController, setTimeout, clearTimeout, atob, btoa, console, TextEncoder, crypto,
  })
  const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: `Bearer ${clave}` }, body: JSON.stringify({ start: '2026-12-30', end: '2027-01-05', trigger: 'cron' }) }))
  const de = (t: string) => escrito.filter(e => e.tabla === t).flatMap(e => e.filas)
  return { status: r.status, body: await r.json() as Record<string, unknown>, facturas: de('manager_facturas').map(f => f.doc_number), avisos: de('notificaciones'), sinRango }
}

test('apagado o sin instalar, Holded entra entero', async () => {
  for (const p of [() => Response.json(false), () => Response.json({}, { status: 404 })]) {
    const x = await sincronizar(p)
    assert.deepEqual(x.facturas, ['F1', 'F2'], JSON.stringify(x.body)); assert.equal(x.avisos.length, 0); assert.ok(x.sinRango > 0)
  }
})

test('encendido, lo de 2027 en Holded no cuenta y avisa una vez', async () => {
  const x = await sincronizar(() => Response.json(true))
  assert.deepEqual(x.facturas, ['F1']); assert.equal(x.sinRango, 0)
  assert.equal(x.avisos.length, 1); assert.match(String(x.avisos[0].cuerpo), /AbocadosOS: F2\./)
  assert.equal((await sincronizar(() => Response.json(true), true)).avisos.length, 0)
})

test('si no se sabe si está encendido, no toca nada', async () => {
  const x = await sincronizar(() => Response.json({}, { status: 500 }))
  assert.equal(x.status, 500); assert.equal(x.facturas.length, 0)
})
