import express from 'express'
import { db } from '../db.js'
import { requireAuth, requireRecordData } from '../auth.js'
import { registrySummary } from '../registry.js'
import { localDateIso, wrap } from '../util.js'
import { openChecks } from '../checks.js'

const router = express.Router()
router.use(requireAuth, requireRecordData)

router.get(
  '/',
  wrap(async (req, res) => {
    // Monitoring sees approved records only: no drafts, no collections and no
    // decision figures. Its dashboard is built from the registry summary.
    if (!req.user.permissions?.canViewRegistries) {
      res.json({
        registryOnly: true,
        month: localDateIso().slice(0, 7),
        counts: registrySummary().totals,
        registry: registrySummary(),
      })
      return
    }
    const countOf = (table, status) =>
      Number(
        db
          .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL AND status = ?`)
          .get(status).n,
      )
    const month = localDateIso().slice(0, 7)
    const collectionFor = (table, dateColumn) =>
      Number(
        db
          .prepare(
            `SELECT COALESCE(SUM(amount_paid), 0) AS total
               FROM ${table}
              WHERE deleted_at IS NULL AND status = 'complete' AND ${dateColumn} LIKE ?`,
          )
          .get(`${month}-%`).total || 0,
      )
    const monthCollections = {
      lc: collectionFor('locational_clearances', 'doc_date'),
      op: collectionFor('occupancy_permits', 'date_issued'),
      zc: collectionFor('zoning_certificates', 'date_issued'),
    }
    const totalMonthCollection =
      Math.round((monthCollections.lc + monthCollections.op + monthCollections.zc) * 100) / 100

    const isZa = req.user.role === 'za'
    // Granted/Denied and the awaiting-decision count are ZA-only. A complete LC
    // without a decision is waiting for ZA to record it.
    const decisions = isZa
      ? db
          .prepare(
            `SELECT COALESCE(SUM(CASE WHEN decision = 'Granted' THEN 1 ELSE 0 END), 0) AS granted,
                    COALESCE(SUM(CASE WHEN decision = 'Denied' THEN 1 ELSE 0 END), 0) AS denied,
                    COALESCE(SUM(CASE WHEN decision IS NULL OR TRIM(decision) = '' THEN 1 ELSE 0 END), 0) AS awaiting
               FROM locational_clearances WHERE deleted_at IS NULL AND status = 'complete'`,
          )
          .get()
      : null

    const recent = [
      ...db
        .prepare(
          `SELECT id, doc_no, owner_name AS owner, doc_date AS date,
                  ${isZa ? 'decision' : "'Issued'"} AS status, created_at
             FROM locational_clearances WHERE deleted_at IS NULL AND status = 'complete'
             ORDER BY created_at DESC LIMIT 6`,
        )
        .all()
        .map((row) => ({ ...row, module: 'lc', moduleLabel: 'Locational Clearance' })),
      ...db
        .prepare(
          `SELECT id, doc_no, owner_name AS owner, date_issued AS date, 'Issued' AS status, created_at
             FROM occupancy_permits WHERE deleted_at IS NULL AND status = 'complete'
             ORDER BY created_at DESC LIMIT 6`,
        )
        .all()
        .map((row) => ({ ...row, module: 'op', moduleLabel: 'Occupancy Permit' })),
      ...db
        .prepare(
          `SELECT id, doc_no, registered_owner AS owner, date_issued AS date, 'Issued' AS status, created_at
             FROM zoning_certificates WHERE deleted_at IS NULL AND status = 'complete'
             ORDER BY created_at DESC LIMIT 6`,
        )
        .all()
        .map((row) => ({ ...row, module: 'zc', moduleLabel: 'Zoning Certificate' })),
    ]
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, 8)

    // "Continue where you left off" and the plain to-do list are personal, so
    // they are computed from the signed-in user's own edits.
    const userId = req.user.id
    const mineFor = (table) => ({
      drafts: Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM ${table}
              WHERE deleted_at IS NULL AND status = 'draft' AND updated_by = ?`,
          )
          .get(userId).n,
      ),
      finished: Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM ${table}
              WHERE deleted_at IS NULL AND status = 'complete'
                AND created_by = ? AND completed_by IS NOT NULL AND completed_by <> ?`,
          )
          .get(userId, userId).n,
      ),
    })

    const recentMine = [
      ...db
        .prepare(
          `SELECT id, doc_no, owner_name AS owner, doc_date AS date, status, updated_at
             FROM locational_clearances WHERE deleted_at IS NULL AND updated_by = ?
             ORDER BY updated_at DESC LIMIT 3`,
        )
        .all(userId)
        .map((row) => ({ ...row, module: 'lc' })),
      ...db
        .prepare(
          `SELECT id, doc_no, owner_name AS owner, date_issued AS date, status, updated_at
             FROM occupancy_permits WHERE deleted_at IS NULL AND updated_by = ?
             ORDER BY updated_at DESC LIMIT 3`,
        )
        .all(userId)
        .map((row) => ({ ...row, module: 'op' })),
      ...db
        .prepare(
          `SELECT id, doc_no, registered_owner AS owner, date_issued AS date, status, updated_at
             FROM zoning_certificates WHERE deleted_at IS NULL AND updated_by = ?
             ORDER BY updated_at DESC LIMIT 3`,
        )
        .all(userId)
        .map((row) => ({ ...row, module: 'zc' })),
    ]
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
      .slice(0, 3)

    const lcMine = mineFor('locational_clearances')
    const opMine = mineFor('occupancy_permits')
    const zcMine = mineFor('zoning_certificates')

    const canViewMonitoring = req.user.role === 'monitoring' || req.user.role === 'za'
    const today = localDateIso()
    const monRow = canViewMonitoring
      ? db
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN follow_up_status = 'for_follow_up' AND follow_up_date = ? THEN 1 ELSE 0 END), 0) AS due_today,
               COALESCE(SUM(CASE WHEN follow_up_status = 'for_follow_up' AND follow_up_date IS NOT NULL AND follow_up_date < ? THEN 1 ELSE 0 END), 0) AS overdue,
               COALESCE(SUM(CASE WHEN follow_up_status = 'for_follow_up' THEN 1 ELSE 0 END), 0) AS open_follow_ups,
               COALESCE(SUM(CASE WHEN decision = 'Non-compliant' AND (follow_up_status IS NULL OR follow_up_status IN ('for_follow_up', 'not_needed')) THEN 1 ELSE 0 END), 0) AS non_compliant_open,
               COALESCE(SUM(CASE WHEN inspector_id = ? AND follow_up_status = 'for_follow_up' THEN 1 ELSE 0 END), 0) AS my_open
             FROM monitoring_records
             WHERE deleted_at IS NULL`,
          )
          .get(today, today, userId)
      : null

    res.json({
      counts: {
        lc: countOf('locational_clearances', 'complete'),
        op: countOf('occupancy_permits', 'complete'),
        zc: countOf('zoning_certificates', 'complete'),
      },
      drafts: {
        lc: countOf('locational_clearances', 'draft'),
        op: countOf('occupancy_permits', 'draft'),
        zc: countOf('zoning_certificates', 'draft'),
      },
      month,
      monthCollection: totalMonthCollection,
      monthCollections,
      ...(canViewMonitoring
        ? {
            monitoring: {
              dueToday: Number(monRow.due_today || 0),
              overdue: Number(monRow.overdue || 0),
              openFollowUps: Number(monRow.open_follow_ups || 0),
              nonCompliantOpen: Number(monRow.non_compliant_open || 0),
              myOpen: Number(monRow.my_open || 0),
            },
          }
        : {}),
      ...(isZa
        ? {
            decisions: {
              granted: Number(decisions.granted || 0),
              denied: Number(decisions.denied || 0),
              awaitingDecision: Number(decisions.awaiting || 0),
              // The ZA inbox counts the same open concerns, so the dashboard
              // must not claim the to-do list is empty while they exist.
              consistency: openChecks(200).length,
            },
          }
        : {}),
      recent,
      recentMine,
      todo: {
        myDrafts: { lc: lcMine.drafts, op: opMine.drafts, zc: zcMine.drafts },
        finishedByOthers: { lc: lcMine.finished, op: opMine.finished, zc: zcMine.finished },
      },
      pendingUsers: 0,
    })
  }),
)

export default router
