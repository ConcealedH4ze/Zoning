import express from 'express'
import { requireAuth, requirePermission } from '../auth.js'
import { recordAudit } from '../audit.js'
import {
  REGISTRY_INSPECTION_EXPORT_COLUMNS,
  REGISTRY_MODULES,
  monitoringViewsFor,
  recordMonitoringView,
  registryDetail,
  registryExportColumns,
  registryExportCsv,
  registryInspectionRows,
  registryInspections,
  registryInspectionsExportCsv,
  registryList,
  registryRows,
  registrySummary,
} from '../registry.js'
import { HttpError, parseId, wrap } from '../util.js'

const router = express.Router()

// Every route here is approved-only and read-only for anybody who may use it.
router.use(requireAuth, requirePermission('canViewMonitoringRegistry'))

function moduleOf(value) {
  if (!REGISTRY_MODULES.includes(value)) throw new HttpError(404, 'Unknown record type.')
  return value
}

const filenameFor = (module, extension) =>
  `Monitoring_${module.toUpperCase()}_Registry_${new Date().toISOString().slice(0, 10)}.${extension}`

router.get(
  '/summary',
  wrap(async (req, res) => {
    res.json(registrySummary(req.query))
  }),
)

router.get(
  '/inspections/export',
  wrap(async (req, res) => {
    const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx'
    const rows = registryInspectionRows(req.query)
    recordAudit({
      entityType: 'registry',
      entityId: 0,
      action: 'export',
      field: 'inspections',
      newValue: `${rows.length} rows`,
      userId: req.user.id,
    })
    const filename = `Monitoring_Inspections_${new Date().toISOString().slice(0, 10)}.${format}`
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      res.send(registryInspectionsExportCsv(req.query))
      return
    }
    const ExcelJS = (await import('exceljs')).default
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Inspections')
    sheet.columns = REGISTRY_INSPECTION_EXPORT_COLUMNS.map((column) => ({
      header: column.label,
      key: column.field,
      width: Math.min(48, Math.max(14, column.label.length + 4)),
    }))
    for (const row of rows) sheet.addRow(row)
    sheet.getRow(1).font = { bold: true }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(Buffer.from(await workbook.xlsx.writeBuffer()))
  }),
)

router.get(
  '/inspections',
  wrap(async (req, res) => {
    res.json(registryInspections(req.query))
  }),
)

router.get(
  '/:module/export',
  wrap(async (req, res) => {
    const key = moduleOf(req.params.module)
    const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx'
    const rows = registryRows(key, req.query)
    // An export is the one read worth recording: who took what, and how much.
    recordAudit({
      entityType: 'registry',
      entityId: 0,
      action: 'export',
      field: key,
      newValue: `${rows.length} rows`,
      userId: req.user.id,
    })
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="${filenameFor(key, 'csv')}"`)
      res.send(registryExportCsv(key, req.query))
      return
    }
    const ExcelJS = (await import('exceljs')).default
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Registry')
    sheet.columns = registryExportColumns(key).map((column) => ({
      header: column.label,
      key: column.field,
      width: Math.min(48, Math.max(14, column.label.length + 4)),
    }))
    for (const row of rows) sheet.addRow(row)
    sheet.getRow(1).font = { bold: true }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${filenameFor(key, 'xlsx')}"`)
    res.send(Buffer.from(await workbook.xlsx.writeBuffer()))
  }),
)

router.get(
  '/:module',
  wrap(async (req, res) => {
    res.json(registryList(moduleOf(req.params.module), req.query))
  }),
)

router.get(
  '/:module/:id',
  wrap(async (req, res) => {
    const key = moduleOf(req.params.module)
    // An unapproved id answers 404, so Monitoring cannot confirm it exists.
    const record = registryDetail(key, parseId(req.params.id))
    if (!record) throw new HttpError(404, 'Record not found.')
    recordMonitoringView(key, record.id, req.user)
    res.json({ record, monitoringViews: monitoringViewsFor(key, record.id) })
  }),
)

export default router
