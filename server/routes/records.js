import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import express from 'express'
import multer from 'multer'
import { db } from '../db.js'
import { baseUrlFor, config } from '../config.js'
import { qrFor } from '../qr.js'
import { requireAuth, requireRecordAccess, requireRole } from '../auth.js'
import { HttpError, parseId, wrap } from '../util.js'
import {
  MODULES,
  approveRecord,
  approveClearance,
  activityFor,
  createRecord,
  deleteRecord,
  getRecord,
  heartbeatRecord,
  listRecords,
  mergeRecord,
  redactRecord,
  updateRecord,
  zaHistory,
  zaOnlyFieldsFor,
} from '../modules.js'
import {
  buildExport,
  commitImport,
  importPathFor,
  importPreview,
  workbookFromFile,
  checkFileReuse,
  buildProblemRowsWorkbook,
  buildBlankRowsWorkbook,
  undoImportBatch,
  listImportBatches,
  getImportSource,
  previewDecisionsImport,
  commitDecisionsImport,
} from '../excel.js'

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } })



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

  const requireImportAccess = (req, res, next) => {
    if (!req.user?.permissions?.canImport) {
      return next(new HttpError(403, 'You do not have permission to import.', { code: 'forbidden' }))
    }
    next()
  }

  router.post(
    '/import/preview',
    requireImportAccess,
    upload.single('file'),
    wrap(async (req, res) => {
      let token = String(req.body?.token || '')
      let filePath
      let fileBuffer = null
      if (req.file) {
        if (!/\.(xlsx|xlsm)$/i.test(req.file.originalname)) {
          throw new HttpError(422, 'Choose an .xlsx file. In Excel, use Save As → Excel Workbook (.xlsx) first.')
        }
        token = crypto.randomUUID()
        filePath = path.join(config.importDir, `${token}.xlsx`)
        fileBuffer = req.file.buffer
        fs.writeFileSync(filePath, fileBuffer)
      } else {
        filePath = importPathFor(token)
        fileBuffer = fs.readFileSync(filePath)
      }

      const fileHash = crypto.createHash('sha256').update(fileBuffer).digest('hex')
      const fileReuse = checkFileReuse(fileHash)
      const workbook = await workbookFromFile(filePath)
      const preview = await importPreview({
        mod,
        workbook,
        sheetName: req.body?.sheet || req.body?.sheetName,
        headerRow: req.body?.headerRow,
        valueMappings: req.body?.valueMappings || {},
        columnAnswers: req.body?.columnAnswers || {},
        user: req.user,
      })
      res.json({ token, fileHash, fileReuse, ...preview })
    }),
  )

  router.post(
    '/import/problem-rows',
    requireImportAccess,
    wrap(async (req, res) => {
      const token = String(req.body?.token || '')
      const sheetName = req.body?.sheet
      const mapping = req.body?.mapping || {}
      const buffer = await buildProblemRowsWorkbook({
        key,
        token,
        sheetName,
        mapping,
        user: req.user,
      })
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      res.setHeader('Content-Disposition', `attachment; filename="Laoag_${mod.plural.replace(/\s+/g, '_')}_Problem_Rows.xlsx"`)
      res.send(buffer)
    }),
  )

  router.post(
    '/import/blank-rows',
    requireImportAccess,
    wrap(async (req, res) => {
      const token = String(req.body?.token || '')
      const sheetName = req.body?.sheet
      const mapping = req.body?.mapping || {}
      const buffer = await buildBlankRowsWorkbook({
        key,
        token,
        sheetName,
        mapping,
        user: req.user,
      })
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      res.setHeader('Content-Disposition', `attachment; filename="Laoag_${mod.plural.replace(/\s+/g, '_')}_Blank_Detail_Rows.xlsx"`)
      res.send(buffer)
    }),
  )

  router.post(
    '/import/commit',
    requireImportAccess,
    wrap(async (req, res) => {
      const rawMapping = req.body?.mapping
      if (!rawMapping || typeof rawMapping !== 'object') {
        throw new HttpError(422, 'Map the columns before importing.')
      }
      const mapping = {}
      for (const field of mod.importFields) {
        if (zaOnlyFieldsFor(mod.key).includes(field.key) && req.user.role !== 'za') continue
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
        sheetName: req.body?.sheet || req.body?.sheetName,
        mapping,
        approvedBarangays: req.body?.approvedBarangays || [],
        barangayMappings: req.body?.barangayMappings || {},
        excludedRows: req.body?.excludedRows || [],
        fillIns: req.body?.fillIns || [],
        valueMappings: req.body?.valueMappings || {},
        columnAnswers: req.body?.columnAnswers || {},
        user: req.user,
      })
      res.json(result)
    }),
  )

  router.post(
    '/import/decisions/preview',
    requireRole('za'),
    wrap(async (req, res) => {
      const result = await previewDecisionsImport({
        key,
        token: String(req.body?.token || ''),
        sheetName: req.body?.sheet || req.body?.sheetName,
        valueMappings: req.body?.valueMappings || {},
        user: req.user,
      })
      res.json(result)
    }),
  )

  router.post(
    '/import/decisions/commit',
    requireRole('za'),
    wrap(async (req, res) => {
      const result = await commitDecisionsImport({
        key,
        token: String(req.body?.token || ''),
        sheetName: req.body?.sheet || req.body?.sheetName,
        selectedRows: req.body?.selectedRows || [],
        valueMappings: req.body?.valueMappings || {},
        user: req.user,
      })
      res.json(result)
    }),
  )

  router.get(
    '/import/batches',
    wrap(async (req, res) => {
      res.json({ batches: listImportBatches(key, req.user) })
    }),
  )

  router.post(
    '/import/batches/:id/undo',
    wrap(async (req, res) => {
      const batchId = parseId(req.params.id)
      const result = undoImportBatch({ key, batchId, user: req.user })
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
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      const record = getRecord(key, id)
      if (!record) throw new HttpError(404, 'Record not found.')
      // Every record has a QR identity from its first save, drafts included.
      res.json(await qrFor(key, record, { baseUrl: baseUrlFor(req), user: req.user }))
    }),
  )

  router.get(
    '/',
    wrap(async (req, res) => {
      res.json(listRecords(key, req.query, req.user))
    }),
  )

  router.get(
    '/:id/import-source',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      const source = getImportSource(key, id, req.user)
      if (!source) throw new HttpError(404, 'Import source not found.')
      res.json(source)
    }),
  )

  router.get(
    '/:id',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      const record = getRecord(key, id)
      if (!record) throw new HttpError(404, 'Record not found.')
      res.json({
        record: redactRecord(key, record, req.user),
        warnings: mod.warn(record),
        activity: activityFor(key, id, req.user),
        qr: await qrFor(key, record, { baseUrl: baseUrlFor(req), user: req.user }),
        importSource: getImportSource(key, id, req.user),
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

  router.post(
    '/:id/approval',
    requireRole('za'),
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(approveRecord(key, id, req.body || {}, req.user))
    }),
  )

  if (key === 'lc') {
    router.post(
      '/:id/clearance-approval',
      requireRole('za'),
      wrap(async (req, res) => {
        const id = parseId(req.params.id)
        res.json(approveClearance(id, req.body || {}, req.user))
      }),
    )
  }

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

  // Manual completion and reopening are gone: a record completes as soon as
  // its required fields are valid, and a complete record never reverts.
  // The routes stay for one release so an older client gets a clear answer.
  for (const path of ['/:id/complete', '/:id/reopen']) {
    router.post(path, (req, res) => {
      res.status(410).json({
        error: 'Manual completion and reopening have been removed. Records complete automatically.',
        code: 'gone',
      })
    })
  }

  router.delete(
    '/:id',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(deleteRecord(key, id, req.user))
    }),
  )

  return router
}
