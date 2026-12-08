import { useEffect, useRef, useState } from 'react'

/**
 * Shared Server-Sent Events client for office-LAN real-time updates.
 *
 * One EventSource is kept open per browser tab while signed in. Pages subscribe
 * to topics via `useLiveRefresh` and re-fetch their own normal API endpoints
 * when another office PC saves, approves, imports, or changes data.
 */

let source = null
let status = 'disconnected'
let shouldConnect = false
let hasConnectedOnce = false
let retryTimer = null
let retryAttempt = 0
let onlineListenerAttached = false
const statusListeners = new Set()
const eventListeners = new Set()

function setStatus(next) {
  if (status === next) return
  status = next
  for (const listener of statusListeners) listener(status)
}

function dispatch(event) {
  for (const listener of eventListeners) {
    try {
      listener(event)
    } catch {
      /* never let one subscriber break others */
    }
  }
}

function clearRetry() {
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
}

function scheduleReconnect() {
  if (!shouldConnect || retryTimer) return
  const delay = Math.min(30_000, 2000 * 2 ** Math.min(retryAttempt, 4))
  retryAttempt += 1
  setStatus('reconnecting')
  retryTimer = setTimeout(() => {
    retryTimer = null
    if (shouldConnect && !source) openStream()
  }, delay)
}

function onBrowserOnline() {
  if (!shouldConnect) return
  retryAttempt = 0
  clearRetry()
  if (!source) openStream()
}

function openStream() {
  if (source || typeof EventSource === 'undefined') return
  clearRetry()
  setStatus('reconnecting')
  const es = new EventSource('/api/events')
  source = es

  es.addEventListener('ready', (msg) => {
    if (source !== es) return
    retryAttempt = 0
    const wasConnected = hasConnectedOnce
    hasConnectedOnce = true
    setStatus('connected')
    if (wasConnected) {
      let at = new Date().toISOString()
      try {
        at = JSON.parse(msg.data)?.at || at
      } catch {
        /* use local timestamp */
      }
      dispatch({ topic: '*', module: null, recordId: null, action: 'reconnect', at })
    }
  })
  es.onopen = () => {
    if (source !== es) return
    retryAttempt = 0
    setStatus('connected')
  }
  es.addEventListener('update', (msg) => {
    try {
      dispatch(JSON.parse(msg.data))
    } catch {
      /* ignore malformed frame */
    }
  })
  es.addEventListener('session', (msg) => {
    let detail = { reason: 'session' }
    try {
      detail = JSON.parse(msg.data) || detail
    } catch {
      /* keep default */
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('zoning:session-changed', { detail }))
    }
  })
  es.onerror = () => {
    if (source !== es) return
    if (es.readyState === EventSource.CLOSED) {
      try {
        es.close()
      } catch {
        /* already closed */
      }
      source = null
      if (shouldConnect) {
        scheduleReconnect()
      } else {
        setStatus('disconnected')
      }
    } else {
      setStatus('reconnecting')
    }
  }
}

export function connectRealtime() {
  if (typeof EventSource === 'undefined') return
  shouldConnect = true
  if (!onlineListenerAttached && typeof window !== 'undefined') {
    window.addEventListener('online', onBrowserOnline)
    onlineListenerAttached = true
  }
  if (!source) openStream()
}

export function disconnectRealtime() {
  shouldConnect = false
  hasConnectedOnce = false
  retryAttempt = 0
  clearRetry()
  if (onlineListenerAttached && typeof window !== 'undefined') {
    window.removeEventListener('online', onBrowserOnline)
    onlineListenerAttached = false
  }
  if (source) {
    try {
      source.close()
    } catch {
      /* already closed */
    }
    source = null
  }
  setStatus('disconnected')
}

export function useRealtimeStatus() {
  const [current, setCurrent] = useState(status)
  useEffect(() => {
    setCurrent(status)
    statusListeners.add(setCurrent)
    return () => {
      statusListeners.delete(setCurrent)
    }
  }, [])
  return current
}

/**
 * Call `onUpdate(event)` when a matching live event arrives from the server.
 * Rapid bursts are debounced, and hidden tabs defer the refresh until visible.
 */
export function useLiveRefresh(topics, onUpdate, { debounceMs = 400, module = null, recordId = null, enabled = true } = {}) {
  const callbackRef = useRef(onUpdate)
  callbackRef.current = onUpdate
  const topicKey = Array.isArray(topics) ? topics.join(',') : String(topics || '')

  useEffect(() => {
    if (!enabled || !topicKey) return undefined
    const allowed = new Set(topicKey.split(',').filter(Boolean))
    let timer = null
    let pendingEvent = null

    const trigger = (ev) => {
      if (document.visibilityState === 'hidden') {
        pendingEvent = ev
        return
      }
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        callbackRef.current?.(ev)
      }, debounceMs)
    }

    const onEvent = (ev) => {
      if (ev.topic !== '*' && !allowed.has(ev.topic)) return
      if (ev.topic !== '*') {
        if (module && ev.module && ev.module !== module) return
        if (recordId != null && ev.recordId != null && Number(ev.recordId) !== Number(recordId)) return
      }
      trigger(ev)
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible' && pendingEvent) {
        const ev = pendingEvent
        pendingEvent = null
        trigger(ev)
      }
    }

    eventListeners.add(onEvent)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      eventListeners.delete(onEvent)
      document.removeEventListener('visibilitychange', onVisible)
      if (timer) clearTimeout(timer)
    }
  }, [topicKey, debounceMs, module, recordId, enabled])
}
