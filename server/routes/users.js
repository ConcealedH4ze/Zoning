import express from 'express'
import { db } from '../db.js'
import { recordAudit } from '../audit.js'
import { destroyUserSessions, hashPassword, publicUser, requireAuth, requireRole } from '../auth.js'
import { disconnectUserLiveClients } from '../events.js'
import { passwordProblem } from '../passwords.js'
import { passwordReused, rememberPassword } from '../passwordHistory.js'
import { HttpError, nowIso, parseId, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRole('admin', 'za'))

const userSelect = `SELECT u.*, r.label AS role_label, ru.name AS password_reset_by_name
  FROM users u LEFT JOIN roles r ON r.slug = u.role
  LEFT JOIN users ru ON ru.id = u.password_reset_by`

function loadUser(id) {
  const row = db.prepare(`${userSelect} WHERE u.id = ?`).get(id)
  if (!row) throw new HttpError(404, 'User not found.')
  return row
}

function validRole(role) {
  const row = db.prepare('SELECT slug FROM roles WHERE slug = ?').get(role)
  if (!row) throw new HttpError(422, 'Choose a valid role.')
  return role
}

function assertOtherAdminRemains(target) {
  if (!['admin', 'za'].includes(target.role) || target.status !== 'active') return
  const admins = db
    .prepare("SELECT COUNT(*) AS n FROM users WHERE role IN ('admin', 'za') AND status = 'active' AND id <> ?")
    .get(target.id)
  if (Number(admins.n) === 0) {
    throw new HttpError(409, 'At least one active account that can manage users must remain.', { code: 'last_admin' })
  }
}

router.get(
  '/pending-count',
  wrap(async (req, res) => {
    const row = db.prepare("SELECT COUNT(*) AS count FROM users WHERE status = 'pending'").get()
    res.json({ count: Number(row?.count || 0) })
  }),
)

router.get(
  '/',
  wrap(async (req, res) => {
    const rows = db
      .prepare(
        `${userSelect}
         ORDER BY CASE u.status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, u.name COLLATE NOCASE`,
      )
      .all()
    res.json({ users: rows.map(publicUser) })
  }),
)

router.post(
  '/:id/approve',
  wrap(async (req, res) => {
    const id = parseId(req.params.id)
    const target = loadUser(id)
    if (id === req.user.id) {
      throw new HttpError(409, 'You cannot approve your own account.', { code: 'self_change' })
    }
    // The employee chose the role at registration; approval only activates the account.
    const now = nowIso()
    db.prepare(
      "UPDATE users SET status = 'active', approved_at = COALESCE(approved_at, ?), approved_by = ?, updated_at = ? WHERE id = ?",
    ).run(now, req.user.id, now, id)
    recordAudit({
      entityType: 'user',
      entityId: id,
      action: 'approve',
      field: 'status',
      oldValue: target.status,
      newValue: 'active',
      userId: req.user.id,
    })
    res.json({ user: publicUser(loadUser(id)) })
  }),
)

router.patch(
  '/:id',
  wrap(async (req, res) => {
    const id = parseId(req.params.id)
    const target = loadUser(id)
    if (id === req.user.id) {
      throw new HttpError(409, 'You cannot change your own role or status.', { code: 'self_change' })
    }
    const updates = []
    const values = []
    if (req.body?.role !== undefined) {
      if (!req.user.permissions?.canAssignRoles) {
        throw new HttpError(403, 'Only an Administrator or Zoning Administrator can assign roles.', {
          code: 'forbidden',
        })
      }
      const role = validRole(String(req.body.role))
      if (role !== target.role) {
        assertOtherAdminRemains(target)
        updates.push('role = ?')
        values.push(role)
      }
    }
    if (req.body?.status !== undefined) {
      const status = String(req.body.status)
      if (!['active', 'disabled'].includes(status)) throw new HttpError(422, 'Choose a valid status.')
      if (status !== target.status) {
        if (status === 'disabled') assertOtherAdminRemains(target)
        if (status === 'active' && !target.approved_at) {
          updates.push('approved_at = ?', 'approved_by = ?')
          values.push(nowIso(), req.user.id)
        }
        updates.push('status = ?')
        values.push(status)
        if (status === 'disabled') destroyUserSessions(id)
      }
    }
    if (!updates.length) {
      res.json({ user: publicUser(target) })
      return
    }
    updates.push('updated_at = ?')
    values.push(nowIso(), id)
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values)
    if (req.body?.role !== undefined && req.body.role !== target.role) {
      disconnectUserLiveClients(id, { reason: 'role_changed' })
      recordAudit({
        entityType: 'user',
        entityId: id,
        action: 'role_change',
        field: 'role',
        oldValue: target.role,
        newValue: req.body.role,
        userId: req.user.id,
      })
    }
    if (req.body?.status !== undefined && req.body.status !== target.status) {
      recordAudit({
        entityType: 'user',
        entityId: id,
        action: req.body.status === 'disabled' ? 'disable' : 'enable',
        field: 'status',
        oldValue: target.status,
        newValue: req.body.status,
        userId: req.user.id,
      })
    }
    res.json({ user: publicUser(loadUser(id)) })
  }),
)

router.post(
  '/:id/password',
  wrap(async (req, res) => {
    const id = parseId(req.params.id)
    const target = loadUser(id)
    const password = String(req.body?.password || '')
    const passwordIssue = passwordProblem(password, { username: target.username, name: target.name })
    if (passwordIssue) {
      throw new HttpError(422, 'Please check the highlighted fields.', {
        code: 'validation',
        fieldErrors: { password: passwordIssue },
      })
    }
    if (await passwordReused(id, password)) {
      throw new HttpError(422, 'Please check the highlighted fields.', {
        code: 'validation',
        fieldErrors: { password: 'That password was used recently. Choose a different one.' },
      })
    }
    rememberPassword(id, target.password_hash)
    const hash = await hashPassword(password)
    const now = nowIso()
    db.prepare(
      'UPDATE users SET password_hash = ?, must_change_password = 1, password_reset_by = ?, password_reset_at = ?, updated_at = ? WHERE id = ?',
    ).run(hash, req.user.id, now, now, id)
    destroyUserSessions(id)
    recordAudit({
      entityType: 'user',
      entityId: id,
      action: 'password_reset',
      field: 'password',
      oldValue: null,
      newValue: 'temporary password issued',
      userId: req.user.id,
    })
    res.json({ ok: true, mustChangePassword: true })
  }),
)

export default router
