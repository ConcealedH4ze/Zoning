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
import { db, getSetting } from './db.js'
import { config } from './config.js'
import { HttpError, nowIso } from './util.js'
import { certificateDocumentIssues } from './certificateDocuments.js'
import { activeToken, verificationUrl, qrBufferForRecord } from './qr.js'
import { assetFilePath, getAssetByHash } from './assets.js'
import { resolveForDocument } from './signatories.js'
import { renderCertificateDocument } from './certificateDocuments.js'
import { MM_TO_PT as MM, containRectMm, fieldRectMm, lineTopPt, pageSizePt, qrBoxPt } from '../shared/printGeometry.js'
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
    field('oct_tct_td_no', 'OCT/TCT/TD No.', 95, 112, 70),
    field('land_area', 'Total Land Area (sq. m.)', 155, 76, 45, 11, { format: 'number' }),
    field('classification_name', 'Zone', 30, 88, 45),
    field('project_type', 'Type of Project', 80, 88, 110, 11, { wrap: true, maxLines: 2 }),
    field('building_coverage', 'Bldg. Coverage (sq. m.)', 30, 100, 45, 11, { format: 'number' }),
    field('total_building_area', 'Total Building Area (sq. m.)', 80, 100, 60, 11, { format: 'number' }),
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

/** Keep the previous template before every change so it can be restored. */
export function snapshotLayoutVersion(module, userId = null) {
  const row = db.prepare('SELECT * FROM certificate_layouts WHERE kind = ?').get(module)
  if (!row) return null
  db.prepare(
    `INSERT INTO certificate_layout_versions
       (kind, page_width_mm, page_height_mm, background_path, fields_json, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    module,
    Number(row.page_width_mm),
    Number(row.page_height_mm),
    row.background_path || null,
    row.fields_json,
    userId,
    nowIso(),
  )
  const keep = db
    .prepare('SELECT id FROM certificate_layout_versions WHERE kind = ? ORDER BY id DESC LIMIT 30')
    .all(module)
    .map((entry) => entry.id)
  if (keep.length) {
    db.prepare(
      `DELETE FROM certificate_layout_versions WHERE kind = ? AND id NOT IN (${keep.map(() => '?').join(', ')})`,
    ).run(module, ...keep)
  }
  return keep[0]
}

export function layoutVersions(module, limit = 20) {
  return db
    .prepare(
      `SELECT v.id, v.kind, v.page_width_mm, v.page_height_mm, v.background_path, v.created_at,
              u.name AS created_by_name,
              LENGTH(v.fields_json) AS fields_bytes
         FROM certificate_layout_versions v
         LEFT JOIN users u ON u.id = v.created_by
        WHERE v.kind = ?
        ORDER BY v.id DESC LIMIT ?`,
    )
    .all(module, Number(limit))
    .map((row) => ({
      id: row.id,
      pageWidthMm: Number(row.page_width_mm),
      pageHeightMm: Number(row.page_height_mm),
      backgroundPath: row.background_path || null,
      createdAt: row.created_at,
      createdByName: row.created_by_name || 'Unknown',
      fieldsBytes: Number(row.fields_bytes || 0),
    }))
}

export function restoreLayoutVersion(module, versionId, userId = null) {
  const version = db
    .prepare('SELECT * FROM certificate_layout_versions WHERE id = ? AND kind = ?')
    .get(Number(versionId), module)
  if (!version) return null
  snapshotLayoutVersion(module, userId)
  db.prepare(
    `UPDATE certificate_layouts
        SET page_width_mm = ?, page_height_mm = ?, background_path = ?, fields_json = ?, updated_at = ?
      WHERE kind = ?`,
  ).run(
    Number(version.page_width_mm),
    Number(version.page_height_mm),
    version.background_path || null,
    version.fields_json,
    nowIso(),
    module,
  )
  return layoutFor(module)
}

export function saveLayoutFields(module, fields, userId = null) {
  snapshotLayoutVersion(module, userId)
  db.prepare('UPDATE certificate_layouts SET fields_json = ?, updated_at = ? WHERE kind = ?').run(
    JSON.stringify(fields),
    nowIso(),
    module,
  )
}

/** The paper a new blank form is printed on (A4, Letter, Legal...). */
export function saveLayoutPage(module, pageWidthMm, pageHeightMm, userId = null) {
  snapshotLayoutVersion(module, userId)
  db.prepare('UPDATE certificate_layouts SET page_width_mm = ?, page_height_mm = ?, updated_at = ? WHERE kind = ?').run(
    pageWidthMm,
    pageHeightMm,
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
    total_building_area: record.total_building_area,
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

// Sizes are points, positions and widths are millimetres. Convert the line
// box to millimetres so the preview and the calibration sheet match paper.
export const fieldRect = fieldRectMm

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

export function letterheadHash(module) {
  return getSetting(`certificate_letterhead_${module}`) || null
}

/** Absolute path of the ZA-uploaded letterhead for a full certificate. */
export function letterheadFile(module) {
  const hash = letterheadHash(module)
  if (!hash) return null
  const asset = getAssetByHash(hash)
  return asset ? assetFilePath(asset.hash, asset.mime_type) : null
}

/**
 * Render a full certificate and resolve who signs it. The resolved slots are
 * returned so the caller can snapshot them in the print log.
 */
export async function renderDocumentPdf(module, record, { printer = null, user = null, overrides = {} } = {}) {
  if (module === 'lc' && !record.decision) {
    throw new HttpError(409, 'Set the LC Decision (Granted or Denied) before printing the full certificate.', {
      code: 'decision_required',
    })
  }
  const { blockers } = certificateDocumentIssues(module, record)
  if (blockers.length) {
    throw new HttpError(409, blockers[0], { code: 'certificate_blocked', blockers })
  }
  const resolved = resolveForDocument(module, record, { user, overrides })
  if (resolved.blocked) {
    throw new HttpError(409, resolved.blockReason, {
      code: 'signatory_unresolved',
      date: resolved.date,
      slots: resolved.slots
        .filter((slot) => slot.required && !slot.term)
        .map((slot) => ({ slot: slot.slot, label: slot.label, office: slot.office, officeLabel: slot.officeLabel })),
    })
  }
  const tokenRow = activeToken(module, record.id)
  const qrImage = tokenRow ? await qrBufferForRecord(module, record, { user, includeDecision: true }) : null
  const pdf = await renderCertificateDocument(module, record, {
    printer,
    signatories: resolved.slots,
    qrImage,
    letterheadPath: letterheadFile(module),
  })
  return { pdf, resolved }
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

function drawFullPageFrame(doc, layout, module, record) {
  const { widthPt, heightPt } = pageSizePt(layout)
  doc.save().lineWidth(0.6).strokeColor('#2b3440')
  doc.rect(8 * MM, 8 * MM, widthPt - 16 * MM, heightPt - 16 * MM).stroke()
  doc.restore()
  doc.fillColor('#111111')
  doc.font('Helvetica-Bold').fontSize(12).text('CITY OF LAOAG', 0, 14 * MM, { width: widthPt, align: 'center' })
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .text('OFFICE OF THE CITY PLANNING AND DEVELOPMENT COORDINATOR', 0, 19 * MM, {
      width: widthPt,
      align: 'center',
    })
  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .text(MODULE_NAMES[module].toUpperCase(), 0, 27 * MM, { width: widthPt, align: 'center' })
  doc
    .font('Helvetica')
    .fontSize(9)
    .text(String(record.doc_no || ''), 0, 34 * MM, { width: widthPt, align: 'center' })

  const lineY = heightPt - 55 * MM
  doc.lineWidth(0.4).strokeColor('#111111')
  doc.moveTo(24 * MM, lineY).lineTo(86 * MM, lineY).stroke()
  doc.moveTo(widthPt - 86 * MM, lineY).lineTo(widthPt - 24 * MM, lineY).stroke()
  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#444444')
    .text(String(record.owner_name || record.registered_owner || ''), 24 * MM, lineY + 1.5 * MM, {
      width: 62 * MM,
      align: 'center',
    })
  doc.text('Owner / Applicant', 24 * MM, lineY + 7 * MM, { width: 62 * MM, align: 'center' })
  doc.text('Zoning Administrator', widthPt - 86 * MM, lineY + 1.5 * MM, { width: 62 * MM, align: 'center' })
}

function drawFieldLabel(doc, definition, printer) {
  const rect = fieldRect(definition, printer)
  doc
    .font('Helvetica')
    .fontSize(6)
    .fillColor('#5b6472')
    .text(String(definition.label || definition.key || ''), rect.x * MM, Math.max(2 * MM, rect.y * MM - 8), {
      lineBreak: false,
    })
}

export async function renderPdfResolved(module, record, options = {}) {
  const layout = options.layout || layoutFor(module)
  const printer = options.printer || defaultPrinter()
  const tokenRow = options.token || activeToken(module, record.id)
  const values = recordValues(module, record, options.user)
  const isZa = options.user?.role === 'za'
  const mode = options.mode === 'full' ? 'full' : 'form'
  const qrImage = tokenRow ? await qrBufferForRecord(module, record, { user: options.user }) : null

  return collectPdf((doc) => {
    doc.addPage({ size: [pageSizePt(layout).widthPt, pageSizePt(layout).heightPt], margin: 0 })
    doc.info.Title = String(record.doc_no || `Record ${record.id}`)
    doc.info.Author = 'Zoning Office'
    doc.info.Subject =
      mode === 'full'
        ? `${MODULE_NAMES[module]} printed on blank paper`
        : `${MODULE_NAMES[module]} printed on a pre-printed form`
    if (mode === 'full') drawFullPageFrame(doc, layout, module, record)
    for (const definition of layout.fields) {
      if (definition.za && !isZa) continue
      const rect = fieldRect(definition, printer)
      const xPt = rect.x * MM
      // Template coordinates are millimetres from the top-left, which is also
      // where PDFKit measures from, so y is used as-is.
      if (mode === 'full') drawFieldLabel(doc, definition, printer)
      if (definition.type === 'qr') {
        if (!qrImage) continue
        const box = qrBoxPt(definition, printer)
        doc.image(qrImage, box.xPt, box.topPt, { width: box.sizePt, height: box.sizePt })
        continue
      }
      const value = formatValue(definition, values[definition.key])
      if (!value) continue
      const fitted = fitText(doc, value, definition)
      fitted.lines.forEach((line, index) => {
        const lineTop = lineTopPt({ ...definition, size: fitted.size }, printer, index)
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
  // The ZA's uploaded form scan is the one template the office calibrates
  // against, so the sheet draws it faintly underneath the boxes. The real
  // certificate PDF still never includes it.
  const formScan = backgroundFile(module)
  return collectPdf((doc) => {
    doc.addPage({ size: [pageWmm * MM, pageHmm * MM], margin: 0 })
    doc.info.Title = `Calibration — ${MODULE_NAMES[module]}`
    doc.info.Author = 'Zoning Office'
    if (formScan) {
      try {
        const image = doc.openImage(formScan)
        const box = containRectMm(image.width, image.height, pageWmm, pageHmm)
        doc.save()
        doc.opacity(0.32)
        doc.image(image, box.x * MM, box.y * MM, { width: box.width * MM, height: box.height * MM })
        doc.restore()
      } catch {
        // A missing or unreadable scan must not stop a calibration print.
      }
    }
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
      doc.text(String(value), 2 * MM, value * MM, { lineBreak: false })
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
        formScan
          ? 'Print at 100% (no fit-to-page). Coordinates are millimetres from the top-left corner. The form scan is a faint guide only.'
          : 'Print at 100% (no fit-to-page). Coordinates are millimetres from the top-left corner.',
        15 * MM,
        (pageHmm - 21) * MM,
      )
    doc.save().strokeColor('#3366b3').dash(1.5, { space: 1.5 }).lineWidth(0.3)
    for (const definition of resolvedLayout.fields) {
      const rect = fieldRect(definition, resolvedPrinter)
      doc.rect(rect.x * MM, rect.y * MM, rect.width * MM, rect.height * MM).stroke()
      doc
        .fillColor('#3366b3')
        .font('Helvetica')
        .fontSize(4.5)
        .text(`${definition.key} (${definition.label})`, (rect.x + 0.5) * MM, (rect.y + 0.6) * MM, {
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

export function recordPrint(module, recordId, { user, printer, isReprint, reason, layout, mode = 'form', signatories = null }) {
  const snapshot = Array.isArray(signatories)
    ? signatories.map((slot) => ({
        slot: slot.slot,
        office: slot.office,
        office_label: slot.officeLabel,
        term_id: slot.term?.id ?? null,
        name: slot.term?.fullName ?? null,
        position: slot.term?.position ?? null,
        overridden: Boolean(slot.overridden),
        date: slot.date,
      }))
    : null
  db.prepare(
    `INSERT INTO print_logs (module, record_id, printed_by, printed_at, is_reprint, reason, printer_name,
       offset_x_mm, offset_y_mm, layout_snapshot_json, mode, signatories_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    mode === 'document' ? 'document' : mode === 'full' ? 'full' : 'form',
    snapshot ? JSON.stringify(snapshot) : null,
  )
}

export function backgroundFile(module) {
  const row = db.prepare('SELECT background_path FROM certificate_layouts WHERE kind = ?').get(module)
  if (!row?.background_path) return null
  const filePath = path.join(config.dataDir, 'print-layouts', path.basename(row.background_path))
  return fs.existsSync(filePath) ? filePath : null
}
