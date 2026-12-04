import express from 'express'
import { db } from '../db.js'
import { requireAuth, requireRecordAccess, requireRole } from '../auth.js'
import { recordAudit } from '../audit.js'
import { listIssues } from '../review.js'
import { RESOLVED_CHECKS_KEY, checkKey, loadResolvedCheckKeys, openChecks } from '../checks.js'
import { holidaysForEngine } from '../serviceCalendar.js'
import { workingDaysBetween } from '../../shared/serviceClock.js'
import { HttpError, localDateIso, nowIso, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess, requireRole('za'))

const STALE_DRAFT_DAYS = 7
const REPRINT_DAYS = 30
const count = (sql, ...params) => Number(db.prepare(sql).get(...params).n || 0)

router.get(
  '/inbox',
  wrap(async (req, res) => {
    const staleBefore = new Date(Date.now() - STALE_DRAFT_DAYS * 86_400_000).toISOString()
    const reprintAfter = new Date(Date.now() - REPRINT_DAYS * 86_400_000).toISOString()

    const awaitingDecision = db
      .prepare(
        `SELECT id, doc_no, owner_name AS owner, doc_date AS date
           FROM locational_clearances
          WHERE deleted_at IS NULL AND status = 'complete'
            AND (decision IS NULL OR TRIM(decision) = '')
          ORDER BY updated_at DESC LIMIT 8`,
      )
      .all()
      .map((row) => ({ ...row, module: 'lc' }))

    const awaitingApproval = db
      .prepare(
        `SELECT 'lc' AS module, id, doc_no, owner_name AS owner, doc_date AS date
           FROM locational_clearances
          WHERE deleted_at IS NULL AND status = 'complete' AND clearance_approved_at IS NULL
         UNION ALL
         SELECT 'op', id, doc_no, owner_name, date_issued
           FROM occupancy_permits
          WHERE deleted_at IS NULL AND status = 'complete' AND approved_at IS NULL
         UNION ALL
         SELECT 'zc', id, doc_no, registered_owner, date_issued
           FROM zoning_certificates
          WHERE deleted_at IS NULL AND status = 'complete' AND approved_at IS NULL
         ORDER BY date DESC, id DESC LIMIT 8`,
      )
      .all()

    const staleDrafts = db
      .prepare(
        `SELECT 'lc' AS module, id, doc_no, owner_name AS owner, updated_at
           FROM locational_clearances
          WHERE deleted_at IS NULL AND status = 'draft' AND updated_at < ?
         UNION ALL
         SELECT 'op', id, doc_no, owner_name, updated_at
           FROM occupancy_permits
          WHERE deleted_at IS NULL AND status = 'draft' AND updated_at < ?
         UNION ALL
         SELECT 'zc', id, doc_no, registered_owner, updated_at
           FROM zoning_certificates
          WHERE deleted_at IS NULL AND status = 'draft' AND updated_at < ?
         ORDER BY updated_at ASC LIMIT 8`,
      )
      .all(staleBefore, staleBefore, staleBefore)

    // Applications past their ARTA due date. Drafts are included on purpose:
    // an application received ten working days ago that is still unfinished is
    // exactly what the service clock exists to surface.
    const today = localDateIso()
    const holidays = holidaysForEngine()
    const overdueServices = db
      .prepare(
        `SELECT 'lc' AS module, id, doc_no, owner_name AS owner, date_received, due_date, service_type, status
           FROM locational_clearances
          WHERE deleted_at IS NULL AND released_date IS NULL AND due_date IS NOT NULL AND due_date < ?
         UNION ALL
         SELECT 'op', id, doc_no, owner_name, date_received, due_date, service_type, status
           FROM occupancy_permits
          WHERE deleted_at IS NULL AND released_date IS NULL AND due_date IS NOT NULL AND due_date < ?
         UNION ALL
         SELECT 'zc', id, doc_no, registered_owner, date_received, due_date, service_type, status
           FROM zoning_certificates
          WHERE deleted_at IS NULL AND released_date IS NULL AND due_date IS NOT NULL AND due_date < ?
         ORDER BY due_date ASC, id ASC LIMIT 20`,
      )
      .all(today, today, today)
      .map((row) => ({
        ...row,
        daysLate: Math.max(0, workingDaysBetween(row.due_date, today, holidays) || 0),
      }))
    const overdueServiceCount =
      count(
        'SELECT COUNT(*) AS n FROM locational_clearances WHERE deleted_at IS NULL AND released_date IS NULL AND due_date IS NOT NULL AND due_date < ?',
        today,
      ) +
      count(
        'SELECT COUNT(*) AS n FROM occupancy_permits WHERE deleted_at IS NULL AND released_date IS NULL AND due_date IS NOT NULL AND due_date < ?',
        today,
      ) +
      count(
        'SELECT COUNT(*) AS n FROM zoning_certificates WHERE deleted_at IS NULL AND released_date IS NULL AND due_date IS NOT NULL AND due_date < ?',
        today,
      )

    const reprints = db
      .prepare(
        `SELECT p.id, p.module, p.record_id, p.printed_at, p.reason, u.name AS printed_by
           FROM print_logs p LEFT JOIN users u ON u.id = p.printed_by
          WHERE p.is_reprint = 1 AND p.printed_at >= ?
          ORDER BY p.printed_at DESC LIMIT 8`,
      )
      .all(reprintAfter)
    const docNumber = db.prepare('SELECT doc_no FROM locational_clearances WHERE id = ?')
    const opNumber = db.prepare('SELECT doc_no FROM occupancy_permits WHERE id = ?')
    const zcNumber = db.prepare('SELECT doc_no FROM zoning_certificates WHERE id = ?')
    for (const row of reprints) {
      const lookup = row.module === 'lc' ? docNumber : row.module === 'op' ? opNumber : zcNumber
      row.doc_no = lookup.get(row.record_id)?.doc_no || ''
    }

    const review = listIssues({ status: 'open', limit: 8 })
    const unresolvedChecks = openChecks(200)

    const awaitingApprovalCount =
      count(
        "SELECT COUNT(*) AS n FROM locational_clearances WHERE deleted_at IS NULL AND status = 'complete' AND clearance_approved_at IS NULL",
      ) +
      count(
        "SELECT COUNT(*) AS n FROM occupancy_permits WHERE deleted_at IS NULL AND status = 'complete' AND approved_at IS NULL",
      ) +
      count(
        "SELECT COUNT(*) AS n FROM zoning_certificates WHERE deleted_at IS NULL AND status = 'complete' AND approved_at IS NULL",
      )

    const counts = {
      overdueServices: overdueServiceCount,
      awaitingDecision: count(
        "SELECT COUNT(*) AS n FROM locational_clearances WHERE deleted_at IS NULL AND status = 'complete' AND (decision IS NULL OR TRIM(decision) = '')",
      ),
      awaitingApproval: awaitingApprovalCount,
      reviewOpen: Number(review.counts.open || 0),
      reprints: count(
        'SELECT COUNT(*) AS n FROM print_logs WHERE is_reprint = 1 AND printed_at >= ?',
        reprintAfter,
      ),
      staleDrafts:
        count(
          "SELECT COUNT(*) AS n FROM locational_clearances WHERE deleted_at IS NULL AND status = 'draft' AND updated_at < ?",
          staleBefore,
        ) +
        count(
          "SELECT COUNT(*) AS n FROM occupancy_permits WHERE deleted_at IS NULL AND status = 'draft' AND updated_at < ?",
          staleBefore,
        ) +
        count(
          "SELECT COUNT(*) AS n FROM zoning_certificates WHERE deleted_at IS NULL AND status = 'draft' AND updated_at < ?",
          staleBefore,
        ),
      consistency: unresolvedChecks.length,
    }

    res.json({
      counts,
      totalActionable:
        counts.overdueServices +
        counts.awaitingDecision +
        counts.awaitingApproval +
        counts.reviewOpen +
        counts.consistency,
      awaitingDecision,
      awaitingApproval,
      review: review.items,
      reprints,
      staleDrafts,
      overdueServices,
      checks: unresolvedChecks.slice(0, 20),
    })
  }),
)

router.post(
  '/checks/resolve',
  wrap(async (req, res) => {
    const key = String(req.body?.key || '').trim() || (
      req.body?.kind && req.body?.module && req.body?.recordId
        ? checkKey(req.body)
        : ''
    )
    if (!key) throw new HttpError(422, 'Specify which concern to mark as resolved.')
    const keys = loadResolvedCheckKeys()
    keys.add(key)
    const now = nowIso()
    db.prepare(
      'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    ).run(RESOLVED_CHECKS_KEY, JSON.stringify([...keys].slice(-1000)), now)
    recordAudit({
      entityType: 'system',
      entityId: Number(req.body?.recordId || 0),
      action: 'za_check_resolve',
      field: String(req.body?.kind || 'check'),
      newValue: key.slice(0, 250),
      userId: req.user.id,
    })
    res.json({ ok: true })
  }),
)

export default router
