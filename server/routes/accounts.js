import express from 'express'
import { db } from '../db.js'
import { config, qrBaseUrl } from '../config.js'
import { recordAudit } from '../audit.js'
import {
  createSession,
  destroySession,
  destroyUserSessions,
  hashPassword,
  publicUser,
  requireAuth,
  userCount,
  verifyPassword,
} from '../auth.js'
import { passwordProblem } from '../passwords.js'
import { passwordReused, rememberPassword } from '../passwordHistory.js'
import { SELF_REGISTER_ROLES } from '../../shared/schemas.js'
import { HttpError, nowIso, wrap } from '../util.js'

const router = express.Router()

const usernamePattern = /^[A-Za-z0-9._-]{3,40}$/

// Failed sign-ins are counted in memory: five for an account, fifty for one
// address (so one shared office PC cannot be used to spray many accounts).
const FAILURE_WINDOW_MS = 10 * 60_000
const LOCKOUT_MS = 10 * 60_000
const MAX_ACCOUNT_FAILURES = 5
const MAX_ADDRESS_FAILURES = 50
const MAX_TRACKED_KEYS = 5000
const REGISTER_WINDOW_MS = 60 * 60_000
const SETUP_WINDOW_MS = 60_000
const MAX_SETUP_PER_MIN = 60
const attempts = new Map()
const registerWindows = new Map()
const setupWindows = new Map()

function pruneMap(map, maxAgeMs) {
  if (map.size < MAX_TRACKED_KEYS) return
  const now = Date.now()
  for (const [key, entry] of map) {
    if (now - (entry.firstAt || 0) > maxAgeMs && (!entry.lockedUntil || entry.lockedUntil <= now)) {
      map.delete(key)
    }
  }
  if (map.size >= MAX_TRACKED_KEYS) {
    // Drop oldest entries so memory stays bounded under distributed abuse.
    const drop = map.size - Math.floor(MAX_TRACKED_KEYS * 0.8)
    let removed = 0
    for (const key of map.keys()) {
      map.delete(key)
      removed += 1
      if (removed >= drop) break
    }
  }
}

function hitFixedWindow(map, key, windowMs, limit) {
  const now = Date.now()
  pruneMap(map, windowMs)
  const existing = map.get(key)
  if (!existing || now - existing.firstAt >= windowMs) {
    map.set(key, { count: 1, firstAt: now })
    return { allowed: true, retryAfterSeconds: 0 }
  }
  if (existing.count >= limit) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((existing.firstAt + windowMs - now) / 1000)) }
  }
  existing.count += 1
  return { allowed: true, retryAfterSeconds: 0 }
}

function readAttempt(key) {
  const entry = attempts.get(key)
  if (!entry) return null
  if (entry.lockedUntil && entry.lockedUntil > Date.now()) return entry
  if (!entry.lockedUntil && Date.now() - entry.firstAt > FAILURE_WINDOW_MS) {
    attempts.delete(key)
    return null
  }
  return entry
}

function noteFailure(key) {
  pruneMap(attempts, FAILURE_WINDOW_MS)
  const now = Date.now()
  const entry = readAttempt(key) || { count: 0, firstAt: now, lockedUntil: 0 }
  entry.count += 1
  attempts.set(key, entry)
  return entry
}

function lockSeconds(key, limit) {
  const entry = readAttempt(key)
  if (!entry) return 0
  if (entry.lockedUntil && entry.lockedUntil > Date.now()) return Math.ceil((entry.lockedUntil - Date.now()) / 1000)
  if (entry.count >= limit) {
    entry.lockedUntil = Date.now() + LOCKOUT_MS
    attempts.set(key, entry)
    return Math.ceil(LOCKOUT_MS / 1000)
  }
  return 0
}

function clearAttempts(...keys) {
  for (const key of keys) attempts.delete(key)
}

export function resetLoginAttempts() {
  attempts.clear()
  registerWindows.clear()
  setupWindows.clear()
}

function validateRegistration(body, isFirst = false) {
  const name = String(body?.name || '').trim()
  const username = String(body?.username || '').trim()
  const password = String(body?.password || '')
  const role = String(body?.role || (isFirst ? 'za' : 'encoder'))
  const fieldErrors = {}
  if (name.length < 2) fieldErrors.name = 'Enter your full name.'
  if (name.length > 80) fieldErrors.name = 'Name is too long.'
  if (!usernamePattern.test(username)) fieldErrors.username = 'Use 3–40 letters, numbers, dots, dashes or underscores.'
  const passwordIssue = passwordProblem(password, { username, name })
  if (passwordIssue) fieldErrors.password = passwordIssue
  const allowed = isFirst ? [...SELF_REGISTER_ROLES, 'admin'] : SELF_REGISTER_ROLES
  if (!allowed.includes(role)) fieldErrors.role = 'Choose the role you perform.'
  if (Object.keys(fieldErrors).length) {
    throw new HttpError(422, 'Please check the highlighted fields.', { code: 'validation', fieldErrors })
  }
  return { name, username, password, role }
}

// The first account may be the Zoning Administrator (the default for an empty
// office) or a system administrator, who is the only one able to approve staff.
const SETUP_ROLES = ['za', 'admin']
const ROLE_LABELS = { za: 'Zoning Administrator', admin: 'Administrator' }

router.get(
  '/setup',
  wrap(async (req, res) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown'
    const gate = hitFixedWindow(setupWindows, ip, SETUP_WINDOW_MS, MAX_SETUP_PER_MIN)
    if (!gate.allowed) {
      res.setHeader('Retry-After', String(gate.retryAfterSeconds))
      throw new HttpError(429, 'Too many requests. Please try again shortly.', { code: 'rate_limited' })
    }
    const count = userCount()
    const allowed = count === 0 ? SETUP_ROLES : SELF_REGISTER_ROLES
    const placeholders = allowed.map(() => '?').join(', ')
    const roles = db
      .prepare(`SELECT slug, label FROM roles WHERE slug IN (${placeholders})`)
      .all(...allowed)
      .sort((a, b) => allowed.indexOf(a.slug) - allowed.indexOf(b.slug))
    res.json({
      needsSetup: count === 0,
      userCount: count,
      registrationOpen: count === 0 ? true : config.registrationOpen,
      roles,
      defaultRole: count === 0 ? 'za' : SELF_REGISTER_ROLES[0],
    })
  }),
)

router.post(
  '/register',
  wrap(async (req, res) => {
    const first = userCount() === 0
    if (!first) {
      const ip = req.ip || req.socket?.remoteAddress || 'unknown'
      if (!config.registrationOpen) {
        recordAudit({
          entityType: 'user',
          entityId: 0,
          action: 'register_refused',
          field: 'registration_open',
          newValue: String(req.body?.username || '').trim().slice(0, 60) || ip,
          userId: null,
        })
        throw new HttpError(403, 'Self-registration is closed. Ask an administrator to create your account.', {
          code: 'registration_closed',
        })
      }
      const gate = hitFixedWindow(registerWindows, ip, REGISTER_WINDOW_MS, config.registerRateLimit)
      if (!gate.allowed) {
        recordAudit({
          entityType: 'user',
          entityId: 0,
          action: 'register_rate_limited',
          field: 'ip',
          newValue: ip,
          userId: null,
        })
        res.setHeader('Retry-After', String(gate.retryAfterSeconds))
        throw new HttpError(429, 'Too many registration attempts. Please try again later.', { code: 'rate_limited' })
      }
    }
    const { name, username, password, role } = validateRegistration(req.body, first)
    const normalized = username.toLowerCase()
    const existing = db.prepare('SELECT id FROM users WHERE username_norm = ?').get(normalized)
    if (existing) {
      throw new HttpError(409, 'That username is already taken.', { code: 'duplicate_username' })
    }
    const targetRole = first ? (SETUP_ROLES.includes(role) ? role : 'za') : role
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
      await createSession(res, id, req)
      const label = ROLE_LABELS[targetRole] || 'Administrator'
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
    const address = String(req.ip || req.socket?.remoteAddress || 'unknown')
    const accountKey = `account:${username.toLowerCase()}`
    const addressKey = `address:${address}`
    const lockedFor = lockSeconds(accountKey, MAX_ACCOUNT_FAILURES) || lockSeconds(addressKey, MAX_ADDRESS_FAILURES)
    if (lockedFor > 0) {
      throw new HttpError(429, `Too many failed sign-in attempts. Try again in ${Math.ceil(lockedFor / 60)} minute(s).`, {
        code: 'locked',
        retryAfterSeconds: lockedFor,
      })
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
      noteFailure(accountKey)
      const addressEntry = noteFailure(addressKey)
      const accountEntry = readAttempt(accountKey)
      recordAudit({
        entityType: 'user',
        entityId: row?.id || 0,
        action: 'login_failed',
        field: 'username',
        newValue: username,
        userId: null,
      })
      if (accountEntry.count >= MAX_ACCOUNT_FAILURES) {
        recordAudit({ entityType: 'user', entityId: row?.id || 0, action: 'login_locked', field: 'username', newValue: username, userId: null })
        throw new HttpError(429, `Too many failed sign-in attempts. Try again in ${Math.ceil(LOCKOUT_MS / 60_000)} minutes.`, {
          code: 'locked',
          retryAfterSeconds: Math.ceil(LOCKOUT_MS / 1000),
        })
      }
      if (addressEntry.count >= MAX_ADDRESS_FAILURES) {
        throw new HttpError(429, 'Too many failed sign-in attempts from this computer. Try again later.', {
          code: 'locked',
          retryAfterSeconds: Math.ceil(LOCKOUT_MS / 1000),
        })
      }
      throw new HttpError(401, 'Incorrect username or password.', { code: 'bad_credentials' })
    }
    clearAttempts(accountKey, addressKey)
    if (row.status === 'pending') {
      throw new HttpError(403, 'This account is waiting for administrator approval.', { code: 'pending' })
    }
    if (row.status === 'disabled') {
      throw new HttpError(403, 'This account has been disabled. Contact the administrator.', { code: 'disabled' })
    }
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), row.id)
    await createSession(res, row.id, req)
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
  '/logout-all',
  requireAuth,
  wrap(async (req, res) => {
    destroyUserSessions(req.user.id)
    destroySession(req, res)
    recordAudit({ entityType: 'user', entityId: req.user.id, action: 'logout_all', userId: req.user.id })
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
    const passwordIssue = passwordProblem(newPassword, { username: req.user.username, name: req.user.name })
    if (passwordIssue) fieldErrors.newPassword = passwordIssue
    else if (newPassword === currentPassword) fieldErrors.newPassword = 'Choose a password you have not used here.'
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
    if (await passwordReused(req.user.id, newPassword)) {
      throw new HttpError(422, 'Please check the highlighted fields.', {
        code: 'validation',
        fieldErrors: { newPassword: 'Choose a password you have not used here.' },
      })
    }
    rememberPassword(req.user.id, row.password_hash)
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
      baseUrl: qrBaseUrl(req),
      // The client counts down to the same idle limit the server enforces.
      sessionIdleMinutes: config.sessionIdleMinutes,
    })
  }),
)

export default router
