import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { useAuth } from '../lib/auth.jsx'
import { armZaBypass, readZaBypass } from '../lib/zaLock.js'
import { cx } from '../lib/format.js'

const hasSavedValue = (value) => {
  if (value === null || value === undefined) return false
  return String(value).trim() !== ''
}

/**
 * Lock non-ZA fields that already had a saved value when the form opened.
 * Anything typed during this visit, empty fields and ZA-only fields stay open.
 */
export function useZaFieldLock({ enabled, source, fields, recordId }) {
  const { user } = useAuth()
  const [bypassAll, setBypassAll] = useState(() => readZaBypass(user?.id))
  const [unlocked, setUnlocked] = useState(() => new Set())
  const [locked, setLocked] = useState(() => new Set())
  const [enteredBy, setEnteredBy] = useState('')
  const snapshot = useRef({ id: null })

  useEffect(() => {
    if (!enabled || !source || !recordId) return
    if (snapshot.current.id === recordId) return
    snapshot.current.id = recordId
    const next = new Set()
    for (const field of fields) {
      if (hasSavedValue(source[field])) next.add(field)
    }
    setLocked(next)
    setEnteredBy(source.updated_by_name || source.created_by_name || 'another user')
    // The saved values are read once, when the record opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, source, recordId])

  // A second tab can clear the session choice; re-check when the record changes.
  useEffect(() => {
    if (enabled) setBypassAll(readZaBypass(user?.id))
  }, [enabled, recordId, user?.id])

  const isLocked = useCallback(
    (field, saved) => {
      if (!enabled || bypassAll || unlocked.has(field)) return false
      return saved === undefined ? locked.has(field) : Boolean(saved)
    },
    [enabled, bypassAll, unlocked, locked],
  )

  const unlock = useCallback(
    (field, remember) => {
      setUnlocked((current) => new Set(current).add(field))
      if (remember) {
        armZaBypass(user?.id)
        setBypassAll(true)
      }
    },
    [user?.id],
  )

  return { isLocked, unlock, enteredBy, enabled }
}

const LockContext = createContext(null)

export function ZaFieldLockProvider({ value, children }) {
  return <LockContext.Provider value={value}>{children}</LockContext.Provider>
}

/**
 * Wraps one form control. Locked controls stay visible but inert; activating
 * the overlay (click, Enter or Space) opens a small popover anchored to the
 * field instead of a full-screen dialog.
 */
export function ZaFieldLock({ field, label, saved, children, className = '' }) {
  const lock = useContext(LockContext)
  const [open, setOpen] = useState(false)
  const [remember, setRemember] = useState(false)
  const controlRef = useRef(null)
  const hitRef = useRef(null)
  const panelRef = useRef(null)
  const locked = lock ? lock.isLocked(field, saved) : false

  useEffect(() => {
    const element = controlRef.current
    if (!element) return
    if (locked) element.setAttribute('inert', '')
    else element.removeAttribute('inert')
  }, [locked])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        hitRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const timer = setTimeout(() => panelRef.current?.querySelector('[data-primary]')?.focus(), 20)
    return () => {
      document.removeEventListener('keydown', onKey)
      clearTimeout(timer)
    }
  }, [open])

  if (!lock || !locked) return <div className={className}>{children}</div>

  const close = () => {
    setOpen(false)
    hitRef.current?.focus()
  }

  const unlockAndFocus = () => {
    lock.unlock(field, remember)
    setOpen(false)
    // The control exists behind the overlay; move focus into it once React has
    // removed the inert state.
    setTimeout(() => {
      controlRef.current?.querySelector('input, select, textarea, button, [tabindex]')?.focus()
    }, 30)
  }

  return (
    <div className={cx('relative', className)}>
      <div ref={controlRef} aria-readonly="true" className="za-locked">
        {children}
      </div>
      <button
        ref={hitRef}
        type="button"
        className="za-lock-hit"
        aria-readonly="true"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: view-only. Activate to edit.`}
        title={`${label} is protected`}
        onClick={() => setOpen(true)}
      >
        <Pencil size={12} aria-hidden="true" />
      </button>
      {open ? (
        <div ref={panelRef} role="dialog" aria-label={`Edit ${label}?`} className="za-lock-pop">
          <p className="text-[13px] leading-relaxed text-[var(--ink)]">
            <span className="font-semibold">Edit this field?</span> It was entered by {lock.enteredBy || 'another user'}.
          </p>
          <label className="mt-2.5 flex items-start gap-2 text-[12.5px] leading-relaxed text-[var(--ink-2)]">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            Don’t remind me this session
          </label>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className="btn btn-secondary btn-sm" onClick={close}>
              Cancel
            </button>
            <button type="button" data-primary className="btn btn-primary btn-sm" onClick={unlockAndFocus}>
              Edit
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
