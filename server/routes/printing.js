import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import multer from 'multer'
import { requireAuth, requireRecordAccess, requireRole } from '../auth.js'
import { getRecord } from '../modules.js'
import { config } from '../config.js'
import { HttpError, parseId, wrap } from '../util.js'
import {
  DEFAULT_FIELDS,
  MODULE_NAMES,
  defaultPrinter,
  layoutFor,
  previewFields,
  printFilename,
  printLogFor,
  printers,
  recentPrintLogs,
  recordPrint,
  renderCalibration,
  renderPdfResolved,
  saveLayoutFields,
} from '../printing.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess)

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } })
const MODULES = ['lc', 'zc', 'op']
const canTune = (user) => user.role === 'za'

function requireModule(value) {
  if (!MODULES.includes(value)) throw new HttpError(404, 'Unknown record type.')
  return value
}

function recordFor(module, id) {
  const record = getRecord(module, parseId(id))
  if (!record) throw new HttpError(404, 'Record not found.')
  return record
}

router.get(
  '/layouts',
  requireRole('za'),
  wrap(async (req, res) => {
    res.json({
      layouts: MODULES.map((module) => layoutFor(module)),
      printers: printers(),
      canTune: canTune(req.user),
      canManage: req.user.role === 'za',
      logs: req.user.role === 'za' ? recentPrintLogs(15) : [],
    })
  }),
)

router.get(
  '/:module/:id/preview',
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    const record = recordFor(module, req.params.id)
    const layout = layoutFor(module)
    const printer = printerFor(req.query.printer)
    const logs = printLogFor(module, record.id)
    res.json({
      module,
      moduleLabel: MODULE_NAMES[module],
      record: { id: record.id, doc_no: record.doc_no, status: record.status, owner_name: record.owner_name, registered_owner: record.registered_owner },
      layout,
      printer,
      printers: printers(),
      fields: previewFields(module, record, layout, printer, req.user),
      printCount: logs.length,
      lastPrint: logs[0] || null,
      canReprint: req.user.role === 'za',
      canTune: canTune(req.user),
      hasBackground: Boolean(layout.backgroundPath),
    })
  }),
)

function printerFor(id) {
  if (!id) return defaultPrinter()
  const row = printers().find((printer) => Number(printer.id) === Number(id))
  return row || defaultPrinter()
}

router.post(
  '/:module/:id/pdf',
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    const record = recordFor(module, req.params.id)
    const layout = layoutFor(module)
    const printer = printerFor(req.body?.printer)
    const previous = printLogFor(module, record.id).length
    const isReprint = previous > 0
    const reason = String(req.body?.reason || '').trim()
    if (isReprint && req.user.role !== 'za') {
      throw new HttpError(403, 'Only the Zoning Administrator may reprint a certificate.', { code: 'forbidden' })
    }
    if (isReprint && reason.length < 3) {
      throw new HttpError(422, 'Give a reason for the reprint.')
    }
    const pdf = await renderPdfResolved(module, record, { layout, printer, user: req.user })
    recordPrint(module, record.id, { user: req.user, printer, isReprint, reason, layout })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${printFilename(module, record)}"`)
    res.send(pdf)
  }),
)

router.get(
  '/:module/:id/calibration',
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    recordFor(module, req.params.id)
    const printer = printerFor(req.query.printer)
    const pdf = await renderCalibration(module, layoutFor(module), printer)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="calibration-${module}.pdf"`)
    res.send(pdf)
  }),
)

router.get(
  '/layouts/:module/background',
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    const layout = layoutFor(module)
    if (!layout.backgroundPath) throw new HttpError(404, 'No form image has been uploaded.')
    const file = path.join(config.dataDir, 'print-layouts', path.basename(layout.backgroundPath))
    if (!fs.existsSync(file)) throw new HttpError(404, 'The form image is missing.')
    res.sendFile(file)
  }),
)

router.post(
  '/layouts/:module/background',
  requireRole('za'),
  upload.single('background'),
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    if (!req.file) throw new HttpError(422, 'Choose an image of the blank form.')
    if (!/^image\/(png|jpeg|webp)$/.test(req.file.mimetype)) {
      throw new HttpError(422, 'Use a PNG, JPEG or WebP image.')
    }
    const target = path.join(config.dataDir, 'print-layouts', `${module}-${Date.now()}.${req.file.mimetype.split('/')[1]}`)
    fs.writeFileSync(target, req.file.buffer)
    const { db } = await import('../db.js')
    db.prepare('UPDATE certificate_layouts SET background_path = ?, updated_at = ? WHERE kind = ?').run(
      path.basename(target),
      new Date().toISOString(),
      module,
    )
    res.json({ backgroundPath: path.basename(target) })
  }),
)

router.patch(
  '/layouts/:module/fields/:index',
  requireRole('za'),
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    if (!canTune(req.user)) throw new HttpError(403, 'Only the Zoning Administrator can set the office certificate template.')
    const layout = layoutFor(module)
    const index = Number(req.params.index)
    if (!Number.isInteger(index) || index < 0 || index >= layout.fields.length) {
      throw new HttpError(404, 'No such field.')
    }
    const definition = { ...layout.fields[index] }
    for (const name of ['x', 'y', 'width', 'size']) {
      if (req.body?.[name] === undefined) continue
      const value = Number(String(req.body[name]).replace(',', '.'))
      if (!Number.isFinite(value)) throw new HttpError(422, `Enter ${name} as a number.`)
      if (name === 'x' && (value < 0 || value > layout.pageWidthMm)) throw new HttpError(422, 'x must sit on the page.')
      if (name === 'y' && (value < 0 || value > layout.pageHeightMm)) throw new HttpError(422, 'y must sit on the page.')
      if (name === 'width' && (value < 1 || value > layout.pageWidthMm)) throw new HttpError(422, 'Width must fit on the page.')
      if (name === 'size' && (value < 1 || value > 72)) throw new HttpError(422, 'Size must be 1–72 points.')
      definition[name] = eventNumber(value)
    }
    if (definition.type === 'qr') {
      definition.qrSize = definition.width
      definition.minSize = definition.width
    }
    const fields = [...layout.fields]
    fields[index] = definition
    saveLayoutFields(module, fields)
    res.json({ field: definition, fields, layout: layoutFor(module) })
  }),
)

function eventNumber(value) {
  return Math.round(Number(value) * 100) / 100
}

router.post(
  '/printers',
  requireRole('za'),
  wrap(async (req, res) => {
    const name = String(req.body?.name || '').trim()
    if (name.length < 2) throw new HttpError(422, 'Give the printer a name.')
    const { db } = await import('../db.js')
    const now = new Date().toISOString()
    const info = db
      .prepare(
        `INSERT INTO printer_profiles (name, offset_x_mm, offset_y_mm, is_default, notes, created_at, updated_at)
         VALUES (?, 0, 0, 0, ?, ?, ?)`,
      )
      .run(name, String(req.body?.notes || ''), now, now)
    res.status(201).json({ printer: db.prepare('SELECT * FROM printer_profiles WHERE id = ?').get(Number(info.lastInsertRowid)) })
  }),
)

router.patch(
  '/printers/:id',
  requireRole('za'),
  wrap(async (req, res) => {
    const { db } = await import('../db.js')
    const id = parseId(req.params.id)
    const existing = db.prepare('SELECT * FROM printer_profiles WHERE id = ?').get(id)
    if (!existing) throw new HttpError(404, 'Printer not found.')
    const parseOffset = (value, fallback) => {
      if (value === undefined) return fallback
      const parsed = Number(String(value).replace(',', '.'))
      if (!Number.isFinite(parsed)) throw new HttpError(422, 'Enter the offset in millimetres, e.g. -1.5.')
      return parsed
    }
    const offsetX = parseOffset(req.body?.offset_x_mm, existing.offset_x_mm)
    const offsetY = parseOffset(req.body?.offset_y_mm, existing.offset_y_mm)
    const isDefault = req.body?.is_default === undefined ? Boolean(existing.is_default) : Boolean(req.body.is_default)
    db.prepare(
      `UPDATE printer_profiles SET name = ?, offset_x_mm = ?, offset_y_mm = ?, is_default = ?, updated_at = ? WHERE id = ?`,
    ).run(String(req.body?.name ?? existing.name).trim() || existing.name, offsetX, offsetY, isDefault ? 1 : 0, new Date().toISOString(), id)
    if (isDefault) db.prepare('UPDATE printer_profiles SET is_default = 0 WHERE id <> ?').run(id)
    res.json({ printer: db.prepare('SELECT * FROM printer_profiles WHERE id = ?').get(id) })
  }),
)

router.get('/default-fields', wrap(async (req, res) => res.json({ fields: DEFAULT_FIELDS })))

export default router
