type Page<T> = {
  data: T[] | null
  count: number | null
  error: { message: string } | null
}

const DEFAULT_PAGE_SIZE = 500
const MAX_CONCURRENT_PAGES = 4

function validatePage<T extends { id: string }>(
  res: Page<T>,
  expected: number | null,
): { data: T[]; count: number } {
  if (res.error) throw new Error(res.error.message)
  if (!res.data || res.count == null || !Number.isSafeInteger(res.count) || res.count < 0) {
    throw new Error('No se pudo verificar el recuento completo de Cobros.')
  }
  if (expected != null && res.count !== expected) {
    throw new Error('Los registros de Cobros han cambiado durante la carga. Vuelve a intentarlo.')
  }
  return { data: res.data, count: res.count }
}

function appendUnique<T extends { id: string }>(rows: T[], ids: Set<string>, pageData: T[]): void {
  for (const row of pageData) {
    if (!row.id || ids.has(row.id)) {
      throw new Error('La carga de Cobros contiene registros repetidos. Vuelve a intentarlo.')
    }
    ids.add(row.id)
    rows.push(row)
  }
}

// No devolver una suma parcial si PostgREST limita las filas o falla una página.
// Tras la primera página ya conocemos el total exacto y el tamaño efectivo de página
// del servidor, así que descargamos el resto en lotes paralelos acotados conservando
// orden estable, recuento exacto e unicidad de IDs.
export async function fetchAllCobrosPages<T extends { id: string }>(
  fetchPage: (from: number, to: number) => PromiseLike<Page<T>>,
): Promise<T[]> {
  const rows: T[] = []
  const ids = new Set<string>()

  // 1) Primera página: descubre recuento exacto y límite real del servidor.
  const first = validatePage(await fetchPage(0, DEFAULT_PAGE_SIZE - 1), null)
  const expected = first.count
  appendUnique(rows, ids, first.data)

  if (rows.length === expected) return rows
  if (first.data.length === 0 || rows.length > expected) {
    throw new Error('La carga de Cobros está incompleta. Vuelve a intentarlo.')
  }

  // 2) Resto de páginas en paralelo acotado usando el paso efectivo del servidor.
  const step = first.data.length
  const ranges: Array<{ from: number; to: number }> = []
  for (let from = rows.length; from < expected; from += step) {
    ranges.push({ from, to: Math.min(from + step - 1, expected - 1) })
  }

  let needsSequentialTail = false
  for (let i = 0; i < ranges.length && !needsSequentialTail; i += MAX_CONCURRENT_PAGES) {
    const batch = ranges.slice(i, i + MAX_CONCURRENT_PAGES)
    const settled = await Promise.all(
      batch.map(async (r) => ({ range: r, page: await fetchPage(r.from, r.to) })),
    )

    for (const { range, page } of settled) {
      const { data } = validatePage(page, expected)
      if (data.length === 0) {
        throw new Error('La carga de Cobros está incompleta. Vuelve a intentarlo.')
      }
      const requestedLen = range.to - range.from + 1
      if (range.from !== rows.length) {
        // Una página anterior devolvió menos filas de las pedidas; continuamos
        // secuencialmente desde el desplazamiento real para no saltar registros.
        needsSequentialTail = true
        break
      }
      appendUnique(rows, ids, data)
      if (rows.length > expected) {
        throw new Error('La carga de Cobros está incompleta. Vuelve a intentarlo.')
      }
      if (data.length < requestedLen && rows.length < expected) {
        needsSequentialTail = true
        break
      }
    }
  }

  // 3) Cola secuencial defensiva solo si el servidor varió el tamaño de página a mitad.
  while (rows.length < expected) {
    const { data } = validatePage(
      await fetchPage(rows.length, Math.min(rows.length + step - 1, expected - 1)),
      expected,
    )
    if (data.length === 0) {
      throw new Error('La carga de Cobros está incompleta. Vuelve a intentarlo.')
    }
    appendUnique(rows, ids, data)
    if (rows.length > expected) {
      throw new Error('La carga de Cobros está incompleta. Vuelve a intentarlo.')
    }
  }

  return rows
}
