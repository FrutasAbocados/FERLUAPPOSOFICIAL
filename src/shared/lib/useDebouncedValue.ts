import { useEffect, useState } from 'react'

/**
 * Retrasa la propagación de un valor que cambia al teclear para evitar
 * ráfagas de RPCs/queries en cada pulsación. Si el valor vuelve a vacío,
 * se propaga de inmediato para limpiar resultados sin espera.
 */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    if (value === '' || value === null || value === undefined) {
      const immediate = setTimeout(() => setDebounced(value), 0)
      return () => clearTimeout(immediate)
    }
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])

  return debounced
}
