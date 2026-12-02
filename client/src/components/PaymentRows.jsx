import { Plus, Trash2, TriangleAlert } from 'lucide-react'
import { Input } from './ui.jsx'

const blank = () => ({ or_no: '', or_date: '', amount: '' })

const amountOf = (value) => {
  const number = Number(String(value ?? '').replace(/[^\d.-]/g, ''))
  return Number.isFinite(number) ? number : 0
}

export default function PaymentRows({ payments, onChange, warnings = [] }) {
  const rows = Array.isArray(payments) && payments.length ? payments : [blank()]
  const update = (index, key, value) =>
    onChange(rows.map((row, position) => (position === index ? { ...row, [key]: value } : row)))
  const add = () => onChange([...rows, blank()])
  const remove = (index) => onChange(rows.length === 1 ? [blank()] : rows.filter((_, position) => position !== index))
  const total = rows.reduce((sum, row) => sum + amountOf(row.amount), 0)

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {rows.map((row, index) => (
          <div key={index} className="grid gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5 sm:grid-cols-[minmax(0,1fr)_150px_140px_36px]">
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">OR No.</span>
              <Input
                id={index === 0 ? 'or_no' : undefined}
                value={row.or_no || ''}
                onChange={(event) => update(index, 'or_no', event.target.value)}
                placeholder="Official receipt no."
                aria-label={`OR number ${index + 1}`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">OR Date</span>
              <Input
                type="date"
                value={row.or_date || ''}
                onChange={(event) => update(index, 'or_date', event.target.value)}
                aria-label={`OR date ${index + 1}`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">Amount (₱)</span>
              <Input
                inputMode="decimal"
                value={row.amount ?? ''}
                onChange={(event) => update(index, 'amount', event.target.value)}
                placeholder="0.00"
                aria-label={`Amount ${index + 1}`}
              />
            </label>
            <button
              type="button"
              className="icon-btn self-end text-[var(--danger)]"
              onClick={() => remove(index)}
              aria-label={`Remove receipt row ${index + 1}`}
              title="Remove this receipt"
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={add}>
          <Plus size={13} /> Add receipt
        </button>
        <p className="text-[13px] text-[var(--ink-2)]">
          Total collected:{' '}
          <span className="font-semibold tabular-nums">
            ₱{total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </p>
      </div>

      <p className="text-[12px] leading-relaxed text-[var(--ink-3)]">
        One row per official receipt. A certificate paid in two instalments keeps two rows; exports join the OR
        numbers and add the amounts.
      </p>

      {warnings?.length ? (
        <div className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3 py-2 text-[12.5px] text-[var(--warn)]">
          <p className="flex items-center gap-1.5 font-medium">
            <TriangleAlert size={13} /> Check these receipts
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <p className="mt-1">This is a reminder; saving is still allowed.</p>
        </div>
      ) : null}
    </div>
  )
}
