import express from 'express'
import { db } from '../db.js'
import { destroyUserSessions, requireAuth, requireRole } from '../auth.js'
import { verifyAuditChain, recordAudit } from '../audit.js'
import { HttpError, nowIso, parseId, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRole('admin', 'za'))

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

router.get(
  '/integrity',
  wrap(async (req, res) => {
    res.json(verifyAuditChain())
  }),
)

router.get(
  '/sessions',
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const rows = db
      .prepare(
        `SELECT s.user_id, u.name, u.username, u.role, COUNT(*) AS sessions,
                MIN(s.created_at) AS first_seen, MAX(s.last_seen_at) AS last_seen,
                MIN(s.expires_at) AS expires_at,
                (SELECT s2.ip FROM sessions s2 WHERE s2.user_id = s.user_id
                  ORDER BY s2.last_seen_at DESC LIMIT 1) AS last_ip,
                (SELECT s2.user_agent FROM sessions s2 WHERE s2.user_id = s.user_id
                  ORDER BY s2.last_seen_at DESC LIMIT 1) AS last_user_agent
           FROM sessions s
           JOIN users u ON u.id = s.user_id
          WHERE s.expires_at > ?
          GROUP BY s.user_id
          ORDER BY last_seen DESC`,
      )
      .all(nowIso())
    res.json({ sessions: rows })
  }),
)

router.post(
  '/sessions/:userId/revoke',
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const userId = parseId(req.params.userId)
    const target = db.prepare('SELECT id, name FROM users WHERE id = ?').get(userId)
    if (!target) throw new HttpError(404, 'User not found.')
    destroyUserSessions(userId)
    recordAudit({
      entityType: 'user',
      entityId: userId,
      action: 'session_revoke_all',
      field: 'sessions',
      newValue: target.name,
      userId: req.user.id,
    })
    res.json({ ok: true })
  }),
)

export default router
