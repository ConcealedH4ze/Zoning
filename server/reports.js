/**
 * Yearly reporting aggregates, ported from the Django prototype
 * (`records/reports.py`). Collection is attributed to the record's own date —
 * the row the workbook's Total Collection column sits on — not the OR date.
 */
import ExcelJS from 'exceljs'
import { db, barangayLabel } from './db.js'
import { MODULES } from './modules.js'
import { localDateIso } from './util.js'
import { FOLLOW_UP_STATUS_LABELS, formatMonitoringConditionsText } from '../shared/monitoringConditions.js'
import { buildArtaReport } from './arta.js'

const MODULE_META = {
  lc: { table: 'locational_clearances', date: 'doc_date', owner: 'owner_name' },
  zc: { table: 'zoning_certificates', date: 'date_issued', owner: 'registered_owner' },
  op: { table: 'occupancy_permits', date: 'date_issued', owner: 'owner_name' },
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const sum = (rows, key) => rows.reduce((total, row) => total + Number(row[key] || 0), 0)
const round = (value) => Math.round(Number(value || 0) * 100) / 100

export function availableYears() {
  const years = new Set()
  for (const meta of [
    ...Object.values(MODULE_META),
    { table: 'monitoring_records', date: 'inspection_date' },
  ]) {
    const rows = db
      .prepare(
        `SELECT DISTINCT substr(${meta.date}, 1, 4) AS year FROM ${meta.table}
          WHERE deleted_at IS NULL AND ${meta.date} IS NOT NULL AND length(${meta.date}) = 10`,
      )
      .all()
    for (const row of rows) if (row.year) years.add(Number(row.year))
  }
  return [...years].sort((a, b) => b - a).filter((year) => year > 1000)
}

export function defaultYear() {
  const counts = new Map()
  for (const meta of Object.values(MODULE_META)) {
    const rows = db
      .prepare(
        `SELECT substr(${meta.date}, 1, 4) AS year, COUNT(*) AS n FROM ${meta.table}
          WHERE deleted_at IS NULL AND ${meta.date} IS NOT NULL AND length(${meta.date}) = 10
          GROUP BY year`,
      )
      .all()
    for (const row of rows) {
      const year = Number(row.year)
      if (!year || year <= 1000) continue
      counts.set(year, (counts.get(year) || 0) + Number(row.n))
    }
  }
  if (!counts.size) return new Date().getFullYear()
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
}

function collectionFor(module, year) {
  const meta = MODULE_META[module]
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS total
         FROM payments p JOIN ${meta.table} r ON r.id = p.record_id AND p.module = ?
        WHERE r.deleted_at IS NULL AND substr(r.${meta.date}, 1, 4) = ?`,
    )
    .get(module, String(year))
  return round(row.total)
}

/**
 * Receipt numbers entered on more than one record. The collection report adds
 * every encoded amount, so a reused OR silently inflates the year; this block
 * names the extra amount and the records involved without changing the totals
 * the office already reconciles to.
 */
export function receiptReconciliation(year) {
  const records = db
    .prepare(
      `WITH records AS (
         SELECT 'lc' AS module, id, doc_no, doc_date AS date FROM locational_clearances WHERE deleted_at IS NULL
         UNION ALL
         SELECT 'zc', id, doc_no, date_issued FROM zoning_certificates WHERE deleted_at IS NULL
         UNION ALL
         SELECT 'op', id, doc_no, date_issued FROM occupancy_permits WHERE deleted_at IS NULL
       )
       SELECT p.module, p.record_id, TRIM(p.or_no) AS or_no, p.amount, r.doc_no
         FROM payments p
         JOIN records r ON r.module = p.module AND r.id = p.record_id
        WHERE p.or_no IS NOT NULL AND TRIM(p.or_no) <> '' AND substr(r.date, 1, 4) = ?
        ORDER BY TRIM(p.or_no), p.module, p.record_id, p.id`,
    )
    .all(String(year))
  const groups = new Map()
  for (const row of records) {
    const key = row.or_no
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({
      module: row.module,
      recordId: Number(row.record_id),
      docNo: row.doc_no || '',
      amount: round(row.amount),
    })
  }
  const duplicates = []
  let duplicateTotal = 0
  for (const [orNo, rows] of groups) {
    if (rows.length < 2) continue
    const total = round(rows.reduce((sumValue, row) => sumValue + Number(row.amount || 0), 0))
    const extra = round(total - Number(rows[0].amount || 0))
    duplicateTotal = round(duplicateTotal + extra)
    duplicates.push({ or_no: orNo, amount: total, extra, records: rows })
  }
  duplicates.sort((a, b) => b.extra - a.extra || a.or_no.localeCompare(b.or_no))
  return { duplicateTotal, duplicates: duplicates.slice(0, 100), count: duplicates.length }
}

export function collectionTotals(year) {
  return {
    lc: collectionFor('lc', year),
    zc: collectionFor('zc', year),
    op: collectionFor('op', year),
  }
}

function monthlyFor(module, year) {
  const meta = MODULE_META[module]
  const rows = db
    .prepare(
      `SELECT substr(r.${meta.date}, 6, 2) AS month, COALESCE(SUM(p.amount), 0) AS total
         FROM payments p JOIN ${meta.table} r ON r.id = p.record_id AND p.module = ?
        WHERE r.deleted_at IS NULL AND substr(r.${meta.date}, 1, 4) = ?
        GROUP BY month`,
    )
    .all(module, String(year))
  return new Map(rows.map((row) => [Number(row.month), round(row.total)]))
}

export function monthlyCollection(year) {
  const sums = { lc: monthlyFor('lc', year), zc: monthlyFor('zc', year), op: monthlyFor('op', year) }
  return MONTHS.map((name, index) => {
    const month = index + 1
    const row = {
      month,
      name,
      lc: sums.lc.get(month) || 0,
      zc: sums.zc.get(month) || 0,
      op: sums.op.get(month) || 0,
    }
    row.total = round(row.lc + row.zc + row.op)
    return row
  })
}

export function undatedSummary() {
  const counts = {}
  const totals = {}
  for (const [module, meta] of Object.entries(MODULE_META)) {
    counts[module] = Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM ${meta.table}
            WHERE deleted_at IS NULL AND (${meta.date} IS NULL OR TRIM(${meta.date}) = '')`,
        )
        .get().n,
    )
    totals[module] = round(
      db
        .prepare(
          `SELECT COALESCE(SUM(p.amount), 0) AS total
             FROM payments p JOIN ${meta.table} r ON r.id = p.record_id AND p.module = ?
            WHERE r.deleted_at IS NULL AND (r.${meta.date} IS NULL OR TRIM(r.${meta.date}) = '')`,
        )
        .get(module).total,
    )
  }
  return { counts, totals, total: round(totals.lc + totals.zc + totals.op) }
}

function otherYears(year) {
  const rows = []
  for (const candidate of availableYears()) {
    if (candidate === Number(year)) continue
    const totals = collectionTotals(candidate)
    const counts = {}
    for (const meta of Object.values(MODULE_META)) {
      counts[Object.keys(MODULE_META).find((key) => MODULE_META[key] === meta)] = Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM ${meta.table}
              WHERE deleted_at IS NULL AND substr(${meta.date}, 1, 4) = ?`,
          )
          .get(String(candidate)).n,
      )
    }
    const total = round(totals.lc + totals.zc + totals.op)
    if (total || Object.values(counts).some(Boolean)) {
      rows.push({ year: candidate, ...totals, ...counts, total, count: Object.values(counts).reduce((a, b) => a + b, 0) })
    }
  }
  return rows
}

function collectionByBarangay(year) {
  const rows = new Map()
  const add = (label, module, amount) => {
    const key = label || 'Unassigned'
    const row = rows.get(key) || { label: key, lc: 0, zc: 0, op: 0, total: 0 }
    row[module] = round(row[module] + Number(amount || 0))
    row.total = round(row.lc + row.zc + row.op)
    rows.set(key, row)
  }
  // LC and ZC carry their own barangay.
  for (const [module, table, dateCol] of [
    ['lc', 'locational_clearances', 'doc_date'],
    ['zc', 'zoning_certificates', 'date_issued'],
  ]) {
    const list = db
      .prepare(
        `SELECT b.number AS no, b.name AS name, COALESCE(SUM(p.amount), 0) AS total
           FROM payments p JOIN ${table} r ON r.id = p.record_id AND p.module = ?
           LEFT JOIN barangays b ON b.id = r.barangay_id
          WHERE r.deleted_at IS NULL AND substr(r.${dateCol}, 1, 4) = ?
          GROUP BY r.barangay_id`,
      )
      .all(module, String(year))
    for (const row of list) add(barangayLabel({ brgy_no: row.no, brgy_name: row.name }), module, row.total)
  }
  // Occupancy permits are attributed through their linked LC.
  const opRows = db
    .prepare(
      `SELECT b.number AS no, b.name AS name, r.lc_id, COALESCE(SUM(p.amount), 0) AS total
         FROM payments p JOIN occupancy_permits r ON r.id = p.record_id AND p.module = 'op'
         LEFT JOIN locational_clearances lc ON lc.id = r.lc_id
         LEFT JOIN barangays b ON b.id = lc.barangay_id
        WHERE r.deleted_at IS NULL AND substr(r.date_issued, 1, 4) = ?
        GROUP BY b.id, (r.lc_id IS NULL)`,
    )
    .all(String(year))
  for (const row of opRows) {
    add(row.lc_id ? barangayLabel({ brgy_no: row.no, brgy_name: row.name }) : 'Unassigned (OP without an LC)', 'op', row.total)
  }
  return {
    rows: [...rows.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)),
    totals: {
      lc: round([...rows.values()].reduce((sum, row) => sum + row.lc, 0)),
      zc: round([...rows.values()].reduce((sum, row) => sum + row.zc, 0)),
      op: round([...rows.values()].reduce((sum, row) => sum + row.op, 0)),
    },
  }
}

function collectionByClassification(year) {
  const rows = new Map()
  const add = (label, module, amount) => {
    const key = label || 'Unclassified'
    const row = rows.get(key) || { label: key, lc: 0, zc: 0, total: 0 }
    row[module] = round(row[module] + Number(amount || 0))
    row.total = round(row.lc + row.zc)
    rows.set(key, row)
  }
  for (const [module, table, dateCol, column] of [
    ['lc', 'locational_clearances', 'doc_date', 'classification_id'],
    ['zc', 'zoning_certificates', 'date_issued', 'existing_classification_id'],
  ]) {
    const list = db
      .prepare(
        `SELECT c.name AS label, COALESCE(SUM(p.amount), 0) AS total
           FROM payments p JOIN ${table} r ON r.id = p.record_id AND p.module = ?
           LEFT JOIN classifications c ON c.id = r.${column}
          WHERE r.deleted_at IS NULL AND substr(r.${dateCol}, 1, 4) = ?
          GROUP BY r.${column}`,
      )
      .all(module, String(year))
    for (const row of list) add(row.label, module, row.total)
  }
  return { rows: [...rows.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)) }
}

/**
 * A place changing its zoning classification over time.
 *
 * A place is identified the way the office files it: the lot number inside its
 * barangay. Each clearance (its "Zoning Classification") and each zoning
 * certificate (its "Existing Classification per Zoning Ordinance") is a dated
 * statement about that place, so ordering them by date and comparing each
 * statement with the one before it shows reclassification without any extra
 * bookkeeping — the history is already in the records.
 */
export function reclassificationLog(year) {
  const rows = db
    .prepare(
      `SELECT * FROM (
         SELECT 'lc' AS module, r.id AS id, r.doc_no AS doc_no, r.doc_date AS date,
                r.owner_name AS owner_name, r.lot_no AS lot_no,
                b.number AS brgy_no, b.name AS brgy_name, c.name AS classification
           FROM locational_clearances r
           LEFT JOIN barangays b ON b.id = r.barangay_id
           LEFT JOIN classifications c ON c.id = r.classification_id
          WHERE r.deleted_at IS NULL
         UNION ALL
         SELECT 'zc', r.id, r.doc_no, r.date_issued,
                r.registered_owner, r.lot_no,
                b.number, b.name, c.name
           FROM zoning_certificates r
           LEFT JOIN barangays b ON b.id = r.barangay_id
           LEFT JOIN classifications c ON c.id = r.existing_classification_id
          WHERE r.deleted_at IS NULL
       ) ORDER BY date, module, id`,
    )
    .all()

  const norm = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  const latest = new Map()
  const changes = []
  for (const row of rows) {
    const lot = norm(row.lot_no)
    const classification = row.classification ? String(row.classification).trim() : ''
    if (!lot || !classification || !row.date) continue
    const key = `${norm(row.brgy_no)}|${lot}`
    const previous = latest.get(key)
    if (previous && norm(previous.classification) !== norm(classification)) {
      changes.push({
        key,
        barangay: barangayLabel({ brgy_no: row.brgy_no, brgy_name: row.brgy_name }) || 'Unassigned',
        lot_no: String(row.lot_no).trim(),
        from: {
          classification: previous.classification,
          docNo: previous.doc_no,
          module: previous.module,
          recordId: Number(previous.id),
          date: previous.date,
        },
        to: {
          classification,
          docNo: row.doc_no,
          module: row.module,
          recordId: Number(row.id),
          date: row.date,
        },
        owner_name: row.owner_name || previous.owner_name || '',
      })
    }
    latest.set(key, { ...row, classification })
  }

  changes.sort((a, b) => b.to.date.localeCompare(a.to.date) || a.lot_no.localeCompare(b.lot_no))
  const inYear = changes.filter((change) => change.to.date.slice(0, 4) === String(year))

  // The chart groups this year's changes by barangay, so it is built from the
  // full set rather than the capped table rows.
  const grouped = new Map()
  for (const change of inYear) {
    const entry = grouped.get(change.barangay) || { label: change.barangay, count: 0, places: new Set() }
    entry.count += 1
    entry.places.add(change.key)
    grouped.set(change.barangay, entry)
  }
  const byBarangay = [...grouped.values()]
    .map((entry) => ({ label: entry.label, count: entry.count, places: entry.places.size }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))

  return {
    count: inYear.length,
    allCount: changes.length,
    rows: inYear.slice(0, 100),
    byBarangay,
    places: new Set(changes.map((change) => change.key)).size,
  }
}

function countsByBarangay(year) {
  const rows = new Map()
  const add = (label, module) => {
    const key = label || 'Unassigned'
    const row = rows.get(key) || { label: key, lc: 0, zc: 0, op: 0, total: 0 }
    row[module] += 1
    row.total += 1
    rows.set(key, row)
  }
  for (const [module, table, dateCol] of [
    ['lc', 'locational_clearances', 'doc_date'],
    ['zc', 'zoning_certificates', 'date_issued'],
  ]) {
    const list = db
      .prepare(
        `SELECT b.number AS no, b.name AS name, COUNT(*) AS n
           FROM ${table} r LEFT JOIN barangays b ON b.id = r.barangay_id
          WHERE r.deleted_at IS NULL AND substr(r.${dateCol}, 1, 4) = ?
          GROUP BY r.barangay_id`,
      )
      .all(String(year))
    for (const row of list) {
      for (let index = 0; index < Number(row.n); index += 1) {
        add(barangayLabel({ brgy_no: row.no, brgy_name: row.name }), module)
      }
    }
  }
  const opRows = db
    .prepare(
      `SELECT b.number AS no, b.name AS name, r.lc_id, COUNT(*) AS n
         FROM occupancy_permits r
         LEFT JOIN locational_clearances lc ON lc.id = r.lc_id
         LEFT JOIN barangays b ON b.id = lc.barangay_id
        WHERE r.deleted_at IS NULL AND substr(r.date_issued, 1, 4) = ?
        GROUP BY b.id, (r.lc_id IS NULL)`,
    )
    .all(String(year))
  for (const row of opRows) {
    const label = row.lc_id ? barangayLabel({ brgy_no: row.no, brgy_name: row.name }) : 'Unassigned (OP without an LC)'
    for (let index = 0; index < Number(row.n); index += 1) add(label, 'op')
  }
  return { rows: [...rows.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)) }
}

function projectTypeCounts(year) {
  const rows = new Map()
  const add = (label, module) => {
    const key = label || '(no project type)'
    const row = rows.get(key) || { label: key, lc: 0, op: 0, total: 0 }
    row[module] += 1
    row.total = row.lc + row.op
    rows.set(key, row)
  }
  for (const [label, n] of db
    .prepare(
      `SELECT COALESCE(project_type, '(no project type)') AS label, COUNT(*) AS n
         FROM locational_clearances WHERE deleted_at IS NULL AND substr(doc_date, 1, 4) = ?
        GROUP BY project_type`,
    )
    .all(String(year))
    .map((row) => [row.label, Number(row.n)])) {
    for (let index = 0; index < n; index += 1) add(label, 'lc')
  }
  for (const [label, n] of db
    .prepare(
      `SELECT COALESCE(lc.project_type, '(no project type)') AS label, COUNT(*) AS n
         FROM occupancy_permits r LEFT JOIN locational_clearances lc ON lc.id = r.lc_id
        WHERE r.deleted_at IS NULL AND substr(r.date_issued, 1, 4) = ?
        GROUP BY lc.project_type`,
    )
    .all(String(year))
    .map((row) => [row.label, Number(row.n)])) {
    for (let index = 0; index < n; index += 1) add(label, 'op')
  }
  return { rows: [...rows.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)) }
}

export function pendingOp(year) {
  const rows = db
    .prepare(
      `SELECT r.id, r.doc_no, r.owner_name, r.doc_date
         FROM locational_clearances r
        WHERE r.deleted_at IS NULL AND r.status = 'complete' AND r.decision = 'Granted'
          AND substr(r.doc_date, 1, 4) = ?
          AND NOT EXISTS (SELECT 1 FROM occupancy_permits o WHERE o.lc_id = r.id AND o.deleted_at IS NULL)
        ORDER BY r.doc_date`,
    )
    .all(String(year))
  return { count: rows.length, rows }
}

function decisionCounts(year) {
  const rows = db
    .prepare(
      `SELECT decision, COUNT(*) AS n FROM locational_clearances
        WHERE deleted_at IS NULL AND substr(doc_date, 1, 4) = ?
        GROUP BY decision`,
    )
    .all(String(year))
  const counts = { Granted: 0, Denied: 0, Undecided: 0 }
  for (const row of rows) {
    const key = row.decision === 'Granted' ? 'Granted' : row.decision === 'Denied' ? 'Denied' : 'Undecided'
    counts[key] += Number(row.n)
  }
  return counts
}

function recordCounts(year) {
  const counts = {}
  for (const [module, meta] of Object.entries(MODULE_META)) {
    counts[module] = Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM ${meta.table}
            WHERE deleted_at IS NULL AND substr(${meta.date}, 1, 4) = ?`,
        )
        .get(String(year)).n,
    )
  }
  return counts
}

function inspectionStatus(year) {
  const total = Number(
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM locational_clearances
          WHERE deleted_at IS NULL AND substr(doc_date, 1, 4) = ?`,
      )
      .get(String(year)).n,
  )
  const withRemarks = Number(
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM locational_clearances
          WHERE deleted_at IS NULL AND substr(doc_date, 1, 4) = ?
            AND inspection_remarks IS NOT NULL AND TRIM(inspection_remarks) <> ''`,
      )
      .get(String(year)).n,
  )
  return { total, withRemarks, withoutRemarks: total - withRemarks }
}

function monitoringReport(year) {
  const yearStr = String(year)
  const today = localDateIso()
  const summary = db
    .prepare(
      `SELECT COUNT(*) AS inspections,
              COALESCE(SUM(CASE WHEN decision = 'Compliant' THEN 1 ELSE 0 END), 0) AS compliant,
              COALESCE(SUM(CASE WHEN decision = 'Non-compliant' THEN 1 ELSE 0 END), 0) AS non_compliant,
              COALESCE(SUM(CASE WHEN follow_up_status = 'for_follow_up' THEN 1 ELSE 0 END), 0) AS open_follow_ups,
              COALESCE(SUM(CASE WHEN follow_up_status = 'for_follow_up' AND follow_up_date IS NOT NULL AND follow_up_date < ? THEN 1 ELSE 0 END), 0) AS overdue,
              COALESCE(SUM(CASE WHEN follow_up_status = 'resolved' THEN 1 ELSE 0 END), 0) AS resolved
         FROM monitoring_records
        WHERE deleted_at IS NULL AND substr(inspection_date, 1, 4) = ?`,
    )
    .get(today, yearStr)

  const byInspector = db
    .prepare(
      `SELECT COALESCE(u.name, 'Unassigned') AS name,
              COUNT(*) AS inspections,
              COALESCE(SUM(CASE WHEN r.decision = 'Non-compliant' THEN 1 ELSE 0 END), 0) AS non_compliant
         FROM monitoring_records r
         LEFT JOIN users u ON u.id = r.inspector_id
        WHERE r.deleted_at IS NULL AND substr(r.inspection_date, 1, 4) = ?
        GROUP BY r.inspector_id
        ORDER BY inspections DESC, name COLLATE NOCASE ASC`,
    )
    .all(yearStr)
    .map((row) => ({
      name: row.name,
      inspections: Number(row.inspections || 0),
      nonCompliant: Number(row.non_compliant || 0),
    }))

  const byBarangay = db
    .prepare(
      `SELECT b.number AS brgy_no, b.name AS brgy_name,
              COUNT(*) AS inspections,
              COALESCE(SUM(CASE WHEN r.decision = 'Non-compliant' THEN 1 ELSE 0 END), 0) AS non_compliant
         FROM monitoring_records r
         LEFT JOIN barangays b ON b.id = r.barangay_id
        WHERE r.deleted_at IS NULL AND substr(r.inspection_date, 1, 4) = ?
        GROUP BY r.barangay_id
        ORDER BY inspections DESC, b.number COLLATE NOCASE ASC, b.name COLLATE NOCASE ASC`,
    )
    .all(yearStr)
    .map((row) => ({
      barangay: barangayLabel(row) || 'Unassigned',
      inspections: Number(row.inspections || 0),
      nonCompliant: Number(row.non_compliant || 0),
    }))

  const monthRows = db
    .prepare(
      `SELECT substr(inspection_date, 1, 7) AS month,
              COUNT(*) AS inspections,
              COALESCE(SUM(CASE WHEN decision = 'Compliant' THEN 1 ELSE 0 END), 0) AS compliant,
              COALESCE(SUM(CASE WHEN decision = 'Non-compliant' THEN 1 ELSE 0 END), 0) AS non_compliant
         FROM monitoring_records
        WHERE deleted_at IS NULL AND substr(inspection_date, 1, 4) = ?
        GROUP BY month`,
    )
    .all(yearStr)
  const monthMap = new Map(monthRows.map((row) => [row.month, row]))
  const byMonth = MONTHS.map((_, index) => {
    const monthKey = `${yearStr}-${String(index + 1).padStart(2, '0')}`
    const row = monthMap.get(monthKey)
    return {
      month: monthKey,
      inspections: Number(row?.inspections || 0),
      compliant: Number(row?.compliant || 0),
      nonCompliant: Number(row?.non_compliant || 0),
    }
  })

  return {
    inspections: Number(summary.inspections || 0),
    compliant: Number(summary.compliant || 0),
    nonCompliant: Number(summary.non_compliant || 0),
    openFollowUps: Number(summary.open_follow_ups || 0),
    overdue: Number(summary.overdue || 0),
    resolved: Number(summary.resolved || 0),
    byInspector,
    byBarangay,
    byMonth,
  }
}

export function buildReport(yearInput) {
  const year = Number(yearInput) || defaultYear()
  const totals = collectionTotals(year)
  const monthly = monthlyCollection(year)
  const undated = undatedSummary()
  const other = otherYears(year)
  const otherCollectionTotal = round(other.reduce((total, row) => total + row.total, 0))
  const grandTotal = round(totals.lc + totals.zc + totals.op)
  const barangays = collectionByBarangay(year)
  return {
    year,
    years: availableYears(),
    totals,
    grandTotal,
    monthly,
    monthlyTotals: {
      lc: round(sum(monthly, 'lc')),
      zc: round(sum(monthly, 'zc')),
      op: round(sum(monthly, 'op')),
      total: round(sum(monthly, 'total')),
    },
    undated,
    otherYears: other,
    otherCollectionTotal,
    allTimeTotal: round(grandTotal + undated.total + otherCollectionTotal),
    barangays,
    classifications: collectionByClassification(year),
    reclassifications: reclassificationLog(year),
    decisions: decisionCounts(year),
    records: recordCounts(year),
    barangayCounts: countsByBarangay(year),
    projectTypes: projectTypeCounts(year),
    inspections: inspectionStatus(year),
    monitoring: monitoringReport(year),
    pendingOp: pendingOp(year),
    receipts: receiptReconciliation(year),
    arta: buildArtaReport(year),
    reconciliation: {
      yearTotal: grandTotal,
      undatedTotal: undated.total,
      otherYearsTotal: otherCollectionTotal,
      allTimeTotal: round(grandTotal + undated.total + otherCollectionTotal),
    },
  }
}

export function exportRows(module, year) {
  const mod = MODULES[module]
  const dateCol = module === 'monitoring' ? 'r.inspection_date' : `r.${MODULE_META[module].date}`
  const where =
    year === 'undated'
      ? `(${dateCol} IS NULL OR TRIM(${dateCol}) = '')`
      : `substr(${dateCol}, 1, 4) = ?`
  const args = year === 'undated' ? [] : [String(year)]
  const rows = db
    .prepare(
      `${mod.selectSql} ${mod.fromSql}
        WHERE r.deleted_at IS NULL AND ${where}
        ORDER BY ${dateCol}, r.id`,
    )
    .all(...args)
  if (module === 'zc' && rows.length) {
    const placeholders = rows.map(() => '?').join(', ')
    const areas = db
      .prepare(
        `SELECT a.zc_id, a.area, c.name FROM zc_area_classifications a
           LEFT JOIN classifications c ON c.id = a.classification_id
          WHERE a.zc_id IN (${placeholders}) ORDER BY a.sort_order, a.id`,
      )
      .all(...rows.map((row) => row.id))
    const grouped = new Map()
    for (const area of areas) {
      const list = grouped.get(area.zc_id) || []
      list.push(`${area.name || 'Unclassified'}: ${Number(area.area || 0).toFixed(2)}`)
      grouped.set(area.zc_id, list)
    }
    for (const row of rows) row.area_breakdown = (grouped.get(row.id) || []).join('; ')
  }
  return rows
}

function exportValue(module, row, column) {
  if (column.key === 'location') return barangayLabel({ brgy_no: row.brgy_no, brgy_name: row.brgy_name }) || ''
  if (column.key === 'area_breakdown') return row.area_breakdown || ''
  if (column.key === 'area_to_classify') {
    const effective = row.area_to_classify ?? row.total_area
    return effective === null || effective === undefined ? '' : Number(effective)
  }
  if (column.key === 'source_label') {
    const docNo = row.source_live_doc_no || row.source_doc_no || null
    if (!row.source_module) return ''
    return docNo ? `${String(row.source_module).toUpperCase()} ${docNo}` : `${String(row.source_module).toUpperCase()} #${row.source_record_id}`
  }
  if (column.key === 'follow_up_status_label') {
    return row.follow_up_status ? FOLLOW_UP_STATUS_LABELS[row.follow_up_status] || row.follow_up_status : ''
  }
  if (column.key === 'conditions_text') {
    return formatMonitoringConditionsText(row.conditions_json)
  }
  const value = row[column.key]
  if (value === null || value === undefined) return ''
  if (column.type === 'number') return Number(value)
  return String(value)
}

export async function buildReportExport(module, year) {
  const mod = MODULES[module]
  const rows = exportRows(module, year)
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'OCPDC Zoning'
  const label = year === 'undated' ? 'Undated' : String(year)
  const sheet = workbook.addWorksheet(`${mod.label.slice(0, 24)} ${label}`.slice(0, 31))
  const headers = [...mod.exportColumns.map((column) => column.label), 'QR Code']
  sheet.addRow(headers)
  sheet.getRow(1).font = { bold: true }
  for (const row of rows) {
    sheet.addRow([...mod.exportColumns.map((column) => exportValue(module, row, column)), ''])
  }
  const widths = mod.exportColumns.map((column) => ({
    width: Math.min(48, Math.max(12, column.label.length + 2)),
  }))
  widths.push({ width: 18 })
  sheet.columns = widths
  if (module === 'lc') {
    const total = round(rows.reduce((sum, row) => sum + Number(row.amount_paid || 0), 0))
    const totalRow = sheet.addRow(['TOTAL COLLECTION', '', '', '', '', '', '', '', '', '', '', '', '', total])
    totalRow.font = { bold: true }
  }
  if (year !== 'undated' && module !== 'monitoring') {
    const receipts = receiptReconciliation(year)
    if (receipts.duplicates.length) {
      const check = workbook.addWorksheet('Receipt check')
      check.addRow(['OR No.', 'Module', 'Document', 'Amount'])
      check.getRow(1).font = { bold: true }
      for (const duplicate of receipts.duplicates) {
        for (const row of duplicate.records) {
          check.addRow([duplicate.or_no, row.module.toUpperCase(), row.docNo, row.amount])
        }
      }
      check.addRow(['DUPLICATE OR TOTAL', '', '', receipts.duplicateTotal])
      check.columns = [{ width: 22 }, { width: 12 }, { width: 24 }, { width: 14 }]
    }
  }
  return {
    buffer: await workbook.xlsx.writeBuffer(),
    filename: `Laoag_${mod.plural.replace(/\s+/g, '_')}_${label}.xlsx`,
    count: rows.length,
  }
}
