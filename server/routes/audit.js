import express from 'express'
import { db } from '../db.js'
import { requireAuth, requireRole } from '../auth.js'
import { wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRole('admin', 'it_admin', 'za'))

router.get(
  '/',
  wrap(async (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200))
    const rows = db
      .prepare(
        `SELECT a.id, a.entity_type, a.entity_id, a.action, a.field, a.old_value, a.new_value,
                a.created_at, u.name AS user_name
           FROM audit_log a
           LEFT JOIN users u ON u.id = a.user_id
          WHERE a.entity_type IN ('user', 'system')
          ORDER BY a.id DESC
          LIMIT ?`,
      )
      .all(limit)
    res.json({ entries: rows })
  }),
)

export default router
