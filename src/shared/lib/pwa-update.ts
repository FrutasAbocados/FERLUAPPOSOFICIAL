const MEDIA_HORA = 30 * 60_000

/** ¿Lo que hay abierto es lo último publicado? Sin red no se sabe, y se deja todo como está. */
async function alDia(): Promise<boolean | null> {
  const entrada = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src
  if (!entrada) return null
  try {
    const r = await fetch(`/?version=${Date.now()}`, { cache: 'no-store' })
    return r.ok ? (await r.text()).includes(new URL(entrada).pathname) : null
  } catch { return null }
}

/**
 * La app nunca se reinicia delante de quien la usa.
 * Al abrirla ya llega lo último publicado; aquí solo se cambia, en silencio, la copia que guarda el aparato.
 * Una pestaña que lleva tiempo abierta conserva su versión y se pone al día cuando nadie la mira.
 */
export function initPwaUpdate() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  let tocada = Date.now()
  let oculta: ReturnType<typeof setTimeout> | undefined
  for (const e of ['input', 'pointerdown', 'keydown']) window.addEventListener(e, () => { tocada = Date.now() }, { capture: true, passive: true })

  const cambiarCopia = async (reg: ServiceWorkerRegistration) => {
    // Con una versión vieja abierta se espera: aún necesita sus archivos.
    if (reg.waiting && await alDia()) reg.waiting?.postMessage({ type: 'SKIP_WAITING' })
  }

  const registrar = async () => {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    const vigilar = (sw: ServiceWorker | null) => sw?.addEventListener('statechange', () => { if (sw.state === 'installed') void cambiarCopia(reg) })
    vigilar(reg.installing)
    reg.addEventListener('updatefound', () => vigilar(reg.installing))
    void cambiarCopia(reg)

    document.addEventListener('visibilitychange', () => {
      clearTimeout(oculta)
      if (!document.hidden) return
      oculta = setTimeout(async () => {
        await reg.update().catch(() => undefined)
        const vieja = await alDia() === false
        if (vieja && document.hidden && Date.now() - tocada >= MEDIA_HORA && !document.querySelector('[role="dialog"]')) window.location.reload()
      }, MEDIA_HORA)
    })
  }
  const empezar = () => void registrar().catch(() => undefined)
  if (document.readyState === 'complete') empezar()
  else window.addEventListener('load', empezar, { once: true })
}
