import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { Alert, Field, Input } from './ui.jsx'
import { cx } from '../lib/format.js'

export function MoneyInput({ id, value, onChange, invalid, placeholder = '0.00', ...props }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] text-[var(--ink-3)]">
        ₱
      </span>
      <input
        id={id}
        className="input pl-7 tabular-nums"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        aria-invalid={invalid ? 'true' : undefined}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          const clean = String(value).replace(/[₱,\s]/g, '')
          if (clean === '') return
          const number = Number(clean)
          if (Number.isFinite(number)) onChange(number.toFixed(2))
        }}
        {...props}
      />
    </div>
  )
}

export function NumberInput({ id, value, onChange, invalid, placeholder = '0.00', ...props }) {
  return (
    <input
      id={id}
      className="input tabular-nums"
      inputMode="decimal"
      autoComplete="off"
      value={value}
      placeholder={placeholder}
      aria-invalid={invalid ? 'true' : undefined}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => {
        const clean = String(value).replace(/[,\s]/g, '')
        if (clean === '') return
        const number = Number(clean)
        if (Number.isFinite(number)) onChange(number.toFixed(2))
      }}
      {...props}
    />
  )
}

export function DecisionToggle({ value, onChange, options: custom }) {
  const options = custom?.length
    ? custom.map((option) => ({
        value: option.value,
        className:
          option.tone === 'danger'
            ? 'border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]'
            : 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]',
      }))
    : [
        { value: 'Granted', className: 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]' },
        { value: 'Denied', className: 'border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]' },
      ]
  return (
    <div id="decision" role="radiogroup" aria-label="Decision" tabIndex={-1} className="grid grid-cols-2 gap-2 outline-none">
      {options.map((option) => {
        const checked = value === option.value
        return (
          <label
            key={option.value}
            className={cx(
              'flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border text-[14px] font-medium transition-colors focus-within:ring-2 focus-within:ring-[var(--accent-ring)]',
              checked
                ? option.className
                : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
            )}
          >
            <input
              type="radio"
              name="decision"
              value={option.value}
              checked={checked}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {checked ? <Check size={14} strokeWidth={2.4} /> : null}
            {option.value}
          </label>
        )
      })}
    </div>
  )
}

/** The next number in the same shape as the last one, e.g. LC-2026-0411 → LC-2026-0412. */
export function suggestNextDocNo(lastDocNo) {
  const text = String(lastDocNo ?? '').trim()
  if (!text) return ''
  const match = text.match(/^(.*?)(\d+)(\D*)$/)
  if (!match) return ''
  const [, prefix, digits, suffix] = match
  if (digits.length > 12) return ''
  const next = String(Number(digits) + 1).padStart(digits.length, '0')
  return `${prefix}${next}${suffix}`
}

export function DocField({
  modulePath,
  label,
  value,
  onChange,
  error,
  lastDocNo,
  duplicate,
  autoFocus = true,
  help,
}) {
  const next = !value ? suggestNextDocNo(lastDocNo) : ''
  return (
    <>
      <Field
        label={label}
        htmlFor="doc_no"
        required
        error={error}
        help={help || 'The number printed on the document. Numbers must be unique in this registry.'}
        hint={lastDocNo ? undefined : 'Numbers are free-form but must be unique in this module.'}
      >
        <Input
          id="doc_no"
          autoFocus={autoFocus}
          autoComplete="off"
          value={value}
          invalid={Boolean(error) || Boolean(duplicate)}
          onChange={(event) => onChange(event.target.value)}
          placeholder="e.g. 2026-001"
        />
      </Field>
      {lastDocNo ? (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-[var(--ink-3)]">
          <span>
            Last number used: <strong className="text-[var(--ink-2)]">{lastDocNo}</strong>
          </span>
          {next ? (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="font-medium text-[var(--accent)] underline underline-offset-2 hover:no-underline"
                onClick={() => onChange(next)}
              >
                Use next number {next}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {duplicate ? (
        <Alert tone="danger" className="mt-2">
          This number already exists.{' '}
          <Link to={`${modulePath}/${duplicate.existingId}`} className="font-medium underline underline-offset-2">
            Open {duplicate.existingDocNo}
          </Link>
          .
        </Alert>
      ) : null}
    </>
  )
}
