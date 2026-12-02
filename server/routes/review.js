import express from 'express'
import { requireAuth, requireRecordAccess } from '../auth.js'
import { acceptIssue, bulkDecide, dismissIssue, listIssues } from '../review.js'
import { parseId, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess)

router.get(
  '/',
  wrap(async (req, res) => {
    res.json(listIssues({ status: req.query.status || 'open' }))
  }),
)

router.post(
  '/bulk',
  wrap(async (req, res) => {
    if (req.user.role !== 'za') {
      res.status(403).json({ error: 'Only the Zoning Administrator can decide review items.', code: 'forbidden' })
      return
    }
    res.json(
      bulkDecide({
        ids: req.body?.ids,
        action: req.body?.action,
        reason: req.body?.reason,
        values: req.body?.values,
        user: req.user,
      }),
    )
  }),
)

router.post(
  '/:id/accept',
  wrap(async (req, res) => {
    if (req.user.role !== 'za') {
      res.status(403).json({ error: 'Only the Zoning Administrator can decide review items.', code: 'forbidden' })
      return
    }
    res.json(acceptIssue(parseId(req.params.id), { value: req.body?.value, user: req.user }))
  }),
)

router.post(
  '/:id/dismiss',
  wrap(async (req, res) => {
    if (req.user.role !== 'za') {
      res.status(403).json({ error: 'Only the Zoning Administrator can decide review items.', code: 'forbidden' })
      return
    }
    res.json(dismissIssue(parseId(req.params.id), { reason: req.body?.reason, user: req.user }))
  }),
)

export default router
