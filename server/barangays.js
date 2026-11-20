import { db } from './db.js'
import { recordAudit } from './audit.js'
import { HttpError, nowIso } from './util.js'

// Barangay identifiers are not limited to whole numbers. Laoag records commonly
// use codes such as "51-A", "51B", "Poblacion", or lettered subdivisions.
const NUMBER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9 ._/-]*[A-Za-z0-9])?$/

export const normalizeBarangayNumber = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[a-z]/g, (letter) => letter.toUpperCase())
export const normalizeBarangayName = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')

export const isValidBarangayNumber = (value) => NUMBER_PATTERN.test(normalizeBarangayNumber(value))

const sameName = (left, right) =>
  normalizeBarangayName(left).toLowerCase() === normalizeBarangayName(right).toLowerCase()

export function validateBarangayInput(body) {
  const number = normalizeBarangayNumber(body?.number)
  const name = normalizeBarangayName(body?.name)
  const fieldErrors = {}
  if (!NUMBER_PATTERN.test(number)) fieldErrors.number = 'Enter a barangay number or code, such as 51, 51-A or 51B.'
  if (name.length < 2) fieldErrors.name = 'Enter the barangay name.'
  if (name.length > 80) fieldErrors.name = 'Name is too long.'
  if (Object.keys(fieldErrors).length) {
    throw new HttpError(422, 'Please check the highlighted fields.', { code: 'validation', fieldErrors })
  }
  return { number, name }
}

export function listBarangays() {
  return db
    .prepare('SELECT id, number, name FROM barangays ORDER BY CAST(number AS INTEGER), number COLLATE NOCASE')
    .all()
}

export function findBarangayByNumber(number) {
  return db.prepare('SELECT id, number, name FROM barangays WHERE number = ? LIMIT 1').get(normalizeBarangayNumber(number))
}

export function findBarangayByName(name) {
  const clean = normalizeBarangayName(name)
  if (!clean) return null
  return db.prepare('SELECT id, number, name FROM barangays WHERE name = ? COLLATE NOCASE LIMIT 1').get(clean)
}

function conflictError(existing, match) {
  return new HttpError(409, `Brgy. ${existing.number} is already ${existing.name}. Use that?`, {
    code: 'barangay_conflict',
    existing,
    match,
  })
}

/** Create a barangay, or return the matching existing one. */
export function createBarangay({ number, name, userId }) {
  const clean = validateBarangayInput({ number, name })
  const byNumber = findBarangayByNumber(clean.number)
  if (byNumber) {
    if (sameName(byNumber.name, clean.name)) return { barangay: byNumber, created: false }
    throw conflictError(byNumber, 'number')
  }
  const byName = findBarangayByName(clean.name)
  if (byName) throw conflictError(byName, 'name')

  const now = nowIso()
  const info = db
    .prepare('INSERT INTO barangays (number, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(clean.number, clean.name, now, now)
  const barangay = { id: Number(info.lastInsertRowid), number: clean.number, name: clean.name }
  recordAudit({
    entityType: 'barangay',
    entityId: barangay.id,
    action: 'create',
    field: 'barangay',
    newValue: { number: barangay.number, name: barangay.name },
    userId,
  })
  return { barangay, created: true }
}

/** Rename or renumber an existing barangay, with audit logging. */
export function updateBarangay({ id, number, name, userId }) {
  const existing = db.prepare('SELECT id, number, name FROM barangays WHERE id = ?').get(id)
  if (!existing) throw new HttpError(404, 'Barangay not found.')
  const clean = validateBarangayInput({ number, name })
  if (clean.number === existing.number && sameName(clean.name, existing.name)) {
    return { barangay: existing, changed: false }
  }

  const numberMatch = db
    .prepare('SELECT id, number, name FROM barangays WHERE number = ? AND id <> ? LIMIT 1')
    .get(clean.number, id)
  if (numberMatch) throw conflictError(numberMatch, 'number')
  const nameMatch = db
    .prepare('SELECT id, number, name FROM barangays WHERE name = ? COLLATE NOCASE AND id <> ? LIMIT 1')
    .get(clean.name, id)
  if (nameMatch) throw conflictError(nameMatch, 'name')

  db.prepare('UPDATE barangays SET number = ?, name = ?, updated_at = ? WHERE id = ?').run(
    clean.number,
    clean.name,
    nowIso(),
    id,
  )
  const barangay = { id, number: clean.number, name: clean.name }
  recordAudit({
    entityType: 'barangay',
    entityId: id,
    action: 'update',
    field: 'barangay',
    oldValue: { number: existing.number, name: existing.name },
    newValue: { number: barangay.number, name: barangay.name },
    userId,
  })
  return { barangay, changed: true }
}

/**
 * Read a location from an imported Excel cell. Accepts
 * "Brgy. 12 – San Jose", "12 - San Jose", "12 San Jose", "12", or "San Jose".
 */
export function parseBarangayText(value) {
  const text = normalizeBarangayName(value)
  if (!text) return null
  const cleaned = text.replace(/^brgy\.?\s*/i, '').trim()
  const pair =
    cleaned.match(/^(.+?)\s*[\u2013\u2014,;|]\s*(.+)$/) ||
    cleaned.match(/^(.+?)\s+-\s+(.+)$/) ||
    cleaned.match(/^(\d+[A-Za-z0-9._/-]*)\s+(.+)$/)
  if (pair) return { number: pair[1], name: normalizeBarangayName(pair[2]) }
  if (/^\d[A-Za-z0-9 ._/-]*$/.test(cleaned) || /^[A-Za-z][A-Za-z0-9]*$/.test(cleaned)) {
    return { number: cleaned, name: null }
  }
  return { number: null, name: cleaned }
}

/**
 * Resolve an imported location, creating a new barangay when the sheet has a
 * valid new number/name pair. Throws a readable error for half-filled or
 * conflicting pairs so the row can be reported without a silent mismatch.
 */
export function resolveImportedBarangay(value, userId) {
  const parsed = parseBarangayText(value)
  if (!parsed) return null
  const byNumber = parsed.number ? findBarangayByNumber(parsed.number) : null
  if (byNumber) {
    if (!parsed.name || sameName(byNumber.name, parsed.name)) return byNumber.id
    throw conflictError(byNumber, 'number')
  }
  const byName = parsed.name ? findBarangayByName(parsed.name) : null
  if (byName) {
    if (!parsed.number) return byName.id
    throw conflictError(byName, 'name')
  }
  if (!parsed.number || !parsed.name) {
    throw new Error(`Barangay "${String(value).trim()}" needs both a number and a name.`)
  }
  return createBarangay({ number: parsed.number, name: parsed.name, userId }).barangay.id
}

function levenshteinDistance(s1, s2) {
  const a = String(s1 ?? '').toLowerCase()
  const b = String(s2 ?? '').toLowerCase()
  const matrix = []
  for (let i = 0; i <= b.length; i += 1) matrix[i] = [i]
  for (let j = 0; j <= a.length; j += 1) matrix[0][j] = j
  for (let i = 1; i <= b.length; i += 1) {
    for (let j = 1; j <= a.length; j += 1) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1]
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          Math.min(matrix[i][j - 1] + 1, matrix[i - 1][j] + 1),
        )
      }
    }
  }
  return matrix[b.length][a.length]
}

export function suggestNearMatchBarangay({ number, name }) {
  const all = listBarangays()
  if (!all.length) return null
  const cleanNumber = normalizeBarangayNumber(number)
  const cleanName = normalizeBarangayName(name).toLowerCase()

  if (cleanNumber) {
    const byNumber = all.find((b) => b.number === cleanNumber)
    if (byNumber) {
      return {
        id: byNumber.id,
        number: byNumber.number,
        name: byNumber.name,
        reason: 'same_number',
        suggestion: `Did you mean Brgy. ${byNumber.number} \u2013 ${byNumber.name}?`,
      }
    }
  }

  let best = null
  let bestDist = 4
  for (const b of all) {
    const bName = b.name.toLowerCase()
    if (bName === cleanName) {
      return {
        id: b.id,
        number: b.number,
        name: b.name,
        reason: 'exact_name',
        suggestion: `Did you mean Brgy. ${b.number} \u2013 ${b.name}?`,
      }
    }
    const dist = levenshteinDistance(cleanName, bName)
    if (dist < bestDist) {
      bestDist = dist
      best = b
    }
  }
  if (best) {
    return {
      id: best.id,
      number: best.number,
      name: best.name,
      reason: 'similar_name',
      suggestion: `Did you mean Brgy. ${best.number} \u2013 ${best.name}?`,
    }
  }
  return null
}

export function createApprovedBarangay({ number, name, userId, batchId = null }) {
  const clean = validateBarangayInput({ number, name })
  const byNumber = findBarangayByNumber(clean.number)
  if (byNumber) {
    if (sameName(byNumber.name, clean.name)) return { barangay: byNumber, created: false }
    throw conflictError(byNumber, 'number')
  }
  const byName = findBarangayByName(clean.name)
  if (byName) throw conflictError(byName, 'name')

  const now = nowIso()
  const info = db
    .prepare('INSERT INTO barangays (number, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(clean.number, clean.name, now, now)
  const barangay = { id: Number(info.lastInsertRowid), number: clean.number, name: clean.name }
  recordAudit({
    entityType: 'barangay',
    entityId: barangay.id,
    action: 'create',
    field: batchId ? 'import_batch' : 'barangay',
    newValue: batchId ? { number: barangay.number, name: barangay.name, batchId } : { number: barangay.number, name: barangay.name },
    userId,
  })
  return { barangay, created: true }
}

/** Count unique, valid new barangay pairs in import rows for the preview. */
export function previewNewBarangays(rows, mapping) {
  if (!Array.isArray(rows) || mapping?.location === undefined || mapping?.location === null || mapping?.location === '') {
    return { count: 0, examples: [], items: [] }
  }
  const found = new Map()
  rows.forEach((row, rowIndex) => {
    const rawVal = row[Number(mapping.location)]
    const parsed = parseBarangayText(rawVal)
    if (!parsed?.number || !parsed?.name) return
    if (!isValidBarangayNumber(parsed.number) || parsed.name.length < 2 || parsed.name.length > 80) return
    if (findBarangayByNumber(parsed.number) || findBarangayByName(parsed.name)) return
    const key = `${parsed.number}|${parsed.name.toLowerCase()}`
    const existing = found.get(key)
    if (existing) {
      existing.count += 1
      if (existing.sampleRows.length < 5) existing.sampleRows.push(rowIndex + 1)
    } else {
      const nearMatch = suggestNearMatchBarangay(parsed)
      found.set(key, {
        number: parsed.number,
        name: parsed.name,
        label: `Brgy. ${parsed.number} \u2013 ${parsed.name}`,
        count: 1,
        sampleRows: [rowIndex + 1],
        suggestedMatch: nearMatch,
      })
    }
  })
  const items = [...found.values()]
  return {
    count: items.length,
    examples: items.slice(0, 8).map((item) => item.label),
    items,
  }
}
