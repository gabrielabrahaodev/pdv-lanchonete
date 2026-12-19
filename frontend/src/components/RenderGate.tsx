import { useContext, useEffect, type ReactNode } from 'react'
import { UtensilsCrossed } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { limit, mark, StartupContext } from '../lib/startup'
import { Button, Card } from './ui'

export function RenderGate({ children }: { children: ReactNode }) {
  const { phase, elapsed, retry } = useContext(StartupContext)
  const { loading, fbUser, sessionError, sessionKnown, retrySession, logout } = useAuth()
  const waiting = phase === 'connecting'
  const timeout = phase === 'timeout'
  if (!waiting && !timeout && !loading && !sessionError) return <>{children}</>
  const backend = waiting ? 'Conectando…' : timeout ? 'Sem resposta' : 'Conectado'
  const session = sessionError || (!sessionKnown ? 'Verificando sessão…'
    : !fbUser ? 'Sem sessão ativa' : loading ? 'Validando acesso…' : 'Confirmada')
  return (
    <main className="grid min-h-dvh place-items-center bg-slate-100 p-4 dark:bg-slate-950">
      <Card className="w-full max-w-sm p-6 text-center">
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-brand-600 text-white">
          <UtensilsCrossed aria-hidden="true" className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-bold">NexoComanda</h1>
        <p role="status" className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {timeout ? 'O servidor não respondeu a tempo.' : sessionError ? 'Não foi possível iniciar a sessão' : 'Iniciando sistema'}
        </p>
        {(waiting || timeout) && <>
          <div className="mb-2 mt-6 flex justify-between text-xs">
            <span>Tempo de espera</span><span className="tabular-nums">{elapsed} s / {limit} s</span>
          </div>
          <progress aria-label="Tempo de espera em segundos" className="block h-2 w-full accent-brand-600" max={limit} value={elapsed} />
        </>}
        <dl className="mt-5 space-y-2 text-sm">
          {phase !== 'local' && <div className="flex justify-between gap-3"><dt>Servidor</dt><dd>{backend}</dd></div>}
          <div className="flex justify-between gap-3"><dt>Autenticação</dt><dd className="text-right">{session}</dd></div>
        </dl>
        {(timeout || (sessionError && !waiting)) &&
          <Button className="mt-6 w-full" onClick={timeout ? retry : retrySession}>Tentar novamente</Button>}
        {sessionError && fbUser && <Button className="mt-2 w-full" variant="secondary" onClick={logout}>Sair da conta</Button>}
      </Card>
    </main>
  )
}

// Dentro de Suspense, o efeito aguarda o chunk da rota.
export function InterfaceReady() {
  useEffect(() => {
    const id = requestAnimationFrame(() => mark('interface-ready'))
    return () => cancelAnimationFrame(id)
  }, [])
  return null
}
