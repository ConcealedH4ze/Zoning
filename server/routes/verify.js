import express from 'express'
import { isPrivateAddress } from '../config.js'
import { MODULES, getRecord } from '../modules.js'
import { HttpError, parseId, wrap } from '../util.js'

const router = express.Router()

router.get(
  '/:module/:id',
  wrap(async (req, res) => {
    const address = req.ip || req.socket?.remoteAddress || ''
    if (!isPrivateAddress(address)) {
      throw new HttpError(403, 'Verification is available only inside the LGU Laoag network.', { code: 'lan_only' })
    }
    const mod = MODULES[req.params.module]
    if (!mod) throw new HttpError(404, 'Document not found.')
    const id = parseId(req.params.id)
    const record = getRecord(mod.key, id)
    if (!record) throw new HttpError(404, 'This document is not in the records.', { code: 'not_found' })
    // A draft is not valid. A complete LC without a decision is not valid yet
    // either: verification reflects the ZA decision, not just completion.
    const awaitingDecision = mod.key === 'lc' && !record.decision
    if (record.status === 'draft' || awaitingDecision) {
      res.json({
        module: mod.key,
        moduleLabel: mod.label,
        valid: false,
        status: record.status === 'draft' ? 'draft' : 'awaiting_decision',
        message:
          'This record is still being prepared. It is not an official or valid document yet.',
        checkedAt: new Date().toISOString(),
      })
      return
    }
    const owner = mod.key === 'zc' ? record.registered_owner : record.owner_name
    const date = mod.key === 'lc' ? record.doc_date : record.date_issued
    res.json({
      module: mod.key,
      moduleLabel: mod.label,
      docNo: record.doc_no,
      owner,
      date,
      status: mod.key === 'lc' ? record.decision : 'Issued',
      valid: true,
      checkedAt: new Date().toISOString(),
    })
  }),
)

export default router
