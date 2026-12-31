import { test, expect } from '@playwright/test'
import { loginAdmin } from './auth'

// CI prueba la web publicada: antes de publicar un cambio de nombres tiene que valer con los de antes y los nuevos.
const DIARIAS = [/WA auto|WhatsApp/, /Captura|Escribir/, /^(Hoy|Del día)$/, /Ruta/i, /^Compra$/]

test.describe('03 · Pedidos', () => {
  test('carga la página y muestra lo de cada día', async ({ page }) => {
    await loginAdmin(page)
    await page.goto('/pedidos-wa')
    for (const name of DIARIAS) {
      await expect(page.getByRole('tab', { name }).first()).toBeVisible({ timeout: 15_000 })
    }
  })

  test('la hoja de ruta carga sin crash', async ({ page }) => {
    await loginAdmin(page)
    await page.goto('/pedidos-wa')
    await page.getByRole('tab', { name: /Ruta/i }).first().click()
    await expect(page.locator('body')).not.toContainText(/Algo falló|Algo ha ido mal|Error boundary/i)
  })
})
