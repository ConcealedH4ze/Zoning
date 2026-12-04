/**
 * ARTA compliance reporting (R.A. 11032).
 *
 * The cohort is the year the application was received, so "applications
 * received in 2026" stays stable as records are released. Only records with a
 * service type and a receipt date carry a clock; the rest are reported as not
 * tracked rather than assumed compliant.
 */
import ExcelJS from 'exceljs'
import { db } from './db.js'
import { localDateIso } from './util.js'
import { holidaysForEngine, getServiceTargets } from './serviceCalendar.js'
import {
  SERVICE_TYPE_LABELS,
  SERVICE_TYPES,
  SERVICE_STATE_LABELS,
  serviceClock,
  workingDaysBetween,
} from '../shared/serviceClock.js'

const MODULES = {
  lc: { table: 'locational_clearances', date: 'doc_date', owner: 'owner_name', label: 'Locational Clearance' },
  op: { table: 'occupancy_permits', date: 'date_issued', owner: 'owner_name', label: 'Occupancy Permit' },
  zc: { table: 'zoning_certificates', date: 'date_issued', owner: 'registered_owner', label: 'Zoning Certificate' },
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

const round1 = (value) => Math.round(Number(value || 0) * 10) / 10

function rowsForYear(year) {
  const yearText = String(year)
  const rows = []
  for (const [module, meta] of Object.entries(MODULES)) {
    const list = db
      .prepare(
        `SELECT '${module}' AS module, id, doc_no, ${meta.owner} AS owner,
                date_received, due_date, released_date, service_type, status, ${meta.date} AS document_date
           FROM ${meta.table}
          WHERE deleted_at IS NULL AND date_received IS NOT NULL AND service_type IS NOT NULL
            AND substr(date_received, 1, 4) = ?
          ORDER BY date_received, id`,
      )
      .all(yearText)
    for (const row of list) rows.push(row)
  }
  return rows
}

function notTrackedForYear(year) {
  const yearText = String(year)
  const counts = {}
  for (const [module, meta] of Object.entries(MODULES)) {
    counts[module] = Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM ${meta.table}
            WHERE deleted_at IS NULL AND substr(${meta.date}, 1, 4) = ?
              AND (service_type IS NULL OR date_received IS NULL)`,
        )
        .get(yearText).n || 0,
    )
  }
  return {
    counts,
    total: Object.values(counts).reduce((sum, value) => sum + value, 0),
  }
}

export function buildArtaReport(yearInput) {
  const year = Number(yearInput) || new Date().getFullYear()
  const today = localDateIso()
  const holidays = holidaysForEngine()
  const targets = getServiceTargets()
  const rows = rowsForYear(year).map((row) => {
    const clock = serviceClock(row, today, holidays, targets)
    const released = Boolean(row.released_date)
    const lateDays = released && row.due_date ? workingDaysBetween(row.due_date, row.released_date, holidays) : null
    const workingDays = released ? workingDaysBetween(row.date_received, row.released_date, holidays) : null
    return {
      module: row.module,
      moduleLabel: MODULES[row.module].label,
      id: Number(row.id),
      doc_no: row.doc_no || '',
      owner: row.owner || '',
      dateReceived: row.date_received,
      dueDate: row.due_date || '',
      releasedDate: row.released_date || '',
      serviceType: row.service_type,
      serviceLabel: SERVICE_TYPE_LABELS[row.service_type] || row.service_type,
      state: clock.state,
      stateLabel: SERVICE_STATE_LABELS[clock.state] || clock.state,
      lateDays: lateDays !== null && lateDays > 0 ? lateDays : 0,
      workingDays: workingDays !== null ? Math.max(0, workingDays) : null,
    }
  })

  const released = rows.filter((row) => row.releasedDate)
  const late = released.filter((row) => row.lateDays > 0)
  const onTime = released.length - late.length
  const open = rows.filter((row) => !row.releasedDate)
  const overdueNow = open.filter((row) => row.state === 'overdue')
  const notTracked = notTrackedForYear(year)
  const workingDaysTotal = released.reduce((sum, row) => sum + Number(row.workingDays || 0), 0)

  const group = (keyOf) => {
    const map = new Map()
    for (const row of rows) {
      const key = keyOf(row)
      const entry = map.get(key) || {
        key,
        label: MODULES[key]?.label || SERVICE_TYPE_LABELS[key] || key,
        received: 0,
        released: 0,
        onTime: 0,
        late: 0,
        open: 0,
        overdueNow: 0,
      }
      entry.received += 1
      if (row.releasedDate) {
        entry.released += 1
        if (row.lateDays > 0) entry.late += 1
        else entry.onTime += 1
      } else {
        entry.open += 1
        if (row.state === 'overdue') entry.overdueNow += 1
      }
      map.set(key, entry)
    }
    return [...map.values()].sort((a, b) => b.received - a.received || a.label.localeCompare(b.label))
  }

  const byMonth = MONTHS.map((name, index) => {
    const monthKey = `${String(year)}-${String(index + 1).padStart(2, '0')}`
    const monthRows = rows.filter((row) => String(row.dateReceived).slice(0, 7) === monthKey)
    const monthReleased = monthRows.filter((row) => row.releasedDate)
    return {
      month: monthKey,
      name,
      received: monthRows.length,
      released: monthReleased.length,
      onTime: monthReleased.filter((row) => row.lateDays === 0).length,
      late: monthReleased.filter((row) => row.lateDays > 0).length,
      open: monthRows.filter((row) => !row.releasedDate).length,
    }
  })

  const lateRows = [...rows]
    .filter((row) => (!row.releasedDate && row.state === 'overdue') || row.lateDays > 0)
    .sort((a, b) => (b.lateDays || 0) - (a.lateDays || 0) || a.dueDate.localeCompare(b.dueDate))
    .slice(0, 100)

  return {
    year,
    received: rows.length,
    released: released.length,
    onTime,
    late: late.length,
    open: open.length,
    overdueNow: overdueNow.length,
    notTracked: notTracked.total,
    notTrackedByModule: notTracked.counts,
    onTimeRate: released.length ? Math.round((onTime / released.length) * 1000) / 10 : null,
    averageWorkingDays: released.length ? round1(workingDaysTotal / released.length) : null,
    byModule: group((row) => row.module),
    byServiceType: group((row) => row.serviceType),
    byMonth,
    lateRows,
    serviceTypes: SERVICE_TYPES,
  }
}

export async function buildArtaExport(yearInput) {
  const report = buildArtaReport(yearInput)
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'OCPDC Zoning'

  const summary = workbook.addWorksheet('Summary')
  summary.columns = [{ width: 34 }, { width: 18 }]
  summary.addRow([`ARTA service compliance — ${report.year}`])
  summary.getRow(1).font = { bold: true, size: 14 }
  summary.addRow(['Source: date of receipt, working days Monday–Friday less the office holiday list.'])
  summary.addRow([])
  const lines = [
    ['Applications with a clock', report.received],
    ['Released', report.released],
    ['Released on time', report.onTime],
    ['Released late', report.late],
    ['Still in process', report.open],
    ['Overdue now', report.overdueNow],
    ['On-time rate (%)', report.onTimeRate === null ? '' : report.onTimeRate],
    ['Average working days to release', report.averageWorkingDays === null ? '' : report.averageWorkingDays],
    ['Not tracked (no service type or receipt date)', report.notTracked],
  ]
  for (const line of lines) summary.addRow(line)
  summary.addRow([])
  summary.addRow(['By module', 'Received', 'Released', 'On time', 'Late', 'Open', 'Overdue now'])
  summary.getRow(summary.rowCount).font = { bold: true }
  for (const row of report.byModule) {
    summary.addRow([row.label, row.received, row.released, row.onTime, row.late, row.open, row.overdueNow])
  }
  summary.addRow([])
  summary.addRow(['By service type', 'Received', 'Released', 'On time', 'Late', 'Open', 'Overdue now'])
  summary.getRow(summary.rowCount).font = { bold: true }
  for (const row of report.byServiceType) {
    summary.addRow([row.label, row.received, row.released, row.onTime, row.late, row.open, row.overdueNow])
  }

  const detail = workbook.addWorksheet('Late and overdue')
  detail.addRow([
    'Module',
    'Document',
    'Owner',
    'Service type',
    'Received',
    'Due',
    'Released',
    'Working days late',
    'State',
  ])
  detail.getRow(1).font = { bold: true }
  for (const row of report.lateRows) {
    detail.addRow([
      row.module.toUpperCase(),
      row.doc_no,
      row.owner,
      row.serviceLabel,
      row.dateReceived,
      row.dueDate,
      row.releasedDate,
      row.lateDays,
      row.stateLabel,
    ])
  }
  detail.columns = [
    { width: 9 },
    { width: 20 },
    { width: 28 },
    { width: 18 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 16 },
    { width: 18 },
  ]

  return {
    buffer: await workbook.xlsx.writeBuffer(),
    filename: `Laoag_ARTA_Compliance_${report.year}.xlsx`,
    count: report.lateRows.length,
  }
}
