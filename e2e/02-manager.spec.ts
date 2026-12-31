import { test, expect } from '@playwright/test'
import { loginAdmin } from './auth'

test.describe('02 · Manager', () => {
  test('el resumen, el listado y facturación responden', async ({ page }) => {
    await loginAdmin(page)

    const waitForRpc = (name: string) => page.waitForResponse((response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === `/rest/v1/rpc/${name}`,
    )

    const [resumen] = await Promise.all([
      waitForRpc('manager_resumen_dashboard'),
      page.goto('/manager'),
    ])
    expect(resumen.ok()).toBe(true)
    expect(await resumen.json()).toHaveProperty('resumen')

    const [facturas] = await Promise.all([
      waitForRpc('manager_facturas_lista'),
      page.getByRole('button', { name: /^Facturas$/ }).click(),
    ])
    expect(facturas.ok()).toBe(true)
    expect(Array.isArray(await facturas.json())).toBe(true)

    // Con la emisión propia encendida sale el registro firmado; apagada, la bandeja en sombra.
    const [facturacion] = await Promise.all([
      Promise.race([waitForRpc('verifactu_estado'), waitForRpc('facturacion_bandeja')]),
      page.goto('/facturacion'),
    ])
    expect(facturacion.ok()).toBe(true)
    await expect(page.getByRole('heading', { name: /^Facturación$/ })).toBeVisible()
  })

  test('carga sin error y permite cambiar de tab', async ({ page }) => {
    await loginAdmin(page)
    await page.goto('/manager')

    // Header del módulo presente
    await expect(page.getByRole('heading', { name: /^Manager$/ })).toBeVisible()

    // Las 9 tabs principales están renderizadas
    for (const t of ['Resumen', 'Clientes', 'Productos', 'Facturas', 'Calendario', 'Patrones', 'Abuelo', 'Estacionalidad coste']) {
      await expect(page.getByRole('button', { name: new RegExp(`^${t}$`) }).first()).toBeVisible()
    }

    // Cambiar a Productos y verificar que se carga (input búsqueda producto)
    await page.getByRole('button', { name: /^Productos$/ }).click()
    await expect(page.getByPlaceholder(/buscar producto/i).first()).toBeVisible({ timeout: 15_000 })

    // Cambiar a Estacionalidad coste
    await page.getByRole('button', { name: /^Estacionalidad coste$/ }).click()
    await expect(page.locator('body')).toContainText(/Margen medio|productos/i, { timeout: 15_000 })
  })
})
