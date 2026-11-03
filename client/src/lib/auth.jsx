import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api } from './api.js'
import { clearZaBypass } from './zaLock.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [expired, setExpired] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')

  useEffect(() => {
    let alive = true
    api
      .get('/auth/me')
      .then((data) => {
        if (!alive) return
        setUser(data.user)
        setBaseUrl(data.baseUrl || '')
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const onUnauthorized = () => {
      setExpired(true)
      setUser(null)
    }
    window.addEventListener('laoag:unauthorized', onUnauthorized)
    return () => window.removeEventListener('laoag:unauthorized', onUnauthorized)
  }, [])

  const login = useCallback(async (username, password) => {
    const data = await api.post('/auth/login', { username, password })
    setUser(data.user)
    setExpired(false)
    return data.user
  }, [])

  const register = useCallback(async (payload) => {
    const data = await api.post('/auth/register', payload)
    if (data.user) {
      setUser(data.user)
      setExpired(false)
    }
    return data
  }, [])

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', {})
    } catch {
      /* the local session is cleared regardless */
    }
    // The ZA lock reminder choice never outlives the session.
    clearZaBypass()
    setUser(null)
    setExpired(false)
  }, [])

  const refresh = useCallback(async () => {
    const data = await api.get('/auth/me')
    setUser(data.user)
    setBaseUrl(data.baseUrl || '')
    return data.user
  }, [])

  return (
    <AuthContext.Provider
      value={{ user, loading, expired, baseUrl, login, register, logout, refresh, permissions: user?.permissions }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
