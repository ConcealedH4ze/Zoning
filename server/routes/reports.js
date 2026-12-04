import express from 'express'
import { requireAuth, requireRecordData, requireRole } from '../auth.js'
import { buildReport, buildReportExport, defaultYear } from '../reports.js'
import { buildArtaExport } from '../arta.js'
import { registrySummary } from '../registry.js'
import { HttpError, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRecordData)

router.get(
  '/',
  wrap(async (req, res) => {
    // Monitoring reports cover approved records only (including approved-only
    // collection totals for monitoring visibility).
    if (!req.user.permissions?.canViewRegistries) {
      res.json({
        registryOnly: true,
        summary: registrySummary({ year: req.query.year, includeCollections: true }),
      })
      return
    }
    const report = buildReport(req.query.year || defaultYear())
    if (!req.user.permissions?.canViewMonitoring) delete report.monitoring
    res.json(report)
  }),
)

router.get(
  '/export',
  requireRole('monitoring', 'za'),
  wrap(async (req, res) => {
    if (!req.user.permissions?.canViewRegistries) {
      throw new HttpError(403, 'Monitoring exports the approved registry from its own screen.', {
        code: 'read_only',
      })
    }
    const module = ['lc', 'zc', 'op', 'monitoring'].includes(req.query.module) ? req.query.module : 'lc'
    const year = req.query.year === 'undated' ? 'undated' : Number(req.query.year) || defaultYear()
    const result = await buildReportExport(module, year)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`)
    res.send(Buffer.from(result.buffer))
  }),
)

router.get(
  '/arta/export',
  requireRole('za'),
  wrap(async (req, res) => {
    const year = Number(req.query.year) || defaultYear()
    const result = await buildArtaExport(year)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`)
    res.send(Buffer.from(result.buffer))
  }),
)

export default router
