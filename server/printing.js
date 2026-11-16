/**
 * Certificate printing onto the office's pre-printed forms, ported from the
 * Django prototype (`records/printing.py`).
 *
 * The PDF contains only variable values and the QR code — never the form's
 * fixed text — because the paper supplies the rest. Every position is
 * millimetres from the top-left corner, so it can be measured with a ruler and
 * tuned from the Printing screen.
 */
import fs from 'node:fs'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import { db } from './db.js'
import { config } from './config.js'
import { nowIso } from './util.js'
import { activeToken, verificationUrl, qrBuffer } from './qr.js'

const MM = 72 / 25.4
const FONT_PATH = path.join(config.root, 'server', 'fonts', 'DejaVuSans.ttf')
const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'long', day: '2-digit', year: 'numeric' })

export const MODULE_NAMES = { lc: 'Locational Clearance', zc: 'Zoning Certificate', op: 'Occupancy Permit' }

const field = (key, label, x, y, width = 60, size = 11, extra = {}) => ({
  key,
  label,
  x,
  y,
  width,
  size,
  minSize: 7,
  font: 'Helvetica',
  align: 'left',
  wrap: false,
  maxLines: 1,
  format: 'text',
  type: 'text',
  ...extra,
})

const qrField = (x = 160, y = 30, sizeMm = 30) => ({
  key: 'qr',
  label: 'QR code',
  x,
  y,
  width: sizeMm,
  size: sizeMm,
  minSize: sizeMm,
  font: 'Helvetica',
  align: 'left',
  wrap: false,
  maxLines: 1,
  format: 'qr',
  type: 'qr',
  qrSize: sizeMm,
})

export const DEFAULT_FIELDS = {
  lc: [
    field('doc_no', 'Locational Decision No.', 120, 35, 70, 12, { font: 'Helvetica-Bold' }),
    field('doc_date', 'Date', 120, 46, 50, 11, { format: 'date' }),
    field('owner_name', 'Name of Owner', 30, 62, 150, 11, { wrap: true, maxLines: 2 }),
    field('location', 'Barangay', 30, 76, 60),
    field('lot_no', 'Lot No.', 100, 76, 50),
    field('land_area', 'Total Land Area (sq. m.)', 155, 76, 45, 11, { format: 'number' }),
    field('classification_name', 'Zone', 30, 88, 45),
    field('project_type', 'Type of Project', 80, 88, 110, 11, { wrap: true, maxLines: 2 }),
    field('building_coverage', 'Bldg. Coverage (sq. m.)', 30, 100, 45, 11, { format: 'number' }),
    field('decision', 'Decision', 30, 112, 50, 11, { za: true }),
    field('special_conditions', 'Special Condition/s', 30, 126, 150, 10, { wrap: true, maxLines: 5, minSize: 8 }),
    qrField(),
  ],
  zc: [
    field('doc_no', 'ZC No.', 120, 35, 70, 12, { font: 'Helvetica-Bold' }),
    field('date_issued', 'Date Issued', 120, 46, 50, 11, { format: 'date' }),
    field('registered_owner', 'Registered Owner', 30, 62, 150, 11, { wrap: true, maxLines: 2 }),
    field('lot_no', 'Lot No.', 30, 76, 80),
    field('oct_tct_td_no', 'OCT/TCT/TD No.', 120, 76, 70),
    field('total_area', 'Total Area (sq. m.)', 30, 88, 45, 11, { format: 'number' }),
    field('tax_declaration_classification', 'Classification in the TAX DECLARATION', 90, 88, 90, 11, { wrap: true, maxLines: 2 }),
    field('classification_name', 'Existing Classification (per Zoning Ordinance)', 30, 100, 90, 11, { wrap: true, maxLines: 2 }),
    field('remarks', 'Remarks', 30, 118, 150, 10, { wrap: true, maxLines: 4, minSize: 8, za: true }),
    qrField(),
  ],
  op: [
    field('doc_no', 'Occupancy Permit Certificate No.', 120, 35, 70, 12, { font: 'Helvetica-Bold' }),
    field('date_issued', 'Date Issued', 120, 46, 50, 11, { format: 'date' }),
    field('owner_name', 'Name of Owner', 30, 62, 150, 11, { wrap: true, maxLines: 2 }),
    field('lc_no', 'Locational Clearance No.', 30, 76, 70),
    field('lc_approval_date', 'Date of Approval of LC', 110, 76, 50, 11, { format: 'date' }),
    field('lc_project_type', 'Type of Project in the LC', 30, 88, 130, 11, { wrap: true, maxLines: 2 }),
    field('lc_special_conditions', 'Special Condition', 30, 102, 150, 10, { wrap: true, maxLines: 4, minSize: 8 }),
    field('za_comment', 'ZA Comment', 30, 128, 150, 10, { wrap: true, maxLines: 3, minSize: 8, za: true }),
    qrField(),
  ],
}

export function layoutFor(module) {
  let row = db.prepare('SELECT * FROM certificate_layouts WHERE kind = ?').get(module)
  if (!row) {
    db.prepare(
      `INSERT INTO certificate_layouts (kind, page_width_mm, page_height_mm, fields_json, created_at, updated_at)
       VALUES (?, 210, 297, ?, ?, ?)`,
    ).run(module, JSON.stringify(DEFAULT_FIELDS[module]), nowIso(), nowIso())
    row = db.prepare('SELECT * FROM certificate_layouts WHERE kind = ?').get(module)
  }
  let fields = []
  try {
    fields = JSON.parse(row.fields_json || '[]')
  } catch {
    fields = []
  }
  if (!fields.length) fields = DEFAULT_FIELDS[module]
  return {
    kind: row.kind,
    pageWidthMm: Number(row.page_width_mm),
    pageHeightMm: Number(row.page_height_mm),
    backgroundPath: row.background_path || null,
    fields,
    notes: row.notes || '',
  }
}

export function saveLayoutFields(module, fields) {
  db.prepare('UPDATE certificate_layouts SET fields_json = ?, updated_at = ? WHERE kind = ?').run(
    JSON.stringify(fields),
    nowIso(),
    module,
  )
}

export function defaultPrinter() {
  let row = db.prepare('SELECT * FROM printer_profiles WHERE is_default = 1 ORDER BY id LIMIT 1').get()
  if (!row) row = db.prepare('SELECT * FROM printer_profiles ORDER BY id LIMIT 1').get()
  if (!row) {
    db.prepare(
      `INSERT INTO printer_profiles (name, offset_x_mm, offset_y_mm, is_default, notes, created_at, updated_at)
       VALUES ('Office printer', 0, 0, 1, 'Created automatically.', ?, ?)`,
    ).run(nowIso(), nowIso())
    row = db.prepare('SELECT * FROM printer_profiles ORDER BY id LIMIT 1').get()
  }
  return row
}

export function printerById(id) {
  if (!id) return defaultPrinter()
  return db.prepare('SELECT * FROM printer_profiles WHERE id = ?').get(Number(id)) || defaultPrinter()
}

export function printers() {
  return db.prepare('SELECT * FROM printer_profiles ORDER BY is_default DESC, name').all()
}

function asDate(value) {
  if (!value) return ''
  const text = String(value).slice(0, 10)
  const parsed = new Date(`${text}T00:00:00`)
  return Number.isNaN(parsed.getTime()) ? text : DATE_FORMAT.format(parsed)
}

function money(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  return `₱${number.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function number(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return ''
  return parsed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function formatValue(definition, raw) {
  if (raw === null || raw === undefined || raw === '') return ''
  if (definition.format === 'date') return asDate(raw)
  if (definition.format === 'money') return money(raw)
  if (definition.format === 'number') return number(raw)
  return String(raw).trim()
}

/** Field values for one record. ZA-only values never reach a non-ZA PDF. */
export function recordValues(module, record, user) {
  const isZa = user?.role === 'za'
  const values = {
    doc_no: record.doc_no,
    doc_date: record.doc_date,
    date_issued: record.date_issued,
    owner_name: record.owner_name,
    registered_owner: record.registered_owner,
    location: record.location || '',
    lot_no: record.lot_no,
    oct_tct_td_no: record.oct_tct_td_no,
    land_area: record.land_area,
    total_area: record.total_area,
    classification_name: record.classification_name,
    tax_declaration_classification: record.tax_declaration_classification,
    project_type: record.project_type,
    building_coverage: record.building_coverage,
    special_conditions: record.special_conditions,
    lc_no: record.lc_no,
    lc_approval_date: record.lc_approval_date,
    lc_project_type: record.lc_project_type,
    lc_special_conditions: record.lc_special_conditions,
    inspection_remarks: record.inspection_remarks,
  }
  if (isZa) {
    values.decision = record.decision
    values.remarks = record.remarks
    values.za_comment = record.za_comment
  }
  return values
}

export function fieldRect(definition, printer) {
  return {
    x: Number(definition.x || 0) + Number(printer?.offset_x_mm || 0),
    y: Number(definition.y || 0) + Number(printer?.offset_y_mm || 0),
    width: Number(definition.width || 60),
    height: Number(definition.maxLines || 1) * Number(definition.size || 11) * 1.2,
  }
}

export function previewFields(module, record, layout, printer, user) {
  const values = recordValues(module, record, user)
  const isZa = user?.role === 'za'
  const items = []
  for (const definition of layout.fields) {
    if (definition.za && !isZa) continue
    const rect = fieldRect(definition, printer)
    const isQr = definition.type === 'qr'
    const width = isQr ? rect.width : Math.max(rect.width, 8)
    const height = isQr ? rect.width : Math.max(rect.height, 4)
    items.push({
      key: definition.key,
      label: definition.label,
      isQr,
      value: isQr ? '' : formatValue(definition, values[definition.key]),
      style: {
        left: `${(rect.x / layout.pageWidthMm) * 100}%`,
        top: `${(rect.y / layout.pageHeightMm) * 100}%`,
        width: `${(width / layout.pageWidthMm) * 100}%`,
        height: `${(height / layout.pageHeightMm) * 100}%`,
        textAlign: definition.align || 'left',
        fontSize: `${Math.max(6, Number(definition.size || 11) * 1.15)}px`,
      },
      xMm: Number(rect.x.toFixed(2)),
      yMm: Number(rect.y.toFixed(2)),
      widthMm: Number(rect.width.toFixed(2)),
      size: Number(definition.size || 11),
      wrap: Boolean(definition.wrap),
    })
  }
  return items
}

export function layoutSnapshot(layout) {
  return {
    pageWidthMm: layout.pageWidthMm,
    pageHeightMm: layout.pageHeightMm,
    fields: JSON.parse(JSON.stringify(layout.fields)),
  }
}

export function printFilename(module, record) {
  const label = `${module.toUpperCase()}-${record.doc_no || record.id}`
  return `${String(label).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')}-print.pdf`
}

function canEncodeCore(text) {
  for (const character of String(text)) {
    if (character.codePointAt(0) > 255) return false
  }
  return true
}

function fontFor(doc, definition, text) {
  const configured = definition.font && definition.font !== 'DejaVuSans' ? definition.font : 'Helvetica'
  if (definition.format === 'money' || !canEncodeCore(text)) {
    try {
      doc.registerFont('DejaVuSans', FONT_PATH)
      return 'DejaVuSans'
    } catch {
      return configured
    }
  }
  return configured
}

function wrapText(doc, text, font, size, widthPt) {
  const words = String(text).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  doc.font(font).fontSize(size)
  const lines = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (doc.widthOfString(candidate) <= widthPt) {
      current = candidate
      continue
    }
    if (current) lines.push(current)
    let rest = word
    while (doc.widthOfString(rest) > widthPt && rest.length > 1) {
      let cut = rest.length
      while (cut > 1 && doc.widthOfString(rest.slice(0, cut)) > widthPt) cut -= 1
      lines.push(rest.slice(0, cut))
      rest = rest.slice(cut)
    }
    current = rest
  }
  if (current) lines.push(current)
  return lines
}

function fitText(doc, text, definition) {
  const font = fontFor(doc, definition, text)
  const widthPt = Number(definition.width || 60) * MM
  let size = Math.round(Number(definition.size || 11))
  const floor = Math.max(1, Math.round(Number(definition.minSize || 7)))
  const maxLines = Number(definition.maxLines || 1) || 1
  const wrap = Boolean(definition.wrap)
  while (size >= floor) {
    doc.font(font).fontSize(size)
    if (wrap) {
      const lines = wrapText(doc, text, font, size, widthPt)
      if (lines.length <= maxLines) return { size, lines: lines.slice(0, maxLines), font }
    } else if (doc.widthOfString(text) <= widthPt) {
      return { size, lines: [text], font }
    }
    size -= 1
  }
  doc.font(font).fontSize(floor)
  return {
    size: floor,
    lines: wrap ? wrapText(doc, text, font, floor, widthPt).slice(0, maxLines) : [text],
    font,
  }
}

function collectPdf(build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    try {
      build(doc)
      doc.end()
    } catch (error) {
      reject(error)
    }
  })
}

export async function renderPdfResolved(module, record, options = {}) {
  const layout = options.layout || layoutFor(module)
  const printer = options.printer || defaultPrinter()
  const tokenRow = options.token || activeToken(module, record.id)
  const values = recordValues(module, record, options.user)
  const isZa = options.user?.role === 'za'
  const qrImage = tokenRow ? await qrBuffer(tokenRow.token) : null

  return collectPdf((doc) => {
    doc.addPage({ size: [layout.pageWidthMm * MM, layout.pageHeightMm * MM], margin: 0 })
    doc.info.Title = String(record.doc_no || `Record ${record.id}`)
    doc.info.Author = 'Zoning Office'
    doc.info.Subject = `${MODULE_NAMES[module]} printed on a pre-printed form`
    const pageH = layout.pageHeightMm * MM
    for (const definition of layout.fields) {
      if (definition.za && !isZa) continue
      const rect = fieldRect(definition, printer)
      const xPt = rect.x * MM
      const topPt = pageH - rect.y * MM
      if (definition.type === 'qr') {
        if (!qrImage) continue
        const sizePt = Number(definition.qrSize || definition.width || 30) * MM
        doc.image(qrImage, xPt, topPt - sizePt, { width: sizePt, height: sizePt })
        continue
      }
      const value = formatValue(definition, values[definition.key])
      if (!value) continue
      const fitted = fitText(doc, value, definition)
      const leading = fitted.size * 1.2
      fitted.lines.forEach((line, index) => {
        const lineTop = topPt - index * leading
        doc.font(fitted.font).fontSize(fitted.size)
        const lineWidth = doc.widthOfString(line)
        let x = xPt
        if (definition.align === 'center') x += (rect.width * MM - lineWidth) / 2
        if (definition.align === 'right') x += rect.width * MM - lineWidth
        doc.fillColor('#111111').text(line, x, lineTop, { lineBreak: false })
      })
    }
  })
}

export async function renderCalibration(module, layout, printer) {
  const resolvedLayout = layout || layoutFor(module)
  const resolvedPrinter = printer || defaultPrinter()
  const pageWmm = resolvedLayout.pageWidthMm
  const pageHmm = resolvedLayout.pageHeightMm
  return collectPdf((doc) => {
    doc.addPage({ size: [pageWmm * MM, pageHmm * MM], margin: 0 })
    doc.info.Title = `Calibration — ${MODULE_NAMES[module]}`
    doc.info.Author = 'Zoning Office'
    doc.lineWidth(0.2)
    for (let value = 0; value <= pageWmm; value += 10) {
      doc.strokeColor(value % 50 === 0 ? '#8c8c8c' : '#d8d8d8')
      doc.moveTo(value * MM, 0).lineTo(value * MM, pageHmm * MM).stroke()
    }
    for (let value = 0; value <= pageHmm; value += 10) {
      doc.strokeColor(value % 50 === 0 ? '#8c8c8c' : '#d8d8d8')
      doc.moveTo(0, value * MM).lineTo(pageWmm * MM, value * MM).stroke()
    }
    doc.strokeColor('#000000').fillColor('#000000').font('Helvetica').fontSize(5)
    for (let value = 0; value <= pageWmm; value += 20) {
      doc.text(String(value), (value + 0.6) * MM, 2 * MM, { lineBreak: false })
      doc.text(String(value), (value + 0.6) * MM, (pageHmm - 4) * MM, { lineBreak: false })
    }
    for (let value = 0; value <= pageHmm; value += 20) {
      doc.text(String(value), 2 * MM, (pageHmm - value - 1.2) * MM, { lineBreak: false })
    }
    doc.lineWidth(0.6)
    for (const [cx, cy] of [
      [20, 20],
      [pageWmm - 20, 20],
      [pageWmm / 2, pageHmm / 2],
    ]) {
      doc.moveTo((cx - 6) * MM, cy * MM).lineTo((cx + 6) * MM, cy * MM).stroke()
      doc.moveTo(cx * MM, (cy - 6) * MM).lineTo(cx * MM, (cy + 6) * MM).stroke()
      doc.circle(cx * MM, cy * MM, 3 * MM).stroke()
    }
    doc.font('Helvetica-Bold').fontSize(10).text(`Calibration sheet — ${MODULE_NAMES[module]}`, 15 * MM, (pageHmm - 12) * MM)
    doc
      .font('Helvetica')
      .fontSize(8)
      .text(
        `Printer: ${resolvedPrinter.name}   offset X ${Number(resolvedPrinter.offset_x_mm).toFixed(2)} mm, Y ${Number(resolvedPrinter.offset_y_mm).toFixed(2)} mm`,
        15 * MM,
        (pageHmm - 17) * MM,
      )
      .text(
        'Print at 100% (no fit-to-page). Coordinates are millimetres from the top-left corner.',
        15 * MM,
        (pageHmm - 21) * MM,
      )
    doc.save().strokeColor('#3366b3').dash(1.5, { space: 1.5 }).lineWidth(0.3)
    for (const definition of resolvedLayout.fields) {
      const rect = fieldRect(definition, resolvedPrinter)
      const height = rect.height
      doc.rect(rect.x * MM, pageHmm * MM - (rect.y + height) * MM, rect.width * MM, height * MM).stroke()
      doc
        .fillColor('#3366b3')
        .font('Helvetica')
        .fontSize(4.5)
        .text(`${definition.key} (${definition.label})`, (rect.x + 0.5) * MM, (pageHmm - rect.y + 0.6) * MM, {
          lineBreak: false,
        })
    }
    doc.restore().strokeColor('#000000').undash()
    doc.rect(20 * MM, 20 * MM, 10 * MM, 10 * MM).stroke()
    doc.rect(35 * MM, 20 * MM, 5 * MM, 5 * MM).stroke()
    doc.font('Helvetica').fontSize(5).text('10 mm', 20 * MM, 17 * MM, { lineBreak: false })
    doc.text('5 mm', 35 * MM, 17 * MM, { lineBreak: false })
  })
}

export function printLogFor(module, recordId) {
  return db
    .prepare(
      `SELECT l.*, u.name AS printed_by_name FROM print_logs l
         LEFT JOIN users u ON u.id = l.printed_by
        WHERE l.module = ? AND l.record_id = ?
        ORDER BY l.printed_at DESC, l.id DESC`,
    )
    .all(module, recordId)
}

export function recentPrintLogs(limit = 20) {
  return db
    .prepare(
      `SELECT l.*, u.name AS printed_by_name FROM print_logs l
         LEFT JOIN users u ON u.id = l.printed_by
        ORDER BY l.printed_at DESC, l.id DESC LIMIT ?`,
    )
    .all(limit)
}

export function recordPrint(module, recordId, { user, printer, isReprint, reason, layout }) {
  db.prepare(
    `INSERT INTO print_logs (module, record_id, printed_by, printed_at, is_reprint, reason, printer_name,
       offset_x_mm, offset_y_mm, layout_snapshot_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    module,
    recordId,
    user?.id ?? null,
    nowIso(),
    isReprint ? 1 : 0,
    String(reason || '').trim() || null,
    printer.name,
    Number(printer.offset_x_mm || 0),
    Number(printer.offset_y_mm || 0),
    JSON.stringify(layoutSnapshot(layout)),
  )
}

export function backgroundFile(module) {
  const row = db.prepare('SELECT background_path FROM certificate_layouts WHERE kind = ?').get(module)
  if (!row?.background_path) return null
  const filePath = path.join(config.dataDir, 'print-layouts', path.basename(row.background_path))
  return fs.existsSync(filePath) ? filePath : null
}
