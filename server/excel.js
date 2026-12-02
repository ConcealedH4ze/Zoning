import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import ExcelJS from 'exceljs'
import { MODULES, allRecords, createRecord, zaOnlyFieldsFor, deriveStatus } from './modules.js'
import { config } from './config.js'
import { db, tx } from './db.js'
import {
  previewNewBarangays,
  createApprovedBarangay,
  parseBarangayText,
  findBarangayByName,
  findBarangayByPair,
  listBarangaysByNumber,
  isValidBarangayNumber,
  suggestNearMatchBarangay,
} from './barangays.js'
import { recordAudit } from './audit.js'
import { HttpError, localDateIso, normalizeDocNo, nowIso } from './util.js'

export const BULK_FILL_ALLOW_LIST = {
  lc: ['project_type', 'special_conditions', 'inspection_remarks'],
  op: ['lc_project_type', 'lc_special_conditions'],
  zc: [],
}

/* ------------------------------------------------------------------- export */

function formatDateTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return String(iso)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`
}

function valueFor(record, column) {
  if (column.key === 'area_breakdown') {
    return (record.areas || [])
      .map((area) => `${area.classification_name || 'Unclassified'}: ${Number(area.area || 0).toFixed(2)}`)
      .join('; ')
  }
  if (column.key === 'oct_tct_td_no') {
    if (Array.isArray(record.tax_declarations) && record.tax_declarations.length) {
      return record.tax_declarations.map((row) => row.td_no).filter(Boolean).join('; ')
    }
    return record.oct_tct_td_no || ''
  }
  if (column.key === 'tax_declarations_detail') {
    return (record.tax_declarations || [])
      .map((row) => {
        const cls = row.classification ? ` (${row.classification})` : ''
        const area = row.area !== null && row.area !== undefined ? `: ${Number(row.area).toFixed(2)}` : ''
        return `${row.td_no}${cls}${area}`
      })
      .join('; ')
  }
  if (column.key === 'area_to_classify') {
    const effective = record.area_to_classify ?? record.total_area
    return effective === null || effective === undefined ? '' : effective
  }
  if (column.key === 'status') return record.status === 'draft' ? 'Draft' : 'Complete'
  const value = record[column.key]
  if (value === null || value === undefined) return ''
  if (column.type === 'datetime') return formatDateTime(value)
  return value
}

const peso = (value) => `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function toCsv(mod, records, columns) {
  const cell = (value) => {
    if (value === null || value === undefined) return ''
    let text = String(value)
    // Excel runs a cell starting with =, +, -, @, a tab or a carriage return as
    // a formula, so an imported owner name like =HYPERLINK(...) must stay text.
    // A leading apostrophe is Excel's own "treat as text" marker; numbers
    // (amounts) are left untouched so a negative value keeps its sign.
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = []
  lines.push(columns.map((column) => cell(column.label)).join(','))
  for (const record of records) {
    lines.push(columns.map((column) => cell(valueFor(record, column))).join(','))
  }
  if (mod.key === 'lc') {
    const total = records.reduce((sum, record) => sum + Number(record.amount_paid || 0), 0)
    lines.push('')
    lines.push(`${cell('TOTAL COLLECTION')},${cell(peso(total))}`)
  }
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8')
}

async function toXlsx(mod, records, columns) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'OCPDC Zoning — City of Laoag'
  workbook.created = new Date()
  const sheetName = mod.label.slice(0, 31)
  const sheet = workbook.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] })

  sheet.addRow(columns.map((column) => column.label))
  const header = sheet.getRow(1)
  header.height = 30
  header.font = { bold: true, size: 10, color: { argb: 'FF3E3A32' } }
  header.alignment = { vertical: 'middle', wrapText: true }
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F0E9' } }
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFD9D5C9' } } }
  })

  for (const record of records) {
    const row = sheet.addRow(columns.map((column) => valueFor(record, column)))
    row.font = { size: 10 }
    row.alignment = { vertical: 'top', wrapText: true }
    columns.forEach((column, index) => {
      if (column.type === 'number' && typeof record[column.key] === 'number') {
        row.getCell(index + 1).numFmt = '#,##0.00'
      }
    })
  }

  if (mod.key === 'lc' && records.length) {
    const amountIndex = columns.findIndex((column) => column.key === 'amount_paid')
    const total = records.reduce((sum, record) => sum + Number(record.amount_paid || 0), 0)
    sheet.addRow([])
    const totalRow = sheet.addRow([])
    totalRow.getCell(1).value = 'TOTAL COLLECTION'
    totalRow.getCell(1).font = { bold: true, size: 10 }
    if (amountIndex >= 0) {
      const cell = totalRow.getCell(amountIndex + 1)
      cell.value = total
      cell.numFmt = '"₱"#,##0.00'
      cell.font = { bold: true, size: 10 }
    }
    totalRow.eachCell((cell) => {
      cell.border = { top: { style: 'thin', color: { argb: 'FFD9D5C9' } } }
    })
  }

  sheet.columns.forEach((column, index) => {
    const label = columns[index]?.label || ''
    const wide = ['special_conditions', 'inspection_remarks', 'remarks', 'za_comment', 'lc_special_conditions'].includes(
      columns[index]?.key,
    )
    column.width = wide ? 38 : Math.min(40, Math.max(12, label.length + 3))
  })
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: columns.length },
  }

  return Buffer.from(await workbook.xlsx.writeBuffer())
}

export async function buildExport(key, params, format = 'xlsx', user = null) {
  const mod = MODULES[key]
  const includeDrafts = params.includeDrafts === '1' || params.includeDrafts === 1 || params.includeDrafts === true
  const records = allRecords(key, { ...params, includeDrafts }, user)
  const hidden = user?.role === 'za' ? [] : zaOnlyFieldsFor(key)
  const baseColumns = mod.exportColumns.filter((column) => !hidden.includes(column.key))
  const columns = includeDrafts
    ? [...baseColumns, { key: 'status', label: 'Status', type: 'status' }]
    : baseColumns
  const body = format === 'csv' ? toCsv(mod, records, columns) : await toXlsx(mod, records, columns)
  const extension = format === 'csv' ? 'csv' : 'xlsx'
  const filename = `Laoag_${mod.plural.replace(/\s+/g, '_')}_${localDateIso()}${includeDrafts ? '_with_drafts' : ''}.${extension}`
  return { body, filename, contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
}

export async function buildRecordExport(key, record, format = 'xlsx', user = null) {
  const mod = MODULES[key]
  const hidden = user?.role === 'za' ? [] : zaOnlyFieldsFor(key)
  const baseColumns = mod.exportColumns.filter((column) => !hidden.includes(column.key))
  const columns =
    record.status === 'draft'
      ? [...baseColumns, { key: 'status', label: 'Status', type: 'status' }]
      : baseColumns
  const body = format === 'csv' ? toCsv(mod, [record], columns) : await toXlsx(mod, [record], columns)
  const extension = format === 'csv' ? 'csv' : 'xlsx'
  const rawName = record.doc_no || record.business_name || `record-${record.id}`
  const slug = String(rawName)
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || `record-${record.id}`
  const filename = `Laoag_${mod.label.replace(/\s+/g, '_')}_${slug}.${extension}`
  return {
    body,
    filename,
    contentType:
      format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }
}

/* ------------------------------------------------------------------- import */

export const normalizeHeader = (value) =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

function cellValue(cell) {
  const value = cell?.value
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return localDateIso(value)
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('')
    if (value.text !== undefined) return String(value.text)
    if (value.result !== undefined) {
      if (value.result instanceof Date) return localDateIso(value.result)
      if (typeof value.result === 'object' && value.result?.error) return ''
      return value.result
    }
    if (value.hyperlink) return String(value.hyperlink)
    if (value.error) return ''
    return ''
  }
  return value
}

export function readSheet(sheet, rowLimit = 5000, customHeaderRow = null) {
  const lastRow = Math.min(sheet.rowCount || 0, rowLimit + 50)
  const matrix = []
  for (let rowNumber = 1; rowNumber <= lastRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const values = []
    const lastColumn = Math.max(sheet.columnCount || 0, row.cellCount || 0, 1)
    for (let column = 1; column <= lastColumn; column += 1) {
      values.push(cellValue(row.getCell(column)))
    }
    while (values.length && String(values[values.length - 1]).trim() === '') values.pop()
    matrix.push(values)
  }

  let headerIndex = 0
  if (customHeaderRow && Number.isInteger(Number(customHeaderRow)) && Number(customHeaderRow) >= 1) {
    headerIndex = Math.min(Number(customHeaderRow) - 1, Math.max(0, matrix.length - 1))
  } else {
    let bestScore = -1
    for (let index = 0; index < Math.min(matrix.length, 10); index += 1) {
      const row = matrix[index]
      const filled = row.filter((value) => String(value ?? '').trim() !== '').length
      const texty = row.filter(
        (value) => typeof value === 'string' && value.trim() && !/^\d{1,3}([.,]\d+)?$/.test(value.trim()),
      ).length
      const score = filled * 2 + texty
      if (filled >= 2 && score > bestScore) {
        bestScore = score
        headerIndex = index
      }
    }
  }

  const headers = (matrix[headerIndex] || []).map((value, index) => String(value ?? '').trim() || `Column ${index + 1}`)
  const rows = matrix
    .slice(headerIndex + 1)
    .filter((row) => row.some((value) => String(value ?? '').trim() !== ''))
    .slice(0, rowLimit)
    .map((row) => headers.map((_, index) => (row[index] === undefined ? '' : row[index])))
  return { headers, rows, headerRow: headerIndex + 1, truncated: matrix.length - headerIndex - 1 > rowLimit }
}

export async function workbookFromFile(filePath) {
  const workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.readFile(filePath)
  } catch (err) {
    throw new HttpError(
      422,
      'The file could not be read. Make sure it is a valid Excel workbook (.xlsx or .xlsm) and not password protected.',
    )
  }
  return workbook
}

/* ---------------------------------------------------- fingerprinting & safety */

export const MODULE_LABELS = {
  lc: 'Locational Clearance',
  op: 'Occupancy Permit',
  zc: 'Zoning Certificate',
}

const SIGNATURES = {
  lc: [
    { patterns: ['bldg coverage', 'building coverage'], weight: 5 },
    { patterns: ['inspection remarks'], weight: 5 },
    { patterns: ['decision'], weight: 4 },
    { patterns: ['locational decision no', 'decision no'], weight: 4 },
    { patterns: ['total land area', 'land area'], weight: 4 },
    { patterns: ['zoning classification', 'classification of property'], weight: 3 },
    { patterns: ['location of property', 'location'], weight: 2 },
    { patterns: ['type of project', 'project type'], weight: 2 },
  ],
  op: [
    { patterns: ['occupancy permit cert no', 'occupancy permit', 'permit cert no', 'occupancy permit no'], weight: 5 },
    { patterns: ['date of approval of lc', 'lc approval date', 'approval date of lc'], weight: 5 },
    { patterns: ['type of project in the lc', 'project type in the lc'], weight: 5 },
    {
      patterns: [
        'special condition in the lc',
        'special conditions in the lc',
        'special condition lc',
        'special condition stated in the lc',
        'special conditions stated in the lc',
      ],
      weight: 5,
    },
    { patterns: ['za comment'], weight: 5 },
    { patterns: ['locational clearance no', 'lc no', 'linked lc'], weight: 4 },
    { patterns: ['date issued'], weight: 2 },
  ],
  zc: [
    { patterns: ['zoning certificate no', 'zoning certificate', 'zc no'], weight: 5 },
    { patterns: ['oct tct td no', 'oct/tct/td no', 'tct no', 'td no'], weight: 5 },
    { patterns: ['tax declaration classification', 'classification in the tax declaration'], weight: 5 },
    { patterns: ['existing classification per zoning ordinance', 'existing classification'], weight: 5 },
    { patterns: ['area per classification', 'area breakdown'], weight: 5 },
    { patterns: ['registered owner'], weight: 4 },
    { patterns: ['total area'], weight: 4 },
    { patterns: ['property location'], weight: 2 },
    { patterns: ['date issued'], weight: 2 },
  ],
}

function sheetNameHint(sheetName) {
  const norm = normalizeHeader(sheetName)
  if (norm.includes('occupancy') || norm.includes('op')) return 'op'
  if (norm.includes('locational') || (norm.includes('lc') && !norm.includes('occupancy'))) return 'lc'
  if (norm.includes('zoning') || norm.includes('zc')) return 'zc'
  return null
}

export function scoreSheet(headers, sheetName = '') {
  const normalizedHeaders = headers.map(normalizeHeader)
  const nameHint = sheetNameHint(sheetName)
  const scores = { lc: 0, op: 0, zc: 0 }

  for (const modKey of ['lc', 'op', 'zc']) {
    for (const sig of SIGNATURES[modKey]) {
      const matched = normalizedHeaders.some((header) =>
        sig.patterns.some((pat) => header === pat || header.includes(pat) || pat.includes(header)),
      )
      if (matched) scores[modKey] += sig.weight
    }
    if (nameHint === modKey) scores[modKey] += 4
  }

  return { scores, nameHint }
}

export function fingerprintSheet(targetModKey, headers, sheetName = '') {
  const { scores, nameHint } = scoreSheet(headers, sheetName)
  const targetScore = scores[targetModKey] || 0

  let bestModKey = targetModKey
  let bestScore = targetScore
  for (const [key, score] of Object.entries(scores)) {
    if (score > bestScore) {
      bestScore = score
      bestModKey = key
    }
  }

  const maxScore = Math.max(scores.lc, scores.op, scores.zc)
  const targetLabel = MODULE_LABELS[targetModKey]
  const bestLabel = MODULE_LABELS[bestModKey]

  // Rule 1: score is low for every module
  if (maxScore < 4) {
    return {
      status: 'blocked',
      code: 'wrong_sheet',
      message: 'This does not look like a zoning sheet.',
      scores,
      bestModKey,
      targetModKey,
    }
  }

  // Rule 2: Best score is another module by a clear margin
  if (
    bestModKey !== targetModKey &&
    bestScore >= 7 &&
    (targetScore === 0 || bestScore >= targetScore * 1.3) &&
    bestScore - targetScore >= 4
  ) {
    return {
      status: 'blocked',
      code: 'wrong_sheet',
      message: `This sheet looks like ${bestLabel} data, not ${targetLabel}.`,
      scores,
      bestModKey,
      targetModKey,
    }
  }

  // Rule 3: Score is close between modules
  if (bestModKey !== targetModKey && Math.abs(bestScore - targetScore) <= 3 && bestScore >= 6) {
    return {
      status: 'warning',
      code: 'sheet_warning',
      message: `The headers are close between ${bestLabel} and ${targetLabel}. Please confirm this is the correct sheet.`,
      scores,
      bestModKey,
      targetModKey,
    }
  }

  // Rule 4: Sheet name disagrees but headers match
  if (nameHint && nameHint !== targetModKey && bestModKey === targetModKey) {
    return {
      status: 'warning',
      code: 'sheet_warning',
      message: `The sheet name suggests ${MODULE_LABELS[nameHint]}, but the column headers match ${targetLabel}.`,
      scores,
      bestModKey,
      targetModKey,
    }
  }

  return {
    status: 'ok',
    code: 'sheet_ok',
    message: `This sheet matches ${targetLabel}.`,
    scores,
    bestModKey,
    targetModKey,
  }
}

export function checkFileReuse(fileHash) {
  if (!fileHash) return null
  const row = db
    .prepare(
      `SELECT b.id, b.created_at, b.sheet_name, b.file_name, u.name AS user_name
         FROM import_batches b
         JOIN users u ON u.id = b.user_id
        WHERE b.file_hash = ? AND b.undone_at IS NULL
        ORDER BY b.id DESC LIMIT 1`,
    )
    .get(fileHash)
  if (!row) return null
  return {
    batchId: row.id,
    fileName: row.file_name,
    sheetName: row.sheet_name,
    date: row.created_at,
    userName: row.user_name,
    warning: `This file was already imported on ${formatDateTime(row.created_at)} by ${row.user_name}.`,
  }
}

export function getAvailableWorksheets(workbook, targetModKey = null) {
  const sheets = workbook.worksheets.filter(
    (s) => s.state !== 'hidden' && s.state !== 'veryHidden' && (s.rowCount || 0) > 0,
  )
  if (!sheets.length) {
    throw new HttpError(422, 'That file has no readable worksheets.')
  }

  let recommendedSheet = sheets[0].name
  if (targetModKey) {
    let bestScore = -1
    for (const sheet of sheets) {
      const parsed = readSheet(sheet, 5)
      const fp = fingerprintSheet(targetModKey, parsed.headers, sheet.name)
      if (fp.scores[targetModKey] > bestScore && fp.status !== 'blocked') {
        bestScore = fp.scores[targetModKey]
        recommendedSheet = sheet.name
      }
    }
  }

  return { sheets: sheets.map((s) => s.name), recommendedSheet }
}

export function suggestMapping(mod, headers) {
  const normalized = headers.map(normalizeHeader)
  const mapping = {}
  const used = new Set()
  for (const field of mod.importFields) {
    const candidates = [field.label, ...(field.aliases || []), field.key].map(normalizeHeader)
    const index = normalized.findIndex((header, position) => !used.has(position) && header && candidates.includes(header))
    if (index >= 0) {
      mapping[field.key] = index
      used.add(index)
    }
  }
  for (const field of mod.importFields) {
    if (mapping[field.key] !== undefined) continue
    const candidates = [field.label, ...(field.aliases || []), field.key].map(normalizeHeader).filter((item) => item.length > 3)
    const index = normalized.findIndex(
      (header, position) =>
        !used.has(position) && header && candidates.some((candidate) => header.includes(candidate) || candidate.includes(header)),
    )
    if (index >= 0) {
      mapping[field.key] = index
      used.add(index)
    }
  }

  // Fallbacks for untitled / blank-header columns commonly found in monitoring sheets
  const isGenericHeader = (pos) => {
    const h = (headers[pos] || '').trim().toLowerCase()
    return !h || /^column\s*\d+$/i.test(h)
  }

  if (mod.key === 'lc') {
    if (mapping.doc_date === undefined && !used.has(0) && isGenericHeader(0)) {
      mapping.doc_date = 0
      used.add(0)
    }
    if (mapping.classification_name === undefined && !used.has(4) && isGenericHeader(4)) {
      mapping.classification_name = 4
      used.add(4)
    }
  } else if (mod.key === 'zc') {
    if (mapping.doc_no === undefined && !used.has(0) && isGenericHeader(0)) {
      mapping.doc_no = 0
      used.add(0)
    }
  }

  return mapping
}

/* ----------------------------------------------------------- value parsers */

export function isBlankValue(val) {
  if (val === null || val === undefined) return true
  if (typeof val === 'string') {
    const s = val.trim().toUpperCase()
    return (
      s === '' ||
      s === '-' ||
      s === '—' ||
      s === '–' ||
      s === '#REF!' ||
      s === '#N/A' ||
      s === '#VALUE!' ||
      s === '#NAME?' ||
      s === '#DIV/0!'
    )
  }
  return false
}

export function isPlaceholderValue(val) {
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase()
    return s === 'n/a' || s === 'na' || s === 'none' || s === 'nil' || s === 'null' || s === '.'
  }
  return false
}

const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const pad = (value) => String(value).padStart(2, '0')

export function parseDateValue(value) {
  if (isBlankValue(value)) return null
  if (value instanceof Date) return localDateIso(value)
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000)
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10)
  }
  const text = String(value).trim()
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/)
  if (match) {
    const y = Number(match[1])
    const m = Number(match[2])
    const d = Number(match[3])
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad(m)}-${pad(d)}`
    }
    throw new Error(`"${text}" is not a readable date.`)
  }
  match = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/)
  if (match) {
    let first = Number(match[1])
    let second = Number(match[2])
    let year = Number(match[3])
    if (year < 100) year += 2000
    if (first > 12 && second <= 12) [first, second] = [second, first]
    if (first >= 1 && first <= 12 && second >= 1 && second <= 31) {
      return `${year}-${pad(first)}-${pad(second)}`
    }
  }
  match = text.match(/^(\d{1,2})[/\-.\s]+([A-Za-z]{3,9})\.?[/\-.\s,]+(\d{4})$/)
  if (match) {
    const month = monthNames.indexOf(match[2].slice(0, 3).toLowerCase())
    if (month >= 0) return `${match[3]}-${pad(month + 1)}-${pad(match[1])}`
  }
  match = text.match(/^([A-Za-z]{3,9})\.?[/\-.\s]+(\d{1,2})[/\-.\s,]+(\d{4})$/)
  if (match) {
    const month = monthNames.indexOf(match[1].slice(0, 3).toLowerCase())
    if (month >= 0) return `${match[3]}-${pad(month + 1)}-${pad(match[2])}`
  }
  throw new Error(`"${text}" is not a readable date.`)
}

export function parseNumberValue(value, label) {
  if (isBlankValue(value)) return null
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${label} is not a valid number.`)
    return value
  }
  let str = String(value).trim()
  if (!str) return null

  // Remove currency prefixes like ₱, PHP, Php, P (when followed by space or digit)
  str = str.replace(/^(?:₱|php\b|p(?=\s*\d))\s*/i, '')

  // Remove unambiguous area units at the end: sqm, sq.m., sq. m., sq m, m2, m², square meters
  str = str.replace(/\s*(?:sq\.?\s*m\.?|sqm|square\s*meters?|m[2²])\s*$/i, '')

  // Handle explicit hectares
  const haMatch = str.match(/^([\d,]+(?:\.\d+)?)\s*(?:ha|hectares?)\b/i)
  if (haMatch) {
    const num = Number(haMatch[1].replace(/,/g, '')) * 10000
    if (!Number.isFinite(num)) throw new Error(`${label} "${value}" is not a number.`)
    return num
  }

  // Remove commas (thousand separators)
  str = str.replace(/,/g, '')

  str = str.trim()
  const number = Number(str)
  if (!Number.isFinite(number)) throw new Error(`${label} "${value}" is not a number.`)
  return number
}

/* ------------------------------------------------ Salvage normalizers */

export function normalizeDate(value, { label = 'Date', dateOrder = 'month/day' } = {}) {
  if (isBlankValue(value)) return { value: null, outcome: 'exact' }
  const raw = String(value)
  if (value instanceof Date) {
    return { value: localDateIso(value), outcome: 'exact' }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000)
    if (!Number.isNaN(date.getTime())) {
      return { value: date.toISOString().slice(0, 10), outcome: 'exact' }
    }
  }

  let str = String(value).trim()
  let isMultiLine = false
  if (str.includes('\n') || str.includes('\r')) {
    isMultiLine = true
    const lines = str.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)
    str = lines[0] || ''
  }
  if (!str) return { value: null, outcome: 'exact' }

  if (/^#(?:N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)/i.test(str)) {
    return { value: null, outcome: 'unreadable', original: raw, reason: 'Excel error in cell' }
  }

  // ISO: YYYY-MM-DD
  let match = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/)
  if (match) {
    const y = Number(match[1])
    const m = Number(match[2])
    const d = Number(match[3])
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const val = `${y}-${pad(m)}-${pad(d)}`
      return {
        value: val,
        outcome: (isMultiLine || val !== str) ? 'cleaned' : 'exact',
        original: raw,
        rule: isMultiLine ? 'Used first line of cell' : undefined,
      }
    }
    return { value: null, outcome: 'unreadable', original: raw, reason: `Invalid date "${str}"` }
  }

  // Slashed / dotted / dashed numeric date
  match = str.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/)
  if (match) {
    let first = Number(match[1])
    let second = Number(match[2])
    let year = Number(match[3])
    if (year < 100) year += 2000

    let month = 0
    let day = 0
    if (first > 12 && second <= 12) {
      day = first
      month = second
    } else if (first <= 12 && second > 12) {
      month = first
      day = second
    } else {
      if (dateOrder === 'day/month') {
        day = first
        month = second
      } else {
        month = first
        day = second
      }
    }

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const val = `${year}-${pad(month)}-${pad(day)}`
      return {
        value: val,
        outcome: 'cleaned',
        original: raw,
        rule: `Normalized date format (${dateOrder === 'day/month' ? 'DD/MM/YYYY' : 'MM/DD/YYYY'})`,
      }
    }
    return { value: null, outcome: 'unreadable', original: raw, reason: `Invalid date numbers in "${str}"` }
  }

  // Named month: 10-Jan-2026 or 10 January 2026
  match = str.match(/^(\d{1,2})[/\-.\s]+([A-Za-z]{3,9})\.?[/\-.\s,]+(\d{4})$/)
  if (match) {
    const month = monthNames.indexOf(match[2].slice(0, 3).toLowerCase())
    if (month >= 0) {
      const val = `${match[3]}-${pad(month + 1)}-${pad(match[1])}`
      return { value: val, outcome: 'cleaned', original: raw, rule: 'Converted named month to YYYY-MM-DD' }
    }
  }

  // Named month: January 10, 2026 or Jan. 10 2026
  match = str.match(/^([A-Za-z]{3,9})\.?[/\-.\s]+(\d{1,2})[/\-.\s,]+(\d{4})$/)
  if (match) {
    const month = monthNames.indexOf(match[1].slice(0, 3).toLowerCase())
    if (month >= 0) {
      const val = `${match[3]}-${pad(month + 1)}-${pad(match[2])}`
      return { value: val, outcome: 'cleaned', original: raw, rule: 'Converted named month to YYYY-MM-DD' }
    }
  }

  return { value: null, outcome: 'unreadable', original: raw, reason: `Could not parse date "${str}"` }
}

export function normalizeArea(value, { label = 'Area' } = {}) {
  if (isBlankValue(value)) return { value: null, outcome: 'exact' }
  const raw = String(value)
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value >= 0) {
      return { value, outcome: 'exact' }
    }
    return { value: null, outcome: 'unreadable', original: raw, reason: `${label} must be 0 or more` }
  }

  let str = String(value).trim()
  let isMultiLine = false
  if (str.includes('\n') || str.includes('\r')) {
    isMultiLine = true
    const lines = str.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)
    str = lines[0] || ''
  }
  if (!str) return { value: null, outcome: 'exact' }

  if (/^#(?:N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)/i.test(str)) {
    return { value: null, outcome: 'unreadable', original: raw, reason: 'Excel error in cell' }
  }

  // Explicit hectares
  const haMatch = str.match(/^([\d,]+(?:\.\d+)?)\s*(?:ha|hectares?)\b/i)
  if (haMatch) {
    const num = Number(haMatch[1].replace(/,/g, '')) * 10000
    if (Number.isFinite(num) && num >= 0) {
      return {
        value: num,
        outcome: 'cleaned',
        original: raw,
        rule: 'Converted hectares to square meters (x10,000)',
      }
    }
  }

  // Explicit square meters
  const sqmMatch = str.match(/^([\d,]+(?:\.\d+)?)\s*(?:sq\.?\s*m\.?|sqm|square\s*meters?|m[2²])\s*$/i)
  if (sqmMatch) {
    const num = Number(sqmMatch[1].replace(/,/g, ''))
    if (Number.isFinite(num) && num >= 0) {
      return {
        value: num,
        outcome: 'cleaned',
        original: raw,
        rule: 'Removed square meter unit',
      }
    }
  }

  // Bare number
  const bareMatch = str.match(/^([\d,]+(?:\.\d+)?)$/)
  if (bareMatch) {
    const num = Number(bareMatch[1].replace(/,/g, ''))
    if (Number.isFinite(num) && num >= 0) {
      return {
        value: num,
        outcome: (isMultiLine || str.includes(',')) ? 'cleaned' : 'exact',
        original: raw,
        rule: isMultiLine ? 'Used first line of cell' : (str.includes(',') ? 'Removed commas' : undefined),
      }
    }
  }

  return { value: null, outcome: 'unreadable', original: raw, reason: `Ambiguous area format "${str}"` }
}

export function normalizeAmount(value, { label = 'Amount' } = {}) {
  if (isBlankValue(value)) return { value: null, outcome: 'exact' }
  const raw = String(value)
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value >= 0) {
      return { value, outcome: 'exact' }
    }
    return { value: null, outcome: 'unreadable', original: raw, reason: `${label} must be 0 or more` }
  }

  let str = String(value).trim()
  let isMultiLine = false
  if (str.includes('\n') || str.includes('\r')) {
    isMultiLine = true
    const lines = str.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)
    str = lines[0] || ''
  }
  if (!str) return { value: null, outcome: 'exact' }

  if (/^#(?:N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)/i.test(str)) {
    return { value: null, outcome: 'unreadable', original: raw, reason: 'Excel error in cell' }
  }

  // Single amount with optional currency prefix
  const curMatch = str.match(/^(?:₱|php\b|p(?=\s*\d))\s*([\d,]+(?:\.\d+)?)$/i)
  if (curMatch) {
    const num = Number(curMatch[1].replace(/,/g, ''))
    if (Number.isFinite(num) && num >= 0) {
      return {
        value: num,
        outcome: 'cleaned',
        original: raw,
        rule: 'Normalized currency formatting',
      }
    }
  }

  // Bare number
  const bareMatch = str.match(/^([\d,]+(?:\.\d+)?)$/)
  if (bareMatch) {
    const num = Number(bareMatch[1].replace(/,/g, ''))
    if (Number.isFinite(num) && num >= 0) {
      return {
        value: num,
        outcome: (isMultiLine || str.includes(',')) ? 'cleaned' : 'exact',
        original: raw,
        rule: isMultiLine ? 'Used first line of cell' : (str.includes(',') ? 'Removed commas' : undefined),
      }
    }
  }

  return { value: null, outcome: 'unreadable', original: raw, reason: `Compound or unparseable amount "${str}"` }
}

export function normalizeClassification(value, lookups, { label = 'Zoning classification', valueMappings = {} } = {}) {
  if (isBlankValue(value)) return { value: null, outcome: 'exact' }
  const raw = String(value)
  let str = String(value).trim()
  if (str.includes('\n') || str.includes('\r')) {
    str = str.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)[0] || ''
  }
  if (!str) return { value: null, outcome: 'exact' }

  const clean = str.toLowerCase().replace(/\s+/g, ' ')
  let hit = lookups.byName.get(clean)
  if (hit) {
    return {
      value: hit.id,
      name: hit.name,
      outcome: str === hit.name ? 'exact' : 'cleaned',
      original: raw,
      rule: str !== hit.name ? `Standardized casing to "${hit.name}"` : undefined,
    }
  }

  // Built-in aliases
  if (clean === 'grz') hit = lookups.byName.get('res-grz')
  else if (clean === 'gcz') hit = lookups.byName.get('comm-gcz')
  else if (clean === 'agri' || clean === 'agricultural') {
    hit = lookups.byName.get('agri-pdasz') || lookups.byName.get('agri-ptasz')
  } else if (clean === 'residential') hit = lookups.byName.get('res-grz')
  else if (clean === 'commercial') hit = lookups.byName.get('comm-gcz')

  if (hit) {
    return {
      value: hit.id,
      name: hit.name,
      outcome: 'cleaned',
      original: raw,
      rule: `Mapped alias "${str}" to "${hit.name}"`,
    }
  }

  // Worker valueMappings
  const mappingTarget = valueMappings?.[str] || valueMappings?.[clean]
  if (mappingTarget) {
    const targetClean = String(mappingTarget).toLowerCase().replace(/\s+/g, ' ')
    const mappedHit = lookups.byName.get(targetClean)
    if (!mappedHit) {
      throw new HttpError(422, `Invalid classification mapping target "${mappingTarget}".`)
    }
    return {
      value: mappedHit.id,
      name: mappedHit.name,
      outcome: 'mapped',
      original: raw,
      rule: `Worker mapped "${str}" to "${mappedHit.name}"`,
    }
  }

  return { value: null, outcome: 'unreadable', original: raw, reason: `Unknown classification "${str}"` }
}

export function normalizeDecision(value, userRole, { valueMappings = {} } = {}) {
  if (userRole !== 'za') return { value: null, outcome: 'exact' }
  if (isBlankValue(value)) return { value: null, outcome: 'exact' }
  const raw = String(value)
  let str = String(value).trim()
  if (str.includes('\n') || str.includes('\r')) {
    str = str.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)[0] || ''
  }
  if (!str) return { value: null, outcome: 'exact' }

  const s = str.toLowerCase()
  if (s === 'granted' || s === 'approved') {
    return {
      value: 'Granted',
      outcome: str === 'Granted' ? 'exact' : 'cleaned',
      original: raw,
      rule: str !== 'Granted' ? 'Normalized to "Granted"' : undefined,
    }
  }
  if (s === 'denied' || s === 'disapproved') {
    return {
      value: 'Denied',
      outcome: str === 'Denied' ? 'exact' : 'cleaned',
      original: raw,
      rule: str !== 'Denied' ? 'Normalized to "Denied"' : undefined,
    }
  }

  const mappingTarget = valueMappings?.[str] || valueMappings?.[s]
  if (mappingTarget) {
    if (mappingTarget !== 'Granted' && mappingTarget !== 'Denied') {
      throw new HttpError(422, `Invalid decision mapping target "${mappingTarget}". Must be Granted or Denied.`)
    }
    return {
      value: mappingTarget,
      outcome: 'mapped',
      original: raw,
      rule: `Worker mapped decision "${str}" to "${mappingTarget}"`,
    }
  }

  return { value: null, outcome: 'unreadable', original: raw, reason: `Unrecognized decision text "${str}"` }
}

export function normalizeText(value) {
  if (isBlankValue(value)) return { value: null, outcome: 'exact' }
  const raw = String(value)
  let str = String(value).trim()
  let isMultiLine = false
  if (str.includes('\n') || str.includes('\r')) {
    isMultiLine = true
    const lines = str.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)
    str = lines[0] || ''
  }
  if (!str) return { value: null, outcome: 'exact' }
  return {
    value: str,
    outcome: isMultiLine ? 'cleaned' : 'exact',
    original: raw,
    rule: isMultiLine ? 'Used first line of cell' : undefined,
  }
}

export function isStrongOwnerMismatch(sheetOwner, systemOwner) {
  if (!sheetOwner || !systemOwner) return false
  const clean = (s) =>
    String(s)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

  const s1 = clean(sheetOwner)
  const s2 = clean(systemOwner)
  if (!s1 || !s2) return false
  if (s1 === s2) return false
  if (s1.includes(s2) || s2.includes(s1)) return false

  const words1 = new Set(s1.split(' ').filter((w) => w.length > 2))
  const words2 = new Set(s2.split(' ').filter((w) => w.length > 2))
  if (words1.size === 0 || words2.size === 0) return false

  let common = 0
  for (const w of words1) {
    if (words2.has(w)) common++
  }

  const overlapRatio = common / Math.min(words1.size, words2.size)
  if (overlapRatio >= 0.5) return false

  return true
}

export function isNonRecordRow(row, docNoColIdx = null, ownerColIdx = null) {
  if (!row || !row.length || row.every((c) => isBlankValue(c))) return true

  const filled = row.filter((c) => !isBlankValue(c))
  const filledCount = filled.length

  const titleRegex = /^(?:total|grand\s*total|subtotal|locational\s*clearance|zoning\s*certificate|occupancy\s*permit|monitoring\s*(?:sheet|log|report)?|summary)\b/i

  if (filledCount <= 2 && filled.some((c) => titleRegex.test(String(c).trim()))) {
    return true
  }

  if (docNoColIdx !== undefined && docNoColIdx !== null && docNoColIdx !== '') {
    const docVal = String(row[Number(docNoColIdx)] ?? '').trim()
    if (/^(?:total|grand\s*total|subtotal)\b/i.test(docVal)) return true
  }
  if (ownerColIdx !== undefined && ownerColIdx !== null && ownerColIdx !== '') {
    const ownerVal = String(row[Number(ownerColIdx)] ?? '').trim()
    if (/^(?:total|grand\s*total|subtotal)\b/i.test(ownerVal)) return true
  }

  return false
}

export function detectDateColumnAmbiguity(rows, colIdx) {
  if (colIdx === undefined || colIdx === null || colIdx === '') return 'unambiguous'
  let hasDayFirst = false
  let hasMonthFirst = false
  let hasAmbiguous = false

  for (const row of rows) {
    const val = row[Number(colIdx)]
    if (isBlankValue(val)) continue
    let str = String(val).trim()
    if (str.includes('\n') || str.includes('\r')) {
      str = str.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)[0] || ''
    }
    const match = str.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/)
    if (match) {
      const first = Number(match[1])
      const second = Number(match[2])
      if (first > 12 && second <= 12) {
        hasDayFirst = true
      } else if (first <= 12 && second > 12) {
        hasMonthFirst = true
      } else if (first <= 12 && second <= 12) {
        hasAmbiguous = true
      }
    }
  }

  if (hasDayFirst && !hasMonthFirst) return 'day_first'
  if (hasMonthFirst && !hasDayFirst) return 'month_first'
  if (hasAmbiguous && !hasDayFirst && !hasMonthFirst) return 'ambiguous'
  return 'unambiguous'
}

function parseAreaBreakdownSafely(raw, lookups, defaultClassificationRaw = null) {
  if (isBlankValue(raw)) return { areas: [] }
  try {
    const areas = parseAreaBreakdown(raw, lookups, defaultClassificationRaw)
    return { areas }
  } catch (err) {
    return { areas: [], unreadable: true, reason: err.message }
  }
}

export function buildLookups() {
  const classifications = db.prepare('SELECT id, name FROM classifications').all()
  const byName = new Map()
  for (const item of classifications) byName.set(item.name.toLowerCase().replace(/\s+/g, ' '), item)
  return { classifications, byName }
}

function resolveClassification(raw, lookups, label = 'Zoning classification') {
  if (isBlankValue(raw)) return null
  const text = String(raw).trim()
  const clean = text.toLowerCase().replace(/\s+/g, ' ')
  let hit = lookups.byName.get(clean)
  if (!hit) {
    if (clean === 'grz') hit = lookups.byName.get('res-grz')
    else if (clean === 'gcz') hit = lookups.byName.get('comm-gcz')
    else if (clean === 'agri' || clean === 'agricultural') {
      hit = lookups.byName.get('agri-pdasz') || lookups.byName.get('agri-ptasz')
    }
  }
  if (!hit) {
    const list = lookups.classifications.map((item) => item.name).join(', ')
    throw new Error(`${label} "${text}" is not in the settings list (${list}).`)
  }
  return hit.id
}

function parseAreaBreakdown(raw, lookups, defaultClassificationRaw = null) {
  if (isBlankValue(raw)) return []
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (!defaultClassificationRaw) return []
    const classificationId = resolveClassification(defaultClassificationRaw, lookups, 'Area classification')
    return [{ classification_id: classificationId, area: raw }]
  }
  const text = String(raw).trim()
  if (!text) return []

  // If the cell is just a single number (e.g. "500", "1,250.00"), associate with default classification
  try {
    const singleNum = parseNumberValue(text, 'Area')
    if (singleNum !== null && defaultClassificationRaw) {
      const classificationId = resolveClassification(defaultClassificationRaw, lookups, 'Area classification')
      return [{ classification_id: classificationId, area: singleNum }]
    }
  } catch {}

  const parts = text.split(/[;\n]+/).map((part) => part.trim()).filter(Boolean)
  const areas = []
  for (const part of parts) {
    const match = part.match(/^(.+?)\s*[:\-]\s*([\d.,]+)$/)
    if (!match) {
      try {
        const num = parseNumberValue(part, 'Area')
        if (num !== null && defaultClassificationRaw) {
          const classificationId = resolveClassification(defaultClassificationRaw, lookups, 'Area classification')
          areas.push({ classification_id: classificationId, area: num })
          continue
        }
      } catch {}
      throw new Error(`Area per classification "${part}" should look like "R1: 120.00; C1: 40.00".`)
    }
    const classificationId = resolveClassification(match[1], lookups, 'Area classification')
    areas.push({ classification_id: classificationId, area: parseNumberValue(match[2], 'Area') })
  }
  return areas
}

export function buildPayload(key, mod, row, mapping, lookups, userId, options = {}) {
  const userRole = options.userRole || options.user?.role || (options.isZaUser ? 'za' : 'encoder')
  const isUserZa = userRole === 'za'
  const valueMappings = options.valueMappings || {}
  const columnAnswers = options.columnAnswers || {}
  const dateOrders = options.dateOrders || {}

  const raw = {}
  const rawOriginal = {}
  const issues = { cleaned: [], unreadable: [], mapped: [] }

  for (const field of mod.importFields) {
    if (!isUserZa && zaOnlyFieldsFor(mod.key).includes(field.key)) {
      continue // non-ZA roles never read or store ZA-only fields
    }
    const index = mapping[field.key]
    const sheetVal = index === undefined || index === null || index === '' ? '' : row[Number(index)]
    if (options.fillIns && options.fillIns[field.key] !== undefined && isBlankValue(sheetVal)) {
      raw[field.key] = options.fillIns[field.key]
    } else {
      raw[field.key] = sheetVal
    }
    rawOriginal[field.key] = raw[field.key]
  }

  if (Object.values(raw).every((value) => isBlankValue(value))) return null

  const text = (field) => {
    const value = raw[field]
    const res = normalizeText(value)
    if (res.outcome === 'cleaned') {
      issues.cleaned.push({ field, original: res.original, stored: res.value, rule: res.rule })
    }
    return res.value
  }

  const date = (field, label = 'Date') => {
    const value = raw[field]
    const dateOrder = columnAnswers[field] || (dateOrders[field] === 'day_first' ? 'day/month' : 'month/day')
    const res = normalizeDate(value, { label, dateOrder })
    if (res.outcome === 'cleaned') {
      issues.cleaned.push({ field, original: res.original, stored: res.value, rule: res.rule })
    } else if (res.outcome === 'unreadable') {
      issues.unreadable.push({ field, label, original: res.original, reason: res.reason })
    }
    return res.value
  }

  const area = (field, label = 'Area') => {
    const value = raw[field]
    const res = normalizeArea(value, { label })
    if (res.outcome === 'cleaned') {
      issues.cleaned.push({ field, original: res.original, stored: res.value, rule: res.rule })
    } else if (res.outcome === 'unreadable') {
      issues.unreadable.push({ field, label, original: res.original, reason: res.reason })
    }
    return res.value
  }

  const amount = (field, label = 'Amount') => {
    const value = raw[field]
    const res = normalizeAmount(value, { label })
    if (res.outcome === 'cleaned') {
      issues.cleaned.push({ field, original: res.original, stored: res.value, rule: res.rule })
    } else if (res.outcome === 'unreadable') {
      issues.unreadable.push({ field, label, original: res.original, reason: res.reason })
    }
    return res.value
  }

  const classification = (field, label = 'Zoning classification') => {
    const value = raw[field]
    const res = normalizeClassification(value, lookups, {
      label,
      valueMappings: valueMappings.classification,
    })
    if (res.outcome === 'cleaned') {
      issues.cleaned.push({ field, original: res.original, stored: res.name, rule: res.rule })
    } else if (res.outcome === 'mapped') {
      issues.mapped.push({ field, original: res.original, stored: res.name, rule: res.rule })
    } else if (res.outcome === 'unreadable') {
      issues.unreadable.push({ field, label, original: res.original, reason: res.reason })
    }
    return res.value
  }

  const decision = (field) => {
    const value = raw[field]
    const res = normalizeDecision(value, userRole, {
      valueMappings: valueMappings.decision,
    })
    if (res.outcome === 'cleaned') {
      issues.cleaned.push({ field, original: res.original, stored: res.value, rule: res.rule })
    } else if (res.outcome === 'mapped') {
      issues.mapped.push({ field, original: res.original, stored: res.value, rule: res.rule })
    } else if (res.outcome === 'unreadable') {
      issues.unreadable.push({ field, label: 'Decision', original: res.original, reason: res.reason })
    }
    return res.value
  }

  const resolveBarangayId = (val) => {
    if (options.resolveBarangay) return options.resolveBarangay(val)
    if (!val) return null
    const parsed = parseBarangayText(val)
    if (!parsed) return null
    if (parsed.name) {
      const hit = findBarangayByPair(parsed.number, parsed.name)
      if (hit) return hit.id
    }
    if (parsed.number) {
      const matches = listBarangaysByNumber(parsed.number)
      if (matches.length === 1) return matches[0].id
    }
    return null
  }

  let payload = null

  if (key === 'lc') {
    payload = {
      doc_no: text('doc_no'),
      doc_date: date('doc_date', 'Date'),
      date_received: date('date_received', 'Date of Receipt'),
      owner_name: text('owner_name'),
      barangay_id: resolveBarangayId(raw.location),
      classification_id: classification('classification_name', 'Zoning classification'),
      land_area: area('land_area', 'Total land area'),
      lot_no: text('lot_no'),
      oct_tct_td_no: text('oct_tct_td_no'),
      building_coverage: area('building_coverage', 'Building coverage'),
      total_building_area: area('total_building_area', 'Total building area'),
      gross_area: area('gross_area', 'Gross area'),
      project_type: text('project_type'),
      decision: isUserZa ? decision('decision') : null,
      special_conditions: text('special_conditions'),
      or_no: text('or_no'),
      or_date: date('or_date', 'OR Date'),
      amount_paid: amount('amount_paid', 'Amount paid'),
      remarks: isUserZa ? text('remarks') : null,
      inspection_remarks: text('inspection_remarks'),
    }
  } else if (key === 'op') {
    const lcNo = text('lc_no')
    let lc = null
    if (lcNo) {
      lc = db
        .prepare('SELECT id FROM locational_clearances WHERE doc_no_norm = ? AND deleted_at IS NULL')
        .get(normalizeDocNo(lcNo))
    }
    payload = {
      doc_no: text('doc_no'),
      date_issued: date('date_issued', 'Date Issued'),
      owner_name: text('owner_name'),
      manual_override: !lc,
      lc_id: lc ? Number(lc.id) : null,
      lc_no: lc ? null : lcNo,
      lc_approval_date: lc ? null : date('lc_approval_date', 'Date of Approval of LC'),
      lc_project_type: lc ? null : text('lc_project_type'),
      lc_special_conditions: lc ? null : text('lc_special_conditions'),
      or_no: text('or_no'),
      or_date: date('or_date', 'OR Date'),
      amount_paid: amount('amount_paid', 'Amount paid'),
      za_comment: isUserZa ? text('za_comment') : null,
    }
  } else {
    // zc
    const areasRes = parseAreaBreakdownSafely(raw.area_breakdown, lookups, raw.classification_name)
    if (areasRes.unreadable) {
      issues.unreadable.push({ field: 'area_breakdown', label: 'Area breakdown', original: raw.area_breakdown, reason: 'Ambiguous area breakdown' })
    }
    const rawTd = text('oct_tct_td_no')
    const tdTokens = []
    const tdSeen = new Set()
    for (const part of String(rawTd || '').split(/[,;/]+/)) {
      const token = part.trim()
      if (!token || tdSeen.has(token)) continue
      tdSeen.add(token)
      tdTokens.push(token)
    }
    payload = {
      doc_no: text('doc_no'),
      registered_owner: text('registered_owner'),
      lot_no: text('lot_no'),
      oct_tct_td_no: tdTokens.length ? tdTokens.join('; ') : rawTd,
      tax_declarations: tdTokens.map((tdNo) => ({ td_no: tdNo, classification: null, area: null })),
      total_area: area('total_area', 'Total area'),
      area_to_classify: area('area_to_classify', 'Area to be classified'),
      barangay_id: resolveBarangayId(raw.location),
      tax_declaration_classification: text('tax_declaration_classification'),
      existing_classification_id: classification('classification_name', 'Existing classification'),
      or_no: text('or_no'),
      date_issued: date('date_issued', 'Date Issued'),
      amount_paid: amount('amount_paid', 'Amount paid'),
      remarks: isUserZa ? text('remarks') : null,
      areas: areasRes.areas,
    }
  }

  payload._importIssues = issues
  payload._rawOriginal = rawOriginal
  return payload
}

export function importPathFor(token) {
  if (!/^[0-9a-f-]{36}$/.test(String(token || ''))) throw new HttpError(400, 'Invalid import session.')
  const filePath = path.join(config.importDir, `${token}.xlsx`)
  if (!fs.existsSync(filePath)) throw new HttpError(410, 'This import session has expired. Choose the file again.')
  return filePath
}

export const DOC_NO_PATTERNS = {
  lc: {
    regex: /^\d{4}-\d{3,4}[A-Za-z]?$/,
    desc: 'YYYY-NNN',
  },
  op: {
    regex: /^\d{4}-\d{3,4}[A-Za-z]?$/,
    desc: 'YYYY-NNN',
  },
  zc: {
    regex: /^(\d{2}|\d{4})(-ZC)?-\d{2,4}[A-Za-z]?$/i,
    desc: 'YY-NNN or YYYY-ZC-NNN',
  },
}

/* ---------------------------------------------------- row-by-row analysis */

export function analyzeImportRows({
  mod,
  parsed,
  mapping,
  lookups,
  user,
  valueMappings = {},
  columnAnswers = {},
}) {
  const isZaUser = user?.role === 'za'
  const effectiveMapping = { ...mapping }
  if (!isZaUser) {
    for (const f of zaOnlyFieldsFor(mod.key)) delete effectiveMapping[f]
  }

  // Identify mapped optional fields for blank-cell heads-up (excluding ZA fields for non-ZA roles)
  const optionalMappedFields = mod.importFields.filter(
    (field) =>
      !field.required &&
      (isZaUser || !zaOnlyFieldsFor(mod.key).includes(field.key)) &&
      effectiveMapping[field.key] !== undefined &&
      effectiveMapping[field.key] !== null &&
      effectiveMapping[field.key] !== '',
  )

  // Detect column date ambiguity
  const columnQuestions = []
  const dateOrders = {}
  for (const field of mod.importFields) {
    if (field.type === 'date') {
      const colIdx = effectiveMapping[field.key]
      if (colIdx !== undefined && colIdx !== null && colIdx !== '') {
        const ambig = detectDateColumnAmbiguity(parsed.rows, colIdx)
        dateOrders[field.key] = ambig
        if (ambig === 'ambiguous') {
          const headerLabel = parsed.headers[Number(colIdx)] || field.label
          columnQuestions.push({
            column: field.key,
            header: headerLabel,
            question: `Dates in "${headerLabel}" are written as:`,
            options: ['month/day', 'day/month'],
            default: 'month/day',
          })
        }
      }
    }
  }

  // Value mapping candidates
  const unmappedClassifications = new Map()
  const unmappedDecisions = new Map()

  const classCol = effectiveMapping.classification_name
  if (classCol !== undefined && classCol !== null && classCol !== '') {
    for (let i = 0; i < parsed.rows.length; i++) {
      const val = parsed.rows[i][Number(classCol)]
      if (isBlankValue(val)) continue
      const res = normalizeClassification(val, lookups, {
        valueMappings: valueMappings.classification,
      })
      if (res.outcome === 'unreadable') {
        const rawStr = String(val).trim()
        const existing = unmappedClassifications.get(rawStr) || { count: 0, sampleRows: [] }
        existing.count += 1
        if (existing.sampleRows.length < 5) existing.sampleRows.push(parsed.headerRow + 1 + i)
        unmappedClassifications.set(rawStr, existing)
      }
    }
  }

  if (isZaUser && mod.key === 'lc') {
    const decCol = effectiveMapping.decision
    if (decCol !== undefined && decCol !== null && decCol !== '') {
      for (let i = 0; i < parsed.rows.length; i++) {
        const val = parsed.rows[i][Number(decCol)]
        if (isBlankValue(val)) continue
        const res = normalizeDecision(val, 'za', {
          valueMappings: valueMappings.decision,
        })
        if (res.outcome === 'unreadable') {
          const rawStr = String(val).trim()
          const existing = unmappedDecisions.get(rawStr) || { count: 0, sampleRows: [] }
          existing.count += 1
          if (existing.sampleRows.length < 5) existing.sampleRows.push(parsed.headerRow + 1 + i)
          unmappedDecisions.set(rawStr, existing)
        }
      }
    }
  }

  const valueMappingCandidates = {
    classification: [...unmappedClassifications.entries()].map(([val, info]) => ({
      value: val,
      count: info.count,
      sampleRows: info.sampleRows,
    })),
    decision: isZaUser
      ? [...unmappedDecisions.entries()].map(([val, info]) => ({
          value: val,
          count: info.count,
          sampleRows: info.sampleRows,
        }))
      : [],
  }

  const ready = []
  const drafts = []
  const duplicates = []
  const problems = []
  const skipped = []
  const cleaned = []
  const needsChecking = []
  const cleanedByColumn = new Map()
  const seenDocNos = new Set()
  const newBarangayMap = new Map()

  parsed.rows.forEach((row, index) => {
    const excelRow = parsed.headerRow + 1 + index

    const docNoIdx = effectiveMapping.doc_no
    const ownerIdx = effectiveMapping.owner_name ?? effectiveMapping.registered_owner
    if (isNonRecordRow(row, docNoIdx, ownerIdx)) {
      skipped.push({ row: excelRow, reason: 'Non-record row (title, total, or blank)' })
      return
    }

    // Location check for LC and ZC
    if (mod.key === 'lc' || mod.key === 'zc') {
      const locIdx = effectiveMapping.location
      if (locIdx !== undefined && locIdx !== null && locIdx !== '') {
        const rawLoc = row[Number(locIdx)]
        const parsedBrgy = parseBarangayText(rawLoc)
        if (parsedBrgy?.name) {
          const numberOk = !parsedBrgy.number || isValidBarangayNumber(parsedBrgy.number)
          if (numberOk && parsedBrgy.name.length >= 2) {
            const existingPair = findBarangayByPair(parsedBrgy.number, parsedBrgy.name)
            if (!existingPair) {
              const key = `${parsedBrgy.number || ''}|${parsedBrgy.name.toLowerCase()}`
              const existing = newBarangayMap.get(key)
              if (existing) {
                existing.count += 1
                if (existing.sampleRows.length < 5) existing.sampleRows.push(excelRow)
              } else {
                newBarangayMap.set(key, {
                  number: parsedBrgy.number || null,
                  name: parsedBrgy.name,
                  label: parsedBrgy.number
                    ? `Brgy. ${parsedBrgy.number} \u2013 ${parsedBrgy.name}`
                    : `Brgy. ${parsedBrgy.name}`,
                  count: 1,
                  sampleRows: [excelRow],
                  suggestedMatch: suggestNearMatchBarangay(parsedBrgy),
                })
              }
            }
          }
        }
      }
    }

    try {
      const payload = buildPayload(mod.key, mod, row, effectiveMapping, lookups, user.id, {
        resolveBarangay: (val) => {
          if (!val) return null
          const parsedBrgy = parseBarangayText(val)
          if (!parsedBrgy) return null
          // Name first: a number can belong to several barangays.
          if (parsedBrgy.name) {
            const hit = findBarangayByPair(parsedBrgy.number, parsedBrgy.name)
            if (hit) return hit.id
          }
          if (parsedBrgy.number) {
            const matches = listBarangaysByNumber(parsedBrgy.number)
            if (matches.length === 1) return matches[0].id
          }
          return null
        },
        valueMappings,
        columnAnswers,
        dateOrders,
        userRole: user?.role,
      })

      if (!payload) {
        skipped.push({ row: excelRow, reason: 'Empty row' })
        return
      }

      const docNo = payload.doc_no ? String(payload.doc_no).trim() : ''
      const owner = (payload.owner_name || payload.registered_owner) ? String(payload.owner_name || payload.registered_owner).trim() : ''

      // Identity check: must have doc_no OR owner
      if (!docNo && !owner) {
        problems.push({ row: excelRow, docNo: '', owner: '', message: 'Row rejected: missing both document number and owner name.' })
        return
      }

      const normDocNo = normalizeDocNo(docNo)
      if (normDocNo) {
        if (seenDocNos.has(normDocNo)) {
          duplicates.push({ row: excelRow, docNo, owner, reason: 'Duplicate document number in this file' })
          return
        }
        const hit = db
          .prepare(`SELECT id, doc_no FROM ${mod.table} WHERE doc_no_norm = ? AND deleted_at IS NULL LIMIT 1`)
          .get(normDocNo)
        if (hit) {
          duplicates.push({ row: excelRow, docNo, owner, reason: 'Already exists in system' })
          return
        }
        seenDocNos.add(normDocNo)
      }

      // Check optional blank details for non-blocking heads-up
      const blankFields = []
      const placeholderFields = []
      for (const field of optionalMappedFields) {
        const colIdx = effectiveMapping[field.key]
        const rawVal = row[Number(colIdx)]
        if (isBlankValue(rawVal)) {
          blankFields.push({ field: field.key, label: field.label })
        } else if (isPlaceholderValue(rawVal)) {
          placeholderFields.push({ field: field.key, label: field.label, raw: String(rawVal).trim() })
        }
      }

      // Check document number pattern & date year range warnings (non-blocking)
      const warnings = []
      if (docNo) {
        const pat = DOC_NO_PATTERNS[mod.key]
        if (pat && !pat.regex.test(docNo.trim())) {
          warnings.push(`Document number "${docNo}" does not match standard pattern (${pat.desc}).`)
        }
      }

      const dateFieldsToCheck = [
        { key: 'doc_date', label: 'Date' },
        { key: 'or_date', label: 'OR Date' },
        { key: 'date_issued', label: 'Date Issued' },
        { key: 'lc_approval_date', label: 'Date of Approval of LC' },
      ]
      for (const df of dateFieldsToCheck) {
        const dVal = payload[df.key]
        if (dVal && typeof dVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dVal)) {
          const yr = parseInt(dVal.slice(0, 4), 10)
          if (yr < 2000 || yr > 2030) {
            warnings.push(`Date "${dVal}" for ${df.label} is outside expected year range (2000–2030).`)
          }
        }
      }

      const issues = payload._importIssues || { cleaned: [], unreadable: [], mapped: [] }
      if (issues.cleaned.length > 0) {
        cleaned.push({ row: excelRow, docNo, owner, cleaned: issues.cleaned })
        for (const item of issues.cleaned) {
          const colIdx = Number(effectiveMapping[item.field])
          const headerLabel = parsed.headers[colIdx] || item.field
          const k = item.field
          if (!cleanedByColumn.has(k)) {
            cleanedByColumn.set(k, { field: k, headerLabel, count: 0, examples: [] })
          }
          const colInfo = cleanedByColumn.get(k)
          colInfo.count += 1
          if (colInfo.examples.length < 5) {
            colInfo.examples.push({ original: item.original, stored: item.stored, rule: item.rule })
          }
        }
      }
      if (issues.unreadable.length > 0) {
        needsChecking.push({ row: excelRow, docNo, owner, unreadable: issues.unreadable })
      }

      // Check derived status
      const status = deriveStatus(mod.key, payload)
      if (status === 'complete') {
        ready.push({
          row: excelRow,
          docNo,
          owner,
          values: payload,
          cleaned: issues.cleaned,
          mapped: issues.mapped,
          unreadable: issues.unreadable,
          blankFields,
          placeholderFields,
          warnings,
        })
      } else {
        const missing = Object.entries(mod.requiredFields)
          .filter(([field]) => {
            const val = payload[field]
            return val === null || val === undefined || val === ''
          })
          .map(([field, label]) => ({ field, label: `Missing ${label}` }))
        // A row with every required field but an impossible value (a future
        // date, a 0 area, ZC areas that do not add up) is a problem to fix in
        // the sheet, not a draft with an unexplained status.
        if (!missing.length) {
          const complete = mod.schema.safeParse(payload)
          if (!complete.success) {
            problems.push({
              row: excelRow,
              docNo,
              owner,
              message: complete.error.issues[0]?.message || 'This row does not pass validation.',
            })
            return
          }
        }
        drafts.push({
          row: excelRow,
          docNo,
          owner,
          missingFields: missing.map((m) => m.field),
          missingLabels: missing.map((m) => m.label),
          values: payload,
          cleaned: issues.cleaned,
          mapped: issues.mapped,
          unreadable: issues.unreadable,
          blankFields,
          placeholderFields,
          warnings,
        })
      }
    } catch (err) {
      const docIdx = effectiveMapping.doc_no
      const ownerIdx = effectiveMapping.owner_name ?? effectiveMapping.registered_owner
      const docNo = docIdx !== undefined ? String(row[docIdx] ?? '') : ''
      const owner = ownerIdx !== undefined ? String(row[ownerIdx] ?? '') : ''
      problems.push({ row: excelRow, docNo, owner, message: err.message })
    }
  })

  // Build per-column blank summary for heads-up
  const validRows = [...ready, ...drafts]
  const totalValid = validRows.length
  const blankSummary = []
  let totalBlankRows = 0

  const blankRowSet = new Set()
  for (const r of validRows) {
    if ((r.blankFields && r.blankFields.length > 0) || (r.placeholderFields && r.placeholderFields.length > 0)) {
      blankRowSet.add(r.row)
    }
  }
  totalBlankRows = blankRowSet.size

  for (const field of optionalMappedFields) {
    const colIdx = Number(effectiveMapping[field.key])
    const headerLabel = parsed.headers[colIdx] || field.label
    let blankCount = 0
    let placeholderCount = 0
    const sampleRows = []
    const samplePlaceholders = []

    for (const r of validRows) {
      const isBlank = r.blankFields?.some((bf) => bf.field === field.key)
      const ph = r.placeholderFields?.find((pf) => pf.field === field.key)
      if (isBlank) {
        blankCount += 1
        if (sampleRows.length < 5) sampleRows.push({ row: r.row, docNo: r.docNo, owner: r.owner })
      } else if (ph) {
        placeholderCount += 1
        if (samplePlaceholders.length < 5) {
          samplePlaceholders.push({ row: r.row, docNo: r.docNo, owner: r.owner, raw: ph.raw })
        }
      }
    }

    if (blankCount > 0 || placeholderCount > 0) {
      blankSummary.push({
        fieldKey: field.key,
        label: field.label,
        headerLabel,
        colIndex: colIdx,
        blankCount,
        placeholderCount,
        totalRows: totalValid,
        allBlank: totalValid > 0 && blankCount === totalValid,
        sampleRows,
        samplePlaceholders,
      })
    }
  }

  const totalWarnings = validRows.reduce((sum, r) => sum + (r.warnings?.length || 0), 0)
  const cleanedSummary = [...cleanedByColumn.values()]

  let decisionSummary = null
  if (isZaUser && mod.key === 'lc') {
    decisionSummary = {
      granted: 0,
      denied: 0,
      unmapped: 0,
      blank: 0,
      mapped: 0,
    }
    const decCol = effectiveMapping.decision
    if (decCol !== undefined && decCol !== null && decCol !== '') {
      for (let i = 0; i < parsed.rows.length; i++) {
        const row = parsed.rows[i]
        const docNoIdx = effectiveMapping.doc_no
        const ownerIdx = effectiveMapping.owner_name ?? effectiveMapping.registered_owner
        if (isNonRecordRow(row, docNoIdx, ownerIdx)) continue

        const val = row[Number(decCol)]
        if (isBlankValue(val)) {
          decisionSummary.blank += 1
          continue
        }
        const res = normalizeDecision(val, 'za', { valueMappings: valueMappings.decision })
        if (res.outcome === 'unreadable') {
          decisionSummary.unmapped += 1
        } else if (res.outcome === 'mapped') {
          decisionSummary.mapped += 1
          if (res.value === 'Granted') decisionSummary.granted += 1
          else if (res.value === 'Denied') decisionSummary.denied += 1
        } else if (res.value === 'Granted') {
          decisionSummary.granted += 1
        } else if (res.value === 'Denied') {
          decisionSummary.denied += 1
        }
      }
    }
  }

  return {
    ready,
    drafts,
    duplicates,
    problems,
    skipped,
    cleaned,
    cleanedSummary,
    needsChecking,
    valueMappingCandidates,
    columnQuestions,
    decisionSummary,
    newBarangays: [...newBarangayMap.values()],
    blankSummary,
    totalBlankRows,
    totalWarnings,
  }
}

export async function buildProblemRowsWorkbook({ key, token, sheetName, mapping, user }) {
  const mod = MODULES[key]
  const filePath = importPathFor(token)
  const workbook = await workbookFromFile(filePath)
  const sheet = workbook.getWorksheet(sheetName) || workbook.worksheets[0]
  if (!sheet) throw new HttpError(422, 'Sheet not found.')
  const parsed = readSheet(sheet)
  const lookups = buildLookups()

  const { problems } = analyzeImportRows({ mod, parsed, mapping, lookups, user })
  if (!problems.length) throw new HttpError(400, 'There are no problem rows to download.')

  const outWorkbook = new ExcelJS.Workbook()
  outWorkbook.creator = 'OCPDC Zoning — City of Laoag'
  const outSheet = outWorkbook.addWorksheet('Problem Rows')
  const headers = [...parsed.headers, 'Problem Reason']
  outSheet.addRow(headers)

  const headerRow = outSheet.getRow(1)
  headerRow.font = { bold: true }

  for (const prob of problems) {
    const origRow = parsed.rows[prob.row - parsed.headerRow - 1] || []
    outSheet.addRow([...origRow, prob.message])
  }

  return Buffer.from(await outWorkbook.xlsx.writeBuffer())
}

export async function buildBlankRowsWorkbook({ key, token, sheetName, mapping, user }) {
  const mod = MODULES[key]
  const filePath = importPathFor(token)
  const workbook = await workbookFromFile(filePath)
  const sheet = workbook.getWorksheet(sheetName) || workbook.worksheets[0]
  if (!sheet) throw new HttpError(422, 'Sheet not found.')
  const parsed = readSheet(sheet)
  const lookups = buildLookups()

  const analysis = analyzeImportRows({ mod, parsed, mapping, lookups, user })
  const rowsWithBlanks = [...analysis.ready, ...analysis.drafts].filter(
    (r) => (r.blankFields && r.blankFields.length > 0) || (r.placeholderFields && r.placeholderFields.length > 0),
  )
  if (!rowsWithBlanks.length) {
    throw new HttpError(400, 'There are no rows with blank details to download.')
  }

  const outWorkbook = new ExcelJS.Workbook()
  outWorkbook.creator = 'OCPDC Zoning — City of Laoag'
  const outSheet = outWorkbook.addWorksheet('Rows with Blank Details')

  const isZaUser = user?.role === 'za'
  const visibleFields = mod.importFields.filter(
    (f) => isZaUser || !zaOnlyFieldsFor(mod.key).includes(f.key),
  )

  // Map only visible columns to avoid leaking ZA-only columns
  const colIndices = []
  const headers = ['Sheet Row', 'Document No.', 'Owner']
  for (const f of visibleFields) {
    const idx = mapping[f.key]
    if (idx !== undefined && idx !== null && idx !== '') {
      colIndices.push({ idx: Number(idx), field: f })
      headers.push(parsed.headers[Number(idx)] || f.label)
    }
  }
  headers.push('Blank Details (Optional)')
  outSheet.addRow(headers)
  outSheet.getRow(1).font = { bold: true }

  for (const r of rowsWithBlanks) {
    const origRow = parsed.rows[r.row - parsed.headerRow - 1] || []
    const rowValues = [r.row, r.docNo || '—', r.owner || '—']
    for (const item of colIndices) {
      rowValues.push(origRow[item.idx] ?? '')
    }
    const blankList = (r.blankFields || []).map((b) => b.label)
    const phList = (r.placeholderFields || []).map((p) => `${p.label} ("${p.raw}")`)
    const combined = [...blankList, ...phList].join(', ')
    rowValues.push(combined)
    outSheet.addRow(rowValues)
  }

  return Buffer.from(await outWorkbook.xlsx.writeBuffer())
}

/* ---------------------------------------------------------------- preview */

export async function importPreview({
  mod,
  workbook,
  sheetName = null,
  headerRow = null,
  valueMappings = {},
  columnAnswers = {},
  user,
}) {
  const isUserZa = user?.role === 'za'
  const targetModKey = mod.key

  const { sheets, recommendedSheet } = getAvailableWorksheets(workbook, targetModKey)
  const chosenSheetName = sheetName && sheets.includes(sheetName) ? sheetName : recommendedSheet
  const sheet = workbook.getWorksheet(chosenSheetName)
  if (!sheet) throw new HttpError(422, 'Worksheet not found.')

  const parsed = readSheet(sheet, 5000, headerRow)
  const fingerprint = fingerprintSheet(targetModKey, parsed.headers, sheet.name)

  const fields = mod.importFields.filter((field) => isUserZa || !zaOnlyFieldsFor(mod.key).includes(field.key))
  const suggested = Object.fromEntries(
    Object.entries(suggestMapping(mod, parsed.headers)).filter(([key]) =>
      fields.some((field) => field.key === key),
    ),
  )

  const lookups = buildLookups()
  const analysis = analyzeImportRows({
    mod,
    parsed,
    mapping: suggested,
    lookups,
    user,
    valueMappings,
    columnAnswers,
  })

  return {
    sheets,
    sheet: chosenSheetName,
    headerRow: parsed.headerRow,
    headers: parsed.headers,
    rowCount: parsed.rows.length,
    truncated: parsed.truncated,
    fingerprint,
    suggested,
    fields: fields.map(({ key, label, required = false, type, options }) => ({
      key,
      label,
      required,
      type,
      options: options || null,
    })),
    analysis: {
      readyCount: analysis.ready.length,
      draftCount: analysis.drafts.length,
      duplicateCount: analysis.duplicates.length,
      problemCount: analysis.problems.length,
      skippedCount: analysis.skipped.length,
      cleanedCount: analysis.cleaned.length,
      needsCheckingCount: analysis.needsChecking.length,
      newBarangayCount: analysis.newBarangays.length,
      warningCount: analysis.totalWarnings || 0,
      readySample: analysis.ready.slice(0, 100),
      draftSample: analysis.drafts.slice(0, 100),
      duplicateSample: analysis.duplicates.slice(0, 50),
      problemSample: analysis.problems.slice(0, 50),
      cleanedSummary: analysis.cleanedSummary,
      needsCheckingSample: analysis.needsChecking.slice(0, 100),
      valueMappingCandidates: analysis.valueMappingCandidates,
      columnQuestions: analysis.columnQuestions,
      decisionSummary: analysis.decisionSummary,
      newBarangays: analysis.newBarangays,
      blankSummary: analysis.blankSummary,
      totalBlankRows: analysis.totalBlankRows,
    },
    bulkFillAllowed: BULK_FILL_ALLOW_LIST[targetModKey] || [],
    newBarangays: analysis.newBarangays.length,
    newBarangayExamples: analysis.newBarangays.slice(0, 8).map((b) => b.label),
    previewRows: parsed.rows.slice(0, 8),
  }
}

/* ----------------------------------------------------------------- commit */

export async function commitImport({
  key,
  token,
  sheetName,
  mapping,
  approvedBarangays = [],
  barangayMappings = {},
  excludedRows = [],
  fillIns = [],
  valueMappings = {},
  columnAnswers = {},
  user,
}) {
  const mod = MODULES[key]

  // Enforce valueMappings validation (tampered mapping check) before reading file
  if (valueMappings && typeof valueMappings === 'object') {
    if (valueMappings.classification && typeof valueMappings.classification === 'object') {
      const lookups = buildLookups()
      for (const [from, to] of Object.entries(valueMappings.classification)) {
        const cleanTo = String(to).toLowerCase().replace(/\s+/g, ' ')
        if (!lookups.byName.has(cleanTo)) {
          throw new HttpError(422, `Invalid classification mapping target "${to}".`)
        }
      }
    }
    if (valueMappings.decision && typeof valueMappings.decision === 'object') {
      if (user.role !== 'za') {
        throw new HttpError(403, 'Permission denied: only Zoning Administrator can map decisions.')
      }
      for (const [from, to] of Object.entries(valueMappings.decision)) {
        if (to !== 'Granted' && to !== 'Denied') {
          throw new HttpError(422, `Invalid decision mapping target "${to}". Must be Granted or Denied.`)
        }
      }
    }
  }

  // Enforce columnAnswers validation
  if (columnAnswers && typeof columnAnswers === 'object') {
    for (const [col, ans] of Object.entries(columnAnswers)) {
      if (ans !== 'month/day' && ans !== 'day/month') {
        throw new HttpError(422, `Invalid column answer "${ans}" for ${col}.`)
      }
    }
  }

  // Enforce required columns
  const requiredOwnerKey = key === 'zc' ? 'registered_owner' : 'owner_name'
  if (!mapping || mapping.doc_no === undefined || mapping[requiredOwnerKey] === undefined) {
    throw new HttpError(422, 'The document number and owner columns must be mapped.', {
      code: 'import_columns_missing',
    })
  }

  const filePath = importPathFor(token)
  const fileBuffer = fs.readFileSync(filePath)
  const fileHash = crypto.createHash('sha256').update(fileBuffer).digest('hex')
  const workbook = await workbookFromFile(filePath)
  const sheet = workbook.getWorksheet(sheetName) || workbook.worksheets[0]
  if (!sheet) throw new HttpError(422, 'That file has no worksheets.')
  const parsed = readSheet(sheet)

  // 1. Enforce fingerprint check on server
  const fp = fingerprintSheet(key, parsed.headers, sheet.name)
  if (fp.status === 'blocked') {
    throw new HttpError(422, fp.message, { code: 'wrong_sheet', details: fp })
  }

  // 3. Strip ZA fields if not ZA
  const effectiveMapping = { ...mapping }
  if (user.role !== 'za') {
    for (const f of zaOnlyFieldsFor(key)) delete effectiveMapping[f]
  }

  // 3d. Validate fill-ins: server enforcement
  const fillInsByRow = new Map()
  if (fillIns && (Array.isArray(fillIns) || typeof fillIns === 'object')) {
    const rawList = Array.isArray(fillIns)
      ? fillIns
      : Object.entries(fillIns).flatMap(([row, fields]) =>
          Object.entries(fields || {}).map(([field, value]) => ({ row, field, value })),
        )

    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue
      const rowNum = Number(item.row)
      if (
        !Number.isInteger(rowNum) ||
        rowNum < parsed.headerRow + 1 ||
        rowNum > parsed.headerRow + parsed.rows.length
      ) {
        throw new HttpError(422, `Invalid row reference ${item.row} in fill-ins.`)
      }
      const fieldKey = String(item.field || '').trim()
      const fieldDef = mod.importFields.find((f) => f.key === fieldKey)
      if (!fieldDef) {
        throw new HttpError(422, `Row ${rowNum}: Unknown field "${fieldKey}".`)
      }

      // Reject ZA-only fill-ins from non-ZA roles
      if (user.role !== 'za' && zaOnlyFieldsFor(key).includes(fieldKey)) {
        throw new HttpError(403, `Row ${rowNum}: You do not have permission to edit ${fieldDef.label}.`)
      }

      // Ensure fill-in only targets a cell that was blank in the sheet
      const rowIndex = rowNum - parsed.headerRow - 1
      const origRow = parsed.rows[rowIndex] || []
      const colIdx = effectiveMapping[fieldKey]
      if (colIdx !== undefined && colIdx !== null && colIdx !== '') {
        const rawCell = origRow[Number(colIdx)]
        if (!isBlankValue(rawCell)) {
          throw new HttpError(
            422,
            `Row ${rowNum}: Field "${fieldDef.label}" already has data in the spreadsheet and cannot be overwritten.`,
          )
        }
      }

      // Re-validate value with field validators
      const val = item.value
      if (val !== null && val !== undefined && val !== '') {
        try {
          if (fieldDef.type === 'number') {
            const num = parseNumberValue(val, fieldDef.label)
            if (num !== null && num < 0) throw new Error(`${fieldDef.label} must be 0 or more.`)
          } else if (fieldDef.type === 'date') {
            parseDateValue(val)
          } else if (fieldDef.options && Array.isArray(fieldDef.options)) {
            if (!fieldDef.options.includes(val)) {
              throw new Error(`"${val}" is not a valid option for ${fieldDef.label}.`)
            }
          } else if (fieldDef.type === 'classification') {
            const lookups = buildLookups()
            resolveClassification(val, lookups, fieldDef.label)
          }
        } catch (err) {
          throw new HttpError(422, `Row ${rowNum}: ${err.message}`)
        }
      }

      if (!fillInsByRow.has(rowNum)) fillInsByRow.set(rowNum, {})
      fillInsByRow.get(rowNum)[fieldKey] = val
    }
  }

  const excludedSet = new Set((excludedRows || []).map(Number))

  // 4. Run commit inside transaction
  const result = tx(() => {
    const now = nowIso()
    const batchInfo = db
      .prepare(
        `INSERT INTO import_batches (
          module, file_name, file_hash, sheet_name, user_id, kind, created_at
        ) VALUES (?, ?, ?, ?, ?, 'records', ?)`,
      )
      .run(key, path.basename(filePath), fileHash, sheet.name, user.id, now)
    const batchId = Number(batchInfo.lastInsertRowid)

    let barangaysCreated = 0
    const approvedMap = new Map()
    if (Array.isArray(approvedBarangays)) {
      for (const item of approvedBarangays) {
        if (!item?.number || !item?.name) continue
        const { barangay, created } = createApprovedBarangay({
          number: item.number,
          name: item.name,
          userId: user.id,
          batchId,
        })
        approvedMap.set(`${barangay.number}|${barangay.name.toLowerCase()}`, barangay.id)
        if (created) barangaysCreated += 1
      }
    }

    const lookups = buildLookups()

    const resolveBarangay = (rawLocation) => {
      if (!rawLocation) return null
      const parsedLocation = parseBarangayText(rawLocation)
      if (!parsedLocation) return null
      const pairKey = `${parsedLocation.number}|${parsedLocation.name ? parsedLocation.name.toLowerCase() : ''}`

      if (barangayMappings && barangayMappings[pairKey]) {
        return Number(barangayMappings[pairKey])
      }
      if (barangayMappings && barangayMappings[String(rawLocation).trim()]) {
        return Number(barangayMappings[String(rawLocation).trim()])
      }

      if (parsedLocation.name) {
        const hit = findBarangayByPair(parsedLocation.number, parsedLocation.name)
        if (hit) return hit.id
      }
      if (parsedLocation.number) {
        const matches = listBarangaysByNumber(parsedLocation.number)
        if (matches.length === 1) return matches[0].id
      }

      if (approvedMap.has(pairKey)) {
        return approvedMap.get(pairKey)
      }

      throw new Error(`Barangay "${String(rawLocation).trim()}" was not approved.`)
    }

    const errors = []
    let imported = 0
    let drafts = 0
    let duplicates = 0
    let skipped = 0
    let needsCheckingCount = 0
    let cleanedCount = 0
    let totalFilledCells = 0
    const seenBatchDocNos = new Set()

    parsed.rows.forEach((row, index) => {
      const excelRow = parsed.headerRow + 1 + index
      if (excludedSet.has(excelRow)) {
        skipped += 1
        return
      }

      const docNoIdx = effectiveMapping.doc_no
      const ownerIdx = effectiveMapping.owner_name ?? effectiveMapping.registered_owner
      if (isNonRecordRow(row, docNoIdx, ownerIdx)) {
        skipped += 1
        return
      }

      try {
        const rowFillIns = fillInsByRow.get(excelRow) || null
        let rowFilledCount = 0
        if (rowFillIns) {
          for (const [k, v] of Object.entries(rowFillIns)) {
            if (v !== null && v !== undefined && v !== '') rowFilledCount += 1
          }
        }
        totalFilledCells += rowFilledCount

        const payload = buildPayload(key, mod, row, effectiveMapping, lookups, user.id, {
          resolveBarangay,
          fillIns: rowFillIns,
          valueMappings,
          columnAnswers,
          user,
        })
        if (!payload) {
          skipped += 1
          return
        }

        const docNo = payload.doc_no ? String(payload.doc_no).trim() : ''
        const owner = (payload.owner_name || payload.registered_owner) ? String(payload.owner_name || payload.registered_owner).trim() : ''
        if (!docNo && !owner) {
          errors.push({ row: excelRow, message: 'Row rejected: missing both document number and owner name.' })
          return
        }

        const normDocNo = normalizeDocNo(docNo)
        if (normDocNo) {
          if (seenBatchDocNos.has(normDocNo)) {
            duplicates += 1
            return
          }
          const dupInDb = db
            .prepare(`SELECT id FROM ${mod.table} WHERE doc_no_norm = ? AND deleted_at IS NULL LIMIT 1`)
            .get(normDocNo)
          if (dupInDb) {
            duplicates += 1
            return
          }
          seenBatchDocNos.add(normDocNo)
        }

        const created = createRecord(key, payload, user, {
          importBatchId: batchId,
          action: 'import',
          filledCount: rowFilledCount,
        })
        imported += 1
        if (created.record.status === 'draft') drafts += 1

        // Store original values and issues in import_source
        const rawOrig = { ...(payload._rawOriginal || {}) }
        if (user.role !== 'za') {
          for (const f of zaOnlyFieldsFor(key)) delete rawOrig[f]
        }
        const issuesToStore = {
          cleaned: payload._importIssues?.cleaned || [],
          unreadable: payload._importIssues?.unreadable || [],
          mapped: payload._importIssues?.mapped || [],
        }
        if (user.role !== 'za') {
          const hidden = zaOnlyFieldsFor(key)
          issuesToStore.cleaned = issuesToStore.cleaned.filter((item) => !hidden.includes(item.field))
          issuesToStore.unreadable = issuesToStore.unreadable.filter((item) => !hidden.includes(item.field))
          issuesToStore.mapped = issuesToStore.mapped.filter((item) => !hidden.includes(item.field))
        }

        if (issuesToStore.unreadable.length > 0) needsCheckingCount += 1
        if (issuesToStore.cleaned.length > 0) cleanedCount += 1

        db.prepare(
          `INSERT INTO import_source (
            module, record_id, batch_id, sheet_name, sheet_row, original_json, issues_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          key,
          created.record.id,
          batchId,
          sheet.name,
          excelRow,
          JSON.stringify(rawOrig),
          JSON.stringify(issuesToStore),
          now,
        )

        const qrColumnIdx = effectiveMapping.qr || effectiveMapping.legacy_qr
        if (qrColumnIdx !== undefined && qrColumnIdx !== null && row[qrColumnIdx]) {
          const qrVal = String(row[qrColumnIdx]).trim()
          if (qrVal) {
            db.prepare(
              `INSERT INTO legacy_qr (module, record_id, legacy_value, source, batch_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(legacy_value) DO NOTHING`,
            ).run(key, created.record.id, qrVal, 'excel_import', batchId, now)
          }
        }
      } catch (error) {
        if (error?.extra?.code === 'duplicate_doc_no') {
          duplicates += 1
          return
        }
        const fieldErrors = error?.extra?.fieldErrors
        const detail = fieldErrors ? Object.values(fieldErrors).join(' ') : ''
        errors.push({ row: excelRow, message: `${error.message}${detail ? ` ${detail}` : ''}`.trim() })
      }
    })

    db.prepare(
      `UPDATE import_batches
          SET imported_count = ?, draft_count = ?, duplicate_count = ?, error_count = ?, barangays_created = ?
        WHERE id = ?`,
    ).run(imported, drafts, duplicates, errors.length, barangaysCreated, batchId)

    recordAudit({
      entityType: 'import_batch',
      entityId: batchId,
      action: 'create',
      userId: user.id,
      newValue: {
        imported,
        drafts,
        duplicates,
        errors: errors.length,
        barangaysCreated,
        filledCells: totalFilledCells,
        cleanedCount,
        needsChecking: needsCheckingCount,
      },
    })

    return {
      batchId,
      imported,
      drafts,
      needsChecking: needsCheckingCount,
      duplicates,
      skipped,
      barangaysCreated,
      filledCells: totalFilledCells,
      cleanedCount,
      errors: errors.slice(0, 40),
      errorCount: errors.length,
    }
  })

  try {
    fs.unlinkSync(filePath)
  } catch {
    /* ignore */
  }

  return result
}

/* -------------------------------------------------- decisions from sheet */

export async function previewDecisionsImport({
  key,
  token,
  sheetName = null,
  valueMappings = {},
  user,
}) {
  if (user?.role !== 'za') {
    throw new HttpError(403, 'You do not have permission to do this.', { code: 'forbidden' })
  }
  const mod = MODULES[key]
  const filePath = importPathFor(token)
  const workbook = await workbookFromFile(filePath)
  const { sheets, recommendedSheet } = getAvailableWorksheets(workbook, key)
  const chosenSheetName = sheetName && sheets.includes(sheetName) ? sheetName : recommendedSheet
  const sheet = workbook.getWorksheet(chosenSheetName)
  if (!sheet) throw new HttpError(422, 'Worksheet not found.')
  const parsed = readSheet(sheet)

  const fp = fingerprintSheet(key, parsed.headers, sheet.name)
  if (fp.status === 'blocked') {
    throw new HttpError(422, fp.message, { code: 'wrong_sheet', details: fp })
  }

  const suggested = suggestMapping(mod, parsed.headers)
  const docNoIdx = suggested.doc_no
  const ownerIdx = suggested.owner_name ?? suggested.registered_owner
  const decisionIdx = suggested.decision
  const remarksIdx = suggested.remarks ?? suggested.za_comment

  if (docNoIdx === undefined || docNoIdx === null || docNoIdx === '') {
    throw new HttpError(422, 'The document number column could not be identified.')
  }

  const matched = []
  const unmatched = []
  const unmappedDecisions = new Map()

  parsed.rows.forEach((row, index) => {
    const excelRow = parsed.headerRow + 1 + index
    if (isNonRecordRow(row, docNoIdx, ownerIdx)) return

    const rawDocNo = row[Number(docNoIdx)]
    const normDocNo = normalizeDocNo(rawDocNo)
    const rawOwner = ownerIdx !== undefined && ownerIdx !== null && ownerIdx !== '' ? String(row[Number(ownerIdx)] ?? '').trim() : ''

    if (!normDocNo) {
      if (rawOwner) {
        unmatched.push({
          row: excelRow,
          docNo: String(rawDocNo ?? '—'),
          sheetOwner: rawOwner,
          reason: 'No valid document number in row',
        })
      }
      return
    }

    const existing = db
      .prepare(`SELECT * FROM ${mod.table} WHERE doc_no_norm = ? AND deleted_at IS NULL LIMIT 1`)
      .get(normDocNo)

    if (!existing) {
      unmatched.push({
        row: excelRow,
        docNo: String(rawDocNo).trim(),
        sheetOwner: rawOwner || '—',
        reason: 'No record with this document number exists in the system',
      })
      return
    }

    let currentDecision = null
    let proposedDecision = null
    let decisionCanBeFilled = false
    let currentRemarks = null
    let proposedRemarks = null
    let remarksCanBeFilled = false

    if (key === 'lc') {
      currentDecision = existing.decision ? String(existing.decision).trim() : null
      currentRemarks = existing.remarks ? String(existing.remarks).trim() : null

      if (decisionIdx !== undefined && decisionIdx !== null && decisionIdx !== '') {
        const rawDec = row[Number(decisionIdx)]
        if (!isBlankValue(rawDec)) {
          const normDec = normalizeDecision(rawDec, 'za', { valueMappings: valueMappings.decision || {} })
          proposedDecision = normDec.value
          if (normDec.outcome === 'unreadable') {
            const rawStr = String(rawDec).trim()
            const prev = unmappedDecisions.get(rawStr) || { count: 0, sampleRows: [] }
            prev.count += 1
            if (prev.sampleRows.length < 5) prev.sampleRows.push(excelRow)
            unmappedDecisions.set(rawStr, prev)
          }
        }
      }

      if (remarksIdx !== undefined && remarksIdx !== null && remarksIdx !== '') {
        const rawRem = row[Number(remarksIdx)]
        if (!isBlankValue(rawRem)) {
          proposedRemarks = normalizeText(rawRem).value
        }
      }

      decisionCanBeFilled = !currentDecision && !!proposedDecision
      remarksCanBeFilled = !currentRemarks && !!proposedRemarks
    } else if (key === 'op') {
      currentRemarks = existing.za_comment ? String(existing.za_comment).trim() : null
      if (remarksIdx !== undefined && remarksIdx !== null && remarksIdx !== '') {
        const rawRem = row[Number(remarksIdx)]
        if (!isBlankValue(rawRem)) {
          proposedRemarks = normalizeText(rawRem).value
        }
      }
      remarksCanBeFilled = !currentRemarks && !!proposedRemarks
    } else if (key === 'zc') {
      currentRemarks = existing.remarks ? String(existing.remarks).trim() : null
      if (remarksIdx !== undefined && remarksIdx !== null && remarksIdx !== '') {
        const rawRem = row[Number(remarksIdx)]
        if (!isBlankValue(rawRem)) {
          proposedRemarks = normalizeText(rawRem).value
        }
      }
      remarksCanBeFilled = !currentRemarks && !!proposedRemarks
    }

    const canApply = decisionCanBeFilled || remarksCanBeFilled
    const systemOwner = existing.owner_name || existing.registered_owner || ''
    const ownerMismatch = isStrongOwnerMismatch(rawOwner, systemOwner)

    matched.push({
      row: excelRow,
      recordId: existing.id,
      docNo: existing.doc_no,
      systemOwner,
      sheetOwner: rawOwner || '—',
      ownerMismatch,
      mismatchReason: ownerMismatch
        ? `Sheet owner "${rawOwner}" does not match system owner "${systemOwner}"`
        : null,
      currentDecision,
      proposedDecision,
      decisionCanBeFilled,
      currentRemarks,
      proposedRemarks,
      remarksCanBeFilled,
      canApply,
      applyByDefault: canApply && !ownerMismatch,
    })
  })

  return {
    token,
    sheet: chosenSheetName,
    sheets,
    matched,
    unmatched,
    summary: {
      totalRows: parsed.rows.length,
      matchedCount: matched.length,
      unmatchedCount: unmatched.length,
      mismatchedCount: matched.filter((m) => m.ownerMismatch).length,
      canApplyCount: matched.filter((m) => m.canApply).length,
      willApplyCount: matched.filter((m) => m.applyByDefault).length,
      alreadyDecidedCount: matched.filter((m) => !m.canApply && (m.currentDecision || m.currentRemarks)).length,
    },
    valueMappingCandidates: {
      decision: [...unmappedDecisions.entries()].map(([val, info]) => ({
        value: val,
        count: info.count,
        sampleRows: info.sampleRows,
      })),
    },
  }
}

export async function commitDecisionsImport({
  key,
  token,
  sheetName = null,
  selectedRows = null,
  valueMappings = {},
  user,
}) {
  if (user?.role !== 'za') {
    throw new HttpError(403, 'You do not have permission to do this.', { code: 'forbidden' })
  }

  // Validate valueMappings.decision
  if (valueMappings?.decision && typeof valueMappings.decision === 'object') {
    for (const [from, to] of Object.entries(valueMappings.decision)) {
      if (to !== 'Granted' && to !== 'Denied') {
        throw new HttpError(422, `Invalid decision mapping target "${to}". Must be Granted or Denied.`)
      }
    }
  }

  const mod = MODULES[key]
  const filePath = importPathFor(token)
  const fileBuffer = fs.readFileSync(filePath)
  const fileHash = crypto.createHash('sha256').update(fileBuffer).digest('hex')
  const workbook = await workbookFromFile(filePath)
  const sheet = workbook.getWorksheet(sheetName) || workbook.worksheets[0]
  if (!sheet) throw new HttpError(422, 'Worksheet not found.')
  const parsed = readSheet(sheet)

  const fp = fingerprintSheet(key, parsed.headers, sheet.name)
  if (fp.status === 'blocked') {
    throw new HttpError(422, fp.message, { code: 'wrong_sheet' })
  }

  const suggested = suggestMapping(mod, parsed.headers)
  const docNoIdx = suggested.doc_no
  const ownerIdx = suggested.owner_name ?? suggested.registered_owner
  const decisionIdx = suggested.decision
  const remarksIdx = suggested.remarks ?? suggested.za_comment

  if (docNoIdx === undefined || docNoIdx === null || docNoIdx === '') {
    throw new HttpError(422, 'The document number column could not be identified.')
  }

  const selectedSet = selectedRows && Array.isArray(selectedRows) ? new Set(selectedRows.map(Number)) : null

  return tx(() => {
    const now = nowIso()
    const batchInfo = db
      .prepare(
        `INSERT INTO import_batches (
          module, file_name, file_hash, sheet_name, user_id, kind, created_at
        ) VALUES (?, ?, ?, ?, ?, 'decisions', ?)`
      )
      .run(key, path.basename(filePath), fileHash, sheet.name, user.id, now)
    const batchId = Number(batchInfo.lastInsertRowid)

    let updatedCount = 0
    let skippedCount = 0
    const updatedRecords = []

    parsed.rows.forEach((row, index) => {
      const excelRow = parsed.headerRow + 1 + index
      if (isNonRecordRow(row, docNoIdx, ownerIdx)) {
        skippedCount += 1
        return
      }

      const rawDocNo = row[Number(docNoIdx)]
      const normDocNo = normalizeDocNo(rawDocNo)
      const rawOwner = ownerIdx !== undefined && ownerIdx !== null && ownerIdx !== '' ? String(row[Number(ownerIdx)] ?? '').trim() : ''

      if (!normDocNo) {
        skippedCount += 1
        return
      }

      const existing = db
        .prepare(`SELECT * FROM ${mod.table} WHERE doc_no_norm = ? AND deleted_at IS NULL LIMIT 1`)
        .get(normDocNo)

      if (!existing) {
        skippedCount += 1
        return
      }

      const systemOwner = existing.owner_name || existing.registered_owner || ''
      const ownerMismatch = isStrongOwnerMismatch(rawOwner, systemOwner)

      if (selectedSet) {
        if (!selectedSet.has(excelRow)) {
          skippedCount += 1
          return
        }
      } else {
        if (ownerMismatch) {
          skippedCount += 1
          return
        }
      }

      const updates = {}
      const rawOrig = {}
      const issues = { cleaned: [], unreadable: [], mapped: [], appliedFields: [] }

      if (key === 'lc') {
        const currentDecision = existing.decision ? String(existing.decision).trim() : null
        const currentRemarks = existing.remarks ? String(existing.remarks).trim() : null

        if (decisionIdx !== undefined && decisionIdx !== null && decisionIdx !== '') {
          const rawDec = row[Number(decisionIdx)]
          rawOrig.decision = rawDec
          if (!isBlankValue(rawDec)) {
            const normDec = normalizeDecision(rawDec, 'za', { valueMappings: valueMappings.decision || {} })
            if (normDec.value && !currentDecision) {
              updates.decision = normDec.value
              issues.appliedFields.push('decision')
              if (normDec.outcome === 'mapped') {
                issues.mapped.push({ field: 'decision', original: String(rawDec), stored: normDec.value, rule: normDec.rule })
              } else if (normDec.outcome === 'cleaned') {
                issues.cleaned.push({ field: 'decision', original: String(rawDec), stored: normDec.value, rule: normDec.rule })
              }
            }
          }
        }

        if (remarksIdx !== undefined && remarksIdx !== null && remarksIdx !== '') {
          const rawRem = row[Number(remarksIdx)]
          rawOrig.remarks = rawRem
          if (!isBlankValue(rawRem)) {
            const normRem = normalizeText(rawRem)
            if (normRem.value && !currentRemarks) {
              updates.remarks = normRem.value
              issues.appliedFields.push('remarks')
              if (normRem.outcome === 'cleaned') {
                issues.cleaned.push({ field: 'remarks', original: String(rawRem), stored: normRem.value, rule: normRem.rule })
              }
            }
          }
        }
      } else if (key === 'op') {
        const currentComment = existing.za_comment ? String(existing.za_comment).trim() : null
        if (remarksIdx !== undefined && remarksIdx !== null && remarksIdx !== '') {
          const rawRem = row[Number(remarksIdx)]
          rawOrig.za_comment = rawRem
          if (!isBlankValue(rawRem)) {
            const normRem = normalizeText(rawRem)
            if (normRem.value && !currentComment) {
              updates.za_comment = normRem.value
              issues.appliedFields.push('za_comment')
            }
          }
        }
      } else if (key === 'zc') {
        const currentRemarks = existing.remarks ? String(existing.remarks).trim() : null
        if (remarksIdx !== undefined && remarksIdx !== null && remarksIdx !== '') {
          const rawRem = row[Number(remarksIdx)]
          rawOrig.remarks = rawRem
          if (!isBlankValue(rawRem)) {
            const normRem = normalizeText(rawRem)
            if (normRem.value && !currentRemarks) {
              updates.remarks = normRem.value
              issues.appliedFields.push('remarks')
            }
          }
        }
      }

      if (Object.keys(updates).length === 0) {
        skippedCount += 1
        return
      }

      const setClauses = []
      const setArgs = []
      for (const [col, val] of Object.entries(updates)) {
        setClauses.push(`${col} = ?`)
        setArgs.push(val)
      }
      setClauses.push('version = version + 1')
      setClauses.push('updated_by = ?')
      setArgs.push(user.id)
      setClauses.push('updated_at = ?')
      setArgs.push(now)
      setArgs.push(existing.id)

      db.prepare(`UPDATE ${mod.table} SET ${setClauses.join(', ')} WHERE id = ?`).run(...setArgs)

      for (const [col, val] of Object.entries(updates)) {
        recordAudit({
          entityType: key,
          entityId: existing.id,
          action: 'import',
          field: col,
          oldValue: null,
          newValue: val,
          userId: user.id,
        })
      }

      db.prepare(
        `INSERT INTO import_source (
          module, record_id, batch_id, sheet_name, sheet_row, original_json, issues_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        key,
        existing.id,
        batchId,
        sheet.name,
        excelRow,
        JSON.stringify(rawOrig),
        JSON.stringify(issues),
        now,
      )

      updatedCount += 1
      updatedRecords.push({
        id: existing.id,
        doc_no: existing.doc_no,
        updates,
      })
    })

    db.prepare('UPDATE import_batches SET imported_count = ? WHERE id = ?').run(updatedCount, batchId)

    recordAudit({
      entityType: 'import_batch',
      entityId: batchId,
      action: 'apply_decisions',
      userId: user.id,
      newValue: { updatedCount, batchId },
    })

    return {
      batchId,
      updatedCount,
      skippedCount,
      updatedRecords,
      kind: 'decisions',
    }
  })
}

/* ------------------------------------------------------------------- undo */

export function undoImportBatch({ key, batchId, user }) {
  const mod = MODULES[key]
  const batch = db.prepare('SELECT * FROM import_batches WHERE id = ? AND module = ?').get(batchId, key)
  if (!batch) throw new HttpError(404, 'Import batch not found.')
  if (batch.undone_at) throw new HttpError(409, 'This import has already been undone.')

  if (batch.user_id !== user.id && user.role !== 'za') {
    throw new HttpError(403, 'You can only undo imports you created. The Zoning Administrator can undo any import.', {
      code: 'forbidden',
    })
  }

  return tx(() => {
    const now = nowIso()

    if (batch.kind === 'decisions') {
      const sources = db
        .prepare('SELECT * FROM import_source WHERE batch_id = ? AND module = ?')
        .all(batchId, key)

      const undoneIds = []
      const keptRecords = []

      for (const source of sources) {
        const record = db
          .prepare(`SELECT * FROM ${mod.table} WHERE id = ? AND deleted_at IS NULL`)
          .get(source.record_id)
        if (!record) continue

        let issues = {}
        try {
          issues = JSON.parse(source.issues_json || '{}')
        } catch {}
        const appliedFields = issues.appliedFields || ['decision', 'remarks']

        // Check if record was edited after this decision import
        const laterAudits = db
          .prepare(
            `SELECT * FROM audit_log
              WHERE entity_type = ? AND entity_id = ? AND created_at > ? AND action = 'update'`,
          )
          .all(key, record.id, source.created_at)

        if (laterAudits.length > 0) {
          keptRecords.push({
            id: record.id,
            doc_no: record.doc_no,
            owner: record.owner_name || record.registered_owner,
          })
          continue
        }

        const setClauses = appliedFields.map((f) => `${f} = NULL`)
        setClauses.push('version = version + 1')
        setClauses.push('updated_by = ?')
        setClauses.push('updated_at = ?')

        db.prepare(`UPDATE ${mod.table} SET ${setClauses.join(', ')} WHERE id = ?`).run(
          user.id,
          now,
          record.id,
        )

        for (const f of appliedFields) {
          recordAudit({
            entityType: key,
            entityId: record.id,
            action: 'update',
            field: `${f}_undo`,
            oldValue: String(record[f] ?? ''),
            newValue: null,
            userId: user.id,
          })
        }
        undoneIds.push(record.id)
      }

      db.prepare('UPDATE import_batches SET undone_at = ?, undone_by = ? WHERE id = ?').run(now, user.id, batchId)
      recordAudit({
        entityType: 'import_batch',
        entityId: batchId,
        action: 'undo',
        userId: user.id,
        newValue: { undoneCount: undoneIds.length, keptCount: keptRecords.length, kind: 'decisions' },
      })

      return {
        batchId,
        undoneCount: undoneIds.length,
        keptCount: keptRecords.length,
        keptRecords,
        kind: 'decisions',
      }
    }

    const records = db
      .prepare(`SELECT * FROM ${mod.table} WHERE import_batch_id = ? AND deleted_at IS NULL`)
      .all(batchId)

    const uneditedIds = []
    const keptRecords = []

    for (const record of records) {
      const isEdited =
        record.version > 1 ||
        (record.updated_at !== record.created_at && record.updated_by !== record.created_by)
      if (isEdited) {
        keptRecords.push({
          id: record.id,
          doc_no: record.doc_no,
          owner: record.owner_name || record.registered_owner,
        })
      } else {
        uneditedIds.push(record.id)
      }
    }

    if (uneditedIds.length) {
      const placeholders = uneditedIds.map(() => '?').join(', ')
      db.prepare(`UPDATE ${mod.table} SET deleted_at = ?, deleted_by = ? WHERE id IN (${placeholders})`).run(
        now,
        user.id,
        ...uneditedIds,
      )
      for (const id of uneditedIds) {
        recordAudit({
          entityType: key,
          entityId: id,
          action: 'delete',
          field: 'batch_undo',
          oldValue: String(batchId),
          userId: user.id,
        })
      }
    }

    db.prepare('UPDATE import_batches SET undone_at = ?, undone_by = ? WHERE id = ?').run(now, user.id, batchId)
    recordAudit({
      entityType: 'import_batch',
      entityId: batchId,
      action: 'undo',
      userId: user.id,
      newValue: { undoneCount: uneditedIds.length, keptCount: keptRecords.length },
    })

    const barangays = db
      .prepare(
        `SELECT b.id, b.number, b.name
           FROM barangays b
           JOIN audit_log a ON a.entity_id = b.id AND a.entity_type = 'barangay'
          WHERE a.action = 'create' AND a.field = 'import_batch' AND a.new_value LIKE '%"batchId":' || ? || '%'`,
      )
      .all(batchId)

    return {
      batchId,
      undoneCount: uneditedIds.length,
      keptCount: keptRecords.length,
      keptRecords,
      barangays,
    }
  })
}

export function listImportBatches(key, user = null) {
  let where = 'b.module = ?'
  const args = [key]
  if (user && user.role !== 'za') {
    where += " AND (b.kind = 'records' OR b.kind IS NULL)"
  }
  return db
    .prepare(
      `SELECT b.*, u.name AS user_name, uu.name AS undone_by_name
         FROM import_batches b
         JOIN users u ON u.id = b.user_id
         LEFT JOIN users uu ON uu.id = b.undone_by
        WHERE ${where}
        ORDER BY b.id DESC LIMIT 50`,
    )
    .all(...args)
}

export function cleanupImports() {
  const cutoff = Date.now() - 60 * 60 * 1000
  for (const entry of fs.readdirSync(config.importDir)) {
    const filePath = path.join(config.importDir, entry)
    try {
      if (fs.statSync(filePath).mtimeMs < cutoff) fs.unlinkSync(filePath)
    } catch {
      /* ignore */
    }
  }
}

export function getImportSource(key, recordId, user) {
  const row = db.prepare('SELECT * FROM import_source WHERE module = ? AND record_id = ?').get(key, recordId)
  if (!row) return null
  let original = {}
  try {
    original = JSON.parse(row.original_json || '{}')
  } catch {}
  let issues = { cleaned: [], unreadable: [], mapped: [] }
  try {
    issues = { ...issues, ...JSON.parse(row.issues_json || '{}') }
  } catch {}

  if (user?.role !== 'za') {
    const hidden = zaOnlyFieldsFor(key)
    for (const f of hidden) {
      delete original[f]
    }
    if (Array.isArray(issues.cleaned)) {
      issues.cleaned = issues.cleaned.filter((item) => !hidden.includes(item.field))
    }
    if (Array.isArray(issues.unreadable)) {
      issues.unreadable = issues.unreadable.filter((item) => !hidden.includes(item.field))
    }
    if (Array.isArray(issues.mapped)) {
      issues.mapped = issues.mapped.filter((item) => !hidden.includes(item.field))
    }
  }

  return {
    id: row.id,
    module: row.module,
    recordId: row.record_id,
    record_id: row.record_id,
    batchId: row.batch_id,
    batch_id: row.batch_id,
    sheetName: row.sheet_name,
    sheet_name: row.sheet_name,
    sheetRow: row.sheet_row,
    sheet_row: row.sheet_row,
    original,
    issues,
    createdAt: row.created_at,
    created_at: row.created_at,
  }
}
