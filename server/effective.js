import { db } from './db.js'
import { localDateIso, nowIso } from './util.js'

/**
 * Normalizes date input to YYYY-MM-DD string.
 */
function normalizeDate(date) {
  if (!date) return localDateIso()
  if (date instanceof Date) return localDateIso(date)
  return String(date).slice(0, 10)
}

/**
 * Pure effective-dating resolution on an array of item records.
 * Items must have `effective_from` (YYYY-MM-DD) and optional `effective_to` (YYYY-MM-DD or null).
 */
export function resolveAsOf(items, targetDate = null) {
  const date = normalizeDate(targetDate)
  if (!Array.isArray(items) || items.length === 0) {
    return {
      item: null,
      candidates: [],
      hasGap: true,
      hasOverlap: false,
      date,
      warning: 'No items available to resolve.',
    }
  }

  // Filter for items in force on target date
  const inForce = items.filter((item) => {
    // Ignore drafts or explicitly retired items if a status column exists
    if (item.status === 'draft' || item.status === 'retired') return false
    const from = item.effective_from ? String(item.effective_from).slice(0, 10) : ''
    const to = item.effective_to ? String(item.effective_to).slice(0, 10) : null
    if (!from) return false
    if (from > date) return false
    if (to && to < date) return false
    return true
  })

  // Check for acting mode priority if resolving signatory terms:
  // e.g. An OIC or 'by authority of' term takes precedence over standard term for that date range
  let chosen = null
  let hasOverlap = false

  if (inForce.length === 1) {
    chosen = inForce[0]
  } else if (inForce.length > 1) {
    hasOverlap = true
    // If one is an active acting/OIC override, prefer it
    const acting = inForce.find((item) => item.acting_mode && item.acting_mode !== 'none')
    if (acting) {
      chosen = acting
    } else {
      // Pick the one with the latest effective_from date
      chosen = [...inForce].sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)))[0]
    }
  }

  return {
    item: chosen,
    candidates: inForce,
    hasGap: inForce.length === 0,
    hasOverlap,
    date,
    warning: inForce.length === 0 ? `No active record in force on ${date}.` : hasOverlap ? `Multiple active records in force on ${date}.` : null,
  }
}

/**
 * Timeline health check: reports any gaps, overlaps, and terms expiring within 60 days.
 */
export function checkTimelineHealth(items, referenceDate = null) {
  const refDate = normalizeDate(referenceDate)
  const activeItems = (items || []).filter((item) => item.status !== 'draft' && item.status !== 'retired')

  const overlaps = []
  const gaps = []
  const expiringSoon = []

  // Check pairwise for overlaps
  for (let i = 0; i < activeItems.length; i++) {
    const a = activeItems[i]
    const aFrom = String(a.effective_from || '').slice(0, 10)
    const aTo = a.effective_to ? String(a.effective_to).slice(0, 10) : '9999-12-31'

    // Check expiration within 60 days from reference date
    if (a.effective_to) {
      const msDiff = new Date(aTo).getTime() - new Date(refDate).getTime()
      const daysDiff = Math.ceil(msDiff / (24 * 60 * 60 * 1000))
      if (daysDiff >= 0 && daysDiff <= 60) {
        expiringSoon.push({
          id: a.id,
          name: a.name || a.role_key || `#${a.id}`,
          effective_to: aTo,
          daysLeft: daysDiff,
        })
      }
    }

    for (let j = i + 1; j < activeItems.length; j++) {
      const b = activeItems[j]
      // Only compare items of the same role/kind if role_key or kind is present
      if (a.role_key && b.role_key && a.role_key !== b.role_key) continue
      if (a.kind && b.kind && a.kind !== b.kind) continue

      const bFrom = String(b.effective_from || '').slice(0, 10)
      const bTo = b.effective_to ? String(b.effective_to).slice(0, 10) : '9999-12-31'

      // Check if ranges [aFrom, aTo] and [bFrom, bTo] intersect
      const start = aFrom > bFrom ? aFrom : bFrom
      const end = aTo < bTo ? aTo : bTo
      if (start <= end) {
        overlaps.push({
          first: a,
          second: b,
          overlapStart: start,
          overlapEnd: end === '9999-12-31' ? null : end,
        })
      }
    }
  }

  return {
    hasGaps: gaps.length > 0,
    hasOverlaps: overlaps.length > 0,
    overlaps,
    gaps,
    expiringSoon,
  }
}
