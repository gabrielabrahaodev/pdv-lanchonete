import { auth } from './firebase'

const BASE = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')

/** Base da API (para montar URLs de <img>, ex.: foto do produto). */
export const API_BASE = BASE

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Options = {
  signal?: AbortSignal
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  idempotencyKey?: string
  paymentIdempotencyKey?: string
}

async function token(): Promise<string> {
  const user = auth.currentUser
  if (!user) throw new ApiError(401, 'Não autenticado')
  return user.getIdToken()
}

export async function api<T = unknown>(path: string, options: Options = {}): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const signal = controller.signal
  const write = !!options.method && options.method !== 'GET'
  const uncertain = write ? ' Confira o resultado antes de repetir a operação.' : ''
  const timer = setTimeout(abort, write ? 120000 : 30000)
  options.signal?.addEventListener('abort', abort, { once: true })
  if (options.signal?.aborted) abort()
  try {
    const t = await Promise.race([
      token(),
      new Promise<never>((_, reject) => {
        if (signal.aborted) reject(signal.reason)
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
    ])
    const res = await fetch(`${BASE}/api${path}`, {
      signal,
      cache: 'no-store',
      method: options.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${t}`,
        ...(options.paymentIdempotencyKey ? { 'X-Idempotency-Key': options.paymentIdempotencyKey } : {}),
        ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    })
    if (res.status === 204) return undefined as T
    if ([502, 503, 504].includes(res.status)) {
      throw new ApiError(res.status, 'Servidor temporariamente indisponível.' + uncertain)
    }
    if (!res.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      throw new ApiError(res.ok ? 502 : res.status, 'Resposta inesperada do servidor.' + uncertain)
    }
    const data = await res.json()
    if (!res.ok) {
      const detail = data?.detail ?? (typeof data === 'string' ? data : `Erro ${res.status}`)
      throw new ApiError(res.status, typeof detail === 'string' ? detail : JSON.stringify(detail))
    }
    return data as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (signal.aborted) throw new ApiError(0, 'Tempo de espera esgotado.' + uncertain)
    throw new ApiError(0, 'Falha de conexão ou resposta inválida.' + uncertain)
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
  }
}
