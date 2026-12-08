import archiver from 'archiver'
import express from 'express'
import { db } from '../db.js'
import { requireAuth, requireRecordAccess, requireRole } from '../auth.js'
import { baseUrlFor } from '../config.js'
import { getRecord } from '../modules.js'
import { activeToken, parseToken, qrBuffer, replaceToken, revokeToken, tokenByValue, tokensFor } from '../qr.js'
import { HttpError, parseId, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess)

const MODULES = ['lc', 'zc', 'op', 'monitoring']

function moduleOf(value, user = null) {
  if (!MODULES.includes(value)) throw new HttpError(404, 'Unknown record type.')
  if (value === 'monitoring' && user && !user.permissions?.canViewMonitoring) {
    throw new HttpError(403, 'You do not have permission to access monitoring records.')
  }
  return value
}

router.get(
  '/:module/:id/image',
  wrap(async (req, res) => {
    const module = moduleOf(req.params.module, req.user)
    const record = getRecord(module, parseId(req.params.id))
    if (!record) throw new HttpError(404, 'Record not found.')
    const token = activeToken(module, record.id)
    if (!token) throw new HttpError(404, 'This record has no active QR code.')
    const png = await qrBuffer(token, { baseUrl: baseUrlFor(req) })
    res.set('Content-Type', 'image/png').set('Cache-Control', 'private, max-age=300').send(png)
  }),
)

router.get(
  '/:module/:id/history',
  wrap(async (req, res) => {
    const module = moduleOf(req.params.module, req.user)
    const record = getRecord(module, parseId(req.params.id))
    if (!record) throw new HttpError(404, 'Record not found.')
    res.json({ tokens: tokensFor(module, record.id) })
  }),
)

router.post(
  '/:module/:id/revoke',
  requireRole('za'),
  wrap(async (req, res) => {
    const module = moduleOf(req.params.module)
    const record = getRecord(module, parseId(req.params.id))
    if (!record) throw new HttpError(404, 'Record not found.')
    const reason = String(req.body?.reason || '').trim()
    if (reason.length < 3) throw new HttpError(422, 'Give a reason for revoking this QR code.')
    const token = activeToken(module, record.id)
    if (!token) throw new HttpError(404, 'This record has no active QR code.')
    const updated = revokeToken(token.token, { user: req.user, reason })
    const { recordAudit } = await import('../audit.js')
    recordAudit({
      entityType: module,
      entityId: record.id,
      action: 'qr_revoked',
      field: 'qr',
      newValue: reason,
      userId: req.user.id,
    })
    res.json({ token: updated ? { token: updated.token, status: updated.status } : null })
  }),
)

router.post(
  '/:module/:id/replace',
  requireRole('za'),
  wrap(async (req, res) => {
    const module = moduleOf(req.params.module)
    const record = getRecord(module, parseId(req.params.id))
    if (!record) throw new HttpError(404, 'Record not found.')
    const replaced = replaceToken(module, record.id, {
      user: req.user,
      reason: String(req.body?.reason || '').trim(),
    })
    res.json({ token: { token: replaced.token, status: replaced.status } })
  }),
)

router.post(
  '/scan',
  wrap(async (req, res) => {
    const raw = String(req.body?.code || '').trim()
    if (!raw) throw new HttpError(422, 'Paste a verification link or type the code.')
    const tokenValue = parseToken(raw)
    let tokenRow = tokenValue ? tokenByValue(tokenValue) : null
    if (!tokenRow) {
      const legacy = db.prepare('SELECT module, record_id FROM legacy_qr WHERE legacy_value = ? LIMIT 1').get(raw)
      if (legacy) {
        res.json({ module: legacy.module, recordId: Number(legacy.record_id), legacy: true })
        return
      }
      const match = /^(lc|op|zc)-(\d+)$/i.exec(raw)
      if (match) {
        res.json({ module: match[1].toLowerCase(), recordId: Number(match[2]), legacy: true })
        return
      }
      throw new HttpError(404, 'That code is not one of ours.')
    }
    res.json({
      module: tokenRow.module,
      recordId: Number(tokenRow.record_id),
      status: tokenRow.status,
      token: tokenRow.token,
    })
  }),
)

router.get(
  '/bulk',
  wrap(async (req, res) => {
    const module = req.query.module && MODULES.includes(req.query.module) ? req.query.module : null
    if (module === 'monitoring' && !req.user.permissions?.canViewMonitoring) {
      throw new HttpError(403, 'You do not have permission to access monitoring records.')
    }
    const hideMonitoring = !module && !req.user.permissions?.canViewMonitoring
    const rows = db
      .prepare(
        `SELECT t.token, t.module, t.record_id,
                COALESCE(l.doc_no, o.doc_no, z.doc_no, m.business_name) AS doc_no
           FROM qr_tokens t
           LEFT JOIN locational_clearances l ON t.module = 'lc' AND l.id = t.record_id
           LEFT JOIN occupancy_permits o ON t.module = 'op' AND o.id = t.record_id
           LEFT JOIN zoning_certificates z ON t.module = 'zc' AND z.id = t.record_id
           LEFT JOIN monitoring_records m ON t.module = 'monitoring' AND m.id = t.record_id
          WHERE t.status = 'active' ${module ? 'AND t.module = ?' : hideMonitoring ? "AND t.module <> 'monitoring'" : ''}
          ORDER BY t.module, doc_no`,
      )
      .all(...(module ? [module] : []))
    const archive = archiver('zip', { zlib: { level: 9 } })
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Laoag_${module ? module.toUpperCase() + '_' : ''}QR_codes.zip"`,
    )
    archive.on('error', (error) => res.destroy(error))
    archive.pipe(res)
    const lines = []
    const baseUrl = baseUrlFor(req)
    for (const row of rows) {
      lines.push(`${row.module.toUpperCase()}\t${row.doc_no || row.record_id}\t/v/${row.token}`)
      const buffer = await qrBuffer(row.token, { baseUrl })
      archive.append(buffer, {
        name: `${row.module.toUpperCase()}-${String(row.doc_no || row.record_id).replace(/[^A-Za-z0-9._-]+/g, '-')}.png`,
      })
    }
    archive.append(lines.join('\n'), { name: 'codes.txt' })
    await archive.finalize()
  }),
)

export default router
