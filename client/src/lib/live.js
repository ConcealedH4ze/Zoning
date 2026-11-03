import { useEffect, useRef, useState } from 'react'
import { api } from './api.js'

const numericText = (value) => /^-?\d+(\.\d+)?$/.test(value.replace(/[,\s]/g, ''))

export function comparable(value) {
  if (value === null || value === undefined || value === '') return null
  if (Array.isArray(value)) {
    return value
      .map((area) => ({
        classification_id:
          area.classification_id === null || area.classification_id === undefined || area.classification_id === ''
            ? null
            : Number(area.classification_id),
        area: area.area === null || area.area === undefined || area.area === '' ? null : Number(area.area),
      }))
      .filter((area) => area.classification_id !== null && area.area !== null)
      .sort((a, b) => a.classification_id - b.classification_id)
  }
  if (typeof value === 'boolean' || typeof value === 'number') return value
  const text = String(value).trim()
  if (!text) return null
  return numericText(text) ? Number(text.replace(/[,\s]/g, '')) : text
}

export function valuesEqual(a, b) {
  return JSON.stringify(comparable(a)) === JSON.stringify(comparable(b))
}

export function buildFieldChanges(source, payload) {
  const changes = {}
  for (const [field, value] of Object.entries(payload)) {
    if (field === 'version' || field === 'status') continue
    if (!valuesEqual(source?.[field], value)) {
      changes[field] = {
        from: source?.[field] === undefined ? null : source[field],
        to: value,
      }
    }
  }
  return changes
}

/**
 * Keep untouched fields in sync with a newer server record. Returns the
 * conflicting fields so the form can stop autosaving instead of overwriting
 * something the current user has typed.
 */
export function mergeRemoteFields(source, form, remoteForm) {
  const next = { ...form }
  const dirty = []
  for (const [field, value] of Object.entries(remoteForm)) {
    if (field === 'version') continue
    if (valuesEqual(form[field], source?.[field])) {
      next[field] = value
    } else if (!valuesEqual(form[field], value)) {
      dirty.push(field)
    }
  }
  next.version = remoteForm.version ?? remoteForm.server?.version
  return { form: next, dirty }
}

/**
 * Debounced field-level autosave. A new record is created as a draft the first
 * time it has enough identity to be listed; afterwards only changed fields are
 * sent to the merge endpoint.
 */
export function useRecordAutosave({
  moduleKey,
  recordId,
  source,
  payload,
  enabled = true,
  identityFields,
  onSource,
  onCreated,
  onConflict,
  onError,
}) {
  const [state, setState] = useState({ status: 'idle', at: null, message: '' })
  const latest = useRef({ recordId, source, payload, enabled })
  latest.current = { recordId, source, payload, enabled }
  const inFlight = useRef(false)
  const signature = JSON.stringify(payload)

  useEffect(() => {
    if (!enabled) return undefined
    if (!recordId) {
      const identity = (identityFields || ['doc_no', 'owner_name']).some((field) =>
        String(payload?.[field] ?? '').trim(),
      )
      if (!identity) return undefined
    } else if (!Object.keys(buildFieldChanges(source, payload)).length) {
      setState((current) => (current.status === 'saved' ? current : { status: 'idle', at: null, message: '' }))
      return undefined
    }

    setState((current) => ({ ...current, status: 'pending', message: '' }))
    let cancelled = false
    const timer = setTimeout(async () => {
      if (inFlight.current) return
      const current = latest.current
      if (!current.enabled) return
      inFlight.current = true
      setState({ status: 'saving', at: null, message: '' })
      try {
        if (!current.recordId) {
          const result = await api.post(`/${moduleKey}`, { ...current.payload, status: 'draft' })
          if (cancelled) return
          onCreated?.(result.record)
          onSource?.(result.record)
          setState({ status: 'saved', at: new Date(), message: 'Draft started' })
          return
        }
        const changes = buildFieldChanges(current.source, current.payload)
        if (!Object.keys(changes).length) {
          setState({ status: 'idle', at: null, message: '' })
          return
        }
        if (current.source?.status === 'complete' || !current.recordId) {
          const result = await api.put(`/${moduleKey}/${current.recordId}`, {
            ...current.payload,
            version: current.source?.version,
          })
          if (!cancelled) {
            onSource?.(result.record)
            setState({ status: 'saved', at: new Date(), message: '' })
          }
          return
        }
        const result = await api.patch(`/${moduleKey}/${current.recordId}/merge`, {
          version: current.source?.version,
          changes,
        })
        if (!cancelled) {
          onSource?.(result.record)
          setState({ status: 'saved', at: new Date(), message: '' })
        }
      } catch (error) {
        if (cancelled) return
        if (error.data?.code === 'field_conflicts' || error.data?.code === 'version_conflict') {
          setState({ status: 'conflict', at: null, message: error.message })
          onConflict?.(error.data)
          return
        }
        if (error.data?.code === 'duplicate_doc_no') {
          setState({ status: 'error', at: null, message: 'This number already exists' })
          onError?.(error)
          return
        }
        setState({ status: 'error', at: null, message: error.message || 'Autosave failed' })
        onError?.(error)
      } finally {
        inFlight.current = false
      }
    }, 1800)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // The serialized payload is the meaningful dependency; source and record
    // identifiers change as a consequence of a save and must not reschedule it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled, recordId])

  return state
}

/** Presence heartbeat and silent record polling while a form is open. */
export function useRecordLive({ moduleKey, recordId, enabled = true, source, onRemote }) {
  const [editors, setEditors] = useState([])
  const sourceRef = useRef(source)
  const remoteRef = useRef(onRemote)
  sourceRef.current = source
  remoteRef.current = onRemote

  useEffect(() => {
    if (!enabled || !recordId) return undefined
    let alive = true
    const beat = async () => {
      if (document.visibilityState === 'hidden') return
      try {
        const result = await api.post(`/${moduleKey}/${recordId}/heartbeat`, {})
        if (alive) setEditors(result.editors || [])
      } catch {
        /* presence is advisory */
      }
    }
    beat()
    const timer = setInterval(beat, 20000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [moduleKey, recordId, enabled])

  useEffect(() => {
    if (!enabled || !recordId) return undefined
    let alive = true
    const check = async () => {
      if (document.visibilityState === 'hidden') return
      try {
        const result = await api.get(`/${moduleKey}/${recordId}`)
        if (!alive) return
        const current = sourceRef.current
        if (current && result.record.version !== current.version) remoteRef.current?.(result.record)
      } catch {
        /* polling is best effort */
      }
    }
    const timer = setInterval(check, 12000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [moduleKey, recordId, enabled])

  return editors
}
