import { createContext, useEffect, useState } from 'react'

const base = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
export const limit = 180
type Phase = 'connecting' | 'timeout' | 'online' | 'local'
type Startup = { phase: Phase; elapsed: number; retry: () => void }
export const StartupContext = createContext<Startup>({ phase: 'local', elapsed: 0, retry: () => {} })

export function mark(name: string) {
  performance.mark('nexo:' + name)
}

export function useStartup(): Startup {
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<Phase>(base ? 'connecting' : 'local')
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    // No endereço relativo o Vite só encaminha /api. Não sondar o HTML do SPA.
    if (!base) return
    const start = performance.now()
    const remaining = () => limit * 1000 - (performance.now() - start)
    let stopped = false
    let active: AbortController | undefined
    let next: number | undefined
    let requestTimer: number | undefined
    const tick = window.setInterval(() => setElapsed(Math.min(limit, Math.floor((performance.now() - start) / 1000))), 1000)
    const deadline = window.setTimeout(expire, limit * 1000)

    function stop() {
      stopped = true
      active?.abort()
      clearTimeout(requestTimer)
      clearTimeout(next)
      clearTimeout(deadline)
      clearInterval(tick)
    }
    function expire() {
      if (stopped) return
      stop()
      setElapsed(limit)
      setPhase('timeout')
    }
    async function check() {
      if (stopped) return
      if (remaining() <= 0) return expire()
      active = new AbortController()
      requestTimer = window.setTimeout(() => active?.abort(), Math.min(30000, remaining()))
      try {
        const res = await fetch(base + '/health?t=' + Date.now(), {
          signal: active.signal, cache: 'no-store', credentials: 'omit',
          headers: { Accept: 'application/json' },
        })
        const json = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json'
        if (res.status === 200 && json && (await res.json())?.status === 'ok' && !stopped) {
          if (remaining() <= 0) return expire()
          stop()
          mark('backend-ready')
          setPhase('online')
          return
        }
        if (!res.bodyUsed) await res.body?.cancel()
      } catch { /* Rede, timeout, CORS ou JSON incompleto. */ }
      finally { clearTimeout(requestTimer) }
      if (!stopped) next = window.setTimeout(check, 3000)
    }
    // O cleanup de StrictMode precede esta microtarefa, sem atrasar a rede.
    queueMicrotask(() => {
      if (stopped) return
      mark('health-start')
      void check()
    })
    return stop
  }, [attempt])
  return { phase, elapsed, retry: () => {
    setElapsed(0)
    setPhase('connecting')
    setAttempt(value => value + 1)
  } }
}
