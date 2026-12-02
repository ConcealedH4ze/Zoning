import express from 'express'
import { requireAuth, requireRole } from '../auth.js'
import { createTerm, deleteTerm, signatoryOverview, updateTerm } from '../signatories.js'
import { parseId, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRole('za'))

router.get(
  '/',
  wrap(async (req, res) => {
    res.json(signatoryOverview(req.query.date || null))
  }),
)

router.post(
  '/',
  wrap(async (req, res) => {
    res.status(201).json({ term: createTerm(req.body, req.user) })
  }),
)

router.patch(
  '/:id',
  wrap(async (req, res) => {
    res.json({ term: updateTerm(parseId(req.params.id), req.body, req.user) })
  }),
)

router.delete(
  '/:id',
  wrap(async (req, res) => {
    res.json(deleteTerm(parseId(req.params.id), req.user))
  }),
)

export default router
