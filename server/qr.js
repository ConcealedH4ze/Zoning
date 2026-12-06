/**
 * Opaque QR verification tokens, ported from the Django prototype.
 *
 * The image encodes only `<BASE_URL>/v/<token>` — no owner, amount or remarks.
 * The token is random and stable for the life of the record, so a label can be
 * printed once and the record renumbered or edited without invalidating it.
 * Revoking a token withdraws the printed code without deleting the record.
 */
import crypto from 'node:crypto'
import QRCode from 'qrcode'
import { db, tx } from './db.js'
import { config, qrBaseUrl } from './config.js'
import { nowIso } from './util.js'

export const MODULE_LABELS = {
  lc: 'Locational Clearance',
  zc: 'Zoning Certificate',
  op: 'Occupancy Permit',
  monitoring: 'Monitoring',
}

const QR_OPTIONS = {
  errorCorrectionLevel: 'M',
  margin: 1,
  width: 512,
  // The city workbook prints its codes in the form's brick red, so the QR
  // matches the rest of the label instead of plain black.
  color: { dark: '#a23a2a', light: '#ffffff' },
}

const newToken = () => crypto.randomBytes(12).toString('base64url')

export function activeToken(module, recordId) {
  return db
    .prepare(
      `SELECT * FROM qr_tokens
        WHERE module = ? AND record_id = ? AND status = 'active'
        ORDER BY id DESC LIMIT 1`,
    )
    .get(module, recordId)
}

export function ensureActiveToken(module, recordId) {
  const existing = activeToken(module, recordId)
  if (existing) return existing
  const now = nowIso()
  db.prepare(
    `INSERT INTO qr_tokens (token, module, record_id, status, kind, created_at)
     VALUES (?, ?, ?, 'active', 'generated', ?)`,
  ).run(newToken(), module, recordId, now)
  return activeToken(module, recordId)
}

export function tokensFor(module, recordId) {
  return db
    .prepare(
      `SELECT t.*, u.name AS revoked_by_name,
              (SELECT COUNT(*) FROM qr_scans s WHERE s.token = t.token) AS scan_count,
              (SELECT MAX(s.scanned_at) FROM qr_scans s WHERE s.token = t.token) AS last_scan_at
         FROM qr_tokens t
         LEFT JOIN users u ON u.id = t.revoked_by
        WHERE t.module = ? AND t.record_id = ?
        ORDER BY t.id DESC`,
    )
    .all(module, recordId)
    .map((row) => ({
      token: row.token,
      status: row.status,
      kind: row.kind,
      createdAt: row.created_at,
      revokedAt: row.revoked_at,
      revokedByName: row.revoked_by_name,
      reason: row.reason || '',
      scanCount: Number(row.scan_count || 0),
      lastScanAt: row.last_scan_at || null,
    }))
}

export function tokenByValue(token) {
  return db.prepare('SELECT * FROM qr_tokens WHERE token = ? LIMIT 1').get(String(token || ''))
}

export function verificationUrl(token, baseUrl = '') {
  // Never fall back to localhost: a phone that scans it only reaches itself.
  const root = (config.baseUrl || String(baseUrl || '').replace(/\/+$/, '') || qrBaseUrl()).replace(/\/+$/, '')
  return `${root}/v/${token}`
}

export function publicUrl(token, baseUrl) {
  return verificationUrl(token, baseUrl)
}

export async function qrFor(module, record, { baseUrl = '', user = null } = {}) {
  const tokenRow = ensureActiveToken(module, record.id)
  const url = verificationUrl(tokenRow.token, baseUrl)
  const draft = record.status === 'draft'
  // Only the URL is encoded. The label and the verification page carry the
  // human-readable summary, so a scan outside the network still gets the link.
  return {
    token: tokenRow.token,
    url,
    content: url,
    dataUrl: await QRCode.toDataURL(url, QR_OPTIONS),
    draft,
    status: tokenRow.status,
  }
}

export async function qrBuffer(token, options = {}) {
  const value = typeof token === 'string' ? token : token?.token
  return QRCode.toBuffer(verificationUrl(value), { ...QR_OPTIONS, ...options, type: 'png' })
}

export function revokeToken(token, { user, reason }) {
  const row = tokenByValue(token)
  if (!row) return null
  if (row.status !== 'active') return row
  db.prepare(
    `UPDATE qr_tokens SET status = 'revoked', revoked_at = ?, revoked_by = ?, reason = ?
      WHERE id = ?`,
  ).run(nowIso(), user?.id ?? null, String(reason || '').trim(), row.id)
  return tokenByValue(token)
}

/** A replacement code for the same record; the old code is marked superseded. */
export function replaceToken(module, recordId, { user, reason = '' }) {
  return tx(() => {
    db.prepare(
      `UPDATE qr_tokens SET status = 'superseded', revoked_at = ?, revoked_by = ?, reason = ?
        WHERE module = ? AND record_id = ? AND status = 'active'`,
    ).run(nowIso(), user?.id ?? null, String(reason || '').trim() || 'Replaced by a new code.', module, recordId)
    const token = newToken()
    db.prepare(
      `INSERT INTO qr_tokens (token, module, record_id, status, kind, created_at)
       VALUES (?, ?, ?, 'active', 'generated', ?)`,
    ).run(token, module, recordId, nowIso())
    return activeToken(module, recordId)
  })
}

const TOKEN_IN_URL = /\/v\/([A-Za-z0-9_-]{8,64})\/?$/

/** Accept a bare token or a pasted verification link from a phone. */
export function parseToken(raw) {
  const value = String(raw || '').trim()
  const match = TOKEN_IN_URL.exec(value)
  if (match) return match[1]
  if (value.includes('/') || value.includes(' ')) return ''
  return /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : ''
}

export function tokenState(tokenRow, record, module) {
  if (!tokenRow) return { state: 'not_found' }
  if (tokenRow.status === 'revoked') return { state: 'revoked' }
  if (tokenRow.status === 'superseded') return { state: 'superseded' }
  if (!record) return { state: 'not_found' }
  if (record.status === 'draft') return { state: 'not_issued' }
  if (module === 'lc' && !record.decision) return { state: 'awaiting_decision' }
  return { state: 'valid' }
}

/** Prune qr_scans rows older than maxAgeDays so public verification stays bounded. */
export function cleanupQrScans(maxAgeDays = config.qrScanRetentionDays) {
  const days = Math.max(1, Number(maxAgeDays) || 365)
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const result = db.prepare('DELETE FROM qr_scans WHERE scanned_at < ?').run(cutoff)
  return Number(result.changes || 0)
}
