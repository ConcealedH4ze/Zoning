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

export function connectRealtime() {
  if (source || typeof EventSource === 'undefined') return
  setStatus('reconnecting')
  const es = new EventSource('/api/events')
  source = es

  es.addEventListener('ready', () => {
    setStatus('connected')
  })
  es.onopen = () => {
    setStatus('connected')
  }
  es.addEventListener('update', (msg) => {
    try {
      dispatch(JSON.parse(msg.data))
    } catch {
      /* ignore malformed frame */
    }
  })
  es.onerror = () => {
    if (source !== es) return
    setStatus(es.readyState === EventSource.CLOSED ? 'disconnected' : 'reconnecting')
  }
}

export function disconnectRealtime() {
  if (!source) return
  try {
    source.close()
  } catch {
    /* already closed */
  }
  source = null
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
      if (!allowed.has(ev.topic)) return
      if (module && ev.module && ev.module !== module) return
      if (recordId != null && ev.recordId != null && Number(ev.recordId) !== Number(recordId)) return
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
