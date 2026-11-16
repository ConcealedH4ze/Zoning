import express from 'express'
import { config, isPrivateAddress } from '../config.js'
import { MODULES, getRecord } from '../modules.js'
import { parseToken, tokenByValue, tokenState } from '../qr.js'
import { HttpError, parseId, wrap } from '../util.js'

const router = express.Router()

function requireLan(req) {
  if (config.verifyPublic) return
  const address = req.ip || req.socket?.remoteAddress || ''
  if (!isPrivateAddress(address)) {
    throw new HttpError(403, 'Verification is available only inside the LGU Laoag network.', { code: 'lan_only' })
  }
}

function resultFor(moduleKey, record) {
  const mod = MODULES[moduleKey]
  const owner = moduleKey === 'zc' ? record.registered_owner : record.owner_name
  const date = moduleKey === 'lc' ? record.doc_date : record.date_issued
  return {
    module: moduleKey,
    moduleLabel: mod?.label,
    docNo: record.doc_no,
    owner,
    date,
    status: moduleKey === 'lc' ? record.decision : 'Issued',
    valid: true,
    checkedAt: new Date().toISOString(),
  }
}

/* Opaque token verification: what a printed QR opens. */
router.get(
  '/t/:token',
  wrap(async (req, res) => {
    requireLan(req)
    const value = parseToken(req.params.token)
    const tokenRow = value ? tokenByValue(value) : null
    if (!tokenRow) {
      res.status(404).json({ valid: false, status: 'not_found', message: 'This code is not in the zoning records.' })
      return
    }
    const record = getRecord(tokenRow.module, tokenRow.record_id)
    const { state } = tokenState(tokenRow, record, tokenRow.module)
    if (state === 'revoked' || state === 'superseded') {
      res.json({
        valid: false,
        status: state,
        module: tokenRow.module,
        moduleLabel: MODULES[tokenRow.module]?.label,
        message:
          state === 'revoked'
            ? 'This QR code has been withdrawn by the Zoning Office and no longer verifies the certificate.'
            : 'A newer QR code replaces this one. Ask the Zoning Office to confirm the certificate.',
        reference: tokenRow.token,
        checkedAt: new Date().toISOString(),
      })
      return
    }
    if (state !== 'valid' || !record) {
      res.json({
        valid: false,
        status: state === 'awaiting_decision' ? 'awaiting_decision' : 'not_issued',
        module: tokenRow.module,
        moduleLabel: MODULES[tokenRow.module]?.label,
        message: 'This record is still being prepared. It is not an official or valid document yet.',
        reference: tokenRow.token,
        checkedAt: new Date().toISOString(),
      })
      return
    }
    res.json({ ...resultFor(tokenRow.module, record), reference: tokenRow.token, token: tokenRow.token })
  }),
)

/* Legacy id-based verification. Already-printed labels keep working. */
router.get(
  '/:module/:id',
  wrap(async (req, res) => {
    requireLan(req)
    const mod = MODULES[req.params.module]
    if (!mod) throw new HttpError(404, 'Document not found.')
    const id = parseId(req.params.id)
    const record = getRecord(mod.key, id)
    if (!record) throw new HttpError(404, 'This document is not in the records.', { code: 'not_found' })
    const awaitingDecision = mod.key === 'lc' && !record.decision
    if (record.status === 'draft' || awaitingDecision) {
      res.json({
        module: mod.key,
        moduleLabel: mod.label,
        valid: false,
        status: record.status === 'draft' ? 'not_issued' : 'awaiting_decision',
        message: 'This record is still being prepared. It is not an official or valid document yet.',
        checkedAt: new Date().toISOString(),
      })
      return
    }
    res.json(resultFor(mod.key, record))
  }),
)

export default router
