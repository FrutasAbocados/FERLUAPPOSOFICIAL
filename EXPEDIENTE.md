# Expediente · AbocadosOS

> Memoria única del proyecto. Si contradice al código o a producción, mandan ellos.

## En curso
- (nadie registrado en este expediente)

## Ficha
| | |
|---|---|
| Cliente | Ferlu Project S.L. |
| Estado técnico | Aplicación en producción; esta consulta no evalúa su salud general. |
| Producción | https://abocadosos.vercel.app |
| Código | `/Users/luis/Developer/AbocadosOS`; GitHub `FrutasAbocados/FERLUAPPOSOFICIAL` |
| Datos | Supabase Ferlu `ucjkyjhvvdofyaizzdbk`, esquema `public` |
| Publicar | Vercel, equipo `frutasabocados-1900s-projects`, despliegue automático desde `main` |
| Copias | No revisadas en esta consulta. |
| Vigilancia | No revisada en esta consulta. |

## Objetivo
Aplicación interna de Ferlu; mantener separado el perímetro LumoTech.

## Funcionalidades
| Funcionalidad | Estado | Evidencia |
|---|---|---|
| Caja: cierres diarios | Código y tabla verificados, sin cambios | `src/modules/cash/lib/queries.ts`, tabla pública `cierres` |
| Tesorería: movimientos e historial | Tablas verificadas mediante consultas de lectura, sin cambios | `tesoreria_movimientos`, `tesoreria_historial` |
| Manager: clientes excluidos de ventas | En producción desde 2026-11-24 | `manager_clientes_excluidos` filtrada en `manager_ventas_efectivas`; migración `20261124120000_…`; Alcalde fuera de vista (0 docs), informe 23-nov recalculado |
| Documentación de la empresa `/documentacion` | En producción desde 2026-11-26 (PR #2, merge `e641d49`) | Migración `20261125210000_documentacion_empresa.sql` aplicada; 47 fichas = 47 objetos en el bucket privado `documentacion-empresa`, 47 SHA-256 distintos, 0 huérfanos, 19.162.237 bytes iguales a los originales; acceso verificado: Luis 1, admin_op/empleado/gestores 0 |
| Cierre de reparto: abonos en negativo | Base de datos en producción desde 2026-11-27; pantalla en este commit | Migración `20261127124500_cierre_abono_negativo.sql`: deuda acepta negativo y efectivo −1 sigue rechazado (probado con rollback). El volcado de deuda y los descuadres de Cobros pasan de `importe > 0` a `importe <> 0`. Si el último albarán del cliente sale en negativo, la línea se rellena sola como deuda |
| Coste fijo HUEVOS L | 1,99 EUR/docena en producción desde 2026-11-24 | `manager_costes_manuales_nombre` (`huevos l docena`, `docena huevos l`) |
| Icono de pantalla de inicio | Probado en local el 2026-12-01 | Aguacate 3D sobre verde oscuro. PNG de 180, 192 y 512 px para iOS y Android. Chrome valida el manifiesto y WebKit con perfil iPhone 15 carga el icono. Los tres PNG están en la precaché generada. Build, lint y 81 pruebas unitarias aprobados. |
| Seguridad: empleados sin acceso a compras | En producción desde 2026-12-01 | Migración `20261201140000_rls_empleado_sin_compras.sql`: rama `puede_ver_clientes()` limitada a `tipo = 'VENTA'` en `manager_facturas` y `manager_lineas` |
| Optimización SQL: listado de facturas, bandeja de facturación y resumen del Manager | En producción desde 2026-12-01 | Migraciones `20261201135349_perf_facturas_lista_bandeja.sql` y `20261201135634_perf_manager_resumen_dashboard.sql` (mismo cuerpo en plpgsql con plan a medida). `manager_facturas_lista` pasa a plpgsql con `plan_cache_mode = force_custom_plan` y calcula el margen solo de la página pedida; `facturacion_bandeja` cuenta líneas Holded por documento (índice `manager_lineas_factura_idx`) en vez de agrupar toda `manager_lineas` |
| Optimización velocidad frontend (Fase 1) | En producción desde 2026-12-01 (PR #9, merge `12ba556`) | `vite.config.ts` (`codeSplitting.groups` con `includeDependenciesRecursively: false`), `sentry.ts` diferido, `index.html`/`index.css` (fuentes sin cascada + preconnect Supabase), `AuthContext.tsx` (sin doble lectura `profiles`), `AppShell.tsx` (prefetch Manager dinámico), `PanelEmpresa.tsx` (sparkline SVG sin Recharts), `HomePage.tsx` y `ClientesPage.tsx` con `lazy()`, debounce 250ms, memoización `useClientesResumen`/`useAlertasDescartadas`, caché inicio operativo Tesorería y `staleTime` en Dashboard/Manager/Cobros |
| Optimización velocidad Fase 3 (Caja N+1, Cobros histórico y Edges) | Frontend de Caja y Cobros en producción desde 2026-12-01. Las Edge Functions NO están desplegadas: siguen en la rama `antigravity/perf-fase3-caja-cobros-edges`, commit `28e86d0` | Caja: `useJornadasDiaConDetalle` (embeds líneas+gastos) + `useEmpleadosActivos` unificado (`~18 → 2` requests en `CierreDiaPage`, `1` al cambiar de fecha) + helpers puros en `repartos-resumen.ts`. Cobros: `fetchAllCobrosPages` con lotes paralelos (concurrencia 4, recuento exacto y unicidad verificados) + desacople `useMovimientosPendientes` / `useMovimientosRecientes(6)` / `useMovimientoById` y lazy tabs en `CobrosPage` (`84 kB → 50 kB`). Edges: concurrencia acotada inline (sin `_shared/`) en `whatsapp-inbox` (batch 2 queries + pool 5), `notif-push-send` (paralelo + pool 8), `notificaciones-ia` (pool 4) y `event-dispatcher` (por prioridad + pool 4). `pedido-a-holded` no tocada a propósito: el WIP de Codex tiene `pedidos_wa_resolver_holded` + retry `55P03` ausente en `origin/main`. |

## Decisiones (con motivo)
- 2026-12-01 (Luis): los empleados no ven compras (costes de proveedor ni márgenes). Sus pantallas solo usan ventas. Siguen viendo las ventas, que necesitan para el cierre de reparto y los pedidos de tarde.
- 2026-11-27 (Luis): un albarán de Holded en negativo (abono por devolución, caso MOOSA BAY A263031 = −30,66 €) entra en el cierre tal cual, como deuda, para que cuadre con Holded y Cobros. Efectivo y tarjeta siguen sin admitir negativos.
- 2026-11-26 (Luis): la Documentación la ve SOLO Luis: ni Álvaro (admin_op), ni trabajadores, ni gestorías, ni nadie de LumoTech. Se controla con la lista `documentacion_acceso` (vacía en el repo; alta como dato) y `puede_ver_documentacion()`; en el menú solo aparece a `admin_full`.
- 2026-11-25: bucket propio `documentacion-empresa`, no `gestoria-documentos` (el gestor Gedofu lee ese).
- 2026-11-25: solo se archiva Ferlu (B22560510). Quedan fuera la antigua S.C. J19748698, lo personal de los socios y los certificados `.p12`. Inventario y originales: `~/Desktop/EMPRESAS/ABOCADOS/DOCUMENTACION FERLU/`.
- 2026-11-24 (Luis): las ventas a FRUTAS PEREZ ALCALDE S.L. no entran en AbocadosOS; es proveedor y la venta fue reventa a coste. Holded y Cobros no se tocan.
- 2026-11-24 (Luis): el coste real de los huevos L es 1,99 EUR/docena (antes se tomaba 2,35 de compras por nombre).
- Expediente iniciado el 2026-11-15 con alcance limitado a lo contrastado en esta consulta; no sustituye una auditoría de funcionalidades.

## Pendiente del cliente / de Luis (no tocar sin respuesta)
- Decidir si se archivan los documentos de la S.C. J19748698 (entidad anterior) y los presupuestos de seguro de BBVA.
- Faltan en Gmail: modelo 202, cuentas anuales depositadas, 115 2T/3T 2026; pedir a Gedofu si existen.

## Pendiente técnico (orden)
1. Edge Functions de la Fase 3 (commit `28e86d0` en `antigravity/perf-fase3-caja-cobros-edges`; `whatsapp-inbox`, `notif-push-send`, `notificaciones-ia`, `event-dispatcher`): solo tienen comprobación sintáctica. Antes de desplegar hay que ejecutarlas con Deno contra datos reales. `pedido-a-holded` espera a que el WIP de Codex (`pedidos_wa_resolver_holded` + 55P03) llegue a `main`.
2. SQL (requiere verificación previa con `EXPLAIN ANALYZE` en Supabase Ferlu antes de migrar): envolver `auth.uid()`/`auth.role()` en `(select ...)` en las 79 policies RLS pendientes; eliminar lectura TOAST de `raw` en `manager_ventas_efectivas` (columnas `es_borrador`/`from_doc_type`); materializar `manager_producto_coste`; optimizar `dashboard_kpis_serie()`; rangos de un año en Manager (listado ~5,8 s, resumen ~2,6 s); crear índices faltantes (`pedidos_wa_compras(holded_purchase_id, created_at desc)`, `tesoreria_movimientos(created_at desc)`, `manager_facturas(contact_name)`, GIN `pg_trgm`).

## Pruebas
- 2026-12-01 PR #12: las dos migraciones coinciden byte a byte con el SQL del registro de Supabase una vez quitadas las cabeceras de comentarios. Sus nombres usan las versiones registradas en producción. Verificados los cuerpos, los atributos de ejecución y el acceso de `authenticated` y `anon` para las tres RPC. Build, lint y 86 pruebas unitarias aprobados. El CI usa Ubuntu 24.04 para ejecutar Chromium con Playwright 1.59.1 e incluye una prueba autenticada de las tres llamadas.
- 2026-12-01 listado anual: prueba SQL de solo lectura sobre datos de producción con `factura_id = any (array(...))` para buscar las líneas de la página por índice. Enero a 1-dic: 515 ms en el plan con índice. `EXCEPT ALL` en ambos sentidos = 0 filas en un día, un año y la página 3 de noviembre con filtro VENTA. El ajuste anual queda pendiente de aplicar y validar mediante la RPC autenticada.
- 2026-12-01 lentitud general: los logs de Supabase muestran picos a las 11:30 y 12:05 (Madrid) con hasta 33 s por petición, 8 timeouts y crons sin poder arrancar; hasta `profiles` tardó 17 s. La base es Micro (224 MB de caché) y `facturacion_bandeja` recorría los 180 MB de `manager_lineas` en cada llamada. Medido como Luis (`role authenticated`): `manager_facturas_lista` día 1.252 → 52 ms, mes 4.567 → 108 ms; `facturacion_bandeja` 2,4–8,6 s → 46 ms en caliente. Resultados idénticos a las versiones anteriores (`EXCEPT ALL` en ambos sentidos = 0 filas, incluido página 3 con filtro VENTA). Un año entero en el listado sigue tardando ~5,8 s. `manager_resumen_dashboard`: mes 4,1 → 0,45 s, año 8,7 → 2,6 s; JSON idéntico (md5 antes/después en octubre, noviembre y 1-dic).
- 2026-12-01 revisión de Claude de la Fase 3 (frontend): Caja calculada con `calcularResumenDiaDesdeJornadas` sobre datos reales de 27-nov, 28-nov, 30-nov y 1-dic; total, efectivo, tarjeta, deuda (abono −30,66 incluido), gastos en efectivo y monedas cuadran al céntimo con la suma en SQL. Embeds sin ambigüedad (una sola FK por tabla). Cobros: `pagado` es NOT NULL, así que `eq('pagado', false)` equivale al filtro anterior; se descargan 374 movimientos en lugar de 3.392. Las mutaciones invalidan `['cobros']` y `['repartos']`, que cubren las claves nuevas. Corregida una constante `STALE_COBROS_2M` duplicada tras la Fase 1. Build, lint y 86/86 en verde.
- 2026-12-01 fuga de compras: simulación con `set local role authenticated` y `sub` de un empleado activo. Antes de la migración veía 1.514 facturas COMPRA, todas las líneas (88.236) y las compras diarias de `dashboard_kpis_serie`. Después ve 0 COMPRA, 0 líneas COMPRA y las mismas 5.932 VENTA. Admin (1.514 / 88.236) y gestor_cobros (1.514) no cambian. Rol `anon`: la consulta falla por permisos (`is_admin_full`) y no devuelve datos. Fase 1 en producción: `index.html` solo precarga runtime, react y clsx; `/login` en 390×844 carga 7 JS, 0 chunks pesados, Sentry diferido y 0 errores.
- 2026-12-01 revisión de Claude sobre `8985cbb`: dos correcciones. (1) `gestor_cobros` vuelve a ver el panel de empresa completo en inicio; el commit lo dejaba vacío y las RPC `dashboard_*` no filtran por rol. (2) Sentry diferido encola los errores globales del arranque hasta que carga el SDK. Build, lint y 81/81 en verde. En Chrome sobre `vite preview`, con variables de entorno de relleno: `/login` no carga chunks pesados, `index.html` solo precarga runtime, react y clsx, el PDF del listado (html2canvas + jsPDF) y el de gestoría se generan, y Leaflet, Recharts, ExcelJS y Sentry se ejecutan. `jsPDF.addSvgAsImage` falla ("Could not load canvg"), pero la app no lo usa. Sin smoke autenticado. Solape con el WIP de Codex: `tesoreria/lib/queries.ts`.
- 2026-12-01 auditoría y optimización de velocidad (`antigravity/auditoria-optimizacion-velocidad`): `tsc -b`, `vite build`, `eslint .` y 81/81 pruebas unitarias en verde. Arranque JS crítico bajó de ~1.773 kB (~534 kB gz, con `vendor-pdf` 761 kB y `vendor-leaflet` 165 kB + 15 kB CSS precargados en `index.html`) a ~590 kB (~174 kB gz, 0 `vendor-*` en `index.html`); `HomePage` pasó de 211 kB + 379 kB de Recharts a 41,6 kB sin Recharts; precaché PWA bajó de 3.068 KiB a 2.458 KiB. Playwright sobre `vite preview` en 390×844, 820×1180 y 1440×900: 0 errores de consola/página, 0 desbordamiento horizontal, 0 carga de chunks pesados en `/login` y evaluación dinámica OK de `jspdf`, `html2canvas-pro`, `vendor-pdf-lib`, `vendor-recharts`, `vendor-leaflet`, `vendor-exceljs` y `vendor-sentry`.
- 2026-12-01 Fase 3 (`antigravity/perf-fase3-caja-cobros-edges`): `npm run test:unit` **86/86** en verde (incluye 3 tests nuevos en `tests/cash-repartos-resumen.test.ts` y 2 nuevos en `tests/cobros-pagination.test.ts` para paralelismo acotado 2..4 con latencias invertidas y fallback ante reducción de página a mitad); `eslint .` en verde (0 errores/warnings); `tsc -b && vite build` en verde (`CobrosPage` baja de 84,1 kB a 50,2 kB); sintaxis TS verificada y 0 imports `_shared/` en las 4 Edge Functions modificadas. Sin despliegue ni cambios en Supabase.
- 2026-11-27 abonos en el cierre: Álvaro Gómez recibió 16 errores 400 (importe_check) entre las 11:54 y las 11:58 por MOOSA BAY −30,66. Tras la migración, la línea en deuda con −30,66 se inserta y la de efectivo con −1 se rechaza (transacciones deshechas). tsc -b, eslint y vite build en verde.
- 2026-11-26 `/documentacion`: Vercel `success` para `e641d49`; el bundle servido contiene `DocumentacionPage`; con la sesión de Luis la página muestra 47 documentos y 9 categorías; el Modelo 200 descargado por URL firmada coincide en SHA-256 con el original; anónimo recibe 401. Tras desplegar, la PWA puede mostrar 404 hasta que se actualiza su service worker (recargar).
- 2026-11-24: `informe_margen_diario('2026-11-23')` pasa de 28,6 % a 35,7 % (434,40 / 1.217,56 €), cuadrado al céntimo; Dashboard, top clientes y top productos de Manager por debajo de 0,5 s tras `ANALYZE` de la tabla nueva.
- Consultas SQL de solo lectura al esquema real de Ferlu; no se modifica código ni datos productivos.
- 2026-11-15: consulta de retirada de colaborador de septiembre completada sobre movimientos actuales, historial, cierres, gastos y pluses. No se identifica registro del pago consultado; esto no acredita impago. Tesorería comienza el 2026-09-16 y el historial el 2026-11-10; no permite descartar borrados anteriores al historial.

## Riesgos
- `/documentacion`: dar acceso a otra persona es un INSERT en `documentacion_acceso`, no un cambio de rol. No añadir a nadie sin orden de Luis.
- Tras tocar `manager_clientes_excluidos`, hacer `ANALYZE`: sin estadísticas el planificador estima 1 fila y el informe de margen da timeout (visto el 2026-11-24).
- El repositorio contiene WIP previo en varios módulos y migraciones sin seguimiento; se preserva.
- La ausencia de un pago identificado en los registros no demuestra que no se haya realizado fuera del sistema.
