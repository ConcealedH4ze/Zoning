/**
 * Read-only consistency checks for records that were edited, imported or
 * linked by hand. Nothing here changes data; the only repair offered is
 * refreshing an Occupancy Permit from its linked clearance.
 */
import { db, tx } from './db.js'
import { recordAudit } from './audit.js'
import { HttpError, nowIso } from './util.js'
import { lcLinkProblem } from './modules.js'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const DOC_PATTERNS = {
  lc: /^\d{4}-\d{3,6}$/,
  op: /^\d{4}-\d{3,6}$/,
  zc: /^\d{4}-ZC-\d{3,6}$/,
}

export const RESOLVED_CHECKS_KEY = 'resolved_za_checks'

export const checkKey = (item) => `${item.kind}:${item.module}:${item.recordId}:${item.message}`

export function loadResolvedCheckKeys() {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(RESOLVED_CHECKS_KEY)
  if (!row?.value) return new Set()
  try {
    const parsed = JSON.parse(row.value)
    return new Set(Array.isArray(parsed) ? parsed.map(String) : [])
  } catch {
    return new Set()
  }
}

/** The concerns the ZA has not marked as resolved yet. */
export function openChecks(limit = 200) {
  const resolved = loadResolvedCheckKeys()
  return listChecks({ limit })
    .items.map((item) => ({ ...item, key: checkKey(item) }))
    .filter((item) => !resolved.has(item.key))
}

const docNoFor = (module, id) => {
  const table = { lc: 'locational_clearances', op: 'occupancy_permits', zc: 'zoning_certificates' }[module]
  if (!table) return ''
  return db.prepare(`SELECT doc_no FROM ${table} WHERE id = ?`).get(Number(id))?.doc_no || ''
}

export function listChecks({ module = null, recordId = null, limit = 200 } = {}) {
  const items = []
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const wanted = (itemModule, id) =>
    (!module || itemModule === module) && (!recordId || Number(id) === Number(recordId))
  const push = (item) => {
    if (items.length < limit && wanted(item.module, item.recordId)) items.push(item)
  }

  // 1. An OP copied its clearance details when it was linked. If the LC is
  // edited afterwards, the permit still prints the old clearance.
  for (const row of db
    .prepare(
      `SELECT o.id, o.doc_no, o.lc_id, o.lc_no, o.lc_approval_date, o.lc_project_type, o.lc_special_conditions,
              l.doc_no AS actual_lc_no, l.doc_date AS actual_lc_date, l.project_type AS actual_project_type,
              l.special_conditions AS actual_special_conditions
         FROM occupancy_permits o
         JOIN locational_clearances l ON l.id = o.lc_id AND l.deleted_at IS NULL
        WHERE o.deleted_at IS NULL AND o.manual_override = 0`,
    )
    .all()) {
    const fields = []
    if ((row.lc_no || '') !== (row.actual_lc_no || '')) fields.push('LC number')
    if ((row.lc_approval_date || '') !== (row.actual_lc_date || '')) fields.push('LC date')
    if ((row.lc_project_type || '') !== (row.actual_project_type || '')) fields.push('project type')
    if ((row.lc_special_conditions || '') !== (row.actual_special_conditions || '')) fields.push('special conditions')
    if (fields.length) {
      push({
        kind: 'op_snapshot',
        module: 'op',
        recordId: row.id,
        docNo: row.doc_no,
        message: `This permit's snapshot no longer matches ${row.actual_lc_no || 'its linked clearance'} (${fields.join(', ')}).`,
        action: 'refresh_op',
      })
    }
  }

  // 2. Zoning certificates with no usable area, or an area row at zero.
  for (const row of db
    .prepare(
      `SELECT z.id, z.doc_no, a.id AS area_id, a.area, c.name AS classification
         FROM zoning_certificates z
         LEFT JOIN zc_area_classifications a ON a.zc_id = z.id
         LEFT JOIN classifications c ON c.id = a.classification_id
        WHERE z.deleted_at IS NULL AND z.status = 'complete'
          AND (a.id IS NULL OR a.area IS NULL OR a.area <= 0)`,
    )
    .all()) {
    push({
      kind: 'zc_area',
      module: 'zc',
      recordId: row.id,
      docNo: row.doc_no,
      message: row.area_id
        ? `Area row “${row.classification || 'unclassified'}” has an area of ${row.area ?? 'nothing'}.`
        : 'This certificate has no area breakdown.',
      action: null,
    })
  }
  for (const row of db
    .prepare(
      `SELECT id, doc_no, total_area FROM zoning_certificates
        WHERE deleted_at IS NULL AND status = 'complete' AND (total_area IS NULL OR total_area <= 0)`,
    )
    .all()) {
    push({
      kind: 'zc_area',
      module: 'zc',
      recordId: row.id,
      docNo: row.doc_no,
      message: `Total area is ${row.total_area ?? 'blank'} instead of a positive number.`,
      action: null,
    })
  }
  for (const row of db
    .prepare(
      `SELECT id, doc_no, area_to_classify, total_area FROM zoning_certificates
        WHERE deleted_at IS NULL AND status = 'complete'
          AND area_to_classify IS NOT NULL AND total_area IS NOT NULL AND total_area > 0
          AND area_to_classify > total_area + 0.009`,
    )
    .all()) {
    push({
      kind: 'zc_area',
      module: 'zc',
      recordId: row.id,
      docNo: row.doc_no,
      message: `Area to be classified (${Number(row.area_to_classify).toFixed(2)} sq. m.) exceeds Total Area (${Number(row.total_area).toFixed(2)} sq. m.).`,
      action: null,
    })
  }
  // Area rows that cannot add up to the area being certified.
  for (const row of db
    .prepare(
      `SELECT z.id, z.doc_no, z.total_area, z.area_to_classify,
              COALESCE(SUM(a.area), 0) AS area_sum, COUNT(a.id) AS area_rows
         FROM zoning_certificates z
         LEFT JOIN zc_area_classifications a ON a.zc_id = z.id
        WHERE z.deleted_at IS NULL AND z.status = 'complete'
        GROUP BY z.id`,
    )
    .all()) {
    if (!Number(row.area_rows)) continue
    const target = row.area_to_classify === null || row.area_to_classify === undefined ? Number(row.total_area) : Number(row.area_to_classify)
    if (Math.abs(Number(row.area_sum) - target) > 0.009) {
      push({
        kind: 'zc_area',
        module: 'zc',
        recordId: row.id,
        docNo: row.doc_no,
        message: `The area per classification adds up to ${Number(row.area_sum).toFixed(2)} sq. m., not ${target.toFixed(2)} sq. m.`,
        action: null,
      })
    }
  }
  // LC records with no usable land area.
  for (const row of db
    .prepare(
      `SELECT id, doc_no, land_area FROM locational_clearances
        WHERE deleted_at IS NULL AND status = 'complete'
          AND (land_area IS NULL OR land_area <= 0)`,
    )
    .all()) {
    push({
      kind: 'lc_area',
      module: 'lc',
      recordId: row.id,
      docNo: row.doc_no,
      message: `Land area is ${row.land_area ?? 'blank'} instead of a positive number.`,
      action: null,
    })
  }
  // An LC whose receipt date is later than its issue date.
  for (const row of db
    .prepare(
      `SELECT id, doc_no, doc_date, date_received FROM locational_clearances
        WHERE deleted_at IS NULL AND date_received IS NOT NULL AND doc_date IS NOT NULL
          AND date_received > doc_date`,
    )
    .all()) {
    push({
      kind: 'impossible_date',
      module: 'lc',
      recordId: row.id,
      docNo: row.doc_no,
      message: `Received ${row.date_received}, after the date of issue ${row.doc_date}.`,
      action: null,
    })
  }

  // Duplicate TD number across multiple ZCs.
  for (const group of db
    .prepare(
      `SELECT TRIM(d.td_no) AS td_no, COUNT(DISTINCT d.zc_id) AS certificates
         FROM zc_tax_declarations d
         JOIN zoning_certificates z ON z.id = d.zc_id AND z.deleted_at IS NULL
        WHERE d.td_no IS NOT NULL AND TRIM(d.td_no) <> ''
        GROUP BY TRIM(d.td_no)
       HAVING certificates > 1`,
    )
    .all()) {
    const first = db
      .prepare(
        `SELECT z.id, z.doc_no
           FROM zc_tax_declarations d
           JOIN zoning_certificates z ON z.id = d.zc_id AND z.deleted_at IS NULL
          WHERE TRIM(d.td_no) = ?
          ORDER BY z.id LIMIT 1`,
      )
      .get(group.td_no)
    if (first) {
      push({
        kind: 'zc_td_duplicate',
        module: 'zc',
        recordId: first.id,
        docNo: first.doc_no,
        message: `TD/Title No. "${group.td_no}" appears on ${group.certificates} zoning certificates.`,
        action: null,
      })
    }
  }
  // TD row missing classification when other rows on the same certificate have one.
  for (const row of db
    .prepare(
      `SELECT z.id, z.doc_no, d.td_no
         FROM zc_tax_declarations d
         JOIN zoning_certificates z ON z.id = d.zc_id AND z.deleted_at IS NULL
        WHERE (d.classification IS NULL OR TRIM(d.classification) = '')
          AND EXISTS (
            SELECT 1 FROM zc_tax_declarations other
             WHERE other.zc_id = d.zc_id AND other.classification IS NOT NULL AND TRIM(other.classification) <> ''
          )`,
    )
    .all()) {
    push({
      kind: 'zc_td_classification',
      module: 'zc',
      recordId: row.id,
      docNo: row.doc_no,
      message: `Tax declaration "${row.td_no}" has no classification while other declarations on this certificate do.`,
      action: null,
    })
  }

  // 3. The same receipt number on more than one record.
  for (const group of db
    .prepare(
      `SELECT TRIM(or_no) AS or_no, COUNT(DISTINCT module || ':' || record_id) AS records
         FROM payments
        WHERE or_no IS NOT NULL AND TRIM(or_no) <> ''
        GROUP BY TRIM(or_no)
       HAVING records > 1
        ORDER BY records DESC
        LIMIT 50`,
    )
    .all()) {
    const rows = db
      .prepare(
        `SELECT DISTINCT module, record_id FROM payments
          WHERE TRIM(or_no) = ? ORDER BY module, record_id`,
      )
      .all(group.or_no)
    for (const row of rows) {
      push({
        kind: 'duplicate_or',
        module: row.module,
        recordId: row.record_id,
        docNo: docNoFor(row.module, row.record_id),
        message: `Receipt ${group.or_no} also appears on ${rows
          .filter((other) => other.module !== row.module || other.record_id !== row.record_id)
          .map((other) => docNoFor(other.module, other.record_id) || `${other.module} #${other.record_id}`)
          .join(', ')}.`,
        action: null,
      })
    }
  }

  // 4. Dates that cannot be true, and approvals dated before the document.
  const dateChecks = [
    ['lc', 'locational_clearances', 'doc_date', 'clearance_approved_at'],
    ['op', 'occupancy_permits', 'date_issued', 'approved_at'],
    ['zc', 'zoning_certificates', 'date_issued', 'approved_at'],
  ]
  for (const [key, table, dateColumn, approvalColumn] of dateChecks) {
    for (const row of db
      .prepare(
        `SELECT id, doc_no, ${dateColumn} AS document_date, ${approvalColumn} AS approved_at
           FROM ${table}
          WHERE deleted_at IS NULL AND status = 'complete'`,
      )
      .all()) {
      if (key !== 'op' && row.document_date && ISO_DATE.test(row.document_date) && row.document_date > today) {
        push({
          kind: 'impossible_date',
          module: key,
          recordId: row.id,
          docNo: row.doc_no,
          message: `Document date “${row.document_date}” is in the future.`,
          action: null,
        })
      }
      if (row.document_date && !ISO_DATE.test(row.document_date)) {
        push({
          kind: 'impossible_date',
          module: key,
          recordId: row.id,
          docNo: row.doc_no,
          message: `Document date “${row.document_date}” is not a real YYYY-MM-DD date.`,
          action: null,
        })
      }
      if (
        row.document_date &&
        ISO_DATE.test(row.document_date) &&
        row.approved_at &&
        String(row.approved_at).slice(0, 10) < row.document_date
      ) {
        push({
          kind: 'impossible_date',
          module: key,
          recordId: row.id,
          docNo: row.doc_no,
          message: `Approved ${String(row.approved_at).slice(0, 10)}, before the document date ${row.document_date}.`,
          action: null,
        })
      }
    }
  }

  // 5. Occupancy permits whose linked clearance is no longer usable.
  for (const row of db
    .prepare(
      `SELECT o.id, o.doc_no, o.lc_id, o.date_issued,
              l.doc_no AS lc_no, l.doc_date, l.status AS lc_status, l.decision
         FROM occupancy_permits o
         JOIN locational_clearances l ON l.id = o.lc_id AND l.deleted_at IS NULL
        WHERE o.deleted_at IS NULL AND o.status = 'complete' AND o.manual_override = 0`,
    )
    .all()) {
    const problem = lcLinkProblem(
      { doc_no: row.lc_no, doc_date: row.doc_date, status: row.lc_status, decision: row.decision },
      row.date_issued,
    )
    if (problem) {
      push({
        kind: 'op_lc_invalid',
        module: 'op',
        recordId: row.id,
        docNo: row.doc_no,
        message: problem,
        action: null,
      })
    }
  }

  // 6. Document numbers that do not follow the office's YYYY-NNN formats.
  for (const [key, table] of [
    ['lc', 'locational_clearances'],
    ['op', 'occupancy_permits'],
    ['zc', 'zoning_certificates'],
  ]) {
    for (const row of db
      .prepare(
        `SELECT id, doc_no FROM ${table}
          WHERE deleted_at IS NULL AND status = 'complete' AND legacy_issued = 0`,
      )
      .all()) {
      if (row.doc_no && !DOC_PATTERNS[key].test(String(row.doc_no).trim())) {
        push({
          kind: 'number_format',
          module: key,
          recordId: row.id,
          docNo: row.doc_no,
          message: `Document number “${row.doc_no}” does not follow the ${key === 'zc' ? 'YYYY-ZC-NNN' : 'YYYY-NNN'} format.`,
          action: null,
        })
      }
    }
  }

  const counts = items.reduce((acc, item) => ({ ...acc, [item.kind]: (acc[item.kind] || 0) + 1 }), {})
  return { items, counts, total: items.length }
}

/** Copy the linked clearance's current details back into the permit. */
export function refreshOpSnapshot(id, user) {
  const op = db
    .prepare('SELECT * FROM occupancy_permits WHERE id = ? AND deleted_at IS NULL')
    .get(Number(id))
  if (!op) throw new HttpError(404, 'Permit not found.')
  if (!op.lc_id) throw new HttpError(422, 'This permit has no linked clearance to copy from.')
  const lc = db.prepare('SELECT * FROM locational_clearances WHERE id = ? AND deleted_at IS NULL').get(op.lc_id)
  if (!lc) throw new HttpError(422, 'The linked clearance no longer exists.')

  const next = {
    lc_no: lc.doc_no ?? null,
    lc_approval_date: lc.doc_date ?? null,
    lc_project_type: lc.project_type ?? null,
    lc_special_conditions: lc.special_conditions ?? null,
  }
  const changed = Object.entries(next).filter(([field, value]) => (op[field] ?? null) !== (value ?? null))
  if (!changed.length) return { ok: true, changed: 0 }

  tx(() => {
    db.prepare(
      `UPDATE occupancy_permits
          SET lc_no = ?, lc_approval_date = ?, lc_project_type = ?, lc_special_conditions = ?,
              manual_override = 0, version = version + 1, updated_by = ?, updated_at = ?
        WHERE id = ?`,
    ).run(next.lc_no, next.lc_approval_date, next.lc_project_type, next.lc_special_conditions, user.id, nowIso(), op.id)
    for (const [field, value] of changed) {
      recordAudit({
        entityType: 'op',
        entityId: op.id,
        action: 'update',
        field,
        oldValue: op[field] ?? null,
        newValue: value,
        userId: user.id,
      })
    }
  })
  return { ok: true, changed: changed.length }
}
