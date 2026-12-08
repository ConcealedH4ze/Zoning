import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api } from './api.js'
import { connectRealtime, disconnectRealtime } from './realtime.js'
import { clearZaBypass } from './zaLock.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [expired, setExpired] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')
  const [sessionIdleMinutes, setSessionIdleMinutes] = useState(30)

  useEffect(() => {
    let alive = true
    api
      .get('/auth/me')
      .then((data) => {
        if (!alive) return
        setUser(data.user)
        setBaseUrl(data.baseUrl || '')
        if (data.sessionIdleMinutes) setSessionIdleMinutes(data.sessionIdleMinutes)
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
      disconnectRealtime()
      setExpired(true)
      setUser(null)
    }
    const onSessionChanged = () => {
      api
        .get('/auth/me')
        .then((data) => {
          setUser(data.user)
          setBaseUrl(data.baseUrl || '')
          if (data.sessionIdleMinutes) setSessionIdleMinutes(data.sessionIdleMinutes)
        })
        .catch(() => {
          /* 401 triggers laoag:unauthorized via api.js */
        })
    }
    window.addEventListener('laoag:unauthorized', onUnauthorized)
    window.addEventListener('zoning:session-changed', onSessionChanged)
    return () => {
      window.removeEventListener('laoag:unauthorized', onUnauthorized)
      window.removeEventListener('zoning:session-changed', onSessionChanged)
    }
  }, [])

  useEffect(() => {
    if (user) connectRealtime()
    else disconnectRealtime()
    return () => {
      if (!user) disconnectRealtime()
    }
  }, [user])

  const login = useCallback(async (username, password) => {
    const data = await api.post('/auth/login', { username, password })
    setUser(data.user)
    setExpired(false)
    if (data.sessionIdleMinutes) setSessionIdleMinutes(data.sessionIdleMinutes)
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

  const logoutEverywhere = useCallback(async () => {
    try {
      await api.post('/auth/logout-all', {})
    } catch {
      /* the local session is cleared regardless */
    }
    clearZaBypass()
    setUser(null)
    setExpired(false)
  }, [])

  const refresh = useCallback(async () => {
    const data = await api.get('/auth/me')
    setUser(data.user)
    setBaseUrl(data.baseUrl || '')
    if (data.sessionIdleMinutes) setSessionIdleMinutes(data.sessionIdleMinutes)
    return data.user
  }, [])

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        expired,
        baseUrl,
        sessionIdleMinutes,
        login,
        register,
        logout,
        logoutEverywhere,
        refresh,
        permissions: user?.permissions,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
