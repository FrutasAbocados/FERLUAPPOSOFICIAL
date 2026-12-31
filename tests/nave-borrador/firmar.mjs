// Hace de función de firma en la batería SQL: node firmar.mjs <ruta del certificado sin extensión> <accion> <json en base64>
import { existsSync, readFileSync } from 'node:fs'
import { comprobar, firmar } from '../../supabase/functions/_shared/firma.ts'
const [ruta, accion, crudo] = process.argv.slice(2)
const datos = JSON.parse(Buffer.from(crudo, 'base64').toString())
// COPY lee texto: las barras y los saltos se escapan.
const salir = (o) => process.stdout.write(`${JSON.stringify(o).replace(/\\/g, '\\\\')}\n`)
if (accion === 'comprobar') salir(await comprobar(datos))
else if (existsSync(`${ruta}.roto`)) salir({ error: 'sin certificado' })
else salir(await firmar(datos, { cert: readFileSync(`${ruta}.pem`, 'utf8'), key: readFileSync(`${ruta}.key`, 'utf8') }))
