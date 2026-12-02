/**
 * Review queue for imported rows that need a human decision.
 *
 * The Django prototype kept an `ImportException` row for every anomaly; this
 * port keeps the same idea for the records merged from that system and offers
 * the same accept / edit / dismiss actions, each audited.
 */
import { db, tx } from './db.js'
import { recordAudit } from './audit.js'
import { HttpError, normalizeDocNo, nowIso } from './util.js'

const TABLES = {
  lc: 'locational_clearances',
  op: 'occupancy_permits',
  zc: 'zoning_certificates',
}

const ALLOWED_FIELDS = {
  lc: new Set([
    'doc_no',
    'doc_date',
    'owner_name',
    'barangay_id',
    'classification_id',
    'land_area',
    'lot_no',
    'building_coverage',
    'project_type',
    'decision',
    'special_conditions',
    'inspection_remarks',
    'remarks',
  ]),
  op: new Set(['doc_no', 'date_issued', 'owner_name', 'lc_no', 'lc_approval_date', 'lc_project_type', 'za_comment']),
  zc: new Set([
    'doc_no',
    'registered_owner',
    'lot_no',
    'oct_tct_td_no',
    'total_area',
    'barangay_id',
    'tax_declaration_classification',
    'existing_classification_id',
    'date_issued',
    'remarks',
  ]),
}

export function listIssues({ status = 'open', limit = 200 } = {}) {
  const params = []
  let where = '1 = 1'
  if (status && status !== 'all') {
    where += ' AND i.status = ?'
    params.push(status)
  }
  const items = db
    .prepare(
      `SELECT i.*, r.doc_no AS record_doc_no
         FROM record_issues i
         LEFT JOIN locational_clearances r ON i.module = 'lc' AND r.id = i.record_id
        WHERE ${where}
        ORDER BY i.category, i.module, i.id
        LIMIT ?`,
    )
    .all(...params, Number(limit))
  // The join above only covers LC; fill OP/ZC numbers separately.
  const numberFor = db.prepare('SELECT doc_no FROM occupancy_permits WHERE id = ?')
  const zcFor = db.prepare('SELECT doc_no FROM zoning_certificates WHERE id = ?')
  for (const item of items) {
    if (!item.record_doc_no) {
      const row = item.module === 'zc' ? zcFor.get(item.record_id) : numberFor.get(item.record_id)
      item.record_doc_no = row?.doc_no || ''
    }
  }
  const counts = db
    .prepare('SELECT status, COUNT(*) AS n FROM record_issues GROUP BY status')
    .all()
    .reduce((acc, row) => ({ ...acc, [row.status]: Number(row.n) }), { open: 0, resolved: 0, dismissed: 0 })
  const groups = {}
  for (const item of items) {
    const key = item.category || 'other'
    if (!groups[key]) groups[key] = { category: key, count: 0, items: [] }
    groups[key].count += 1
    groups[key].items.push(item)
  }
  return {
    items,
    groups: Object.values(groups).sort((a, b) => b.count - a.count),
    counts: { ...counts, total: (counts.open || 0) + (counts.resolved || 0) + (counts.dismissed || 0) },
  }
}

function coerce(field, value) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (!text) return null
  if (['land_area', 'total_area', 'building_coverage', 'barangay_id', 'classification_id', 'existing_classification_id'].includes(field)) {
    const number = Number(text.replace(/[,\s]/g, ''))
    return Number.isFinite(number) ? number : null
  }
  if (field === 'doc_date' || field === 'date_issued' || field === 'lc_approval_date') {
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null
  }
  return text
}

export function acceptIssue(id, { value, user }) {
  const issue = db.prepare('SELECT * FROM record_issues WHERE id = ?').get(Number(id))
  if (!issue) throw new HttpError(404, 'That review item no longer exists.')
  if (issue.status !== 'open') throw new HttpError(409, 'This review item was already decided.')
  if (!issue.record_id || !TABLES[issue.module]) {
    throw new HttpError(422, 'This row is not linked to a record, so there is nothing to apply.')
  }
  const field = String(issue.field || '').trim()
  if (!ALLOWED_FIELDS[issue.module]?.has(field)) {
    throw new HttpError(422, 'This field cannot be corrected from the review queue. Open the record instead.')
  }
  const next = coerce(field, value ?? issue.suggested_fix ?? '')
  if (next === null || next === '') throw new HttpError(422, 'Enter the corrected value first.')
  const record = db
    .prepare(`SELECT * FROM ${TABLES[issue.module]} WHERE id = ? AND deleted_at IS NULL`)
    .get(Number(issue.record_id))
  if (!record) throw new HttpError(404, 'The linked record no longer exists.')

  tx(() => {
    if (field === 'doc_no') {
      const normalized = normalizeDocNo(next)
      const duplicate = db
        .prepare(
          `SELECT id FROM ${TABLES[issue.module]}
            WHERE doc_no_norm = ? AND deleted_at IS NULL AND id <> ? LIMIT 1`,
        )
        .get(normalized, record.id)
      if (duplicate) {
        throw new HttpError(409, 'Another record already uses that document number.', { code: 'duplicate_doc_no' })
      }
      db.prepare(
        `UPDATE ${TABLES[issue.module]} SET doc_no = ?, doc_no_norm = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ?`,
      ).run(next, normalized, user.id, nowIso(), record.id)
    } else {
      db.prepare(
        `UPDATE ${TABLES[issue.module]} SET ${field} = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ?`,
      ).run(next, user.id, nowIso(), record.id)
    }
    recordAudit({
      entityType: issue.module,
      entityId: record.id,
      action: 'update',
      field,
      oldValue: record[field] ?? null,
      newValue: next,
      userId: user.id,
    })
    db.prepare(
      `UPDATE record_issues SET status = 'resolved', notes = ?, resolved_by = ?, resolved_at = ? WHERE id = ?`,
    ).run(`Applied “${next}” from the review queue.`, user.id, nowIso(), issue.id)
  })
  return { id: Number(id), status: 'resolved' }
}

export function dismissIssue(id, { reason, user }) {
  const issue = db.prepare('SELECT * FROM record_issues WHERE id = ?').get(Number(id))
  if (!issue) throw new HttpError(404, 'That review item no longer exists.')
  if (issue.status !== 'open') throw new HttpError(409, 'This review item was already decided.')
  const note = String(reason || '').trim()
  if (note.length < 3) throw new HttpError(422, 'Give a reason for dismissing this item.')
  tx(() => {
    db.prepare(
      `UPDATE record_issues SET status = 'dismissed', notes = ?, resolved_by = ?, resolved_at = ? WHERE id = ?`,
    ).run(note, user.id, nowIso(), issue.id)
    if (issue.record_id) {
      recordAudit({
        entityType: issue.module,
        entityId: issue.record_id,
        action: 'review_dismissed',
        field: issue.field,
        newValue: note,
        userId: user.id,
      })
    }
  })
  return { id: Number(id), status: 'dismissed' }
}

export function bulkDecide({ ids, action, reason, values = {}, user }) {
  const list = [
    ...new Set(
      (Array.isArray(ids) ? ids : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  ]
  if (!list.length) throw new HttpError(422, 'Select at least one review item.')
  if (list.length > 100) throw new HttpError(422, 'Select at most 100 items at a time.')
  if (!['accept', 'dismiss'].includes(action)) throw new HttpError(422, 'Choose accept or dismiss.')
  const note = String(reason || '').trim()
  if (action === 'dismiss' && note.length < 3) {
    throw new HttpError(422, 'Give a reason for dismissing these items.')
  }
  if (action === 'accept') {
    // A batch is all-or-nothing: one item without a usable value stops it.
    for (const id of list) {
      const issue = db.prepare('SELECT suggested_fix FROM record_issues WHERE id = ?').get(id)
      const proposed = values?.[id] ?? issue?.suggested_fix
      if (!proposed || /^(enter|check|confirm|review|ask)\b/i.test(String(proposed).trim())) {
        throw new HttpError(422, `Item #${id} needs a corrected value. Open it individually.`)
      }
    }
  }
  tx(() => {
    for (const id of list) {
      if (action === 'accept') acceptIssue(id, { value: values?.[id], user })
      else dismissIssue(id, { reason: note, user })
    }
  })
  return { action, count: list.length }
}

export function insertIssue({ module, recordId = null, category, field = null, rawValue = null, issue, suggestedFix = null, source = 'Zoning proto import' }) {
  db.prepare(
    `INSERT INTO record_issues (module, record_id, category, field, raw_value, issue, suggested_fix, status, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  ).run(module, recordId, category || 'other', field, rawValue, issue, suggestedFix, source, nowIso())
}
