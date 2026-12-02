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
  // Numbers are optional: several places can carry the same number
  // (51-A Nalbo and 51-A Nangalisan), so the name is what identifies one.
  if (number && !NUMBER_PATTERN.test(number)) {
    fieldErrors.number = 'Enter a barangay number or code, such as 51, 51-A or 51B, or leave it blank.'
  }
  if (name.length < 2) fieldErrors.name = 'Enter the barangay name.'
  if (name.length > 80) fieldErrors.name = 'Name is too long.'
  if (Object.keys(fieldErrors).length) {
    throw new HttpError(422, 'Please check the highlighted fields.', { code: 'validation', fieldErrors })
  }
  return { number: number || null, name }
}

export function listBarangays() {
  return db
    .prepare(
      'SELECT id, number, name FROM barangays ORDER BY CAST(number AS INTEGER), number COLLATE NOCASE, name COLLATE NOCASE',
    )
    .all()
}

/** Every place that carries this number: a number can belong to several. */
export function listBarangaysByNumber(number) {
  const clean = normalizeBarangayNumber(number)
  if (!clean) return []
  return db
    .prepare('SELECT id, number, name FROM barangays WHERE number = ? ORDER BY name COLLATE NOCASE')
    .all(clean)
}

export function findBarangayByName(name) {
  const clean = normalizeBarangayName(name)
  if (!clean) return null
  return db.prepare('SELECT id, number, name FROM barangays WHERE name = ? COLLATE NOCASE LIMIT 1').get(clean)
}

export function findBarangayByPair(number, name) {
  const cleanNum = normalizeBarangayNumber(number)
  const cleanName = normalizeBarangayName(name)
  if (!cleanName) return null
  if (!cleanNum) {
    const matches = db
      .prepare('SELECT id, number, name FROM barangays WHERE name = ? COLLATE NOCASE')
      .all(cleanName)
    return matches.length === 1 ? matches[0] : matches.find((row) => !row.number) || null
  }
  return db
    .prepare('SELECT id, number, name FROM barangays WHERE number = ? AND name = ? COLLATE NOCASE LIMIT 1')
    .get(cleanNum, cleanName)
}

const describeBarangay = (barangay) =>
  barangay.number ? `Brgy. ${barangay.number} \u2013 ${barangay.name}` : `Brgy. ${barangay.name}`

function conflictError(existing, match) {
  return new HttpError(409, `${describeBarangay(existing)} is already on file. Use that?`, {
    code: 'barangay_conflict',
    existing,
    match,
  })
}

/** Create a barangay, or return the matching existing one. */
export function createBarangay({ number, name, userId }) {
  const clean = validateBarangayInput({ number, name })
  const existing = findBarangayByPair(clean.number, clean.name)
  if (existing) {
    return { barangay: existing, created: false }
  }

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

  // Renumbering or renaming onto an existing (number, name) pair is a conflict;
  // sharing only a number or only a name with another barangay is allowed.
  const pairMatch = db
    .prepare(
      "SELECT id, number, name FROM barangays WHERE COALESCE(number, '') = ? AND name = ? COLLATE NOCASE AND id <> ? LIMIT 1",
    )
    .get(clean.number || '', clean.name, id)
  if (pairMatch) throw conflictError(pairMatch, 'pair')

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
  // A lone code made of digits (51, 51-A) is a number; a word is a name.
  if (/^\d[A-Za-z0-9 ._/-]*$/.test(cleaned)) return { number: cleaned, name: null }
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
  if (parsed.name) {
    const existing = findBarangayByPair(parsed.number, parsed.name)
    if (existing) {
      return existing.id
    }
    // A number or name used by other places is fine; the (number, name) pair identifies it.
    return createBarangay({ number: parsed.number, name: parsed.name, userId }).barangay.id
  }
  // Only a number is given, so it has to point at exactly one place.
  const matches = listBarangaysByNumber(parsed.number)
  if (matches.length === 1) return matches[0].id
  if (matches.length > 1) {
    throw new Error(
      `Barangay ${parsed.number} matches ${matches.length} places (${matches
        .map((match) => match.name)
        .join(', ')}). Add the barangay name.`,
    )
  }
  throw new Error(`Barangay "${String(value).trim()}" needs a name.`)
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
  const cleanName = normalizeBarangayName(name).toLowerCase()

  // Matching on the number alone would suggest the wrong place now that a
  // number can be shared, so only the name decides here.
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
  const existing = findBarangayByPair(clean.number, clean.name)
  if (existing) {
    return { barangay: existing, created: false }
  }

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
    if (!parsed?.name) return
    if (parsed.name.length < 2 || parsed.name.length > 80) return
    if (parsed.number && !isValidBarangayNumber(parsed.number)) return
    if (findBarangayByPair(parsed.number, parsed.name)) return
    const key = `${parsed.number || ''}|${parsed.name.toLowerCase()}`
    const existing = found.get(key)
    if (existing) {
      existing.count += 1
      if (existing.sampleRows.length < 5) existing.sampleRows.push(rowIndex + 1)
    } else {
      const nearMatch = suggestNearMatchBarangay(parsed)
      found.set(key, {
        number: parsed.number || null,
        name: parsed.name,
        label: parsed.number ? `Brgy. ${parsed.number} \u2013 ${parsed.name}` : `Brgy. ${parsed.name}`,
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
