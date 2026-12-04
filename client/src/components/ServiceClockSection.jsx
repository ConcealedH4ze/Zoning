import { useState } from 'react'
import { api } from '../lib/api.js'
import { useToast } from '../lib/toast.jsx'
import { Badge, Button, Field, Input, Select } from './ui.jsx'
import { FormSection } from './FormLayout.jsx'
import { formatDate } from '../lib/format.js'
import { SERVICE_STATE_LABELS, SERVICE_TYPES, SERVICE_TYPE_LABELS } from '../../../shared/serviceClock.js'

const STATE_TONES = {
  overdue: 'denied',
  due_today: 'warn',
  released_late: 'warn',
  released_on_time: 'granted',
  open: 'neutral',
  not_started: 'neutral',
}

/** A compact state chip that reads the server's clock summary. */
export function ServiceClockBadge({ clock }) {
  const state = clock?.state || 'not_started'
  const label = SERVICE_STATE_LABELS[state] || state
  const detail =
    state === 'overdue'
      ? ` · ${clock?.daysLate || 0} working day${clock?.daysLate === 1 ? '' : 's'} late`
      : state === 'open' && clock?.daysLeft !== null && clock?.daysLeft !== undefined
        ? ` · due in ${clock.daysLeft} working day${clock.daysLeft === 1 ? '' : 's'}`
        : clock?.daysLate
          ? ` · ${clock.daysLate} working day${clock.daysLate === 1 ? '' : 's'} late`
          : ''
  return (
    <Badge tone={STATE_TONES[state] || 'neutral'}>
      {label}
      {detail}
    </Badge>
  )
}

/**
 * The ARTA service clock on an LC, OP or ZC form. The due date is not editable:
 * the server derives it from the receipt date, the service type and the holiday
 * list, and freezes it once the record is released.
 */
export default function ServiceClockSection({
  moduleKey,
  form,
  onField,
  source,
  disabled = false,
  showReceived = true,
  onChanged,
}) {
  const toast = useToast()
  const [releasing, setReleasing] = useState(false)
  const clock = source?.service || null
  const canRelease = Boolean(source) && source.status === 'complete' && !source.released_date

  const release = async () => {
    if (!source) return
    setReleasing(true)
    try {
      await api.post(`/${moduleKey}/${source.id}/release`, {})
      toast('Release recorded. The ARTA clock is closed for this record.', 'success')
      onChanged?.()
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setReleasing(false)
    }
  }

  return (
    <FormSection
      title="Service clock (ARTA)"
      description="Working days from the date of receipt, under R.A. 11032. The due date is set when you save and is frozen once the record is released. Nothing here prints on the certificate."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Type of transaction"
          htmlFor="service_type"
          help="Simple, complex or highly technical. The working-day allowance comes from Settings → Service standards."
        >
          <Select
            id="service_type"
            value={form.service_type || ''}
            disabled={disabled}
            onChange={(event) => onField('service_type', event.target.value)}
          >
            <option value="">Not tracked</option>
            {SERVICE_TYPES.map((type) => (
              <option key={type} value={type}>
                {SERVICE_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
        </Field>
        {showReceived ? (
          <Field
            label="Date of receipt"
            htmlFor="date_received"
            help="When the complete application was received. The day of receipt is day 0."
          >
            <Input
              id="date_received"
              type="date"
              value={form.date_received || ''}
              disabled={disabled}
              onChange={(event) => onField('date_received', event.target.value)}
            />
          </Field>
        ) : null}
      </div>

      {source ? (
        <div className="mt-1 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <ServiceClockBadge clock={clock} />
            <span className="text-[var(--ink-2)]">
              Received {formatDate(source.date_received) || '—'} · Due {formatDate(source.due_date) || '—'}
            </span>
          </div>
          {source.released_date ? (
            <p className="text-[12.5px] text-[var(--ink-2)]">
              Released {formatDate(source.released_date)}
              {source.released_by_name ? ` by ${source.released_by_name}` : ''}. A released due date is history and no longer
              moves when the holiday list changes.
            </p>
          ) : canRelease ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={release} loading={releasing}>
                Record release
              </Button>
              <span className="text-[12px] text-[var(--ink-3)]">
                Mark the document handed to the applicant. Releasing does not change the record.
              </span>
            </div>
          ) : (
            <p className="text-[12.5px] text-[var(--ink-3)]">
              The record can be released once it is complete. The Zoning Administrator can undo a release from the record page.
            </p>
          )}
        </div>
      ) : (
        <p className="text-[12.5px] leading-relaxed text-[var(--ink-3)]">
          The due date appears after the first save, once a receipt date and service type are stored.
        </p>
      )}
    </FormSection>
  )
}
