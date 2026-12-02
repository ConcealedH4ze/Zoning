import { useState } from 'react'
import { ChevronDown, ChevronRight, Plus, RotateCcw, Trash2 } from 'lucide-react'
import {
  LC_ADDITIONAL_CONDITIONS,
  LC_CONDITIONS,
  normalizeLcConditions,
  serializeLcConditions,
} from '../../../shared/lcConditions.js'
import { Input } from './ui.jsx'

export default function ConditionsChecklist({ value, onChange }) {
  const state = normalizeLcConditions(value)
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState('')

  const emit = (next) => onChange(serializeLcConditions(next))

  const toggle = (group, index) => {
    const nextList = state[group].map((checked, position) => (position === index ? !checked : checked))
    emit({ ...state, [group]: nextList })
  }

  const removeDefault = (removedKey, index) => {
    const nextRemoved = state[removedKey].map((flag, position) => (position === index ? true : flag))
    emit({ ...state, [removedKey]: nextRemoved })
  }

  const restoreDefaults = () => {
    emit({
      ...state,
      standardRemoved: state.standardRemoved.map(() => false),
      additionalRemoved: state.additionalRemoved.map(() => false),
    })
  }

  const setAll = (checked) => {
    emit({
      ...state,
      standard: state.standard.map(() => checked),
      additional: state.additional.map(() => checked),
      custom: state.custom.map((item) => ({ ...item, checked })),
    })
  }

  const addCustom = () => {
    const text = draft.trim()
    if (!text) return
    emit({ ...state, custom: [...state.custom, { text, checked: true }] })
    setDraft('')
  }

  const toggleCustom = (index) => {
    emit({
      ...state,
      custom: state.custom.map((item, position) =>
        position === index ? { ...item, checked: !item.checked } : item,
      ),
    })
  }

  const updateCustom = (index, text) => {
    emit({
      ...state,
      custom: state.custom.map((item, position) => (position === index ? { ...item, text } : item)),
    })
  }

  const removeCustom = (index) => {
    emit({
      ...state,
      custom: state.custom.filter((_, position) => position !== index),
    })
  }

  const activeStandard = LC_CONDITIONS.map((text, index) => ({ text, index })).filter(
    ({ index }) => !state.standardRemoved[index],
  )
  const activeAdditional = LC_ADDITIONAL_CONDITIONS.map((text, index) => ({ text, index })).filter(
    ({ index }) => !state.additionalRemoved[index],
  )
  const hasRemovedDefaults =
    state.standardRemoved.some(Boolean) || state.additionalRemoved.some(Boolean)

  const checkedCount =
    activeStandard.filter(({ index }) => state.standard[index]).length +
    activeAdditional.filter(({ index }) => state.additional[index]).length +
    state.custom.filter((item) => item.checked).length
  const totalCount = activeStandard.length + activeAdditional.length + state.custom.length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
        <div className="text-[13px] text-[var(--ink-2)]">
          <span className="font-semibold text-[var(--ink)]">{checkedCount}</span> of {totalCount} conditions checked
          {state.custom.length ? (
            <span>
              {' '}
              · <span className="font-semibold text-[var(--ink)]">{state.custom.length}</span> custom
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {expanded ? (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAll(true)}>
                Check all
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAll(false)}>
                Uncheck all
              </button>
              {hasRemovedDefaults ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={restoreDefaults}>
                  <RotateCcw size={13} /> Restore defaults
                </button>
              ) : null}
            </>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {expanded ? 'Hide checklist' : 'Review / edit conditions'}
          </button>
        </div>
      </div>

      {expanded ? (
        <>
          <div className="space-y-1.5">
            <p className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--ink-3)]">
              Standard conditions
            </p>
            {activeStandard.length ? (
              <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                {activeStandard.map(({ text, index }) => (
                  <div
                    key={index}
                    className="flex items-start justify-between gap-2 px-3 py-2 text-[12.5px] leading-relaxed hover:bg-[var(--surface-2)]"
                  >
                    <label className="flex flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={state.standard[index]}
                        onChange={() => toggle('standard', index)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                      />
                      <span className={state.standard[index] ? 'text-[var(--ink)]' : 'text-[var(--ink-3)] line-through'}>
                        {text}
                      </span>
                    </label>
                    <button
                      type="button"
                      className="icon-btn shrink-0 text-[var(--danger)]"
                      onClick={() => removeDefault('standardRemoved', index)}
                      aria-label={`Delete standard condition ${index + 1}`}
                      title="Delete condition"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2.5 text-[12.5px] text-[var(--ink-3)]">
                All standard conditions removed. Use Restore defaults to bring them back.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--ink-3)]">
              Additional conditions
            </p>
            {activeAdditional.length || state.custom.length ? (
              <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                {activeAdditional.map(({ text, index }) => (
                  <div
                    key={`std-add-${index}`}
                    className="flex items-start justify-between gap-2 px-3 py-2 text-[12.5px] leading-relaxed hover:bg-[var(--surface-2)]"
                  >
                    <label className="flex flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={state.additional[index]}
                        onChange={() => toggle('additional', index)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                      />
                      <span
                        className={state.additional[index] ? 'text-[var(--ink)]' : 'text-[var(--ink-3)] line-through'}
                      >
                        {text}
                      </span>
                    </label>
                    <button
                      type="button"
                      className="icon-btn shrink-0 text-[var(--danger)]"
                      onClick={() => removeDefault('additionalRemoved', index)}
                      aria-label={`Delete additional condition ${index + 1}`}
                      title="Delete condition"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
                {state.custom.map((item, index) => (
                  <div
                    key={`custom-${index}`}
                    className="flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--surface-2)]"
                  >
                    <input
                      type="checkbox"
                      checked={item.checked}
                      onChange={() => toggleCustom(index)}
                      aria-label={`Include custom condition ${index + 1}`}
                      className="h-4 w-4 shrink-0 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                    />
                    <Input
                      value={item.text}
                      onChange={(event) => updateCustom(index, event.target.value)}
                      className={item.checked ? undefined : 'text-[var(--ink-3)] line-through'}
                      aria-label={`Custom condition ${index + 1}`}
                    />
                    <button
                      type="button"
                      className="icon-btn shrink-0 text-[var(--danger)]"
                      onClick={() => removeCustom(index)}
                      aria-label={`Delete custom condition ${index + 1}`}
                      title="Delete condition"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2.5 text-[12.5px] text-[var(--ink-3)]">
                No additional conditions. Add a custom condition below or restore defaults.
              </p>
            )}

            <div className="flex items-center gap-2">
              <Input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addCustom()
                  }
                }}
                placeholder="Add a custom additional condition…"
                aria-label="New custom condition"
              />
              <button type="button" className="btn btn-secondary btn-sm shrink-0" onClick={addCustom}>
                <Plus size={13} /> Add
              </button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
