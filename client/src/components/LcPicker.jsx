import { useEffect, useRef, useState } from 'react'
import { Link2, Loader2, Search, X } from 'lucide-react'
import { api } from '../lib/api.js'
import { cx, formatDate } from '../lib/format.js'
import { StatusBadge } from './ui.jsx'

export default function LcPicker({ value, lcNo, onSelect, onClear, error, date }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const wrapper = useRef(null)

  useEffect(() => {
    const onPointer = (event) => {
      if (!wrapper.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    return () => document.removeEventListener('mousedown', onPointer)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const controller = new AbortController()
    setLoading(true)
    const timer = setTimeout(async () => {
      try {
        const opDate = date ? `&op_date=${encodeURIComponent(date)}` : ''
        const data = await api.get(`/lc/lookup?q=${encodeURIComponent(query)}&withoutOp=1${opDate}`, {
          signal: controller.signal,
        })
        setItems(data.rows)
        setActive(0)
      } catch (requestError) {
        if (requestError.name !== 'AbortError') setItems([])
      } finally {
        setLoading(false)
      }
    }, 180)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, open, date])

  const choose = (row) => {
    if (row.linkable === false) return
    onSelect(row)
    setOpen(false)
    setQuery('')
  }

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      setActive((index) => Math.min(index + 1, Math.max(0, items.length - 1)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(0, index - 1))
    } else if (event.key === 'Enter') {
      if (open && items[active]) {
        event.preventDefault()
        choose(items[active])
      }
    } else if (event.key === 'Escape') {
      setOpen(false)
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  if (value && lcNo) {
    return (
      <div className="flex items-center gap-2.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2.5">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
          <Link2 size={15} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium text-[var(--ink)]">{lcNo}</p>
          <p className="text-[12px] text-[var(--ink-3)]">Linked Locational Clearance</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClear} aria-label="Clear linked Locational Clearance">
          <X size={14} />
        </button>
      </div>
    )
  }

  return (
    <div className="relative" ref={wrapper}>
      <div className="relative">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-3)]" />
        <input
          className={cx('input pl-9 pr-9')}
          placeholder="Search LC number or owner name…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={open}
          aria-controls="lc-picker-results"
          aria-autocomplete="list"
          aria-invalid={error ? 'true' : undefined}
          aria-label="Locational Clearance"
        />
        {loading ? (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--ink-3)]">
            <Loader2 size={14} className="animate-spin" />
          </span>
        ) : null}
      </div>
      {open ? (
        <div
          id="lc-picker-results"
          role="listbox"
          className="absolute z-30 mt-1 max-h-[280px] w-full overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 shadow-[var(--shadow-md)]"
        >
          {items.length === 0 && !loading ? (
            <p className="px-3 py-3 text-[13px] text-[var(--ink-3)]">
              No matching Locational Clearance. Use manual entry below for legacy records.
            </p>
          ) : (
            items.map((row, index) => (
              <button
                key={row.id}
                type="button"
                role="option"
                aria-selected={index === active}
                aria-disabled={row.linkable === false}
                disabled={row.linkable === false}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(row)}
                className={cx(
                  'flex w-full flex-col gap-0.5 px-3 py-2 text-left',
                  index === active && 'bg-[var(--surface-2)]',
                  row.linkable === false && 'cursor-not-allowed opacity-60',
                )}
              >
                <span className="flex items-center gap-2">
                  <span className="text-[13.5px] font-medium text-[var(--ink)]">{row.doc_no}</span>
                  <StatusBadge status={row.decision_state || row.decision} />
                </span>
                <span className="truncate text-[12.5px] text-[var(--ink-3)]">
                  {row.owner_name} · {formatDate(row.doc_date)}
                </span>
                {row.linkable === false && row.link_reason ? (
                  <span className="text-[12px] leading-snug text-[var(--danger)]">{row.link_reason}</span>
                ) : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}
