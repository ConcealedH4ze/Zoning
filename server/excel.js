import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { MODULES, allRecords, createRecord, zaOnlyFieldsFor } from './modules.js'
import { config } from './config.js'
import { db } from './db.js'
import { previewNewBarangays, resolveImportedBarangay } from './barangays.js'
import { HttpError, localDateIso, normalizeDocNo } from './util.js'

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
  if (column.key === 'status') return record.status === 'draft' ? 'Draft' : 'Complete'
  const value = record[column.key]
  if (value === null || value === undefined) return ''
  if (column.type === 'datetime') return formatDateTime(value)
  return value
}

const peso = (value) => `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function toCsv(mod, records, columns) {
  const cell = (value) => {
    if (value === null || value === undefined) return ''
    const text = String(value)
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
  // Monitoring never receives the ZA columns, with or without drafts.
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

/* ------------------------------------------------------------------- import */

const normalizeHeader = (value) =>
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
    if (value.result !== undefined) return value.result
    if (value.hyperlink) return String(value.hyperlink)
    return ''
  }
  return value
}

function readSheet(sheet, rowLimit = 5000) {
  const lastRow = Math.min(sheet.rowCount || 0, rowLimit + 20)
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
  await workbook.xlsx.readFile(filePath)
  return workbook
}

export function sheetPreview(workbook, sheetName) {
  const sheet = workbook.getWorksheet(sheetName) || workbook.worksheets[0]
  if (!sheet) throw new HttpError(422, 'That file has no worksheets.')
  const parsed = readSheet(sheet)
  return { ...parsed, sheet: sheet.name, sheets: workbook.worksheets.map((item) => item.name) }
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
  return mapping
}

const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const pad = (value) => String(value).padStart(2, '0')

function parseDateValue(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null
  if (value instanceof Date) return localDateIso(value)
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000)
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10)
  }
  const text = String(value).trim()
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/)
  if (match) return `${match[1]}-${pad(match[2])}-${pad(match[3])}`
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
  match = text.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/)
  if (match) {
    const month = monthNames.indexOf(match[2].slice(0, 3).toLowerCase())
    if (month >= 0) return `${match[3]}-${pad(month + 1)}-${pad(match[1])}`
  }
  match = text.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/)
  if (match) {
    const month = monthNames.indexOf(match[1].slice(0, 3).toLowerCase())
    if (month >= 0) return `${match[3]}-${pad(month + 1)}-${pad(match[2])}`
  }
  throw new Error(`"${text}" is not a readable date.`)
}

function parseNumberValue(value, label) {
  if (value === null || value === undefined || String(value).trim() === '') return null
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${label} is not a number.`)
    return value
  }
  const cleaned = String(value).replace(/[₱,\s]/g, '')
  const number = Number(cleaned)
  if (!Number.isFinite(number)) throw new Error(`${label} is not a number.`)
  return number
}

function buildLookups() {
  const classifications = db.prepare('SELECT id, name FROM classifications').all()
  const byName = new Map()
  for (const item of classifications) byName.set(item.name.toLowerCase().replace(/\s+/g, ' '), item)
  return { classifications, byName }
}

function resolveClassification(raw, lookups, label = 'Zoning classification') {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const hit = lookups.byName.get(text.toLowerCase().replace(/\s+/g, ' '))
  if (!hit) {
    const list = lookups.classifications.map((item) => item.name).join(', ')
    throw new Error(`${label} "${text}" is not in the settings list (${list}).`)
  }
  return hit.id
}

function parseAreaBreakdown(raw, lookups) {
  const text = String(raw ?? '').trim()
  if (!text) return []
  const parts = text.split(/[;\n]+/).map((part) => part.trim()).filter(Boolean)
  const areas = []
  for (const part of parts) {
    const match = part.match(/^(.+?)\s*[:\-]\s*([\d.,]+)$/)
    if (!match) throw new Error(`Area per classification "${part}" should look like "R1: 120.00; C1: 40.00".`)
    const classificationId = resolveClassification(match[1], lookups, 'Area classification')
    areas.push({ classification_id: classificationId, area: parseNumberValue(match[2], 'Area') })
  }
  return areas
}

function buildPayload(key, mod, row, mapping, lookups, userId) {
  const raw = {}
  for (const field of mod.importFields) {
    const index = mapping[field.key]
    raw[field.key] = index === undefined || index === null || index === '' ? '' : row[Number(index)]
  }
  if (Object.values(raw).every((value) => String(value ?? '').trim() === '')) return null

  const text = (field) => {
    const value = raw[field]
    return value === null || value === undefined || String(value).trim() === '' ? null : String(value).trim()
  }
  const date = (field) => parseDateValue(raw[field])
  const number = (field, label) => parseNumberValue(raw[field], label)

  if (key === 'lc') {
    return {
      doc_no: text('doc_no'),
      doc_date: date('doc_date'),
      owner_name: text('owner_name'),
      barangay_id: resolveImportedBarangay(raw.location, userId),
      classification_id: resolveClassification(raw.classification_name, lookups),
      land_area: number('land_area', 'Total land area'),
      lot_no: text('lot_no'),
      building_coverage: number('building_coverage', 'Building coverage'),
      project_type: text('project_type'),
      decision: text('decision'),
      special_conditions: text('special_conditions'),
      or_no: text('or_no'),
      or_date: date('or_date'),
      amount_paid: number('amount_paid', 'Amount paid'),
      remarks: text('remarks'),
      inspection_remarks: text('inspection_remarks'),
    }
  }
  if (key === 'op') {
    const lcNo = text('lc_no')
    let lc = null
    if (lcNo) {
      lc = db
        .prepare('SELECT id FROM locational_clearances WHERE doc_no_norm = ? AND deleted_at IS NULL')
        .get(normalizeDocNo(lcNo))
    }
    return {
      doc_no: text('doc_no'),
      date_issued: date('date_issued'),
      owner_name: text('owner_name'),
      manual_override: !lc,
      lc_id: lc ? Number(lc.id) : null,
      lc_no: lc ? null : lcNo,
      lc_approval_date: lc ? null : date('lc_approval_date'),
      lc_project_type: lc ? null : text('lc_project_type'),
      lc_special_conditions: lc ? null : text('lc_special_conditions'),
      or_no: text('or_no'),
      or_date: date('or_date'),
      amount_paid: number('amount_paid', 'Amount paid'),
      za_comment: text('za_comment'),
    }
  }
  return {
    doc_no: text('doc_no'),
    registered_owner: text('registered_owner'),
    lot_no: text('lot_no'),
    oct_tct_td_no: text('oct_tct_td_no'),
    total_area: number('total_area', 'Total area'),
    barangay_id: resolveImportedBarangay(raw.location, userId),
    tax_declaration_classification: text('tax_declaration_classification'),
    existing_classification_id: resolveClassification(raw.classification_name, lookups, 'Existing classification'),
    or_no: text('or_no'),
    date_issued: date('date_issued'),
    amount_paid: number('amount_paid', 'Amount paid'),
    remarks: text('remarks'),
    areas: parseAreaBreakdown(raw.area_breakdown, lookups),
  }
}

export function importPathFor(token) {
  if (!/^[0-9a-f-]{36}$/.test(String(token || ''))) throw new HttpError(400, 'Invalid import session.')
  const filePath = path.join(config.importDir, `${token}.xlsx`)
  if (!fs.existsSync(filePath)) throw new HttpError(410, 'This import session has expired. Choose the file again.')
  return filePath
}

export function importPreview({ mod, workbook, sheetName, canEditZa = false }) {
  const parsed = sheetPreview(workbook, sheetName)
  const fields = mod.importFields.filter((field) => canEditZa || field.key !== mod.zaField)
  const suggested = Object.fromEntries(
    Object.entries(suggestMapping(mod, parsed.headers)).filter(([key]) =>
      fields.some((field) => field.key === key),
    ),
  )
  const newBarangays =
    mod.key === 'lc' || mod.key === 'zc' ? previewNewBarangays(parsed.rows, suggested) : { count: 0, examples: [] }
  return {
    sheets: parsed.sheets,
    sheet: parsed.sheet,
    headerRow: parsed.headerRow,
    headers: parsed.headers,
    previewRows: parsed.rows.slice(0, 8),
    rowCount: parsed.rows.length,
    truncated: parsed.truncated,
    suggested,
    newBarangays: newBarangays.count,
    newBarangayExamples: newBarangays.examples,
    fields: fields.map(({ key, label, required = false, type, options }) => ({
      key,
      label,
      required,
      type,
      options: options || null,
    })),
  }
}

export async function commitImport({ key, token, sheetName, mapping, user }) {
  const mod = MODULES[key]
  const filePath = importPathFor(token)
  const workbook = await workbookFromFile(filePath)
  const sheet = workbook.getWorksheet(sheetName) || workbook.worksheets[0]
  if (!sheet) throw new HttpError(422, 'That file has no worksheets.')
  const parsed = readSheet(sheet)
  const lookups = buildLookups()
  const barangaysBefore = Number(db.prepare('SELECT COUNT(*) AS n FROM barangays').get().n)
  const errors = []
  let imported = 0
  let drafts = 0
  let duplicates = 0
  let skipped = 0

  parsed.rows.forEach((row, index) => {
    const excelRow = parsed.headerRow + 1 + index
    try {
      const payload = buildPayload(key, mod, row, mapping, lookups, user.id)
      if (!payload) {
        skipped += 1
        return
      }
      try {
        createRecord(key, payload, user, { status: 'complete' })
        imported += 1
        return
      } catch (completeError) {
        if (completeError?.extra?.code === 'duplicate_doc_no') throw completeError
        if (completeError?.extra?.code !== 'validation') throw completeError
        // Missing/invalid completed fields become a shared draft that staff can finish later.
        createRecord(key, payload, user, { status: 'draft' })
        imported += 1
        drafts += 1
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

  try {
    fs.unlinkSync(filePath)
  } catch {
    /* already removed */
  }

  const barangaysAfter = Number(db.prepare('SELECT COUNT(*) AS n FROM barangays').get().n)
  return {
    imported,
    drafts,
    duplicates,
    skipped,
    barangaysCreated: Math.max(0, barangaysAfter - barangaysBefore),
    errors: errors.slice(0, 40),
    errorCount: errors.length,
  }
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
