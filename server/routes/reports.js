import express from 'express'
import { requireAuth, requireRecordAccess, requireRole } from '../auth.js'
import { buildReport, buildReportExport, defaultYear } from '../reports.js'
import { wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess)

router.get(
  '/',
  wrap(async (req, res) => {
    res.json(buildReport(req.query.year || defaultYear()))
  }),
)

router.get(
  '/export',
  requireRole('monitoring', 'za'),
  wrap(async (req, res) => {
    const module = ['lc', 'zc', 'op', 'monitoring'].includes(req.query.module) ? req.query.module : 'lc'
    const year = req.query.year === 'undated' ? 'undated' : Number(req.query.year) || defaultYear()
    const result = await buildReportExport(module, year)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`)
    res.send(Buffer.from(result.buffer))
  }),
)

export default router
