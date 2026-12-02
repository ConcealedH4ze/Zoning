import { useState } from 'react'
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'
import {
  MONITORING_CONDITION_RESULT_LABELS,
  MONITORING_CONDITION_RESULTS,
  normalizeMonitoringConditions,
  serializeMonitoringConditions,
  summarizeMonitoringConditions,
} from '../../../shared/monitoringConditions.js'
import { Input } from './ui.jsx'

export default function MonitoringConditionsChecklist({ value, onChange, disabled = false }) {
  const items = normalizeMonitoringConditions(value)
  const summary = summarizeMonitoringConditions(items)
  const [expanded, setExpanded] = useState(items.length > 0)
  const [draft, setDraft] = useState('')

  const emit = (nextItems) => onChange(serializeMonitoringConditions(nextItems))

  const setResult = (index, result) => {
    emit(items.map((item, position) => (position === index ? { ...item, result } : item)))
  }

  const removeItem = (index) => {
    emit(items.filter((_, position) => position !== index))
  }

  const addItem = () => {
    const text = draft.trim()
    if (!text || items.length >= 40) return
    emit([...items, { text, result: 'na' }])
    setDraft('')
    setExpanded(true)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
        <div className="text-[13px] text-[var(--ink-2)]">
          {summary.total === 0 ? (
            <span>No conditions recorded yet</span>
          ) : (
            <>
              <span className="font-semibold text-[var(--ink)]">{summary.total}</span>{' '}
              {summary.total === 1 ? 'condition' : 'conditions'} ·{' '}
              <span className="font-medium text-[var(--ok)]">{summary.met} met</span> ·{' '}
              <span className="font-medium text-[var(--danger)]">{summary.not_met} not met</span> ·{' '}
              <span>{summary.na} N/A</span>
            </>
          )}
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          {expanded ? 'Hide checklist' : items.length ? 'Review conditions' : 'Add conditions'}
        </button>
      </div>

      {expanded ? (
        <div className="space-y-3">
          {items.length ? (
            <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
              {items.map((item, index) => (
                <div
                  key={`${item.text}-${index}`}
                  className="flex flex-col gap-2 px-3 py-2.5 text-[12.5px] leading-relaxed sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="flex-1 text-[var(--ink)]">{item.text}</span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <div
                      className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-0.5"
                      role="group"
                      aria-label={`Result for condition ${index + 1}`}
                    >
                      {MONITORING_CONDITION_RESULTS.map((resultKey) => {
                        const active = item.result === resultKey
                        const activeStyle =
                          resultKey === 'met'
                            ? 'bg-[var(--ok)] text-white'
                            : resultKey === 'not_met'
                              ? 'bg-[var(--danger)] text-white'
                              : 'bg-[var(--ink-2)] text-white'
                        return (
                          <button
                            key={resultKey}
                            type="button"
                            disabled={disabled}
                            aria-pressed={active}
                            onClick={() => setResult(index, resultKey)}
                            className={`rounded px-2 py-1 text-[11.5px] font-medium transition-colors ${
                              active ? activeStyle : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                            }`}
                          >
                            {MONITORING_CONDITION_RESULT_LABELS[resultKey]}
                          </button>
                        )
                      })}
                    </div>
                    <button
                      type="button"
                      disabled={disabled}
                      className="icon-btn shrink-0 text-[var(--danger)]"
                      onClick={() => removeItem(index)}
                      aria-label={`Remove condition ${index + 1}`}
                      title="Remove condition"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2.5 text-[12.5px] text-[var(--ink-3)]">
              Add conditions to check during the inspection, or link a Locational Clearance below to copy its conditions.
            </p>
          )}

          <div className="flex items-center gap-2">
            <Input
              value={draft}
              disabled={disabled || items.length >= 40}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addItem()
                }
              }}
              placeholder="Add a condition to check…"
              aria-label="New condition"
            />
            <button
              type="button"
              disabled={disabled || !draft.trim() || items.length >= 40}
              className="btn btn-secondary btn-sm shrink-0"
              onClick={addItem}
            >
              <Plus size={13} /> Add condition
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
