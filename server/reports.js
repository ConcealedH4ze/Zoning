/**
 * Yearly reporting aggregates, ported from the Django prototype
 * (`records/reports.py`). Collection is attributed to the record's own date —
 * the row the workbook's Total Collection column sits on — not the OR date.
 */
import ExcelJS from 'exceljs'
import { db } from './db.js'
import { MODULES } from './modules.js'
import { barangayLabel } from './db.js'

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
  for (const meta of Object.values(MODULE_META)) {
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
    decisions: decisionCounts(year),
    records: recordCounts(year),
    barangayCounts: countsByBarangay(year),
    projectTypes: projectTypeCounts(year),
    inspections: inspectionStatus(year),
    pendingOp: pendingOp(year),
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
  const meta = MODULE_META[module]
  const where =
    year === 'undated'
      ? `(${meta.date} IS NULL OR TRIM(${meta.date}) = '')`
      : `substr(${meta.date}, 1, 4) = ?`
  const args = year === 'undated' ? [] : [String(year)]
  const rows = db
    .prepare(
      `${mod.selectSql} ${mod.fromSql}
        WHERE r.deleted_at IS NULL AND ${where}
        ORDER BY ${meta.date}, r.id`,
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
  return {
    buffer: await workbook.xlsx.writeBuffer(),
    filename: `Laoag_${mod.plural.replace(/\s+/g, '_')}_${label}.xlsx`,
    count: rows.length,
  }
}
