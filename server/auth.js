import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { db } from './db.js'
import { config } from './config.js'
import { disconnectUserLiveClients } from './events.js'
import { HttpError, nowIso } from './util.js'
import { recordAudit } from './audit.js'

const COOKIE_NAME = 'laoag_session'
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60 * 1000

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex')

export const hashPassword = (password) => bcrypt.hash(password, 10)
export const verifyPassword = (password, hash) => bcrypt.compare(password, hash)

export function permissionsFor(role) {
  const recordRole = role === 'encoder' || role === 'monitoring' || role === 'za'
  // Monitoring is a pure observer on the zoning registries: it sees approved
  // records through the Monitoring Registry and reads reports, but it never
  // opens the full registries, drafts, QR, printing or any encoder form.
  const recordEditor = role === 'encoder' || role === 'za'
  const administrator = role === 'admin'
  // The Zoning Administrator also runs the office system — accounts, role
  // changes, the audit log and backups — on top of the zoning records.
  const systemAdministrator = administrator || role === 'za'
  return {
    // "May see zoning data at all" — lookups, reports, filter dropdowns.
    canViewRecords: recordRole,
    // "May open the full LC/OP/ZC workspace", drafts included.
    canViewRegistries: recordEditor,
    // "May read approved records through the Monitoring Registry."
    canViewMonitoringRegistry: role === 'monitoring' || role === 'za',
    canViewMonitoring: role === 'monitoring' || role === 'za',
    canWriteMonitoring: role === 'za',
    canWriteBarangays: recordEditor,
    canEditRecords: recordEditor,
    canCompleteRecords: recordEditor,
    canEditZaFields: role === 'za',
    // Non-ZA roles must never see Decision or Remarks. The QR is different:
    // every record role can view and print it, and it carries no ZA-only data.
    canViewZaFields: role === 'za',
    canViewZaHistory: role === 'za',
    canViewAdminAudit: systemAdministrator || role === 'za',
    canManageUsers: systemAdministrator,
    canAssignRoles: systemAdministrator,
    canManageClassifications: administrator || role === 'za',
    canManageBackups: systemAdministrator,
    canAccessSettings: systemAdministrator,
    canExport: recordRole,
    canImport: recordEditor,
    // Printing, QR and reporting capabilities ported from the Django build.
    // Monitoring has no QR panel and no printing: it reports, it does not issue.
    canViewQr: recordEditor,
    canPrintCertificate: recordEditor,
    // Reprints are a normal desk action, not a ZA-only override.
    canReprint: recordEditor,
    // One office-wide certificate template: only the ZA may move fields or
    // replace the form image, and every role prints with that saved layout.
    canTunePrintLayout: role === 'za',
    canManagePrinters: role === 'za',
    canRevokeQr: role === 'za',
    canBulkQr: recordEditor,
    canViewReports: role === 'monitoring' || role === 'za',
    canExportReports: role === 'monitoring' || role === 'za',
    canReviewIssues: role === 'za',
    // Adaptability Plan additions:
    canManageTerms: role === 'za',
    canManageTemplates: role === 'za',
    canPrintOfficial: role === 'za',
    canCloseYear: role === 'za',
  }
}

export function publicUser(row) {
  if (!row) return null
  return {
    id: Number(row.id),
    name: row.name,
    username: row.username,
    role: row.role,
    roleLabel: row.role_label || row.role,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    mustChangePassword: Boolean(row.must_change_password),
    passwordResetBy: row.password_reset_by_name || null,
    passwordResetAt: row.password_reset_at || null,
    passwordChangedAt: row.password_changed_at || null,
    permissions: permissionsFor(row.role),
  }
}

export function userCount() {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n)
}

export async function createSession(res, userId, req = null) {
  const token = crypto.randomBytes(32).toString('base64url')
  const now = new Date()
  const expires = new Date(now.getTime() + config.sessionIdleMinutes * 60_000)
  const ip = req ? String(req.ip || req.socket?.remoteAddress || '').slice(0, 60) || null : null
  const userAgent = req ? String(req.get?.('user-agent') || '').slice(0, 250) || null : null
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(hashToken(token), userId, now.toISOString(), now.toISOString(), expires.toISOString(), ip, userAgent)
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    // Plain-HTTP LAN deployment keeps working; behind the documented nginx
    // HTTPS proxy the cookie is marked secure so it never travels in clear.
    secure: Boolean(req?.secure),
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  })
  return token
}

export function destroySession(req, res) {
  const token = req.cookies?.[COOKIE_NAME]
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
  res.clearCookie(COOKIE_NAME, { path: '/' })
}

export function destroyUserSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
  disconnectUserLiveClients(userId, { reason: 'revoked' })
}

function readSession(req) {
  const token = req.cookies?.[COOKIE_NAME]
  if (!token) return null
  const tokenHash = hashToken(token)
  const row = db
    .prepare(
      `SELECT s.token_hash, s.expires_at, s.last_seen_at,
              u.id, u.name, u.username, u.role, u.status, u.created_at, u.last_login_at,
              u.must_change_password, u.password_reset_at, u.password_changed_at,
              ru.name AS password_reset_by_name,
              r.label AS role_label
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN users ru ON ru.id = u.password_reset_by
         LEFT JOIN roles r ON r.slug = u.role
        WHERE s.token_hash = ?`,
    )
    .get(tokenHash)
  if (!row) return null
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
    return null
  }
  if (row.status !== 'active') {
    destroyUserSessions(row.id)
    return null
  }
  // Sliding idle timeout, written at most once a minute to keep the DB quiet.
  if (Date.now() - new Date(row.last_seen_at).getTime() > 60_000) {
    const expires = new Date(Date.now() + config.sessionIdleMinutes * 60_000).toISOString()
    db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?').run(
      nowIso(),
      expires,
      tokenHash,
    )
  }
  return publicUser(row)
}

/*
 * Monitoring is read-only everywhere. Rather than naming every write route,
 * any authenticated non-GET from a Monitoring account is refused here, so a
 * route added later is covered without further work. These two are the only
 * writes the role needs: ending its session and changing its own password.
 */
const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const MONITORING_WRITE_ALLOWLIST = new Set(['/api/auth/logout', '/api/auth/change-password'])

function logBlockedWrite(user, req) {
  try {
    recordAudit({
      entityType: 'access',
      entityId: null,
      action: 'read_only_block',
      field: String(req.method || '').slice(0, 12),
      newValue: String(req.originalUrl || '').split('?')[0].slice(0, 240),
      userId: user.id,
    })
  } catch {
    /* refusal logging must never block the refusal itself */
  }
}

export function requireAuth(req, res, next) {
  const user = readSession(req)
  if (!user) return next(new HttpError(401, 'Your session has ended. Please sign in again.', { code: 'unauthenticated' }))
  if (user.mustChangePassword && !req.originalUrl.startsWith('/api/auth/')) {
    return next(
      new HttpError(403, 'Choose a new password before continuing.', {
        code: 'password_change_required',
      }),
    )
  }
  req.user = user
  if (user.role === 'monitoring' && !READ_ONLY_METHODS.has(req.method)) {
    const path = String(req.originalUrl || '').split('?')[0]
    if (!MONITORING_WRITE_ALLOWLIST.has(path)) {
      logBlockedWrite(user, req)
      return next(
        new HttpError(403, 'Monitoring can view, report and export, but not change anything.', {
          code: 'read_only',
        }),
      )
    }
  }
  next()
}

/** Refuse a role that is missing one named permission. */
export function requirePermission(flag) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Sign in required.', { code: 'unauthenticated' }))
    if (!req.user.permissions?.[flag]) {
      const code =
        req.user.role === 'monitoring'
          ? 'read_only'
          : req.user.role === 'admin'
            ? 'admin_no_record_access'
            : 'forbidden'
      return next(new HttpError(403, 'You do not have permission to do this.', { code }))
    }
    next()
  }
}

/**
 * The full LC/OP/ZC workspace: registries with drafts, forms, QR and printing.
 * Admin is deliberately excluded; Monitoring uses the Monitoring Registry.
 */
export function requireRecordAccess(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'Sign in required.', { code: 'unauthenticated' }))
  if (!req.user.permissions?.canViewRegistries) {
    if (req.user.role === 'monitoring') {
      return next(
        new HttpError(403, 'Monitoring uses the Monitoring Registry, not the full record workspace.', {
          code: 'read_only',
        }),
      )
    }
    return next(
      new HttpError(403, 'Administrators manage the system, not zoning records.', {
        code: 'admin_no_record_access',
      }),
    )
  }
  next()
}

/** Zoning data at all (lookups, reports, dashboards); Admin still excluded. */
export function requireRecordData(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'Sign in required.', { code: 'unauthenticated' }))
  if (!req.user.permissions?.canViewRecords) {
    return next(
      new HttpError(403, 'Administrators manage the system, not zoning records.', {
        code: 'admin_no_record_access',
      }),
    )
  }
  next()
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Sign in required.', { code: 'unauthenticated' }))
    if (!roles.includes(req.user.role)) {
      return next(new HttpError(403, 'You do not have permission to do this.', { code: 'forbidden' }))
    }
    next()
  }
}

export function cleanupSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso())
}

export function sessionUser(req) {
  return readSession(req)
}
