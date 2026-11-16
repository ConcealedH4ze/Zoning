/**
 * Receipt rows. A record can hold several ORs (split payments), which is how
 * the Zoning Office actually collects fees. The three legacy columns on each
 * record (or_no / or_date / amount_paid) are kept in sync as a summary so old
 * exports, QR text and reports keep working unchanged.
 */
import { db, tx } from './db.js'
import { nowIso } from './util.js'

const TABLES = {
  lc: 'locational_clearances',
  op: 'occupancy_permits',
  zc: 'zoning_certificates',
}

const cleanText = (value) => {
  const text = String(value ?? '').trim()
  return text || null
}

const validDate = (value) => {
  const text = String(value ?? '').trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null
}

export function toAmount(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(String(value).replace(/[₱,\s]/g, ''))
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : null
}

/** Clean a submitted list, dropping empty rows. */
export function normalizeRows(rows) {
  const out = []
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue
    const orNo = cleanText(row.or_no)
    const orDate = validDate(row.or_date)
    const amount = toAmount(row.amount ?? row.amount_paid)
    const rawText = cleanText(row.raw_text)
    if (!orNo && !orDate && amount === null && !rawText) continue
    out.push({ or_no: orNo, or_date: orDate, amount, raw_text: rawText })
  }
  return out
}

export function paymentsFor(module, recordId) {
  return db
    .prepare(
      `SELECT id, or_no, or_date, amount, raw_text, sort_order
         FROM payments WHERE module = ? AND record_id = ?
        ORDER BY sort_order, id`,
    )
    .all(module, recordId)
    .map((row) => ({
      id: Number(row.id),
      or_no: row.or_no || '',
      or_date: row.or_date || '',
      amount: row.amount === null ? null : Number(row.amount),
      raw_text: row.raw_text || '',
    }))
}

/** The record columns that older code reads: OR numbers joined, earliest date, sum. */
export function summarize(rows) {
  const list = Array.isArray(rows) ? rows : []
  if (!list.length) return { or_no: null, or_date: null, amount_paid: null }
  const numbers = list.map((row) => cleanText(row.or_no)).filter(Boolean)
  const dates = list.map((row) => validDate(row.or_date)).filter(Boolean).sort()
  const amounts = list.map((row) => toAmount(row.amount)).filter((value) => value !== null)
  return {
    or_no: numbers.length ? numbers.join(' / ') : null,
    or_date: dates.length ? dates[0] : null,
    amount_paid: amounts.length ? Math.round(amounts.reduce((sum, value) => sum + value, 0) * 100) / 100 : null,
  }
}

function writeRows(module, recordId, rows) {
  db.prepare('DELETE FROM payments WHERE module = ? AND record_id = ?').run(module, recordId)
  const insert = db.prepare(
    `INSERT INTO payments (module, record_id, or_no, or_date, amount, raw_text, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const now = nowIso()
  rows.forEach((row, index) => {
    insert.run(module, recordId, row.or_no, row.or_date, row.amount, row.raw_text, index, now, now)
  })
}

function applyLegacy(module, recordId, rows) {
  const table = TABLES[module]
  const legacy = summarize(rows)
  // Zoning certificates have no OR date column.
  if (module === 'zc') {
    db.prepare(`UPDATE ${table} SET or_no = ?, amount_paid = ? WHERE id = ?`).run(
      legacy.or_no,
      legacy.amount_paid,
      recordId,
    )
    return legacy
  }
  db.prepare(`UPDATE ${table} SET or_no = ?, or_date = ?, amount_paid = ? WHERE id = ?`).run(
    legacy.or_no,
    legacy.or_date,
    legacy.amount_paid,
    recordId,
  )
  return legacy
}

/**
 * Reconcile after a record save.
 *
 * - an explicit `payments` array wins and replaces the rows;
 * - otherwise the legacy fields become one row while the record still has at
 *   most one row (so a form that only sends the legacy inputs never collapses
 *   a split payment);
 * - a record with several rows always re-derives its legacy summary from them.
 */
export function reconcilePayments(module, recordId, input = {}) {
  if (!TABLES[module]) return []
  if (Array.isArray(input.payments)) {
    const rows = normalizeRows(input.payments)
    return tx(() => {
      writeRows(module, recordId, rows)
      applyLegacy(module, recordId, rows)
      return paymentsFor(module, recordId)
    })
  }
  const existing = paymentsFor(module, recordId)
  if (existing.length > 1) {
    applyLegacy(module, recordId, existing)
    return existing
  }
  const record = db
    .prepare(
      module === 'zc'
        ? `SELECT or_no, NULL AS or_date, amount_paid FROM ${TABLES[module]} WHERE id = ?`
        : `SELECT or_no, or_date, amount_paid FROM ${TABLES[module]} WHERE id = ?`,
    )
    .get(recordId)
  if (!record) return existing
  const rows = normalizeRows([
    { or_no: record.or_no, or_date: record.or_date, amount: record.amount_paid },
  ])
  return tx(() => {
    writeRows(module, recordId, rows)
    applyLegacy(module, recordId, rows)
    return paymentsFor(module, recordId)
  })
}

/** Non-blocking duplicate-OR warning, like the Django prototype. */
export function duplicateOrWarnings(module, recordId, rows) {
  const numbers = (rows || []).map((row) => cleanText(row.or_no)).filter(Boolean)
  if (!numbers.length) return []
  const placeholders = numbers.map(() => '?').join(', ')
  const conflicts = db
    .prepare(
      `SELECT or_no, COUNT(*) AS n FROM payments
        WHERE or_no IN (${placeholders}) AND NOT (module = ? AND record_id = ?)
        GROUP BY or_no`,
    )
    .all(...numbers, module, recordId)
  const seen = new Map()
  for (const row of rows || []) {
    const key = cleanText(row.or_no)
    if (!key) continue
    seen.set(key, (seen.get(key) || 0) + 1)
  }
  const warnings = []
  for (const row of conflicts) {
    if (Number(row.n) > 0) {
      warnings.push(`OR no. ${row.or_no} is already used on ${row.n} other payment ${Number(row.n) === 1 ? 'row' : 'rows'}. Check for a duplicate entry.`)
    }
  }
  for (const [number, count] of seen) {
    if (count > 1) warnings.push(`OR no. ${number} appears ${count} times on this record.`)
  }
  return warnings
}

export function replacePaymentsForRecord(module, recordId, rows, user) {
  const cleaned = normalizeRows(rows)
  return tx(() => {
    writeRows(module, recordId, cleaned)
    const legacy = applyLegacy(module, recordId, cleaned)
    db.prepare(`UPDATE ${TABLES[module]} SET version = version + 1, updated_by = ?, updated_at = ? WHERE id = ?`).run(
      user.id,
      nowIso(),
      recordId,
    )
    return { payments: paymentsFor(module, recordId), ...legacy }
  })
}
