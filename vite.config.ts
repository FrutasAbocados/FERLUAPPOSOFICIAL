import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'

const offlineShell = 'index.html?offline=1'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // La versión nueva espera: la activa `pwa-update.ts` sin recargar la página.
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-avocado-3d.png'],
      workbox: {
        // Los avisos con la app cerrada
        importScripts: ['/avisos-sw.js'],
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // El HTML precacheado se reserva para cuando falla la red. Así una
        // pestaña que recarga tras un despliegue obtiene los nombres vigentes.
        navigateFallback: null,
        modifyURLPrefix: { 'index.html': offlineShell },
        runtimeCaching: [{
          urlPattern: ({ request, sameOrigin }) => sameOrigin && request.mode === 'navigate',
          handler: 'NetworkOnly',
          options: { precacheFallback: { fallbackURL: `/${offlineShell}` } },
        }],
        globIgnores: [
          'avisos-sw.js',
          '**/vendor-excel-*.js',
          '**/vendor-exceljs-*.js',
          '**/vendor-recharts-*.js',
          '**/vendor-leaflet-*.js',
          '**/vendor-leaflet-*.css',
          '**/vendor-pdf-*.js',
          '**/vendor-pdf-lib-*.js',
          '**/vendor-sentry-*.js',
          '**/html2canvas*.js',
          '**/jspdf*.js',
          '**/index.es-*.js',
          '**/purify.es-*.js',
          // Lector de extractos (pdfjs): solo se descarga al importar un PDF del banco.
          '**/pdf-*.js',
          '**/pdf.worker*',
        ],
        // Bundle pasó de 2MB tras añadir Recharts + Gastos + Clientes (2026-05-06).
        // 5 MiB cubre con margen y evita romper el build de Vercel.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      manifest: {
        name: 'Abocados OS',
        short_name: 'Abocados',
        description: 'Operativa interna Frutas Abocados',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          { src: '/avocado-3d-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/avocado-3d-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/avocado-3d-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      // jspdf importa html2canvas solo en .html() (que no usamos); el alias evita
      // bundlear html2canvas clásico + html2canvas-pro a la vez (~200KB duplicados).
      html2canvas: 'html2canvas-pro',
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // Sufijo -r2: el 23-09 un deploy sirvio index.html con cache immutable en
        // /assets/* inexistentes y algunos navegadores guardaron HTML bajo nombres
        // de chunk reales. Nombres nuevos para no volver a pedir esas URLs.
        entryFileNames: 'assets/[name]-[hash]-r2.js',
        chunkFileNames: 'assets/[name]-[hash]-r2.js',
        assetFileNames: 'assets/[name]-[hash]-r2[extname]',
        codeSplitting: {
          groups: [
            // clsx se usa también en el shell: aislarlo impide que el entry
            // arrastre librerías pesadas para reutilizar este helper.
            {
              name: 'clsx',
              test: /node_modules\/clsx\//,
              includeDependenciesRecursively: false,
            },
            {
              name: 'vendor-recharts',
              test: /node_modules\/(recharts|victory-vendor|d3-[^/]+)\//,
              includeDependenciesRecursively: false,
            },
            {
              name: 'vendor-leaflet',
              test: /node_modules\/(leaflet|react-leaflet|@react-leaflet)\//,
              includeDependenciesRecursively: false,
            },
            {
              name: 'vendor-exceljs',
              test: /node_modules\/exceljs\//,
              includeDependenciesRecursively: false,
            },
            {
              name: 'vendor-pdf-lib',
              test: /node_modules\/(pdf-lib|@pdf-lib|pako)\//,
              includeDependenciesRecursively: false,
            },
            {
              name: 'vendor-pdf-canvg',
              test: /node_modules\/canvg\//,
              includeDependenciesRecursively: false,
            },
            {
              name: 'vendor-sentry',
              test: /node_modules\/(@sentry|@sentry-internal)\//,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
  server: {
    host: true,
    port: 5174,
  },
})
