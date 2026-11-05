import express from 'express'
import { db } from '../db.js'
import { config } from '../config.js'
import { recordAudit } from '../audit.js'
import {
  createSession,
  destroySession,
  hashPassword,
  publicUser,
  requireAuth,
  userCount,
  verifyPassword,
} from '../auth.js'
import { SELF_REGISTER_ROLES } from '../../shared/schemas.js'
import { HttpError, nowIso, wrap } from '../util.js'

const router = express.Router()

const usernamePattern = /^[A-Za-z0-9._-]{3,40}$/

function validateRegistration(body, isFirst = false) {
  const name = String(body?.name || '').trim()
  const username = String(body?.username || '').trim()
  const password = String(body?.password || '')
  const role = String(body?.role || (isFirst ? 'it_admin' : 'encoder'))
  const fieldErrors = {}
  if (name.length < 2) fieldErrors.name = 'Enter your full name.'
  if (name.length > 80) fieldErrors.name = 'Name is too long.'
  if (!usernamePattern.test(username)) fieldErrors.username = 'Use 3–40 letters, numbers, dots, dashes or underscores.'
  if (password.length < 8) fieldErrors.password = 'Use at least 8 characters.'
  if (password.length > 128) fieldErrors.password = 'Password is too long.'
  const allowed = isFirst ? [...SELF_REGISTER_ROLES, 'it_admin', 'admin'] : SELF_REGISTER_ROLES
  if (!allowed.includes(role)) fieldErrors.role = 'Choose the role you perform.'
  if (Object.keys(fieldErrors).length) {
    throw new HttpError(422, 'Please check the highlighted fields.', { code: 'validation', fieldErrors })
  }
  return { name, username, password, role }
}

router.get(
  '/setup',
  wrap(async (req, res) => {
    const count = userCount()
    const placeholders = SELF_REGISTER_ROLES.map(() => '?').join(', ')
    const roles = db
      .prepare(`SELECT slug, label FROM roles WHERE slug IN (${placeholders})`)
      .all(...SELF_REGISTER_ROLES)
      .sort((a, b) => SELF_REGISTER_ROLES.indexOf(a.slug) - SELF_REGISTER_ROLES.indexOf(b.slug))
    res.json({ needsSetup: count === 0, userCount: count, roles })
  }),
)

router.post(
  '/register',
  wrap(async (req, res) => {
    const first = userCount() === 0
    const { name, username, password, role } = validateRegistration(req.body, first)
    const normalized = username.toLowerCase()
    const existing = db.prepare('SELECT id FROM users WHERE username_norm = ?').get(normalized)
    if (existing) {
      throw new HttpError(409, 'That username is already taken.', { code: 'duplicate_username' })
    }
    const targetRole = first ? (req.body?.role === 'admin' ? 'admin' : 'it_admin') : role
    const now = nowIso()
    const hash = await hashPassword(password)
    const info = db
      .prepare(
        `INSERT INTO users (name, username, username_norm, password_hash, role, status, created_at, updated_at, approved_at, approved_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(name, username, normalized, hash, targetRole, first ? 'active' : 'pending', now, now, first ? now : null, null)
    const id = Number(info.lastInsertRowid)
    const row = db
      .prepare(
        `SELECT u.*, r.label AS role_label, ru.name AS password_reset_by_name
           FROM users u LEFT JOIN roles r ON r.slug = u.role
           LEFT JOIN users ru ON ru.id = u.password_reset_by WHERE u.id = ?`,
      )
      .get(id)
    recordAudit({ entityType: 'user', entityId: id, action: 'register', userId: id })

    if (first) {
      await createSession(res, id)
      const label = targetRole === 'it_admin' ? 'IT Administrator' : 'Administrator'
      res.status(201).json({
        status: 'active',
        message: `${label} account created.`,
        user: publicUser(row),
      })
      return
    }
    res.status(201).json({
      status: 'pending',
      message: 'Account created. An administrator must approve it before you can sign in.',
    })
  }),
)

router.post(
  '/login',
  wrap(async (req, res) => {
    const username = String(req.body?.username || '').trim()
    const password = String(req.body?.password || '')
    if (!username || !password) {
      throw new HttpError(422, 'Enter your username and password.')
    }
    const row = db
      .prepare(
        `SELECT u.*, r.label AS role_label, ru.name AS password_reset_by_name
           FROM users u LEFT JOIN roles r ON r.slug = u.role
           LEFT JOIN users ru ON ru.id = u.password_reset_by
          WHERE u.username_norm = ?`,
      )
      .get(username.toLowerCase())
    const valid = row ? await verifyPassword(password, row.password_hash) : false
    if (!row || !valid) {
      throw new HttpError(401, 'Incorrect username or password.', { code: 'bad_credentials' })
    }
    if (row.status === 'pending') {
      throw new HttpError(403, 'This account is waiting for administrator approval.', { code: 'pending' })
    }
    if (row.status === 'disabled') {
      throw new HttpError(403, 'This account has been disabled. Contact the administrator.', { code: 'disabled' })
    }
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), row.id)
    await createSession(res, row.id)
    res.json({ user: publicUser(row), sessionIdleMinutes: config.sessionIdleMinutes })
  }),
)

router.post(
  '/logout',
  wrap(async (req, res) => {
    destroySession(req, res)
    res.json({ ok: true })
  }),
)

router.post(
  '/change-password',
  requireAuth,
  wrap(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '')
    const newPassword = String(req.body?.newPassword || '')
    const fieldErrors = {}
    if (!currentPassword) fieldErrors.currentPassword = 'Enter your current password.'
    if (newPassword.length < 8) fieldErrors.newPassword = 'Use at least 8 characters.'
    if (newPassword.length > 128) fieldErrors.newPassword = 'Password is too long.'
    if (Object.keys(fieldErrors).length) {
      throw new HttpError(422, 'Please check the highlighted fields.', { code: 'validation', fieldErrors })
    }
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)
    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      throw new HttpError(422, 'Your current password is incorrect.', {
        code: 'validation',
        fieldErrors: { currentPassword: 'Your current password is incorrect.' },
      })
    }
    const hash = await hashPassword(newPassword)
    db.prepare(
      'UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = ?, updated_at = ? WHERE id = ?',
    ).run(hash, nowIso(), nowIso(), req.user.id)
    recordAudit({ entityType: 'user', entityId: req.user.id, action: 'password_change', userId: req.user.id })
    const updated = db
      .prepare(
        `SELECT u.*, r.label AS role_label, ru.name AS password_reset_by_name
           FROM users u LEFT JOIN roles r ON r.slug = u.role
           LEFT JOIN users ru ON ru.id = u.password_reset_by WHERE u.id = ?`,
      )
      .get(req.user.id)
    res.json({ user: publicUser(updated) })
  }),
)

router.get(
  '/me',
  requireAuth,
  wrap(async (req, res) => {
    res.json({
      user: req.user,
      baseUrl: config.baseUrl || `${req.protocol}://${req.get('host')}`,
      // The client counts down to the same idle limit the server enforces.
      sessionIdleMinutes: config.sessionIdleMinutes,
    })
  }),
)

export default router
