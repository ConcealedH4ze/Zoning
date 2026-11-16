import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'

const numericText = (value) => /^-?\d+(\.\d+)?$/.test(value.replace(/[,\s]/g, ''))

// Receipt rows are compared as one list, the same way the server does.
const paymentRows = (rows) =>
  (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      or_no: String(row?.or_no ?? '').trim(),
      or_date: String(row?.or_date ?? '').trim(),
      amount:
        row?.amount === null || row?.amount === undefined || row?.amount === '' ? null : Number(row.amount),
    }))
    .filter((row) => row.or_no || row.or_date || row.amount !== null)

export function comparable(value) {
  if (value === null || value === undefined || value === '') return null
  if (Array.isArray(value)) {
    if (value.some((row) => row && ('or_no' in row || 'amount' in row))) return paymentRows(value)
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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Debounced field-level autosave. A new record is created as a draft the first
 * time it has enough identity to be listed; afterwards only changed fields are
 * sent to the merge endpoint.
 *
 * `flush()` saves whatever is still waiting, so a "Done" button never closes
 * the form on top of an unsaved keystroke. It resolves to `{ ok, record }`.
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
  // A refused blank required field is not retried until the user changes it.
  const blocked = useRef({})
  const cancelledRef = useRef(false)
  const saveRef = useRef(null)
  const timerRef = useRef(null)
  const signature = JSON.stringify(payload)

  useEffect(() => {
    cancelledRef.current = false
    saveRef.current = null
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

    const save = async () => {
      if (inFlight.current) return { ok: true, inFlight: true }
      const current = latest.current
      if (!current.enabled) return { ok: true }
      inFlight.current = true
      setState({ status: 'saving', at: null, message: '' })
      try {
        if (!current.recordId) {
          const result = await api.post(`/${moduleKey}`, current.payload)
          if (cancelledRef.current) return { ok: true, record: result.record }
          onCreated?.(result.record)
          onSource?.(result.record)
          setState({ status: 'saved', at: new Date(), message: 'Draft started' })
          return { ok: true, created: true, record: result.record }
        }
        const changes = buildFieldChanges(current.source, current.payload)
        for (const [field, change] of Object.entries(changes)) {
          if (Object.hasOwn(blocked.current, field) && valuesEqual(blocked.current[field], change.to)) {
            delete changes[field]
          } else {
            delete blocked.current[field]
          }
        }
        if (!Object.keys(changes).length) {
          setState({ status: 'idle', at: null, message: '' })
          return { ok: true }
        }
        // Complete records autosave through the same field-level merge path.
        const result = await api.patch(`/${moduleKey}/${current.recordId}/merge`, {
          version: current.source?.version,
          changes,
        })
        if (!cancelledRef.current) {
          onSource?.(result.record)
          setState({ status: 'saved', at: new Date(), message: '' })
        }
        return { ok: true, record: result.record }
      } catch (error) {
        if (cancelledRef.current) return { ok: true }
        if (error.data?.code === 'field_conflicts' || error.data?.code === 'version_conflict') {
          setState({ status: 'conflict', at: null, message: error.message })
          onConflict?.(error.data)
          return { ok: false, conflict: true }
        }
        if (error.data?.code === 'duplicate_doc_no') {
          setState({ status: 'error', at: null, message: error.message || 'This number already exists' })
          onError?.(error)
          return { ok: false }
        }
        if (error.data?.code === 'required_field_empty') {
          const fields = error.data.missing_fields || Object.keys(error.data.fieldErrors || {})
          for (const field of fields) blocked.current[field] = current.payload?.[field] ?? null
          setState({ status: 'error', at: null, message: 'a needed field is empty' })
          onError?.(error)
          return { ok: false }
        }
        setState({ status: 'error', at: null, message: error.message || 'Autosave failed' })
        onError?.(error)
        return { ok: false }
      } finally {
        inFlight.current = false
      }
    }

    saveRef.current = save
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      save()
    }, 1800)

    return () => {
      cancelledRef.current = true
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = null
      saveRef.current = null
    }
    // The serialized payload is the meaningful dependency; source and record
    // identifiers change as a consequence of a save and must not reschedule it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled, recordId])

  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    // Let any save that is already talking to the server finish first.
    for (let attempt = 0; attempt < 30 && inFlight.current; attempt += 1) await wait(100)
    const save = saveRef.current
    if (!save) return { ok: true }
    let result = await save()
    if (result?.inFlight) {
      for (let attempt = 0; attempt < 30 && inFlight.current; attempt += 1) await wait(100)
      result = await save()
    }
    return result || { ok: true }
  }, [])

  return { state, flush }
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
