// Albarán A4 valorado: un pedido por folio, con los datos que devuelve
// `pedidos_wa_albaran_valorado` (mismos precios, IVA y lotes que Holded).
// Los importes vienen calculados del servidor; aquí solo se maquetan.

import { svgQr } from './qr.ts'

export type AlbaranLinea = {
  id: string
  producto: string
  unidad: string
  cantidad_pedida: number
  cantidad: number
  precio: number
  iva_pct: number
  base: number
  gratis: boolean
  lote: string | null
  sin_precio: boolean
  /** En la factura agrupada, el albarán del que sale la línea. */
  albaran?: string | null
  albaran_fecha?: string | null
}

export type Emisor = { nombre: string; nif: string; direccion?: string; cp?: string; poblacion?: string; provincia?: string }

export type AlbaranValorado = {
  pedido_id: string
  fecha_documento: string
  /** Día de entrega; se imprime si no coincide con el del documento. */
  fecha_operacion?: string | null
  /** Copiado en el documento al emitirlo. */
  emisor?: Emisor
  numero: string | null
  /** Solo en documentos emitidos por AbocadosOS. */
  clase?: 'factura' | 'albaran' | 'rectificativa'
  corrige?: { numero: string; fecha: string }
  motivo?: string | null
  mensual?: boolean
  /** El Abuelo: su papel va sin logo ni datos de Abocados. */
  sin_membrete?: boolean
  /** QR tributario: solo en facturas y rectificativas con VERI*FACTU encendido. */
  verifactu?: { entorno: 'pruebas' | 'produccion'; modalidad?: 'con_envio' | 'sin_envio'; qr: string }
  /** Motivo por el que no se pudo emitir; el peso sí queda guardado. */
  emision_pendiente?: string
  tipo_holded: string | null
  repartidor: string | null
  horario: string | null
  notas: string | null
  cliente: {
    nombre: string
    comercial: string
    nif: string | null
    direccion: string | null
    cp: string | null
    poblacion: string | null
    provincia: string | null
  }
  lineas: AlbaranLinea[]
  iva: { iva_pct: number; base: number; cuota: number }[]
  base: number
  cuota: number
  total: number
}

export const EMISOR = { nombre: 'FERLU PROJECT S.L.', nif: 'B22560510', marca: 'Frutas Abocados' }

const num = (v: unknown) => Number(v ?? 0)

/** PostgREST devuelve numeric como texto: se normaliza todo a número. */
export function normalizarAlbaran(raw: Record<string, unknown>): AlbaranValorado {
  const r = raw as unknown as AlbaranValorado
  return {
    ...r,
    lineas: (r.lineas ?? []).map((l) => ({
      ...l,
      cantidad_pedida: num(l.cantidad_pedida ?? l.cantidad),
      cantidad: num(l.cantidad),
      precio: num(l.precio),
      iva_pct: num(l.iva_pct),
      base: num(l.base),
    })),
    iva: (r.iva ?? []).map((t) => ({ iva_pct: num(t.iva_pct), base: num(t.base), cuota: num(t.cuota) })),
    base: num(r.base),
    cuota: num(r.cuota),
    total: num(r.total),
  }
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
export const cant = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3 })
export const precio = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 4 })

/** Frase obligatoria junto al QR de una factura que se envía a Hacienda. */
const LEYENDA_QR = 'Factura verificable en la sede electrónica de la AEAT · VERI*FACTU'
/** Sin envío a Hacienda la norma no deja poner esa frase: el papel lleva solo «QR tributario:» y el código. */
export const leyendaQr = (v: { modalidad?: string }) => v.modalidad === 'sin_envio' ? '' : LEYENDA_QR

export function fechaEs(iso: string): string {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

export function direccionDe(c: { direccion?: string | null; cp?: string | null; poblacion?: string | null; provincia?: string | null }): string {
  return [c.direccion, [c.cp, c.poblacion].filter(Boolean).join(' '), c.provincia].filter(Boolean).join(' · ')
}

export function tituloDocumento(a: AlbaranValorado): string {
  return a.clase === 'rectificativa' ? 'Factura rectificativa' : a.corrige ? 'Albarán de abono' : a.clase === 'factura' ? 'Factura' : a.clase === 'albaran' ? 'Albarán' : a.tipo_holded === 'invoice' ? 'Pedido valorado' : 'Albarán valorado'
}

/** La fecha de entrega solo hace falta si no es la del documento; en la agrupada va en cada albarán. */
export function fechaEntrega(a: AlbaranValorado): string | null {
  return a.fecha_operacion && !a.mensual && !a.corrige && a.fecha_operacion !== a.fecha_documento ? fechaEs(a.fecha_operacion) : null
}

/** Logo sobre blanco para papel y PDF. La hoja se abre desde un `blob:`, así que la dirección va completa. */
export const rutaLogo = () => `${(globalThis as { location?: { origin?: string } }).location?.origin ?? ''}/brand/abocados-logo-documento.jpg`

/** Lo que no se ha servido no va en el papel: queda como incidencia del cliente. Si no se sirvió nada, se enseña todo. */
export const lineasPapel = (a: Pick<AlbaranValorado, 'lineas'>) => {
  const van = a.lineas.filter((l) => l.cantidad !== 0)
  return van.length ? van : a.lineas
}

/** Lo que se lee debajo del título: quién lo lleva y cuándo se entrega. */
export function detallesDocumento(a: AlbaranValorado): [string, string][] {
  const d: [string, string][] = [['Fecha', fechaEs(a.fecha_documento)]]
  const entrega = fechaEntrega(a)
  if (entrega) d.push(['Entrega', entrega])
  const reparto = [a.repartidor, a.horario].filter(Boolean).join(' · ')
  if (reparto) d.push(['Reparto', reparto])
  return d
}

function folio(a: AlbaranValorado): string {
  const c = a.cliente
  const direccion = direccionDe(c)
  const emisor: Emisor = a.emisor ?? EMISOR
  const filas = lineasPapel(a).map((l, i, todas) => {
    const grupo = l.albaran && l.albaran !== todas[i - 1]?.albaran
      ? `<tr class="grupo"><td colspan="5">Albarán ${esc(l.albaran)}${l.albaran_fecha ? ` del ${fechaEs(l.albaran_fecha)}` : ''}</td></tr>` : ''
    const falta = l.cantidad === 0
    const notas = [l.cantidad < 0 ? 'Devolución' : l.cantidad !== l.cantidad_pedida ? `Pedido: ${cant.format(l.cantidad_pedida)} ${l.unidad}` : '', l.lote ? `Lote ${l.lote}` : '']
      .filter(Boolean).map((n) => `<div class="sub">${esc(n)}</div>`).join('')
    return `${grupo}<tr${falta ? ' class="falta"' : ''}>
      <td><span class="prod">${esc(l.producto)}</span>${notas}</td>
      <td class="n">${falta ? '<b>FALTA</b>' : cant.format(l.cantidad)}</td>
      <td class="n">${l.gratis ? 'Gratis' : l.sin_precio ? 'Sin precio' : precio.format(l.precio)}</td>
      <td class="n iva">${cant.format(l.iva_pct)} %</td>
      <td class="n imp">${falta ? '' : eur.format(l.base)}</td>
    </tr>`
  }).join('')
  const tipos = a.iva.map((t) => `<tr><td>IVA ${cant.format(t.iva_pct)} %</td><td class="n">${eur.format(t.base)}</td><td class="n">${eur.format(t.cuota)}</td></tr>`).join('')
  return `<section class="folio">
    <header>
      ${a.sin_membrete ? '<div class="emisor"></div>' : `<img class="logo" src="${rutaLogo()}" alt="${esc(EMISOR.marca)}">
      <div class="emisor"><b>${esc(EMISOR.marca)}</b><div>${esc(emisor.nombre)}</div><div>NIF ${esc(emisor.nif)}</div>${direccionDe(emisor) ? `<div>${esc(direccionDe(emisor))}</div>` : ''}</div>`}
      <div class="doc"><div class="titulo">${tituloDocumento(a)}</div>${a.numero || !a.sin_membrete ? `<div class="numero">${a.numero ? esc(a.numero) : 'Sin número'}</div>` : ''}</div>
    </header>
    <div class="franja"></div>
    <div class="datos">
      <div class="cliente"><div class="rotulo">Cliente</div>
        <div class="nombre">${esc(c.nombre)}</div>
        ${c.comercial && c.comercial !== c.nombre ? `<div>${esc(c.comercial)}</div>` : ''}
        ${c.nif ? `<div>NIF ${esc(c.nif)}</div>` : a.sin_membrete ? '' : '<div><b class="aviso">SIN NIF</b></div>'}
        ${direccion ? `<div>${esc(direccion)}</div>` : ''}
      </div>
      <dl>${detallesDocumento(a).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${a.verifactu ? `<div class="qr"><b>QR tributario:</b>${svgQr(a.verifactu.qr)}<div>${leyendaQr(a.verifactu)}</div></div>` : ''}
    </div>
    ${a.corrige ? `<div class="corrige">Corrige ${a.clase === 'albaran' ? 'el albarán' : 'la factura'} <b>${esc(a.corrige.numero)}</b> del ${fechaEs(a.corrige.fecha)}. Motivo: ${esc(a.motivo ?? '')}</div>` : ''}
    <table class="lineas"><thead><tr><th>Producto</th><th class="n">Cantidad</th><th class="n">Precio</th><th class="n">IVA</th><th class="n">Importe</th></tr></thead>
      <tbody>${filas}</tbody></table>
    <div class="pie">
      <table class="tipos"><thead><tr><th>Impuestos</th><th class="n">Base</th><th class="n">Cuota</th></tr></thead><tbody>${tipos}</tbody></table>
      <div class="totales">
        <div><span>Base imponible</span><span>${eur.format(a.base)}</span></div>
        <div><span>IVA</span><span>${eur.format(a.cuota)}</span></div>
        <div class="total"><span>Total</span><span>${eur.format(a.total)}</span></div>
      </div>
    </div>
    ${a.mensual || a.clase === 'rectificativa' ? '' : '<div class="firma"><div>Recibí conforme</div><div>Nombre y DNI</div></div>'}
  </section>`
}

export function htmlAlbaranesA4(albaranes: AlbaranValorado[]): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${albaranes.length === 1 && albaranes[0].numero ? esc(albaranes[0].numero) : 'Albaranes valorados'}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:Helvetica,Arial,sans-serif;font-size:9.5pt;line-height:1.35;color:#1b241c}
.folio{page-break-after:always;min-height:272mm;display:flex;flex-direction:column}
.folio:last-child{page-break-after:auto}
header{display:flex;align-items:center;gap:5mm}
.logo{width:27mm;height:26mm;object-fit:contain}
.emisor{flex:1;font-size:8pt;color:#5b665d}.emisor b{display:block;font-size:14pt;line-height:1.2;color:#1D4E2A}
.doc{text-align:right}.titulo{font-size:21pt;line-height:1.1;font-weight:bold;color:#1D4E2A}
.numero{margin-top:1mm;font-size:12pt;font-variant-numeric:tabular-nums}
.franja{height:1.6mm;margin:3mm 0 5mm;border-radius:1mm;background:linear-gradient(90deg,#1D4E2A 0 62%,#C1D283 62% 84%,#E9963C 84%)}
.datos{display:flex;gap:6mm;align-items:flex-start;margin-bottom:5mm}
.cliente{flex:1;padding:3mm 4mm;border-radius:2mm;background:#f1f5e4}
.rotulo,dt{font-size:7.5pt;color:#5b665d}
.cliente .nombre{font-weight:bold;font-size:12pt;line-height:1.3}.aviso{color:#b91c1c}
dl{width:36mm;padding-top:3mm}dd{margin-bottom:1.5mm;font-weight:bold}
.qr{width:35mm;text-align:center;font-size:6.5pt;line-height:1.25}.qr svg{display:block;width:35mm;height:35mm}
.corrige{margin-bottom:5mm;padding:2.5mm 4mm;border-left:1mm solid #E9963C;background:#fdf4e8}
table{width:100%;border-collapse:collapse}tr{page-break-inside:avoid}
.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.lineas th{background:#1D4E2A;color:#fff;font-size:8pt;padding:2mm 3mm;text-align:left}.lineas th.n{text-align:right}
.lineas th:first-child{border-radius:1.5mm 0 0 1.5mm}.lineas th:last-child{border-radius:0 1.5mm 1.5mm 0}
.lineas td{border-bottom:.2mm solid #dfe5d8;padding:1.7mm 3mm;vertical-align:top}
.prod{font-weight:bold}.sub{font-size:7.5pt;color:#5b665d}.iva{color:#5b665d}.imp{font-weight:bold}
tr.grupo td{background:#f1f5e4;color:#1D4E2A;font-weight:bold;font-size:8.5pt}
tr.falta td{color:#98a199}tr.falta .prod{text-decoration:line-through;font-weight:normal}tr.falta b{color:#b91c1c}
.pie{display:flex;justify-content:space-between;align-items:flex-start;gap:10mm;margin-top:6mm;page-break-inside:avoid}
.tipos{width:80mm;font-size:8.5pt}.tipos th{font-size:7.5pt;font-weight:normal;color:#5b665d;text-align:left;padding:0 2mm 1mm 0}.tipos th.n{text-align:right}
.tipos td{border-top:.2mm solid #dfe5d8;padding:1.2mm 2mm 1.2mm 0}
.totales{width:76mm}.totales div{display:flex;justify-content:space-between;padding:.7mm 4mm;font-variant-numeric:tabular-nums}
.totales .total{margin-top:2mm;padding:3mm 4mm;border-radius:2mm;background:#1D4E2A;color:#fff;font-size:16pt;line-height:1.1;font-weight:bold}
.firma{margin-top:auto;padding-top:22mm;display:flex;gap:8mm;font-size:8pt;color:#5b665d;page-break-inside:avoid}.firma div{width:70mm;border-top:.2mm solid #98a199;padding-top:1mm}
.btn{position:fixed;bottom:10px;right:10px;background:#1D4E2A;color:#fff;border:none;padding:10px 18px;border-radius:6px;font-weight:bold;cursor:pointer}
@page{size:A4 portrait;margin:11mm}
@media print{.btn{display:none}}
</style></head><body>
<button class="btn" onclick="window.print()">Imprimir</button>
${albaranes.map(folio).join('\n')}
<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),300))</script>
</body></html>`
}
