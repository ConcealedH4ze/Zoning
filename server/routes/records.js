import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import express from 'express'
import multer from 'multer'
import QRCode from 'qrcode'
import { db } from '../db.js'
import { baseUrlFor, config } from '../config.js'
import { requireAuth, requireRecordAccess, requireRole } from '../auth.js'
import { HttpError, parseId, wrap } from '../util.js'
import {
  MODULES,
  activityFor,
  completeRecord,
  createRecord,
  deleteRecord,
  getRecord,
  heartbeatRecord,
  listRecords,
  mergeRecord,
  redactRecord,
  reopenRecord,
  updateRecord,
  zaHistory,
} from '../modules.js'
import { buildExport, commitImport, importPathFor, importPreview, workbookFromFile } from '../excel.js'

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } })

const qrImageOptions = {
  errorCorrectionLevel: 'M',
  margin: 1,
  width: 512,
  color: { dark: '#141414', light: '#ffffff' },
}

/** Drafts may have a QR code, but the code only locates the record. */
export function earlyQrAllowed(record) {
  return record?.status === 'draft' && record?.qr_generation_mode === 'during_draft'
}

async function qrFor(mod, record, req) {
  // The record ID is the stable QR identity. It never changes when the
  // document number, owner or status does.
  const url = `${baseUrlFor(req)}/verify/${mod.key}/${record.id}`

  if (record.status === 'draft') {
    const content = [
      url,
      `${mod.label} — DRAFT`,
      'This record is still being prepared.',
      'DRAFT — NOT A VALID DOCUMENT',
      'OCPDC Zoning',
    ].join('\n')
    return { content, dataUrl: await QRCode.toDataURL(content, qrImageOptions), draft: true }
  }

  const owner = mod.key === 'zc' ? record.registered_owner : record.owner_name
  const date = mod.key === 'lc' ? record.doc_date : record.date_issued
  const status = mod.key === 'lc' ? `Decision: ${record.decision}` : 'Status: Issued'
  const content = [
    url,
    `${mod.label} No. ${record.doc_no}`,
    `Owner: ${owner || '—'}`,
    `Date: ${date || '—'}`,
    status,
    'OCPDC Zoning',
  ].join('\n')
  return { content, dataUrl: await QRCode.toDataURL(content, qrImageOptions), draft: false }
}

export function recordRoutes(key) {
  const mod = MODULES[key]
  const router = express.Router()
  router.use(requireAuth, requireRecordAccess)

  // Autosuggest values for “Type of Project”. Drafts are not suggested yet.
  router.get(
    '/project-types',
    wrap(async (req, res) => {
      if (key !== 'lc') throw new HttpError(404, 'Not found.')
      const rows = db
        .prepare(
          `SELECT DISTINCT project_type FROM locational_clearances
            WHERE deleted_at IS NULL AND status = 'complete' AND project_type IS NOT NULL AND TRIM(project_type) <> ''
            ORDER BY project_type COLLATE NOCASE LIMIT 60`,
        )
        .all()
      res.json({ projectTypes: rows.map((row) => row.project_type) })
    }),
  )

  // LC search for the Occupancy Permit link field. Only completed LCs qualify.
  router.get(
    '/lookup',
    wrap(async (req, res) => {
      if (key !== 'lc') throw new HttpError(404, 'Not found.')
      const result = listRecords('lc', { q: req.query.q || '', status: 'complete', pageSize: 10 }, req.user)
      res.json({
        rows: result.rows.map((row) => ({
          id: row.id,
          doc_no: row.doc_no,
          doc_date: row.doc_date,
          owner_name: row.owner_name,
          project_type: row.project_type,
          special_conditions: row.special_conditions,
          ...(req.user.role === 'za' ? { decision: row.decision } : {}),
        })),
      })
    }),
  )

  router.get(
    '/export',
    requireRole('monitoring', 'za'),
    wrap(async (req, res) => {
      const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx'
      const { body, filename, contentType } = await buildExport(key, req.query, format, req.user)
      res.setHeader('Content-Type', contentType)
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      res.send(body)
    }),
  )

  router.post(
    '/import/preview',
    requireRole('za'),
    upload.single('file'),
    wrap(async (req, res) => {
      let token = String(req.body?.token || '')
      let filePath
      if (req.file) {
        if (!/\.(xlsx|xlsm)$/i.test(req.file.originalname)) {
          throw new HttpError(422, 'Choose an .xlsx file. In Excel, use Save As → Excel Workbook (.xlsx) first.')
        }
        token = crypto.randomUUID()
        filePath = path.join(config.importDir, `${token}.xlsx`)
        fs.writeFileSync(filePath, req.file.buffer)
      } else {
        filePath = importPathFor(token)
      }
      const workbook = await workbookFromFile(filePath)
      const preview = importPreview({
        mod,
        workbook,
        sheetName: req.body?.sheet,
        canEditZa: req.user.role === 'za',
      })
      res.json({ token, ...preview })
    }),
  )

  router.post(
    '/import/commit',
    requireRole('za'),
    wrap(async (req, res) => {
      const rawMapping = req.body?.mapping
      if (!rawMapping || typeof rawMapping !== 'object') {
        throw new HttpError(422, 'Map the columns before importing.')
      }
      const mapping = {}
      for (const field of mod.importFields) {
        if (field.key === mod.zaField && req.user.role !== 'za') continue
        const value = rawMapping[field.key]
        if (value === undefined || value === null || value === '') continue
        const index = Number(value)
        if (!Number.isInteger(index) || index < 0 || index > 500) {
          throw new HttpError(422, 'The column mapping is invalid.')
        }
        mapping[field.key] = index
      }
      const result = await commitImport({
        key,
        token: String(req.body?.token || ''),
        sheetName: req.body?.sheet,
        mapping,
        user: req.user,
      })
      res.json(result)
    }),
  )

  router.get(
    '/:id/za-history',
    requireRole('za'),
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      const record = getRecord(key, id)
      if (!record) throw new HttpError(404, 'Record not found.')
      res.json({ history: zaHistory(key, id) })
    }),
  )

  router.get(
    '/:id/activity',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      const record = getRecord(key, id)
      if (!record) throw new HttpError(404, 'Record not found.')
      res.json({ activity: activityFor(key, id, req.user) })
    }),
  )

  router.post(
    '/:id/heartbeat',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(await heartbeatRecord(key, id, req.user))
    }),
  )

  router.get(
    '/:id/qr',
    requireRole('za'),
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      const record = getRecord(key, id)
      if (!record) throw new HttpError(404, 'Record not found.')
      if (record.status !== 'complete' && !earlyQrAllowed(record)) {
        throw new HttpError(409, 'The QR code is available once the record is completed.', { code: 'draft' })
      }
      res.json(await qrFor(mod, record, req))
    }),
  )

  router.get(
    '/',
    wrap(async (req, res) => {
      res.json(listRecords(key, req.query, req.user))
    }),
  )

  router.get(
    '/:id',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      const record = getRecord(key, id)
      if (!record) throw new HttpError(404, 'Record not found.')
      const canSeeZa = req.user.role === 'za'
      res.json({
        record: redactRecord(key, record, req.user),
        warnings: mod.warn(record),
        activity: activityFor(key, id, req.user),
        qr:
          canSeeZa && (record.status === 'complete' || earlyQrAllowed(record))
            ? await qrFor(mod, record, req)
            : null,
      })
    }),
  )

  router.post(
    '/',
    wrap(async (req, res) => {
      const result = createRecord(key, req.body || {}, req.user)
      res.status(201).json(result)
    }),
  )

  router.put(
    '/:id',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(updateRecord(key, id, req.body || {}, req.user))
    }),
  )

  router.patch(
    '/:id/merge',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(mergeRecord(key, id, req.body || {}, req.user))
    }),
  )

  router.post(
    '/:id/complete',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(completeRecord(key, id, req.body || {}, req.user))
    }),
  )

  router.post(
    '/:id/reopen',
    requireRole('za'),
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(reopenRecord(key, id, req.body || {}, req.user))
    }),
  )

  router.delete(
    '/:id',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(deleteRecord(key, id, req.user))
    }),
  )

  return router
}
