import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Check, Pencil } from 'lucide-react'
import { api } from '../lib/api.js'
import { Alert, Button, Input, Spinner } from './ui.jsx'
import { Modal } from './Modal.jsx'
import { cx } from '../lib/format.js'

const cleanNumber = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[a-z]/g, (letter) => letter.toUpperCase())
const cleanName = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const validNumber = (value) => /^[A-Za-z0-9](?:[A-Za-z0-9 ._/-]*[A-Za-z0-9])?$/.test(cleanNumber(value))
const lower = (value) => cleanName(value).toLowerCase()
const labelFor = (barangay) => `Brgy. ${barangay.number} \u2013 ${barangay.name}`

const sortBarangays = (list) =>
  [...list].sort((left, right) => {
    return String(left.number).localeCompare(String(right.number), undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  })

/** Compare names ignoring "Brgy.", punctuation, case and spacing. */
const normalizeName = (value) =>
  lower(value)
    .replace(/\bbrgy\.?\b/g, '')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, index) => [index])
  for (let column = 1; column <= b.length; column += 1) rows[0][column] = column
  for (let row = 1; row <= a.length; row += 1) {
    for (let column = 1; column <= b.length; column += 1) {
      rows[row][column] = Math.min(
        rows[row - 1][column] + 1,
        rows[row][column - 1] + 1,
        rows[row - 1][column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1),
      )
    }
  }
  return rows[a.length][b.length]
}

/** A close existing name, so a typo does not become a second barangay. */
function findSimilar(name, list) {
  const target = normalizeName(name)
  if (target.length < 3) return null
  let best = null
  for (const item of list) {
    const candidate = normalizeName(item.name)
    if (!candidate) continue
    const distance = editDistance(target, candidate)
    const close = distance <= 2 || candidate.startsWith(target) || target.startsWith(candidate)
    if (!close) continue
    if (!best || distance < best.distance) best = { barangay: item, distance }
  }
  return best?.barangay || null
}

function ManageBarangaysModal({ open, onClose, barangays, currentId, onSaved }) {
  const [editingId, setEditingId] = useState(null)
  const [draft, setDraft] = useState({ number: '', name: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!open) return
    setEditingId(null)
    setDraft({ number: '', name: '' })
    setBusy(false)
    setError('')
    setNotice('')
  }, [open])

  const start = (barangay) => {
    setEditingId(barangay.id)
    setDraft({ number: barangay.number, name: barangay.name })
    setError('')
    setNotice('')
  }

  const save = async () => {
    if (!editingId) return
    setBusy(true)
    setError('')
    try {
      const result = await api.put(`/barangays/${editingId}`, draft)
      const updated = result.barangay
      onSaved?.(updated)
      setNotice(`Brgy. ${updated.number} \u2013 ${updated.name} saved.`)
      setEditingId(null)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      width="max-w-xl"
      title="Manage barangays"
      description="Fix a typo or rename a barangay. Saved records keep their link and show the updated name."
      footer={
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Close
        </Button>
      }
    >
      <div className="space-y-3">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {notice ? <Alert tone="success">{notice}</Alert> : null}
        {barangays.length === 0 ? (
          <p className="text-[13.5px] text-[var(--ink-3)]">
            No barangays yet. Enter a number and name in the form; the new pair is added when you finish typing.
          </p>
        ) : (
          <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
            {barangays.map((barangay) => {
              const editing = editingId === barangay.id
              const current = String(currentId) === String(barangay.id)
              return (
                <div
                  key={barangay.id}
                  className={cx(
                    'rounded-lg border p-2.5',
                    current ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)]',
                  )}
                >
                  {editing ? (
                    <div className="space-y-2">
                      <div className="grid gap-2 sm:grid-cols-[90px_minmax(0,1fr)]">
                        <Input
                          className="input-sm"
                          value={draft.number}
                          onChange={(event) => setDraft((value) => ({ ...value, number: event.target.value }))}
                          aria-label={`Number for ${labelFor(barangay)}`}
                          placeholder="51-A"
                        />
                        <Input
                          className="input-sm"
                          value={draft.name}
                          onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))}
                          aria-label={`Name for ${labelFor(barangay)}`}
                        />
                      </div>
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="ghost" onClick={() => setEditingId(null)} disabled={busy}>
                          Cancel
                        </Button>
                        <Button size="sm" variant="secondary" onClick={save} loading={busy}>
                          <Check size={13} /> Save
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-medium text-[var(--ink)]">{labelFor(barangay)}</p>
                        {current ? <p className="mt-0.5 text-[11.5px] text-[var(--accent)]">Selected location</p> : null}
                      </div>
                      <button
                        type="button"
                        className="icon-btn shrink-0"
                        onClick={() => start(barangay)}
                        aria-label={`Rename ${labelFor(barangay)}`}
                        title="Rename"
                      >
                        <Pencil size={14} />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}

export const BarangayPicker = forwardRef(function BarangayPicker(
  { value, barangays = [], onSelect, onLookupsChange, error, onDirtyChange, idPrefix = 'barangay' },
  ref,
) {
  const selected = barangays.find((item) => String(item.id) === String(value))
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')
  const [suggest, setSuggest] = useState('')
  const [conflict, setConflict] = useState(null)
  const [localError, setLocalError] = useState('')
  const [busy, setBusy] = useState(false)
  const [justCreated, setJustCreated] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  // A brand-new pair waits for an explicit confirmation instead of being
  // created silently when focus leaves the field.
  const [pending, setPending] = useState(null)

  const fieldsRef = useRef(null)
  const valueRef = useRef(String(value || ''))
  const selectedRef = useRef(selected)
  const numberRef = useRef(number)
  const nameRef = useRef(name)
  const barangaysRef = useRef(barangays)
  const resolveRef = useRef(null)
  const resolvePromise = useRef(null)
  selectedRef.current = selected
  numberRef.current = number
  nameRef.current = name
  barangaysRef.current = barangays

  useEffect(() => {
    const nextId = String(value || '')
    const current = barangays.find((item) => String(item.id) === nextId)
    if (nextId !== valueRef.current) {
      valueRef.current = nextId
      setNumber(current?.number || '')
      setName(current?.name || '')
      setSuggest('')
      setConflict(null)
      setLocalError('')
      setJustCreated(false)
      setPending(null)
      onDirtyChange?.(false)
      return
    }
    // The record can load before the lookup list. Fill the inputs once both
    // are available without overwriting anything the user has typed.
    if (current && !numberRef.current && !nameRef.current) {
      setNumber(current.number)
      setName(current.name)
    }
  }, [value, barangays, onDirtyChange])

  const notifyDirty = (dirty) => onDirtyChange?.(dirty)

  const choose = (barangay) => {
    setNumber(barangay.number)
    setName(barangay.name)
    setSuggest('')
    setConflict(null)
    setLocalError('')
    setJustCreated(false)
    setPending(null)
    onSelect?.(String(barangay.id))
    notifyDirty(false)
  }

  const clearSelection = () => {
    setNumber('')
    setName('')
    setSuggest('')
    setConflict(null)
    setLocalError('')
    setJustCreated(false)
    setPending(null)
    onSelect?.('')
    notifyDirty(false)
  }

  const findMatches = (nextNumber, nextName) => {
    const list = barangaysRef.current
    const byNumber = nextNumber
      ? list.find((item) => cleanNumber(item.number) === cleanNumber(nextNumber))
      : null
    const byName = nextName ? list.find((item) => lower(item.name) === lower(nextName)) : null
    return { byNumber, byName }
  }

  const createOrUse = async (nextNumber, nextName) => {
    const { byNumber, byName } = findMatches(nextNumber, nextName)
    if (byNumber) {
      if (lower(byNumber.name) === lower(nextName)) {
        choose(byNumber)
        return { ok: true, id: String(byNumber.id) }
      }
      setConflict({ existing: byNumber, match: 'number' })
      setLocalError('')
      notifyDirty(true)
      return { ok: false, message: `Brgy. ${byNumber.number} is already ${byNumber.name}.` }
    }
    if (byName) {
      setConflict({ existing: byName, match: 'name' })
      setLocalError('')
      notifyDirty(true)
      return { ok: false, message: `Brgy. ${byName.name} is already number ${byName.number}.` }
    }

    setBusy(true)
    try {
      const result = await api.post('/barangays', { number: nextNumber, name: nextName })
      const item = result.barangay
      onLookupsChange?.(sortBarangays([...barangaysRef.current.filter((entry) => entry.id !== item.id), item]))
      choose(item)
      setJustCreated(Boolean(result.created))
      return { ok: true, id: String(item.id) }
    } catch (requestError) {
      if (requestError.data?.code === 'barangay_conflict') {
        setConflict({ existing: requestError.data.existing, match: requestError.data.match })
        setLocalError('')
      } else {
        setLocalError(requestError.message || 'The barangay could not be added.')
      }
      notifyDirty(true)
      return { ok: false, message: requestError.message }
    } finally {
      setBusy(false)
    }
  }

  const resolveLocation = async (options = {}) => {
    if (resolvePromise.current) return resolvePromise.current
    const quiet = options.quiet !== false
    const nextNumber = cleanNumber(numberRef.current)
    const nextName = cleanName(nameRef.current)

    if (!nextNumber && !nextName) {
      if (selectedRef.current) {
        onSelect?.('')
        notifyDirty(false)
        return { ok: true, id: '' }
      }
      // Keep an existing location if the lookup list has not loaded yet.
      return { ok: true, id: valueRef.current || '' }
    }
    if (!nextNumber || !nextName) {
      if (!quiet) {
        setLocalError('Enter both the barangay number and name.')
        notifyDirty(true)
      }
      return { ok: false, message: 'Enter both the barangay number and name.' }
    }
    if (!validNumber(nextNumber)) {
      setLocalError('Enter a barangay number or code, such as 51, 51-A or 51B.')
      notifyDirty(true)
      return { ok: false, message: 'Enter a barangay number or code, such as 51, 51-A or 51B.' }
    }
    if (nextName.length < 2 || nextName.length > 80) {
      setLocalError('Enter a barangay name of 2–80 characters.')
      notifyDirty(true)
      return { ok: false, message: 'Enter a barangay name of 2–80 characters.' }
    }

    const { byNumber, byName } = findMatches(nextNumber, nextName)
    if (byNumber && lower(byNumber.name) === lower(nextName)) {
      choose(byNumber)
      return { ok: true, id: String(byNumber.id) }
    }
    if (byNumber || byName) {
      return createOrUse(nextNumber, nextName)
    }

    // Ask before adding. The suggestion catches a misspelled existing name.
    const suggestion = findSimilar(
      nextName,
      barangaysRef.current.filter((item) => cleanNumber(item.number) !== cleanNumber(nextNumber)),
    )
    setPending({ number: nextNumber, name: nextName, suggestion })
    setSuggest('')
    setConflict(null)
    setLocalError('')
    setJustCreated(false)
    notifyDirty(true)
    return { ok: false, message: 'Confirm the new barangay before saving.' }
  }

  const confirmPending = async () => {
    const next = pending
    if (!next) return { ok: false }
    setPending(null)
    return createOrUse(next.number, next.name)
  }

  const cancelPending = () => {
    setPending(null)
    notifyDirty(true)
    const field = document.getElementById(`${idPrefix}_name`)
    field?.focus()
  }

  const useSuggestion = (barangay) => {
    setPending(null)
    choose(barangay)
  }

  resolveRef.current = resolveLocation
  useImperativeHandle(ref, () => ({ resolve: (options) => resolveRef.current(options) }), [])

  const numberOptions = useMemo(() => {
    const query = cleanNumber(number)
    const list = query
      ? barangays.filter(
          (item) =>
            String(item.number).startsWith(query) || lower(item.name).includes(lower(query)),
        )
      : barangays
    return list.slice(0, 8)
  }, [barangays, number])

  const nameOptions = useMemo(() => {
    const query = lower(name)
    const list = query ? barangays.filter((item) => lower(item.name).includes(query)) : barangays
    return list.slice(0, 8)
  }, [barangays, name])

  const { byNumber, byName } = findMatches(number, name)
  const newPair =
    validNumber(number) &&
    cleanName(name).length >= 2 &&
    !byNumber &&
    !byName &&
    !conflict &&
    !busy
  const message = localError || error

  const changeNumber = (next) => {
    setNumber(next)
    setSuggest('number')
    setConflict(null)
    setPending(null)
    setLocalError('')
    setJustCreated(false)
    const match = barangaysRef.current.find((item) => cleanNumber(item.number) === cleanNumber(next))
    if (match) {
      choose(match)
      return
    }
    notifyDirty(true)
  }

  const changeName = (next) => {
    setName(next)
    setSuggest('name')
    setConflict(null)
    setPending(null)
    setLocalError('')
    setJustCreated(false)
    const match = barangaysRef.current.find((item) => lower(item.name) === lower(next))
    if (match && (!cleanNumber(number) || cleanNumber(match.number) === cleanNumber(number))) {
      choose(match)
      return
    }
    notifyDirty(true)
  }

  // Resolve only when focus leaves the number/name pair. Moving between the
  // two inputs must not create a barangay from a half-edited location.
  const onFieldsBlur = (event) => {
    if (fieldsRef.current?.contains(event.relatedTarget)) return
    window.setTimeout(() => {
      setSuggest('')
      resolveLocation({ quiet: true })
    }, 160)
  }

  const useConflict = () => {
    if (conflict?.existing) choose(conflict.existing)
    setConflict(null)
  }

  return (
    <div>
      <div ref={fieldsRef} onBlur={onFieldsBlur} className="grid gap-3 sm:grid-cols-[100px_minmax(0,1fr)]">
        <div className="relative">
          <label className="label" htmlFor={`${idPrefix}_number`}>
            Brgy. No.
          </label>
          <Input
            id={`${idPrefix}_number`}
            autoComplete="off"
            value={number}
            invalid={Boolean(message)}
            onChange={(event) => changeNumber(event.target.value)}
            onFocus={() => setSuggest('number')}
            placeholder="51-A"
          />
          {suggest === 'number' && numberOptions.length ? (
            <div className="absolute z-20 mt-1 max-h-52 w-full min-w-[220px] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-1 shadow-[var(--shadow-md)]">
              {numberOptions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(item)}
                  className="block w-full rounded-md px-2 py-1.5 text-left text-[13px] text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
                >
                  {labelFor(item)}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="relative">
          <label className="label" htmlFor={`${idPrefix}_name`}>
            Brgy. Name
          </label>
          <Input
            id={`${idPrefix}_name`}
            autoComplete="off"
            value={name}
            invalid={Boolean(message)}
            onChange={(event) => changeName(event.target.value)}
            onFocus={() => setSuggest('name')}
            placeholder="San Jose"
          />
          {suggest === 'name' && nameOptions.length ? (
            <div className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-1 shadow-[var(--shadow-md)]">
              {nameOptions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(item)}
                  className="block w-full rounded-md px-2 py-1.5 text-left text-[13px] text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
                >
                  {labelFor(item)}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          {pending ? (
            <Alert
              tone="warn"
              className="py-2"
              title={`Add “Brgy. ${pending.number} – ${pending.name}” as a new barangay?`}
              action={
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="primary" onClick={confirmPending} loading={busy}>
                    Yes, add it
                  </Button>
                  <Button size="sm" variant="secondary" onClick={cancelPending} disabled={busy}>
                    No, let me fix it
                  </Button>
                </div>
              }
            >
              {pending.suggestion ? (
                <span>
                  Did you mean{' '}
                  <button
                    type="button"
                    className="font-semibold underline underline-offset-2"
                    onClick={() => useSuggestion(pending.suggestion)}
                  >
                    {labelFor(pending.suggestion)}
                  </button>
                  ?
                </span>
              ) : (
                <span>It will be saved for everyone to use. A typo here becomes permanent.</span>
              )}
            </Alert>
          ) : conflict ? (
            <Alert
              tone="warn"
              className="py-2"
              action={
                <Button size="sm" variant="secondary" onClick={useConflict}>
                  Use that
                </Button>
              }
            >
              Brgy. {conflict.existing.number} is already <strong>{conflict.existing.name}</strong>. Use that?
            </Alert>
          ) : message ? (
            <p className="field-error">{message}</p>
          ) : newPair ? (
            <p className="hint text-[var(--warn)]">New barangay — you will be asked to confirm it.</p>
          ) : justCreated ? (
            <p className="hint text-[var(--ok)]">New barangay added to the list.</p>
          ) : selected ? (
            <p className="hint">
              Saved as “{labelFor(selected)}”
            </p>
          ) : (
            <p className="hint">Type a number and name, then confirm it before it is added.</p>
          )}
        </div>
        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline"
          onClick={() => setManageOpen(true)}
        >
          <Pencil size={11} /> Manage barangays
        </button>
      </div>

      {busy ? (
        <p className="mt-1 inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-3)]">
          <Spinner size={11} /> Adding barangay…
        </p>
      ) : null}

      <ManageBarangaysModal
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        barangays={barangays}
        currentId={value}
        onSaved={(updated) => {
          const next = sortBarangays(
            barangaysRef.current.map((item) => (String(item.id) === String(updated.id) ? updated : item)),
          )
          onLookupsChange?.(next)
          if (String(value) === String(updated.id)) {
            setNumber(updated.number)
            setName(updated.name)
            setConflict(null)
            setLocalError('')
            notifyDirty(false)
          }
        }}
      />
    </div>
  )
})
