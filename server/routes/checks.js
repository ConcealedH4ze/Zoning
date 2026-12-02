import express from 'express'
import { requireAuth, requireRecordAccess, requireRole } from '../auth.js'
import { listChecks, refreshOpSnapshot } from '../checks.js'
import { parseId, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess)

router.get(
  '/',
  wrap(async (req, res) => {
    res.json(
      listChecks({
        module: req.query.module || null,
        recordId: req.query.recordId ? parseId(req.query.recordId) : null,
      }),
    )
  }),
)

router.post(
  '/op/:id/refresh',
  requireRole('za'),
  wrap(async (req, res) => {
    res.json(refreshOpSnapshot(parseId(req.params.id), req.user))
  }),
)

export default router
