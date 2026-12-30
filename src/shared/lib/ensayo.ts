// Ensayo de pedidos del 28 al 31-12-2026 (base aparte, sin Holded). Desaparece solo el 1 de enero.
export const ORIGEN_ENSAYO = 'https://abocados-ensayo.vercel.app'
const FIN = Date.parse('2027-01-01T00:00:00+01:00')
const QUIEN = new Set(['99ce0328', 'f4af36ef', 'cb180d24', 'b6c43e31', 'a35291cc'])

export const enEnsayo = (userId?: string) => !!userId && QUIEN.has(userId.slice(0, 8)) && Date.now() < FIN
