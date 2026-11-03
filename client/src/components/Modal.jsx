import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, X } from 'lucide-react'
import { Button } from './ui.jsx'
import { cx } from '../lib/format.js'

export function Modal({ open, onClose, title, description, children, footer, width = 'max-w-lg' }) {
  const panelRef = useRef(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return undefined
    const previous = document.activeElement
    const onKey = (event) => {
      if (event.key === 'Escape') closeRef.current?.()
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // Keep focus on a field that already claimed it (for example an autoFocus input).
    const timer = setTimeout(() => {
      const panel = panelRef.current
      if (panel && !panel.contains(document.activeElement)) panel.focus()
    }, 20)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      clearTimeout(timer)
      if (previous && previous.focus) previous.focus()
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-[rgba(20,19,16,0.42)] p-4 sm:p-6"
      onMouseDown={(event) => {
        // Dismiss whenever the press starts outside the panel, not only in the
        // padding around it: the panel and its contents are the only safe area.
        if (!panelRef.current?.contains(event.target)) closeRef.current?.()
      }}
    >
      <div className="flex min-h-full items-start justify-center sm:items-center">
        <div
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={typeof title === 'string' ? title : undefined}
          className={cx('dialog-panel card my-4 w-full shadow-[var(--shadow-md)] outline-none', width)}
        >
          <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{title}</h2>
              {description ? <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ink-3)]">{description}</p> : null}
            </div>
            <button type="button" className="icon-btn -mr-2 -mt-1 shrink-0" onClick={onClose} aria-label="Close dialog">
              <X size={16} />
            </button>
          </div>
          <div className="px-5 py-4">{children}</div>
          {footer ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3.5">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Delete',
  onConfirm,
  onClose,
  busy = false,
  tone = 'danger',
  children,
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      width="max-w-md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <div
          className={
            tone === 'danger'
              ? 'grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]'
              : 'grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--warn-soft)] text-[var(--warn)]'
          }
        >
          <AlertTriangle size={17} />
        </div>
        <div className="text-[14px] leading-relaxed text-[var(--ink-2)]">
          {children || 'The record is removed from the list but kept in the audit trail. This cannot be undone from the app.'}
        </div>
      </div>
    </Modal>
  )
}
