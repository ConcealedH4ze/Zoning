import express from 'express'
import { db } from '../db.js'
import { requireAuth, requireRecordAccess } from '../auth.js'
import { localDateIso, wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess)

router.get(
  '/',
  wrap(async (req, res) => {
    const countOf = (table, status) =>
      Number(
        db
          .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL AND status = ?`)
          .get(status).n,
      )
    const month = localDateIso().slice(0, 7)
    const collection = db
      .prepare(
        "SELECT COALESCE(SUM(amount_paid), 0) AS total FROM locational_clearances WHERE deleted_at IS NULL AND status = 'complete' AND doc_date LIKE ?",
      )
      .get(`${month}-%`)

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
      monthCollection: Number(collection.total || 0),
      ...(isZa
        ? {
            decisions: {
              granted: Number(decisions.granted || 0),
              denied: Number(decisions.denied || 0),
              awaitingDecision: Number(decisions.awaiting || 0),
            },
          }
        : {}),
      recent,
      pendingUsers: 0,
    })
  }),
)

export default router
