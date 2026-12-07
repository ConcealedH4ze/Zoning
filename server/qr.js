/**
 * QR code generation and verification tokens.
 *
 * Each QR image encodes a readable plain-text copy of the form associated with
 * the record (matching the city's LC & ZC Monitoring workbook workflow) so any
 * phone camera or QR scanner can read or copy the certificate details offline
 * without needing LAN/server access. Opaque tokens are still maintained in
 * `qr_tokens` for the office verification page (`/v/<token>`), revocation and
 * scan tracking.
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

const MODULE_HEADERS = {
  lc: 'LOCATIONAL CLEARANCE',
  op: 'OCCUPANCY PERMIT',
  zc: 'ZONING CERTIFICATE',
  monitoring: 'ZONING MONITORING',
}

function cleanText(value, maxLen = 200) {
  if (value === null || value === undefined) return ''
  const text = String(value).replace(/\s+/g, ' ').trim()
  if (!text) return ''
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text
}

function formatArea(value) {
  if (value === null || value === undefined || value === '') return ''
  const num = Number(value)
  if (Number.isFinite(num)) {
    return `${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} sq. m.`
  }
  const text = cleanText(value, 60)
  return text ? `${text} sq. m.` : ''
}

function formatMoney(value) {
  if (value === null || value === undefined || value === '') return ''
  const num = Number(value)
  if (Number.isFinite(num)) {
    return `₱${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
  return cleanText(value, 60)
}

function formatDateText(value) {
  const text = cleanText(value, 40)
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text
}

/**
 * Plain-text copy of the form associated with a record, modeled on the
 * LC & ZC Monitoring workbook's QR codes so any phone can read/copy it offline.
 * Internal ZA-only remarks/comments are always omitted; LC decision is included
 * for ZA and printed certificates.
 */
export function qrFormText(module, record, { user = null, includeDecision = false } = {}) {
  const headerBase = MODULE_HEADERS[module] || String(module || 'RECORD').toUpperCase()
  const isDraft = record?.status === 'draft'
  const header = isDraft ? `${headerBase} (DRAFT)` : headerBase
  const isZa = user?.role === 'za'
  const showDecision = isZa || includeDecision

  const lines = [header]
  const push = (label, value) => {
    const text = cleanText(value)
    if (text) lines.push(`${label}: ${text}`)
  }

  if (module === 'lc') {
    push('Decision No.', record?.doc_no)
    push('Date', formatDateText(record?.doc_date))
    push('Owner', record?.owner_name)
    push('Location', record?.location)
    push('Classification', record?.classification)
    push('Total Land Area', formatArea(record?.total_land_area))
    push('Lot No.', record?.lot_no)
    push('OCT/TCT/TD No.', record?.oct_tct_td_no)
    push('Bldg. Coverage', formatArea(record?.bldg_coverage))
    push('Type of Project', record?.project_type)
    if (showDecision) push('Decision', record?.decision)
    push('Special Conditions', record?.special_conditions)
    push('OR No.', record?.or_no)
    push('OR Date', formatDateText(record?.or_date))
    push('Amount Paid', formatMoney(record?.amount_paid))
  } else if (module === 'op') {
    push('Certificate No.', record?.doc_no)
    push('Date Issued', formatDateText(record?.date_issued))
    push('Owner', record?.owner_name)
    push('LC No.', record?.lc_no)
    push('LC Approval Date', formatDateText(record?.lc_approval_date))
    push('Type of Project', record?.project_type)
    push('Special Conditions', record?.special_conditions)
    push('OR No.', record?.or_no)
    push('OR Date', formatDateText(record?.or_date))
    push('Amount Paid', formatMoney(record?.amount_paid))
  } else if (module === 'zc') {
    push('Certificate No.', record?.doc_no)
    push('Date Issued', formatDateText(record?.date_issued))
    push('Registered Owner', record?.registered_owner)
    push('Lot No.', record?.lot_no)
    push('OCT/TCT/TD No.', record?.oct_tct_td_no)
    push('Total Area', formatArea(record?.total_area))
    push('Location', record?.location)
    push('Tax Dec. Classification', record?.tax_dec_classification)
    push('Zoning Classification', record?.zoning_classification)
    push('Area per Classification', formatArea(record?.area_per_classification))
    push('OR No.', record?.or_no)
    push('OR Date', formatDateText(record?.or_date))
    push('Amount Paid', formatMoney(record?.amount_paid))
  } else if (module === 'monitoring') {
    push('Business Name', record?.business_name)
    push('Business Owner', record?.business_owner)
    push('Location', record?.location)
    push('Lot No.', record?.lot_no)
    push('Inspection Date', formatDateText(record?.inspection_date))
    push('Decision', record?.decision)
  }

  return lines.join('\n')
}

export async function qrFor(module, record, { baseUrl = '', user = null, includeDecision = false } = {}) {
  const tokenRow = ensureActiveToken(module, record.id)
  const url = verificationUrl(tokenRow.token, baseUrl)
  const draft = record.status === 'draft'
  const content = qrFormText(module, record, { user, includeDecision })
  return {
    token: tokenRow.token,
    url,
    content,
    dataUrl: await QRCode.toDataURL(content, QR_OPTIONS),
    draft,
    status: tokenRow.status,
  }
}

export async function qrBufferForRecord(module, record, { user = null, includeDecision = false, ...options } = {}) {
  const content = qrFormText(module, record, { user, includeDecision })
  return QRCode.toBuffer(content, { ...QR_OPTIONS, ...options, type: 'png' })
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
