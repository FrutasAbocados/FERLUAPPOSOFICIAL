import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-avocado-3d.png'],
      workbox: {
        clientsClaim: true,
        skipWaiting: true,
        cleanupOutdatedCaches: true,
        globIgnores: [
          '**/vendor-excel-*.js',
          '**/vendor-exceljs-*.js',
          '**/vendor-recharts-*.js',
          '**/vendor-leaflet-*.js',
          '**/vendor-pdf-*.js',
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
    rollupOptions: {
      output: {
        // Sufijo -r2: el 23-09 un deploy sirvio index.html con cache immutable en
        // /assets/* inexistentes y algunos navegadores guardaron HTML bajo nombres
        // de chunk reales. Nombres nuevos para no volver a pedir esas URLs.
        entryFileNames: 'assets/[name]-[hash]-r2.js',
        chunkFileNames: 'assets/[name]-[hash]-r2.js',
        assetFileNames: 'assets/[name]-[hash]-r2[extname]',
        manualChunks(id) {
          // clsx se usa también en el shell: si queda dentro de Recharts,
          // el entry precarga los 400 KB de gráficas para poder usar ese helper.
          if (id.includes('node_modules/clsx')) return 'clsx'
          if (id.includes('node_modules/recharts')) return 'vendor-recharts'
          if (id.includes('node_modules/leaflet') || id.includes('node_modules/react-leaflet') || id.includes('node_modules/@react-leaflet')) return 'vendor-leaflet'
          if (id.includes('node_modules/exceljs')) return 'vendor-exceljs'
          // Stack PDF (jspdf + html2canvas/-pro + canvg): solo se usa al exportar,
          // fuera del precache PWA para no inflar la descarga inicial del móvil.
          if (id.includes('node_modules/jspdf') || id.includes('html2canvas') || id.includes('node_modules/canvg')) return 'vendor-pdf'
        },
      },
    },
  },
  server: {
    host: true,
    port: 5174,
  },
})
