import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '../lib/api'
import { useAuth } from './AuthContext'

export type Tema = 'claro' | 'escuro'
const TEMA_DEFAULT: Tema = 'claro'
const storageKey = (uid: string) => `pdv:tema:${uid}`

interface ThemeState {
  tema: Tema
  setTema: (t: Tema) => void
}

const ThemeContext = createContext<ThemeState | undefined>(undefined)

function aplicar(tema: Tema) {
  document.documentElement.classList.toggle('dark', tema === 'escuro')
}

/** Tema por usuário: aplica cache local instantâneo, confirma com o backend e grava via PATCH /usuarios/me. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [tema, setTemaState] = useState<Tema>(TEMA_DEFAULT)
  const { fbUser, me } = useAuth()
  const uid = fbUser?.uid ?? null

  useEffect(() => {
    const cached = uid && localStorage.getItem(storageKey(uid))
    const next = me?.perfil ? me.perfil.tema : cached
    const theme = next === 'escuro' ? 'escuro' : TEMA_DEFAULT
    setTemaState(theme)
    aplicar(theme)
    if (uid && me?.perfil) localStorage.setItem(storageKey(uid), theme)
  }, [uid, me?.perfil])

  const setTema = useCallback((t: Tema) => {
    setTemaState(t)
    aplicar(t)
    if (uid) localStorage.setItem(storageKey(uid), t)
    api('/usuarios/me', { method: 'PATCH', body: { tema: t } }).catch(() => {})
  }, [uid])

  return <ThemeContext.Provider value={{ tema, setTema }}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme deve ser usado dentro de <ThemeProvider>')
  return ctx
}

