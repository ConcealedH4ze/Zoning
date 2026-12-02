import {
  LC_ADDITIONAL_CONDITIONS,
  LC_CONDITIONS,
  normalizeLcConditions,
} from './lcConditions.js'

export const MONITORING_CONDITION_RESULTS = ['met', 'not_met', 'na']

export const MONITORING_CONDITION_RESULT_LABELS = {
  met: 'Met',
  not_met: 'Not met',
  na: 'N/A',
}

export const FOLLOW_UP_STATUSES = ['not_needed', 'for_follow_up', 'resolved', 'closed']

export const FOLLOW_UP_STATUS_LABELS = {
  not_needed: 'No follow-up needed',
  for_follow_up: 'For follow-up',
  resolved: 'Resolved',
  closed: 'Closed',
}

export const MONITORING_SOURCE_MODULES = ['lc', 'zc', 'op']

/**
 * Normalize monitoring conditions to a stable, sorted array of
 * `{ text, result }` items (max 40) so autosave merges never report
 * false conflicts due to formatting or ordering differences.
 */
export function normalizeMonitoringConditions(value) {
  let parsed = value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return []
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []

  const items = []
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue
    const text = String(entry.text ?? '').trim().slice(0, 1000)
    if (!text) continue
    const rawResult = String(entry.result ?? '').trim().toLowerCase()
    const result = MONITORING_CONDITION_RESULTS.includes(rawResult) ? rawResult : 'na'
    items.push({ text, result })
  }

  items.sort((a, b) => {
    const textCmp = a.text.toLowerCase().localeCompare(b.text.toLowerCase())
    if (textCmp !== 0) return textCmp
    if (a.text !== b.text) return a.text < b.text ? -1 : 1
    return a.result.localeCompare(b.result)
  })

  return items.slice(0, 40)
}

export function serializeMonitoringConditions(value) {
  return JSON.stringify(normalizeMonitoringConditions(value))
}

export function summarizeMonitoringConditions(value) {
  const items = normalizeMonitoringConditions(value)
  let met = 0
  let not_met = 0
  let na = 0
  for (const item of items) {
    if (item.result === 'met') met += 1
    else if (item.result === 'not_met') not_met += 1
    else na += 1
  }
  return { total: items.length, met, not_met, na }
}

export function formatMonitoringConditionsText(value) {
  const items = normalizeMonitoringConditions(value)
  if (!items.length) return ''
  return items
    .map((item) => `[${MONITORING_CONDITION_RESULT_LABELS[item.result] || item.result}] ${item.text}`)
    .join('; ')
}

/**
 * Extract the checked condition texts from a Locational Clearance's
 * `conditions_json` for prefilling a Monitoring checklist.
 */
export function lcCheckedConditions(conditionsJson) {
  const state = normalizeLcConditions(conditionsJson)
  const list = []
  LC_CONDITIONS.forEach((text, index) => {
    if (!state.standardRemoved[index] && state.standard[index]) list.push(text)
  })
  LC_ADDITIONAL_CONDITIONS.forEach((text, index) => {
    if (!state.additionalRemoved[index] && state.additional[index]) list.push(text)
  })
  for (const item of state.custom) {
    if (item.checked && item.text) list.push(item.text)
  }
  return list.slice(0, 40)
}
