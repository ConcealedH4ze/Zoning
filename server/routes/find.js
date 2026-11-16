import express from 'express'
import { db } from '../db.js'
import { requireAuth, requireRecordAccess } from '../auth.js'
import { listRecords } from '../modules.js'
import { nextNumber, searchAliases, HINTS } from '../numbering.js'
import { wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess)

const MODULES = ['lc', 'op', 'zc']
const LABELS = { lc: 'Locational Clearance', op: 'Occupancy Permit', zc: 'Zoning Certificate' }

router.get(
  '/numbering/:module/next',
  wrap(async (req, res) => {
    const module = req.params.module
    if (!MODULES.includes(module)) {
      res.status(404).json({ error: 'Unknown record type.' })
      return
    }
    const year = Number(req.query.year) || new Date().getFullYear()
    res.json({ number: nextNumber(module, year), year, hint: HINTS[module] })
  }),
)

router.get(
  '/search',
  wrap(async (req, res) => {
    const q = String(req.query.q || '').trim()
    if (!q) {
      res.json({ q, groups: [], total: 0 })
      return
    }
    const results = []
    const seen = new Set()
    for (const module of MODULES) {
      const queries = [q, ...searchAliases(module, q)]
      for (const term of queries) {
        let result
        try {
          result = listRecords(module, { q: term, pageSize: 5 }, req.user)
        } catch {
          result = null
        }
        for (const row of result?.rows || []) {
          const key = `${module}:${row.id}`
          if (seen.has(key)) continue
          seen.add(key)
          results.push({
            module,
            moduleLabel: LABELS[module],
            id: row.id,
            doc_no: row.doc_no,
            owner: module === 'zc' ? row.registered_owner : row.owner_name,
            date: module === 'lc' ? row.doc_date : row.date_issued,
            status: row.status,
            location: row.location,
          })
        }
      }
    }
    const groups = MODULES.map((module) => ({
      module,
      moduleLabel: LABELS[module],
      rows: results.filter((row) => row.module === module).slice(0, 10),
    })).filter((group) => group.rows.length)
    res.json({ q, groups, total: results.length })
  }),
)

router.get(
  '/timeline',
  wrap(async (req, res) => {
    const barangayId = Number(req.query.barangay_id) || null
    const lot = String(req.query.lot_no || '').trim()
    if (!barangayId && !lot) {
      res.json({ events: [], records: [] })
      return
    }
    const lcWhere = []
    const args = []
    if (barangayId) {
      lcWhere.push('r.barangay_id = ?')
      args.push(barangayId)
    }
    if (lot) {
      lcWhere.push('r.lot_no = ? COLLATE NOCASE')
      args.push(lot)
    }
    const clauses = lcWhere.length ? lcWhere.join(' AND ') : '1 = 1'
    const lcs = db
      .prepare(
        `SELECT r.id, r.doc_no, r.owner_name, r.doc_date AS date, r.decision AS status, 'lc' AS module
           FROM locational_clearances r WHERE r.deleted_at IS NULL AND ${clauses}`,
      )
      .all(...args)
    const zcs = db
      .prepare(
        `SELECT r.id, r.doc_no, r.registered_owner AS owner_name, r.date_issued AS date, 'zc' AS module,
                (SELECT COUNT(*) FROM payments p WHERE p.module = 'zc' AND p.record_id = r.id) AS payments
           FROM zoning_certificates r WHERE r.deleted_at IS NULL AND ${clauses}`,
      )
      .all(...args)
    const lcIds = lcs.map((row) => row.id)
    const ops = lcIds.length
      ? db
          .prepare(
            `SELECT r.id, r.doc_no, r.owner_name, r.date_issued AS date, 'op' AS module
               FROM occupancy_permits r WHERE r.deleted_at IS NULL
                AND r.lc_id IN (${lcIds.map(() => '?').join(', ')})`,
          )
          .all(...lcIds)
      : []
    const records = [...lcs, ...zcs, ...ops].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
    res.json({ records, events: records })
  }),
)

router.get(
  '/queues',
  wrap(async (req, res) => {
    const isZa = req.user.role === 'za'
    const awaiting = isZa
      ? db
          .prepare(
            `SELECT id, doc_no, owner_name, doc_date FROM locational_clearances
              WHERE deleted_at IS NULL AND status = 'complete' AND (decision IS NULL OR TRIM(decision) = '')
              ORDER BY doc_date LIMIT 50`,
          )
          .all()
      : []
    const pending = db
      .prepare(
        `SELECT r.id, r.doc_no, r.owner_name, r.doc_date FROM locational_clearances r
          WHERE r.deleted_at IS NULL AND r.status = 'complete' AND r.decision = 'Granted'
            AND NOT EXISTS (SELECT 1 FROM occupancy_permits o WHERE o.lc_id = r.id AND o.deleted_at IS NULL)
          ORDER BY r.doc_date LIMIT 50`,
      )
      .all()
    res.json({ awaitingDecision: awaiting, pendingOp: pending })
  }),
)

export default router
