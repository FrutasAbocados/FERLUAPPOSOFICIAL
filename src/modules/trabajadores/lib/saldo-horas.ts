export type SaldoHoras = { id: string; anio: number; horas: string; dias: number; euros: number; aparte: string | null }

/** El acuerdo se guarda como plus: «Saldo horas extras 2026: 31 h pendientes (…) saldadas con +4 días de vacaciones en 2027 y 20 €.» */
export function leerSaldoHoras(p: { id: string; importe: unknown; concepto: string }): SaldoHoras | null {
  const m = /^Saldo horas extras (\d{4}): ([\d.,]+) h/.exec(p.concepto)
  if (!m) return null
  return {
    id: p.id,
    anio: Number(m[1]),
    horas: m[2],
    dias: Number(/\+(\d+) días? de vacaciones/.exec(p.concepto)?.[1] ?? 0),
    euros: Number(p.importe),
    aparte: /No incluye ([^.]*\d[^.]*?)(?: ese mismo día)?\./.exec(p.concepto)?.[1] ?? null,
  }
}
