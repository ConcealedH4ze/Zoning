import { AlertTriangle, Cloud, CloudOff, Loader2, RefreshCw, Users } from 'lucide-react'
import { formatDateTime, humanFieldLabel } from '../lib/format.js'
import { Alert, Button } from './ui.jsx'

const timeLabel = (date) =>
  date
    ? new Date(date).toLocaleTimeString('en-PH', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      })
    : ''

/** The form fields have stable ids; jump to the first thing still missing. */
const FIELD_IDS = { barangay_id: 'barangay_number' }

/** Shown when a finished record refuses to give up a required value. */
export const REQUIRED_FINISHED_MESSAGE =
  'This can’t be left empty because the record is already finished. Type the value back.'

export function jumpToField(field) {
  const id = FIELD_IDS[field] || String(field).split('.')[0]
  const element = document.getElementById(id)
  if (!element) return
  element.scrollIntoView({ behavior: 'smooth', block: 'center' })
  window.setTimeout(() => element.focus({ preventScroll: true }), 150)
}

export function AutosaveStatus({
  state,
  disabled = false,
  pausedLabel = 'Saving is paused until this part is finished',
}) {
  if (disabled) {
    return (
      <span className="saved-line is-pending">
        <CloudOff size={14} /> {pausedLabel}
      </span>
    )
  }
  if (state?.status === 'saving') {
    return (
      <span className="saved-line is-pending">
        <Loader2 size={14} className="animate-spin" /> Saving…
      </span>
    )
  }
  if (state?.status === 'pending') {
    return (
      <span className="saved-line is-pending">
        <Cloud size={14} /> Unsaved changes — saving in a moment
      </span>
    )
  }
  if (state?.status === 'saved') {
    return (
      <span className="saved-line">
        <Cloud size={14} /> All changes saved{state.at ? ` at ${timeLabel(state.at)}` : ''}
        {state.message ? ` · ${state.message}` : ''}
      </span>
    )
  }
  if (state?.status === 'error') {
    return (
      <span className="saved-line is-error">
        <CloudOff size={14} /> Not saved — {state.message || 'check the connection'}
      </span>
    )
  }
  return null
}

export function DraftBanner({ record, config, editors = [], notice, onReload, disabled, canViewZa = true }) {
  if (!record && !notice) return null
  const missing = (record?.missing_fields || []).map((field) => ({
    field,
    label: config.missingFieldLabels?.[field] || humanFieldLabel(field),
  }))
  // requiredLabels excludes ZA-only fields, which are not completion duties.
  const totalFields = Object.keys(config?.requiredLabels || config?.missingFieldLabels || {}).length
  const filledFields = Math.max(0, totalFields - missing.length)
  const completionPct = totalFields ? Math.round((filledFields / totalFields) * 100) : 0
  const startedBy = record?.created_by_name
  const editedBy = record?.updated_by_name

  return (
    <div className="space-y-2">
      {record?.status === 'draft' ? (
        <div className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3.5 py-3 text-[13.5px] text-[var(--warn)]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11.5px] font-semibold uppercase tracking-[0.08em]">
              Not finished yet
            </span>
            {startedBy ? <span>started by {startedBy}</span> : null}
            {editedBy && editedBy !== startedBy ? <span>· last edited by {editedBy}</span> : null}
            {record.updated_at ? <span>· {formatDateTime(record.updated_at)}</span> : null}
          </div>
          {missing.length ? (
            <div className="mt-2 leading-relaxed">
              <p className="font-semibold">
                {missing.length} {missing.length === 1 ? 'thing' : 'things'} still to fill in:
              </p>
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {missing.map((item) => (
                  <li key={item.field}>
                    <button
                      type="button"
                      className="font-medium underline decoration-[var(--warn-border)] underline-offset-2 hover:no-underline"
                      onClick={() => jumpToField(item.field)}
                    >
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-1.5 leading-relaxed">
              All needed fields are filled. The record finishes by itself on the next save.
            </p>
          )}
          {totalFields ? (
            <div
              className="mt-2.5"
              role="progressbar"
              aria-label="Form completion"
              aria-valuemin={0}
              aria-valuemax={totalFields}
              aria-valuenow={filledFields}
            >
              <div className="flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-[0.08em]">
                <span>Filled in</span>
                <span className="tabular-nums">
                  {filledFields} of {totalFields}
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-[var(--surface)]">
                <div
                  className="h-full rounded-full bg-[var(--warn)] transition-[width] duration-200"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : record?.status === 'complete' ? (
        <p className="text-[13px] leading-relaxed text-[var(--ink-2)]">
          <strong>
            {record.approved_at ? 'Approved' : canViewZa ? 'Complete' : 'Sent to Zoning Administrator'}
          </strong>
          {record.completed_by_name ? ` by ${record.completed_by_name}` : ''}
          {record.completed_at ? ` on ${formatDateTime(record.completed_at)}` : ''}.
          {canViewZa
            ? ''
            : record.approved_at
              ? ' The Zoning Administrator has approved it, so the record is locked.'
              : ' The Zoning Administrator reviews the submission next.'}
        </p>
      ) : null}

      {editors.length ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-[12.5px] text-[var(--ink-2)]">
          <Users size={13} />
          {editors.map((editor) => editor.name).join(', ')} {editors.length === 1 ? 'is' : 'are'} also editing this
          record.
        </div>
      ) : null}

      {notice ? (
        <Alert
          tone="warn"
          title="The record changed while you were editing"
          action={
            <Button size="sm" variant="secondary" onClick={onReload} disabled={disabled}>
              <RefreshCw size={13} /> Use their version
            </Button>
          }
        >
          {notice.by ? `${notice.by} updated ` : 'Another user updated '}
          {notice.fields?.length ? `${notice.fields.join(', ')}. ` : 'this record. '}
          Saving is paused so your typing is not overwritten. Reload their version, or keep your own values.
        </Alert>
      ) : null}
    </div>
  )
}

export function MissingFieldsNotice({ errors }) {
  const values = Object.values(errors || {}).filter(Boolean)
  if (!values.length) return null
  return (
    <Alert tone="danger" title="Some fields need attention" className="mb-4">
      <span className="inline-flex items-center gap-1.5">
        <AlertTriangle size={13} /> {values[0]}
      </span>
    </Alert>
  )
}
