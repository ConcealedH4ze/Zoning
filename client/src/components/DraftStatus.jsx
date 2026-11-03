import { AlertTriangle, Cloud, CloudOff, Loader2, RefreshCw, Save, Users } from 'lucide-react'
import { formatDateTime } from '../lib/format.js'
import { Alert, Button } from './ui.jsx'

const timeLabel = (date) =>
  date
    ? new Date(date).toLocaleTimeString('en-PH', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : ''

export function AutosaveStatus({ state, disabled = false }) {
  if (disabled) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-3)]">
        <CloudOff size={12} /> Autosave paused
      </span>
    )
  }
  if (state?.status === 'saving') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-3)]">
        <Loader2 size={12} className="animate-spin" /> Saving…
      </span>
    )
  }
  if (state?.status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-3)]">
        <Save size={12} /> Unsaved changes
      </span>
    )
  }
  if (state?.status === 'saved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ok)]">
        <Cloud size={12} /> Saved{state.at ? ` · ${timeLabel(state.at)}` : ''}
        {state.message ? ` · ${state.message}` : ''}
      </span>
    )
  }
  if (state?.status === 'error') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--danger)]">
        <CloudOff size={12} /> Not saved{state.message ? ` · ${state.message}` : ''}
      </span>
    )
  }
  return null
}

export function DraftBanner({ record, config, editors = [], notice, onReload, disabled, canViewZa = true }) {
  if (!record && !notice) return null
  const missing = (record?.missing_fields || []).map((field) => config.missingFieldLabels?.[field] || field)
  // requiredLabels excludes ZA-only fields, which are not completion duties.
  const totalFields = Object.keys(config?.requiredLabels || config?.missingFieldLabels || {}).length
  const filledFields = Math.max(0, totalFields - missing.length)
  const completionPct = totalFields ? Math.round((filledFields / totalFields) * 100) : 0
  const startedBy = record?.created_by_name
  const editedBy = record?.updated_by_name

  return (
    <div className="space-y-2">
      {record?.status === 'draft' ? (
        <div className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3.5 py-3 text-[13px] text-[var(--warn)]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11.5px] font-semibold uppercase tracking-[0.08em]">
              Draft
            </span>
            {startedBy ? <span>started by {startedBy}</span> : null}
            {editedBy && editedBy !== startedBy ? <span>· last edited by {editedBy}</span> : null}
            {record.updated_at ? <span>· {formatDateTime(record.updated_at)}</span> : null}
          </div>
          {missing.length ? (
            <p className="mt-1.5 leading-relaxed">
              Still missing: <strong>{missing.join(', ')}</strong>
            </p>
          ) : (
            <p className="mt-1.5 leading-relaxed">
              All required fields are filled.{' '}
              {canViewZa
                ? 'Mark it complete when it is ready.'
                : 'Submit it to ZA when it is ready.'}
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
                <span>Form completion</span>
                <span className="tabular-nums">
                  {filledFields}/{totalFields}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--surface)]">
                <div
                  className="h-full rounded-full bg-[var(--warn)] transition-[width] duration-200"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : record?.status === 'complete' ? (
        <p className="text-[12.5px] text-[var(--ink-3)]">
          {canViewZa ? 'Complete' : 'Submitted'}
          {record.completed_by_name
            ? ` · ${canViewZa ? 'marked' : 'submitted'} by ${record.completed_by_name}`
            : ''}
          {record.completed_at ? ` on ${formatDateTime(record.completed_at)}` : ''}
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
              <RefreshCw size={13} /> Reload their changes
            </Button>
          }
        >
          {notice.by ? `${notice.by} updated ` : 'Another user updated '}
          {notice.fields?.length ? `${notice.fields.join(', ')}. ` : 'this record. '}
          Autosave is paused so your typing is not overwritten. You can reload, or keep your values and save manually.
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
