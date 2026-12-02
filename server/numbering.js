/**
 * Printed document numbers, ported from the Django prototype.
 *
 * Formats are a suggestion, not a block: this build deliberately accepts
 * free-form numbers because the old workbook contains `26-001`,
 * `2026--ZC-43`, `2026- 178` and similar. The helpers here prefill the next
 * free number, normalise legacy text for search, and return a readable hint.
 */
import { db } from './db.js'

export const PATTERNS = {
  lc: /^(\d{4})-(\d{3})$/,
  op: /^(\d{4})-(\d{3})$/,
  zc: /^(\d{4})-ZC-(\d{3})$/,
}

export const HINTS = {
  lc: 'Use the format YYYY-NNN, e.g. 2026-001. Older numbers are still accepted.',
  op: 'Use the format YYYY-NNN, e.g. 2026-001. Older numbers are still accepted.',
  zc: 'Use the format YYYY-ZC-NNN, e.g. 2026-ZC-001. Older numbers are still accepted.',
}

export const LABELS = {
  lc: 'Locational Decision No.',
  op: 'Occupancy Permit Cert No.',
  zc: 'Zoning Certificate No.',
}

const TABLES = {
  lc: 'locational_clearances',
  op: 'occupancy_permits',
  zc: 'zoning_certificates',
}

export function yearPrefix(module, year) {
  return module === 'zc' ? `${year}-ZC-` : `${year}-`
}

export function isWellFormed(module, value) {
  return PATTERNS[module].test(String(value ?? '').trim())
}

/**
 * Year and running number for a document number, or null when it cannot be
 * read. Shared with the registry sort so `2026-9` sits before `2026-10`.
 */
export function parseDocNumber(module, value) {
  const text = String(value ?? '').trim()
  const match = PATTERNS[module].exec(text)
  if (match) return { year: Number(match[1]), number: Number(match[2]) }
  // Tolerant fallback for the legacy shapes in the workbook.
  const loose = /^(\d{2,4})\s*-+\s*(?:ZC\s*-*\s*)?(\d{1,4})$/i.exec(text)
  if (!loose) return null
  let year = Number(loose[1])
  if (year < 100) year += 2000
  return { year, number: Number(loose[2]) }
}

export function nextNumber(module, year = new Date().getFullYear()) {
  const rows = db
    .prepare(`SELECT doc_no FROM ${TABLES[module]} WHERE deleted_at IS NULL AND doc_no IS NOT NULL`)
    .all()
  let highest = 0
  for (const row of rows) {
    const parsed = parseDocNumber(module, row.doc_no)
    if (!parsed || parsed.year !== Number(year)) continue
    highest = Math.max(highest, parsed.number)
  }
  return `${yearPrefix(module, year)}${String(highest + 1).padStart(3, '0')}`
}

/**
 * Extra search terms for a typed query, so `26-001` finds `2026-001` and
 * `2026--ZC-43` finds `2026-ZC-043`.
 */
export function searchAliases(module, query) {
  const text = String(query ?? '').trim()
  const parsed = parseDocNumber(module, text)
  if (!parsed) return []
  const year = parsed.year
  const number = String(parsed.number).padStart(3, '0')
  const prefix = yearPrefix(module, year)
  return [`${prefix}${number}`, `${String(year).slice(2)}-${number}`, `${year}-${number}`]
}

export function numberHint(module) {
  return HINTS[module] || ''
}

export const NUMBER_MODULES = Object.keys(PATTERNS)
