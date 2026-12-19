import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth'
import { useQueryClient } from '@tanstack/react-query'
import { auth } from '../lib/firebase'
import { StartupContext, mark } from '../lib/startup'
import { api, ApiError } from '../lib/api'
import type { AuthMe } from '../types'

interface AuthState {
  fbUser: FirebaseUser | null
  me: AuthMe | null
  loading: boolean
  sessionKnown: boolean
  sessionError: string | null
  retrySession: () => void
  login: (email: string, senha: string) => Promise<void>
  registrar: (email: string, senha: string) => Promise<void>
  logout: () => Promise<void>
  refreshMe: () => Promise<void>
}

const AuthContext = createContext<AuthState | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null)
  const [me, setMe] = useState<AuthMe | null>(null)
  const [loading, setLoading] = useState(true)

  const { phase } = useContext(StartupContext)
  const online = phase === 'online' || phase === 'local'
  const [sessionKnown, setKnown] = useState(false)
  const [sessionError, setError] = useState<string | null>(null)
  const [observer, restart] = useState(0)
  const pending = useRef<AbortController | null>(null)

  useEffect(() => {
    let alive = true
    const fail = () => {
      if (!alive) return
      clearTimeout(timer)
      setError('Firebase indisponível. Verifique a conexão.')
      setLoading(false)
    }
    const timer = setTimeout(fail, 30000)
    const unsubscribe = onAuthStateChanged(auth, user => {
      if (!alive) return
      clearTimeout(timer)
      mark('firebase-session')
      pending.current?.abort()
      queryClient.clear()
      setKnown(true)
      setError(null)
      setMe(null)
      setLoading(!!user)
      setFbUser(user)
    }, fail)
    return () => {
      alive = false
      clearTimeout(timer)
      unsubscribe()
      pending.current?.abort()
    }
  }, [queryClient, observer])

  async function load(user: FirebaseUser, syncEmail: boolean) {
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    const signal = request.signal
    const current = () => !signal.aborted && auth.currentUser === user
    const read = async () => {
      mark('auth-me-start')
      try {
        const data = await api<AuthMe>('/auth/me', { signal })
        if (data?.uid !== user.uid || !(data.restaurantId === null ||
          (typeof data.restaurantId === 'string' && data.restaurantId.length > 0))) {
          throw new ApiError(502, 'Contexto de sessão inválido.')
        }
        return data
      } finally { mark('auth-me-end') }
    }
    try {
      let data = await read()
      if (current() && syncEmail && data.restaurantId && user.emailVerified && data.perfil?.email !== user.email) {
        await api('/usuarios/me/sincronizar-login', { method: 'POST', signal })
        if (!current()) return
        data = await read()
      }
      if (current()) {
        setError(null)
        setMe(data)
      }
    } catch (error) {
      if (!current()) return
      setMe(null)
      setError(error instanceof ApiError && [401, 403].includes(error.status)
        ? error.message : 'Não foi possível consultar o perfil. Tente novamente.')
    } finally {
      if (current()) setLoading(false)
    }
  }

  useEffect(() => {
    if (online && fbUser) void load(fbUser, true)
  }, [online, fbUser])

  function retrySession() {
    setLoading(true)
    setError(null)
    if (sessionKnown && fbUser) void load(fbUser, false)
    else restart(n => n + 1)
  }

  async function login(email: string, senha: string) {
    await signInWithEmailAndPassword(auth, email, senha)
  }

  async function registrar(email: string, senha: string) {
    await createUserWithEmailAndPassword(auth, email, senha)
  }

  async function logout() {
    await signOut(auth)
  }

  /** Recarrega /auth/me — usado após criar restaurante (claims novos valem no próximo token). */
  async function refreshMe() {
    const user = auth.currentUser
    if (user) await load(user, false)
  }

  return (
    <AuthContext.Provider value={{ fbUser, me, loading, sessionKnown, sessionError, retrySession, login, registrar, logout, refreshMe }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth deve ser usado dentro de <AuthProvider>')
  return ctx
}
