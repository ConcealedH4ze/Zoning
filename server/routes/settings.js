import express from 'express'
import { db, getSetting, setSetting, tx, barangayLabel } from '../db.js'
import { config } from '../config.js'
import { requireAuth, requirePermission, requireRole } from '../auth.js'
import { createBarangay, listBarangays, updateBarangay } from '../barangays.js'
import {
  createHoliday,
  deleteHoliday,
  getServiceTargets,
  listHolidays,
  recalculateDueDates,
  saveServiceTargets,
} from '../serviceCalendar.js'
import { recordAudit } from '../audit.js'
import { HttpError, nowIso, parseId, wrap } from '../util.js'

const router = express.Router()

router.get(
  '/lookups',
  requireAuth,
  wrap(async (req, res) => {
    const barangays = req.user.permissions?.canViewRecords ? listBarangays() : []
    const classifications = db
      .prepare('SELECT id, name, active, citation FROM classifications ORDER BY sort_order, name')
      .all()
      .map((row) => ({ ...row, active: Boolean(row.active) }))
    const roles = db.prepare('SELECT slug, label FROM roles ORDER BY sort_order').all()
    res.json({ barangays, classifications, roles })
  }),
)

router.get(
  '/barangays',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    res.json({ barangays: listBarangays() })
  }),
)

router.post(
  '/barangays',
  requireAuth,
  requirePermission('canWriteBarangays'),
  wrap(async (req, res) => {
    const result = createBarangay({ ...req.body, userId: req.user.id })
    res.status(result.created ? 201 : 200).json(result)
  }),
)

router.put(
  '/barangays/:id',
  requireAuth,
  requirePermission('canWriteBarangays'),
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

router.get(
  '/verification',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const stored = getSetting('verify_public')
    res.json({
      public: stored === null ? config.verifyPublic : stored !== '0',
      configured: stored !== null,
    })
  }),
)

router.patch(
  '/verification',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    if (typeof req.body?.public !== 'boolean') {
      throw new HttpError(422, 'Choose whether QR verification is public or office-only.')
    }
    setSetting('verify_public', req.body.public ? '1' : '0')
    recordAudit({
      entityType: 'system',
      entityId: 0,
      action: 'verification_setting',
      field: 'verify_public',
      newValue: req.body.public ? 'Public' : 'Office network only',
      userId: req.user.id,
    })
    res.json({ public: req.body.public })
  }),
)

router.get(
  '/classifications/usage',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const rows = db
      .prepare(
        `SELECT c.id, c.name, c.active,
                (SELECT COUNT(*) FROM locational_clearances l
                  WHERE l.classification_id = c.id AND l.deleted_at IS NULL) AS lc_count,
                (SELECT COUNT(*) FROM zoning_certificates z
                  WHERE z.existing_classification_id = c.id AND z.deleted_at IS NULL) AS zc_count,
                (SELECT COUNT(*) FROM zc_area_classifications a
                  JOIN zoning_certificates z2 ON z2.id = a.zc_id AND z2.deleted_at IS NULL
                 WHERE a.classification_id = c.id) AS area_count
           FROM classifications c ORDER BY c.sort_order, c.name`,
      )
      .all()
    res.json({
      usage: rows.map((row) => ({
        id: row.id,
        name: row.name,
        active: Boolean(row.active),
        lc: Number(row.lc_count),
        zc: Number(row.zc_count),
        areas: Number(row.area_count),
        total: Number(row.lc_count) + Number(row.zc_count) + Number(row.area_count),
      })),
    })
  }),
)

router.get(
  '/barangays/:id/merge-preview',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const source = db.prepare('SELECT id, number, name FROM barangays WHERE id = ?').get(parseId(req.params.id))
    if (!source) throw new HttpError(404, 'Barangay not found.')
    const intoId = Number(req.query.into)
    const target = db.prepare('SELECT id, number, name FROM barangays WHERE id = ?').get(intoId)
    if (!target) throw new HttpError(404, 'Choose the barangay to merge into.')
    if (target.id === source.id) throw new HttpError(422, 'Choose a different barangay.')
    const lc = db
      .prepare('SELECT COUNT(*) AS n FROM locational_clearances WHERE barangay_id = ? AND deleted_at IS NULL')
      .get(source.id).n
    const zc = db
      .prepare('SELECT COUNT(*) AS n FROM zoning_certificates WHERE barangay_id = ? AND deleted_at IS NULL')
      .get(source.id).n
    res.json({ source, target, counts: { lc: Number(lc), zc: Number(zc), total: Number(lc) + Number(zc) } })
  }),
)

router.post(
  '/barangays/:id/merge',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const source = db.prepare('SELECT id, number, name FROM barangays WHERE id = ?').get(parseId(req.params.id))
    if (!source) throw new HttpError(404, 'Barangay not found.')
    const target = db.prepare('SELECT id, number, name FROM barangays WHERE id = ?').get(Number(req.body?.intoId))
    if (!target) throw new HttpError(404, 'Choose the barangay to merge into.')
    if (target.id === source.id) throw new HttpError(422, 'Choose a different barangay.')
    if (req.body?.confirm !== true) throw new HttpError(422, 'Preview the merge and confirm it first.')
    const counts = { lc: 0, zc: 0 }
    tx(() => {
      const lc = db
        .prepare('UPDATE locational_clearances SET barangay_id = ?, updated_at = ? WHERE barangay_id = ?')
        .run(target.id, nowIso(), source.id)
      const zc = db
        .prepare('UPDATE zoning_certificates SET barangay_id = ?, updated_at = ? WHERE barangay_id = ?')
        .run(target.id, nowIso(), source.id)
      counts.lc = Number(lc.changes)
      counts.zc = Number(zc.changes)
      // Citation overrides follow the records; an override already on the
      // target barangay wins, since the two cannot both apply after the merge.
      db.prepare(
        'UPDATE OR IGNORE classification_barangay_citations SET barangay_id = ? WHERE barangay_id = ?',
      ).run(target.id, source.id)
      db.prepare('DELETE FROM classification_barangay_citations WHERE barangay_id = ?').run(source.id)
      db.prepare('DELETE FROM barangays WHERE id = ?').run(source.id)
      recordAudit({
        entityType: 'system',
        entityId: target.id,
        action: 'merge',
        field: 'barangay',
        oldValue: barangayLabel({ brgy_no: source.number, brgy_name: source.name }),
        newValue: `${barangayLabel({ brgy_no: target.number, brgy_name: target.name })} (${counts.lc} LC, ${counts.zc} ZC moved)`,
        userId: req.user.id,
      })
    })
    res.json({ ok: true, counts })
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

function classificationCitation(body) {
  const citation = String(body?.citation ?? '').trim().slice(0, 2000)
  return citation || null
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
    const citation = classificationCitation(req.body)
    const info = db
      .prepare(
        'INSERT INTO classifications (name, sort_order, active, citation, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?)',
      )
      .run(name, Number(next.n), citation, now, now)
    res
      .status(201)
      .json({ classification: { id: Number(info.lastInsertRowid), name, active: true, citation } })
  }),
)

router.patch(
  '/classifications/:id',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const id = parseId(req.params.id)
    const existing = db.prepare('SELECT id, name, active, citation FROM classifications WHERE id = ?').get(id)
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
    if (req.body?.citation !== undefined) {
      updates.push('citation = ?')
      values.push(classificationCitation(req.body))
    }
    if (!updates.length) {
      res.json({ classification: { ...existing, active: Boolean(existing.active) } })
      return
    }
    updates.push('updated_at = ?')
    values.push(nowIso(), id)
    db.prepare(`UPDATE classifications SET ${updates.join(', ')} WHERE id = ?`).run(...values)
    const row = db.prepare('SELECT id, name, active, citation FROM classifications WHERE id = ?').get(id)
    res.json({ classification: { ...row, active: Boolean(row.active) } })
  }),
)

function classificationBarangayCitations(classificationId) {
  return db
    .prepare(
      `SELECT cbc.barangay_id, b.number AS barangay_number, b.name AS barangay_name,
              cbc.citation, cbc.updated_at
         FROM classification_barangay_citations cbc
         JOIN barangays b ON b.id = cbc.barangay_id
        WHERE cbc.classification_id = ?
        ORDER BY b.number, b.name COLLATE NOCASE`,
    )
    .all(classificationId)
    .map((row) => ({ ...row, barangay_id: Number(row.barangay_id) }))
}

/* ------------------------------------------- Evaluation citation by barangay -- */

router.get(
  '/classifications/:id/citations',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const id = parseId(req.params.id)
    const classification = db.prepare('SELECT id, name FROM classifications WHERE id = ?').get(id)
    if (!classification) throw new HttpError(404, 'Classification not found.')
    res.json({ classification, citations: classificationBarangayCitations(id) })
  }),
)

router.put(
  '/classifications/:id/citations/:barangayId',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const id = parseId(req.params.id)
    const barangayId = parseId(req.params.barangayId)
    const classification = db.prepare('SELECT id, name FROM classifications WHERE id = ?').get(id)
    if (!classification) throw new HttpError(404, 'Classification not found.')
    const barangay = db.prepare('SELECT id, number, name FROM barangays WHERE id = ?').get(barangayId)
    if (!barangay) throw new HttpError(404, 'Barangay not found.')
    const citation = String(req.body?.citation ?? '').trim().slice(0, 2000)
    const existing = db
      .prepare(
        'SELECT citation FROM classification_barangay_citations WHERE classification_id = ? AND barangay_id = ?',
      )
      .get(id, barangayId)
    const label = barangayLabel(barangay)
    tx(() => {
      if (!citation) {
        db.prepare(
          'DELETE FROM classification_barangay_citations WHERE classification_id = ? AND barangay_id = ?',
        ).run(id, barangayId)
      } else {
        const now = nowIso()
        db.prepare(
          `INSERT INTO classification_barangay_citations
             (classification_id, barangay_id, citation, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(classification_id, barangay_id)
           DO UPDATE SET citation = excluded.citation, updated_at = excluded.updated_at`,
        ).run(id, barangayId, citation, now, now)
      }
      recordAudit({
        entityType: 'system',
        entityId: id,
        action: citation ? 'classification_barangay_citation' : 'classification_barangay_citation_remove',
        field: 'citation',
        oldValue: existing?.citation ?? null,
        newValue: citation ? `${label}: ${citation}` : `${label}: removed`,
        userId: req.user.id,
      })
    })
    res.json({
      classification,
      citations: classificationBarangayCitations(id),
    })
  }),
)

/* ------------------------------------------------- ARTA service calendar -- */

router.get(
  '/service/calendar',
  requireAuth,
  wrap(async (req, res) => {
    res.json({ targets: getServiceTargets(), holidays: listHolidays() })
  }),
)

router.put(
  '/service/targets',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    res.json({ targets: saveServiceTargets(req.body || {}, req.user) })
  }),
)

router.post(
  '/service/holidays',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    res.status(201).json(createHoliday(req.body || {}, req.user))
  }),
)

router.delete(
  '/service/holidays/:id',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    res.json(deleteHoliday(req.params.id, req.user))
  }),
)

router.post(
  '/service/recalculate',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    res.json(recalculateDueDates(req.user))
  }),
)

export default router
