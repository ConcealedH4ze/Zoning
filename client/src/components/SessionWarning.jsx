import { useEffect, useRef, useState } from 'react'
import { Clock } from 'lucide-react'
import { useAuth } from '../lib/auth.jsx'
import { Button } from './ui.jsx'

/**
 * Shared office PCs sign people out after an idle period. A quiet exit with no
 * warning looks like a crash, so the last two minutes are counted down in
 * plain words with one button that extends the session.
 */
const WARN_MS = 2 * 60 * 1000

export function spokenDuration(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  const minuteText = `${minutes} minute${minutes === 1 ? '' : 's'}`
  if (!minutes) return `${seconds} second${seconds === 1 ? '' : 's'}`
  if (!seconds) return minuteText
  return `${minuteText} ${seconds} second${seconds === 1 ? '' : 's'}`
}

export default function SessionWarning() {
  const { user, sessionIdleMinutes, refresh, logout } = useAuth()
  const [remaining, setRemaining] = useState(null)
  const [staying, setStaying] = useState(false)
  const lastActivity = useRef(Date.now())
  const signingOut = useRef(false)
  const idleMs = Math.max(1, Number(sessionIdleMinutes) || 30) * 60_000

  useEffect(() => {
    if (!user) {
      setRemaining(null)
      signingOut.current = false
      return undefined
    }
    lastActivity.current = Date.now()
    signingOut.current = false
    let throttledAt = 0
    const touch = () => {
      const now = Date.now()
      if (now - throttledAt < 3000) return
      throttledAt = now
      lastActivity.current = now
    }
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart']
    for (const event of events) window.addEventListener(event, touch, { passive: true })

    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      const left = idleMs - (Date.now() - lastActivity.current)
      if (left <= 0) {
        setRemaining(0)
        if (!signingOut.current) {
          signingOut.current = true
          logout()
        }
        return
      }
      setRemaining(left <= WARN_MS ? left : null)
    }, 1000)

    return () => {
      for (const event of events) window.removeEventListener(event, touch)
      clearInterval(timer)
    }
  }, [user?.id, idleMs, logout])

  if (!user || remaining === null) return null

  const stay = async () => {
    setStaying(true)
    try {
      await refresh()
      lastActivity.current = Date.now()
      setRemaining(null)
    } catch {
      // A dead session is handled by the auth provider.
    } finally {
      setStaying(false)
    }
  }

  return (
    <div
      className="no-print fixed inset-x-3 bottom-3 z-[80] mx-auto flex max-w-xl flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-soft)] px-4 py-3 shadow-[var(--shadow-md)]"
      role="alertdialog"
      aria-live="assertive"
      aria-label="Session timeout warning"
    >
      <Clock size={18} className="shrink-0 text-[var(--warn)]" aria-hidden="true" />
      <p className="min-w-[200px] flex-1 text-[14px] font-medium leading-snug text-[var(--warn)]">
        You’ll be signed out in {spokenDuration(remaining)} because nothing has been typed.
      </p>
      <div className="flex items-center gap-1.5">
        <Button size="sm" variant="primary" onClick={stay} loading={staying}>
          Stay signed in
        </Button>
        <Button size="sm" variant="ghost" onClick={logout}>
          Sign out
        </Button>
      </div>
    </div>
  )
}
