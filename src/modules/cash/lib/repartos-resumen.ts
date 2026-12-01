import type {
  JornadaGastoResumen,
  JornadaLineaResumen,
} from './repartos-types'

export type ResumenCierre = {
  count: number
  total: number
  efectivo: number
  gastos: number
  efectivoNeto: number
  monedas: number
  efectivoNetoSinMonedas: number
  tarjeta: number
  deuda: number
}

/**
 * Calcula los totales de una jornada en una sola pasada.
 * Solo los gastos pagados en efectivo restan del efectivo neto; los pagos con
 * tarjeta de empresa no salen de caja. Los abonos negativos en deuda se suman
 * tal cual para cuadrar con Holded y Cobros.
 */
export function calcularResumenJornada(
  lineas: readonly JornadaLineaResumen[],
  gastos: readonly JornadaGastoResumen[],
  efectivoMonedas: number | string | null | undefined,
): ResumenCierre {
  let total = 0
  let efectivo = 0
  let tarjeta = 0
  let deuda = 0

  for (const l of lineas) {
    const imp = Number(l.importe ?? 0)
    total += imp
    if (l.forma_pago === 'efectivo') efectivo += imp
    else if (l.forma_pago === 'tarjeta') tarjeta += imp
    else if (l.forma_pago === 'deuda') deuda += imp
  }

  let totalGastos = 0
  for (const g of gastos) {
    if (g.metodo_pago === 'efectivo') {
      totalGastos += Number(g.importe ?? 0)
    }
  }

  const monedas = Number(efectivoMonedas ?? 0)
  const efectivoNeto = efectivo - totalGastos
  return {
    count: lineas.length,
    total,
    efectivo,
    gastos: totalGastos,
    efectivoNeto,
    monedas,
    efectivoNetoSinMonedas: efectivoNeto - monedas,
    tarjeta,
    deuda,
  }
}

/**
 * Agrega el resumen total del día a partir de las jornadas ya cargadas con sus
 * líneas y gastos embebidos, evitando las 3 consultas duplicadas de useResumenDia.
 */
export function calcularResumenDiaDesdeJornadas(
  jornadas: ReadonlyArray<{
    efectivo_monedas: number | string | null | undefined
    lineas: readonly JornadaLineaResumen[]
    gastos: readonly JornadaGastoResumen[]
  }>,
): ResumenCierre {
  let count = 0
  let total = 0
  let efectivo = 0
  let gastos = 0
  let monedas = 0
  let tarjeta = 0
  let deuda = 0

  for (const j of jornadas) {
    const r = calcularResumenJornada(j.lineas, j.gastos, j.efectivo_monedas)
    count += r.count
    total += r.total
    efectivo += r.efectivo
    gastos += r.gastos
    monedas += r.monedas
    tarjeta += r.tarjeta
    deuda += r.deuda
  }

  const efectivoNeto = efectivo - gastos
  return {
    count,
    total,
    efectivo,
    gastos,
    efectivoNeto,
    monedas,
    efectivoNetoSinMonedas: efectivoNeto - monedas,
    tarjeta,
    deuda,
  }
}
