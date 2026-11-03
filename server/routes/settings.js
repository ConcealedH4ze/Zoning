import express from 'express'
import { db } from '../db.js'
import { requireAuth, requireRecordAccess, requireRole } from '../auth.js'
import { createBarangay, listBarangays, updateBarangay } from '../barangays.js'
import { HttpError, nowIso, parseId, wrap } from '../util.js'

const router = express.Router()

router.get(
  '/lookups',
  requireAuth,
  wrap(async (req, res) => {
    const barangays = req.user.permissions?.canViewRecords ? listBarangays() : []
    const classifications = db
      .prepare('SELECT id, name, active FROM classifications ORDER BY sort_order, name')
      .all()
      .map((row) => ({ ...row, active: Boolean(row.active) }))
    const roles = db.prepare('SELECT slug, label FROM roles ORDER BY sort_order').all()
    res.json({ barangays, classifications, roles })
  }),
)

router.post(
  '/barangays',
  requireAuth,
  requireRecordAccess,
  wrap(async (req, res) => {
    const result = createBarangay({ ...req.body, userId: req.user.id })
    res.status(result.created ? 201 : 200).json(result)
  }),
)

router.put(
  '/barangays/:id',
  requireAuth,
  requireRecordAccess,
  wrap(async (req, res) => {
    const result = updateBarangay({
      id: parseId(req.params.id),
      number: req.body?.number,
      name: req.body?.name,
      userId: req.user.id,
    })
    res.json(result)
  }),
)

function classificationName(body) {
  const name = String(body?.name ?? '').trim().replace(/\s+/g, ' ')
  if (name.length < 2 || name.length > 60) {
    throw new HttpError(422, 'Please check the highlighted fields.', {
      code: 'validation',
      fieldErrors: { name: 'Use 2–60 characters.' },
    })
  }
  return name
}

router.post(
  '/classifications',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const name = classificationName(req.body)
    const duplicate = db.prepare('SELECT id FROM classifications WHERE name = ? COLLATE NOCASE').get(name)
    if (duplicate) throw new HttpError(409, 'That classification already exists.', { code: 'duplicate_classification' })
    const next = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM classifications').get()
    const now = nowIso()
    const info = db
      .prepare('INSERT INTO classifications (name, sort_order, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)')
      .run(name, Number(next.n), now, now)
    res.status(201).json({ classification: { id: Number(info.lastInsertRowid), name, active: true } })
  }),
)

router.patch(
  '/classifications/:id',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const id = parseId(req.params.id)
    const existing = db.prepare('SELECT id, name, active FROM classifications WHERE id = ?').get(id)
    if (!existing) throw new HttpError(404, 'Classification not found.')
    const updates = []
    const values = []
    if (req.body?.name !== undefined) {
      const name = classificationName(req.body)
      const duplicate = db
        .prepare('SELECT id FROM classifications WHERE name = ? COLLATE NOCASE AND id <> ?')
        .get(name, id)
      if (duplicate) throw new HttpError(409, 'That classification already exists.', { code: 'duplicate_classification' })
      updates.push('name = ?')
      values.push(name)
    }
    if (req.body?.active !== undefined) {
      updates.push('active = ?')
      values.push(req.body.active ? 1 : 0)
    }
    if (!updates.length) {
      res.json({ classification: { ...existing, active: Boolean(existing.active) } })
      return
    }
    updates.push('updated_at = ?')
    values.push(nowIso(), id)
    db.prepare(`UPDATE classifications SET ${updates.join(', ')} WHERE id = ?`).run(...values)
    const row = db.prepare('SELECT id, name, active FROM classifications WHERE id = ?').get(id)
    res.json({ classification: { ...row, active: Boolean(row.active) } })
  }),
)

export default router
