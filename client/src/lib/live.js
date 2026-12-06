import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { useLiveRefresh } from './realtime.js'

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

// Plain strings are legal list values (the ZC tax declaration classifications),
// so every shape test below must confirm the row is an object before using `in`.
const isRowObject = (row) => row !== null && typeof row === 'object'

export function comparable(value) {
  if (value === null || value === undefined || value === '') return null
  if (Array.isArray(value)) {
    if (value.some((row) => isRowObject(row) && ('or_no' in row || 'amount' in row))) return paymentRows(value)
    if (value.some((row) => isRowObject(row) && 'td_no' in row)) {
      return value
        .map((row) => ({
          td_no: String(row?.td_no ?? '').trim(),
          classification: String(row?.classification ?? '').trim() || null,
          area: row?.area === null || row?.area === undefined || row?.area === '' ? null : Number(row.area),
        }))
        .filter((row) => row.td_no || row.classification || row.area !== null)
    }
    if (value.some((row) => isRowObject(row) && 'floor_level' in row)) {
      return value
        .map((row) => ({
          floor_level: String(row?.floor_level ?? '').trim(),
          area: row?.area === null || row?.area === undefined || row?.area === '' ? null : Number(row.area),
        }))
        .filter((row) => row.floor_level !== '' || row.area !== null)
    }
    // Free-text lists (ZC tax declaration classifications) are ordered rows.
    // The API sends strings; the form keeps { key, name, saved } rows.
    if (value.every((row) => typeof row === 'string')) {
      return value.map((row) => row.trim()).filter(Boolean)
    }
    if (value.every((row) => row && typeof row === 'object' && 'name' in row && !('classification_id' in row))) {
      return value.map((row) => String(row.name ?? '').trim()).filter(Boolean)
    }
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
  const callbacks = useRef({ onSource, onCreated, onConflict, onError, identityFields })
  callbacks.current = { onSource, onCreated, onConflict, onError, identityFields }
  const inFlight = useRef(false)
  const needsResave = useRef(false)
  // A refused blank required field is not retried until the user changes it.
  const blocked = useRef({})
  const unmounted = useRef(false)
  const timerRef = useRef(null)
  const signature = JSON.stringify(payload)

  useEffect(() => {
    unmounted.current = false
    return () => {
      unmounted.current = true
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (state.status !== 'pending' && state.status !== 'saving') return undefined
    const onBeforeUnload = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [state.status])

  const runSave = useCallback(async () => {
    if (inFlight.current) {
      needsResave.current = true
      return { ok: true, inFlight: true }
    }
    const current = latest.current
    if (!current.enabled) return { ok: true }
    const { onSource: handleSource, onCreated: handleCreated, onConflict: handleConflict, onError: handleError } =
      callbacks.current

    if (!current.recordId) {
      const identity = (callbacks.current.identityFields || ['doc_no', 'owner_name']).some((field) =>
        String(current.payload?.[field] ?? '').trim(),
      )
      if (!identity) return { ok: true }
    }

    inFlight.current = true
    needsResave.current = false
    setState({ status: 'saving', at: null, message: '' })
    try {
      if (!current.recordId) {
        const result = await api.post(`/${moduleKey}`, current.payload)
        if (unmounted.current) return { ok: true, record: result.record }
        latest.current.recordId = result.record.id
        latest.current.source = result.record
        handleCreated?.(result.record)
        handleSource?.(result.record)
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
        setState((prev) => (prev.status === 'saved' ? prev : { status: 'idle', at: null, message: '' }))
        return { ok: true }
      }
      // Complete records autosave through the same field-level merge path.
      const result = await api.patch(`/${moduleKey}/${current.recordId}/merge`, {
        version: current.source?.version,
        changes,
      })
      if (!unmounted.current) {
        latest.current.source = result.record
        handleSource?.(result.record)
        setState({ status: 'saved', at: new Date(), message: '' })
      }
      return { ok: true, record: result.record }
    } catch (error) {
      if (unmounted.current) return { ok: true }
      if (error.data?.code === 'field_conflicts' || error.data?.code === 'version_conflict') {
        setState({ status: 'conflict', at: null, message: error.message })
        handleConflict?.(error.data)
        return { ok: false, conflict: true }
      }
      if (error.data?.code === 'duplicate_doc_no') {
        setState({ status: 'error', at: null, message: error.message || 'This number already exists' })
        handleError?.(error)
        return { ok: false }
      }
      if (error.data?.code === 'required_field_empty') {
        const fields = error.data.missing_fields || Object.keys(error.data.fieldErrors || {})
        for (const field of fields) blocked.current[field] = current.payload?.[field] ?? null
        setState({ status: 'error', at: null, message: 'a needed field is empty' })
        handleError?.(error)
        return { ok: false }
      }
      setState({ status: 'error', at: null, message: error.message || 'Autosave failed' })
      handleError?.(error)
      return { ok: false }
    } finally {
      inFlight.current = false
      if (needsResave.current && !unmounted.current && latest.current.enabled) {
        needsResave.current = false
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          runSave()
        }, 300)
      }
    }
  }, [moduleKey])

  useEffect(() => {
    if (!enabled) return undefined
    if (!recordId) {
      const identity = (callbacks.current.identityFields || ['doc_no', 'owner_name']).some((field) =>
        String(payload?.[field] ?? '').trim(),
      )
      if (!identity) return undefined
    } else if (!Object.keys(buildFieldChanges(source, payload)).length) {
      setState((current) => (current.status === 'saved' ? current : { status: 'idle', at: null, message: '' }))
      return undefined
    }

    setState((current) => ({ ...current, status: 'pending', message: '' }))

    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      runSave()
    }, 1800)

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = null
    }
    // The serialized payload is the meaningful dependency; source and record
    // identifiers change as a consequence of a save and must not reschedule it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled, recordId, runSave])

  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    // Let any save that is already talking to the server finish first.
    for (let attempt = 0; attempt < 30 && inFlight.current; attempt += 1) await wait(100)
    let result = await runSave()
    if (result?.inFlight) {
      for (let attempt = 0; attempt < 30 && inFlight.current; attempt += 1) await wait(100)
      result = await runSave()
    }
    return result || { ok: true }
  }, [runSave])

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

  const checkRemote = useCallback(async () => {
    if (!enabled || !recordId || document.visibilityState === 'hidden') return
    try {
      const result = await api.get(`/${moduleKey}/${recordId}`)
      const current = sourceRef.current
      if (current && result.record.version !== current.version) remoteRef.current?.(result.record)
    } catch {
      /* live sync is best effort */
    }
  }, [moduleKey, recordId, enabled])

  useLiveRefresh(['records'], checkRemote, {
    debounceMs: 250,
    module: moduleKey,
    recordId,
    enabled: Boolean(enabled && recordId),
  })

  useEffect(() => {
    if (!enabled || !recordId) return undefined
    const timer = setInterval(checkRemote, 30000)
    return () => clearInterval(timer)
  }, [checkRemote, enabled, recordId])

  return editors
}
