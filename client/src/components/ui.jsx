import { createContext, forwardRef, useContext, useEffect, useId, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  Lock,
} from 'lucide-react'
import { cx } from '../lib/format.js'

export function Spinner({ size = 15, className = '' }) {
  return <Loader2 size={size} className={cx('animate-spin', className)} strokeWidth={2} aria-hidden="true" />
}

export function Button({ variant = 'secondary', size, className = '', loading = false, children, disabled, ...props }) {
  return (
    <button
      type="button"
      className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', size === 'icon' && 'btn-icon', className)}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  )
}

export const Input = forwardRef(function Input({ className = '', invalid, ...props }, ref) {
  return <input ref={ref} className={cx('input', className)} aria-invalid={invalid ? 'true' : undefined} {...props} />
})

export const Textarea = forwardRef(function Textarea({ className = '', invalid, ...props }, ref) {
  return (
    <textarea ref={ref} className={cx('input', className)} aria-invalid={invalid ? 'true' : undefined} {...props} />
  )
})

export const Select = forwardRef(function Select({ className = '', invalid, ...props }, ref) {
  return <select ref={ref} className={cx('input', className)} aria-invalid={invalid ? 'true' : undefined} {...props} />
})

export function HelpTip({ text, label = 'About this field' }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const wrapperRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => {
      if (!wrapperRef.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span ref={wrapperRef} className="relative inline-flex shrink-0">
      <button
        type="button"
        className="help-tip"
        aria-label={`${label}: ${text}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        ?
      </button>
      {open ? (
        <span role="tooltip" id={id} className="help-pop">
          {text}
        </span>
      ) : null}
    </span>
  )
}

// A draft marks the fields it still needs; the form supplies that list once.
const DraftAttentionContext = createContext(null)

const ATTENTION_ALIASES = { barangay_number: 'barangay_id' }

export function DraftAttentionProvider({ fields = [], children }) {
  return <DraftAttentionContext.Provider value={new Set(fields || [])}>{children}</DraftAttentionContext.Provider>
}

export function Field({ label, htmlFor, required, hint, help, error, children, className = '' }) {
  const attentionFields = useContext(DraftAttentionContext)
  const attention = Boolean(htmlFor && attentionFields?.has(ATTENTION_ALIASES[htmlFor] || htmlFor))
  return (
    <div className={className}>
      {label ? (
        <div className="mb-1.5 flex items-center gap-1.5">
          <label className="label mb-0" htmlFor={htmlFor}>
            {label}
            {required ? <span className="req">*</span> : null}
          </label>
          {attention ? (
            <span
              className="field-attention"
              title="Needs attention before this draft is complete"
              aria-label="Needs attention"
            >
              !
            </span>
          ) : null}
          {help ? <HelpTip text={help} label={label} /> : null}
        </div>
      ) : null}
      {children}
      {error ? (
        <p className="field-error" id={htmlFor ? `${htmlFor}-error` : undefined}>
          {error}
        </p>
      ) : hint ? (
        <p className="hint">{hint}</p>
      ) : null}
    </div>
  )
}

export function Badge({ tone = 'neutral', children, className = '' }) {
  return <span className={cx('badge', `badge-${tone}`, className)}>{children}</span>
}

export function StatusBadge({ status, label }) {
  if (status === 'Granted' || status === 'Compliant') return <Badge tone="granted">{label || status}</Badge>
  if (status === 'Denied' || status === 'Non-compliant') return <Badge tone="denied">{label || status}</Badge>
  if (status === 'Pending') return <Badge tone="warn">Pending</Badge>
  if (status === 'Disabled') return <Badge tone="neutral">Disabled</Badge>
  if (status === 'Active') return <Badge tone="granted">Active</Badge>
  if (status === 'Issued') return <Badge tone="granted">Issued</Badge>
  if (status === 'Draft' || status === 'draft') {
    return <Badge tone={label?.toLowerCase().includes('submit') ? 'accent' : 'warn'}>{label || 'Draft'}</Badge>
  }
  if (status === 'Complete' || status === 'complete') return <Badge tone="granted">{label || 'Complete'}</Badge>
  return <Badge tone="neutral">{label || status || '—'}</Badge>
}

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <div className="page-in relative z-20 mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-3)]">{eyebrow}</p>
        ) : null}
        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)] md:text-[26px]">
          {title}
        </h1>
        {description ? <p className="mt-1.5 max-w-[62ch] text-[14px] text-[var(--ink-2)]">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export function SectionCard({ title, description, actions, children, className = '', bodyClassName = '' }) {
  return (
    <section className={cx('card overflow-hidden', className)}>
      {title ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3 md:px-5">
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.005em] text-[var(--ink)]">{title}</h2>
            {description ? <p className="mt-0.5 text-[13px] text-[var(--ink-3)]">{description}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cx('p-4 md:p-5', bodyClassName)}>{children}</div>
    </section>
  )
}

export function Alert({ tone = 'warn', title, children, action, className = '' }) {
  const Icon = tone === 'danger' ? AlertTriangle : tone === 'success' ? CheckCircle2 : tone === 'info' ? Info : AlertTriangle
  const styles =
    tone === 'danger'
      ? 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]'
      : tone === 'success'
        ? 'border-[var(--ok-border)] bg-[var(--ok-soft)] text-[var(--ok)]'
        : tone === 'info'
          ? 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--ink-2)]'
          : 'border-[var(--warn-border)] bg-[var(--warn-soft)] text-[var(--warn)]'
  return (
    <div className={cx('flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-[13.5px]', styles, className)}>
      <Icon size={15} strokeWidth={2} className="mt-[1px] shrink-0" />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cx(title && 'mt-0.5', 'leading-relaxed')}>{children}</div> : null}
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  )
}

export function EmptyState({ icon: Icon, title, description, action, className = '' }) {
  return (
    <div className={cx('flex flex-col items-center justify-center px-6 py-16 text-center', className)}>
      {Icon ? (
        <div className="mb-4 grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[var(--ink-3)]">
          <Icon size={20} strokeWidth={1.6} />
        </div>
      ) : null}
      <h3 className="text-[15px] font-semibold text-[var(--ink)]">{title}</h3>
      {description ? <p className="mt-1 max-w-[42ch] text-[13.5px] leading-relaxed text-[var(--ink-3)]">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

export function DetailRow({ label, children, wide = false }) {
  return (
    <div className={cx('detail-row', wide && 'grid-cols-1 gap-1')}>
      <dt>{label}</dt>
      <dd>{children === null || children === undefined || children === '' ? '—' : children}</dd>
    </div>
  )
}

export function DetailGrid({ children }) {
  return <dl className="divide-y-0">{children}</dl>
}

export function ZaReadOnly({ value, label = 'Zoning Administrator only' }) {
  return (
    <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)] px-3.5 py-3">
      <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
        <Lock size={11} strokeWidth={2.2} />
        {label}
      </div>
      <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--ink)]">
        {value ? value : <span className="italic text-[var(--ink-3)]">Pending ZA review</span>}
      </p>
    </div>
  )
}

export function Pagination({ page, pages, total, pageSize, onPage, onPageSize, left }) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <div className="flex flex-col gap-3 border-t border-[var(--border)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink-3)]">
        {left || (
          <span>
            {from}–{to} of {total}
          </span>
        )}
        <span className="text-[var(--border-strong)]">·</span>
        <label className="flex items-center gap-1.5">
          <span className="sr-only">Rows per page</span>
          <select
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 text-[13px] text-[var(--ink-2)]"
            value={pageSize}
            onChange={(event) => onPageSize(Number(event.target.value))}
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size} / page
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="icon-btn disabled:opacity-40"
          onClick={() => onPage(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft size={16} />
        </button>
        <span className="min-w-[92px] text-center text-[13px] text-[var(--ink-2)]">
          Page {page} of {pages}
        </span>
        <button
          type="button"
          className="icon-btn disabled:opacity-40"
          onClick={() => onPage(page + 1)}
          disabled={page >= pages}
          aria-label="Next page"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  )
}

export function SkeletonBlock({ className = '' }) {
  return <div className={cx('skeleton', className)} />
}

export function CardSkeleton({ rows = 5 }) {
  return (
    <div className="space-y-3 p-4">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="skeleton h-9 w-full" style={{ opacity: 1 - index * 0.12 }} />
      ))}
    </div>
  )
}
