import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import express from 'express'
import multer from 'multer'
import { db, barangayLabel } from '../db.js'
import { baseUrlFor, config } from '../config.js'
import { qrFor } from '../qr.js'
import { monitoringViewsFor } from '../registry.js'
import { requireAuth, requireRecordAccess, requireRecordData, requireRole } from '../auth.js'
import { HttpError, likeTerm, parseId, wrap } from '../util.js'
import { lcCheckedConditions } from '../../shared/monitoringConditions.js'
import {
  MODULES,
  lcLinkProblem,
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
  releaseRecord,
  unreleaseRecord,
  updateRecord,
  zaHistory,
  zaOnlyFieldsFor,
} from '../modules.js'
import {
  buildExport,
  buildRecordExport,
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
  // The Zoning registries are the full encoder workspace; Monitoring reads the
  // approved records through /api/registry instead. The inspections module is
  // restricted to Monitoring (read-only) and the Zoning Administrator.
  router.use(requireAuth, key === 'monitoring' ? requireRecordData : requireRecordAccess)
  if (key === 'monitoring') {
    router.use(requireRole('monitoring', 'za'))
    router.use((req, res, next) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
      if (req.user?.permissions?.canWriteMonitoring) return next()
      return next(
        new HttpError(403, 'Inspections are entered by the Zoning Administrator. Monitoring is read-only.', {
          code: 'read_only',
        }),
      )
    })
  }
  // Monitoring observes and reports on LC, OP and ZC records; it never changes
  // them. The global guard in requireAuth covers this too.
  if (key !== 'monitoring') {
    router.use((req, res, next) => {
      if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next()
      if (req.user?.permissions?.canEditRecords) return next()
      return next(
        new HttpError(403, 'Monitoring can view, export and report on records, but not change them.', {
          code: 'read_only',
        }),
      )
    })
  }
  // Import is not offered for every registry (monitoring records have no
  // workbook layout), so the whole /import tree answers 404 there.
  router.use('/import', (req, res, next) => {
    if (mod.importable === false) {
      return next(new HttpError(404, 'This module does not use Excel import.'))
    }
    next()
  })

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

  // Picker lookups. The OP form links a clearance. Only completed records are
  // listed.
  router.get(
    '/lookup',
    wrap(async (req, res) => {
      if (key === 'lc') {
        const result = listRecords(
          'lc',
          {
            q: req.query.q || '',
            status: 'complete',
            withoutOp: req.query.withoutOp === '1' ? '1' : '0',
            pageSize: 10,
          },
          req.user,
        )
        // The decision is ZA-only on every other response, but the permit form
        // has to know whether this clearance can be used at all. It is the same
        // fact printed on the certificate and the public QR page.
        const ids = result.rows.map((row) => Number(row.id))
        const decisions = ids.length
          ? db
            .prepare(`SELECT id, decision FROM locational_clearances WHERE id IN (${ids.map(() => '?').join(', ')})`)
            .all(...ids)
          : []
        const decisionById = new Map(decisions.map((row) => [Number(row.id), row.decision]))
        const opDate = String(req.query.op_date || '').trim()
        res.json({
          rows: result.rows.map((row) => {
            const decision = decisionById.get(Number(row.id)) || null
            const problem = lcLinkProblem(
              { doc_no: row.doc_no, doc_date: row.doc_date, status: row.status, decision },
              /^\d{4}-\d{2}-\d{2}$/.test(opDate) ? opDate : null,
            )
            return {
              id: row.id,
              doc_no: row.doc_no,
              doc_date: row.doc_date,
              owner_name: row.owner_name,
              project_type: row.project_type,
              special_conditions: row.special_conditions,
              decision,
              decision_state: decision || 'Pending',
              linkable: !problem,
              link_reason: problem,
            }
          }),
        })
        return
      }
      throw new HttpError(404, 'Not found.')
    }),
  )

  // Inspector picker for the monitoring module: active Monitoring accounts only.
  router.get(
    '/inspectors',
    wrap(async (req, res) => {
      if (key !== 'monitoring') throw new HttpError(404, 'Not found.')
      const rows = db
        .prepare(
          `SELECT id, name FROM users
            WHERE role = 'monitoring' AND status = 'active'
            ORDER BY name COLLATE NOCASE, id`,
        )
        .all()
      res.json({ inspectors: rows.map((row) => ({ id: Number(row.id), name: row.name })) })
    }),
  )

  // Optional source-record lookup for the monitoring form: complete, live LC/ZC/OP records only.
  // Never includes ZA-only remarks or inspection_remarks.
  router.get(
    '/sources',
    wrap(async (req, res) => {
      if (key !== 'monitoring') throw new HttpError(404, 'Not found.')
      const sourceModule = String(req.query.module || 'lc').trim().toLowerCase()
      if (!['lc', 'zc', 'op'].includes(sourceModule)) {
        throw new HttpError(422, 'Choose lc, zc or op for the source module.')
      }
      const q = String(req.query.q || '').trim().slice(0, 120)
      const exactId = req.query.id ? Number(req.query.id) : null
      const limit = Math.min(25, Math.max(1, Number(req.query.limit) || 10))
      const clauses = ["r.deleted_at IS NULL", "r.status = 'complete'"]
      const args = []

      if (exactId && Number.isInteger(exactId) && exactId > 0) {
        clauses.push('r.id = ?')
        args.push(exactId)
      }

      let sql
      if (sourceModule === 'lc') {
        if (q) {
          const term = likeTerm(q)
          clauses.push(`(r.doc_no LIKE ? ESCAPE '\\' OR r.owner_name LIKE ? ESCAPE '\\' OR r.lot_no LIKE ? ESCAPE '\\')`)
          args.push(term, term, term)
        }
        sql = `SELECT r.id, r.doc_no, r.owner_name AS owner, r.doc_date AS date,
                      r.barangay_id, b.number AS brgy_no, b.name AS brgy_name,
                      r.lot_no, r.oct_tct_td_no, r.decision, r.conditions_json, r.project_type
                 FROM locational_clearances r
                 LEFT JOIN barangays b ON b.id = r.barangay_id
                WHERE ${clauses.join(' AND ')}
                ORDER BY r.doc_date DESC, r.id DESC
                LIMIT ?`
      } else if (sourceModule === 'zc') {
        if (q) {
          const term = likeTerm(q)
          clauses.push(
            `(r.doc_no LIKE ? ESCAPE '\\' OR r.registered_owner LIKE ? ESCAPE '\\' OR r.lot_no LIKE ? ESCAPE '\\')`,
          )
          args.push(term, term, term)
        }
        sql = `SELECT r.id, r.doc_no, r.registered_owner AS owner, r.date_issued AS date,
                      r.barangay_id, b.number AS brgy_no, b.name AS brgy_name,
                      r.lot_no, r.oct_tct_td_no, NULL AS decision, NULL AS conditions_json, r.project_type
                 FROM zoning_certificates r
                 LEFT JOIN barangays b ON b.id = r.barangay_id
                WHERE ${clauses.join(' AND ')}
                ORDER BY r.date_issued DESC, r.id DESC
                LIMIT ?`
      } else {
        if (q) {
          const term = likeTerm(q)
          clauses.push(
            `(r.doc_no LIKE ? ESCAPE '\\' OR r.owner_name LIKE ? ESCAPE '\\' OR lc.lot_no LIKE ? ESCAPE '\\')`,
          )
          args.push(term, term, term)
        }
        sql = `SELECT r.id, r.doc_no, r.owner_name AS owner, r.date_issued AS date,
                      lc.barangay_id, b.number AS brgy_no, b.name AS brgy_name,
                      lc.lot_no, lc.oct_tct_td_no, NULL AS decision, NULL AS conditions_json, r.lc_project_type AS project_type
                 FROM occupancy_permits r
                 LEFT JOIN locational_clearances lc ON lc.id = r.lc_id AND lc.deleted_at IS NULL
                 LEFT JOIN barangays b ON b.id = lc.barangay_id
                WHERE ${clauses.join(' AND ')}
                ORDER BY r.date_issued DESC, r.id DESC
                LIMIT ?`
      }

      const rows = db
        .prepare(sql)
        .all(...args, limit)
        .map((row) => ({
          module: sourceModule,
          id: Number(row.id),
          doc_no: row.doc_no || null,
          owner: row.owner || null,
          date: row.date || null,
          barangay_id: row.barangay_id ? Number(row.barangay_id) : null,
          location: barangayLabel(row) || null,
          lot_no: row.lot_no || null,
          oct_tct_td_no: row.oct_tct_td_no || null,
          decision: row.decision || null,
          conditions: sourceModule === 'lc' ? lcCheckedConditions(row.conditions_json) : [],
        }))

      res.json({ rows })
    }),
  )

  router.get(
    '/export',
    wrap(async (req, res) => {
      const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx'
      const { body, filename, contentType } = await buildExport(key, req.query, format, req.user)
      res.setHeader('Content-Type', contentType)
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      res.send(body)
    }),
  )

  router.get(
    '/:id/export',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      const record = getRecord(key, id)
      if (!record) throw new HttpError(404, `${mod.label} not found.`)
      const redacted = redactRecord(key, record, req.user)
      const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx'
      const { body, filename, contentType } = await buildRecordExport(key, redacted, format, req.user)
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
        monitoringViews: key === 'monitoring' ? [] : monitoringViewsFor(key, id),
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

  // Releasing a document at the counter is separate from editing it: an
  // approved record is locked for edits but must still be releasable. Drafts
  // cannot be released; the Zoning Administrator may backfill a date or undo
  // a release with a reason.
  router.post(
    '/:id/release',
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(releaseRecord(key, id, req.body || {}, req.user))
    }),
  )

  router.delete(
    '/:id/release',
    requireRole('za'),
    wrap(async (req, res) => {
      const id = parseId(req.params.id)
      res.json(unreleaseRecord(key, id, req.body || {}, req.user))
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
