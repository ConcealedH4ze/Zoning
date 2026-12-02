import express from 'express'
import { config, isPrivateAddress } from '../config.js'
import { db, getSetting } from '../db.js'
import { MODULES, getRecord } from '../modules.js'
import { parseToken, tokenByValue, tokenState } from '../qr.js'
import { formatValue, layoutFor, recordValues } from '../printing.js'
import { HttpError, parseId, wrap } from '../util.js'

const router = express.Router()

function verificationIsPublic() {
  const stored = getSetting('verify_public')
  return stored === null ? config.verifyPublic : stored !== '0'
}

function recordScan(tokenRow, state) {
  try {
    db.prepare('INSERT INTO qr_scans (token, module, record_id, state, scanned_at) VALUES (?, ?, ?, ?, ?)').run(
      tokenRow.token,
      tokenRow.module,
      tokenRow.record_id,
      state,
      new Date().toISOString(),
    )
  } catch {
    /* a scan counter must never break verification */
  }
}

function requireLan(req) {
  if (verificationIsPublic()) return
  requireOfficeNetwork(req)
}

/**
 * The older id-based page is never public, whatever the setting says: it takes
 * a sequential record id, so opening it to the internet would let anyone walk
 * the whole registry. Only the opaque token page may be shared.
 */
function requireLanOnly(req) {
  requireOfficeNetwork(req)
}

function requireOfficeNetwork(req) {
  const address = req.ip || req.socket?.remoteAddress || ''
  if (!isPrivateAddress(address)) {
    throw new HttpError(403, 'Verification is available only inside the LGU Laoag network.', { code: 'lan_only' })
  }
}

/*
 * Every verification writes a qr_scans row, so an unlimited public page is an
 * easy way to grow the database and to fake scan counts. Cap each address per
 * minute; a real scan is a handful of requests.
 */
const RATE_WINDOW_MS = 60_000
const RATE_MAX_REQUESTS = 60
const rateHits = new Map()

function overRateLimit(req) {
  const address = String(req.ip || req.socket?.remoteAddress || 'unknown')
  const now = Date.now()
  const entry = rateHits.get(address)
  if (!entry || now - entry.start >= RATE_WINDOW_MS) {
    rateHits.set(address, { start: now, count: 1 })
    // Keep the map from growing with addresses that stopped scanning.
    if (rateHits.size > 5000) {
      for (const [key, value] of rateHits) {
        if (now - value.start >= RATE_WINDOW_MS) rateHits.delete(key)
      }
    }
    return false
  }
  entry.count += 1
  return entry.count > RATE_MAX_REQUESTS
}

function limitVerification(req, res, next) {
  if (overRateLimit(req)) {
    res.setHeader('Retry-After', '60')
    return next(
      new HttpError(429, 'Too many verification requests from this computer. Wait a minute and try again.', {
        code: 'rate_limited',
      }),
    )
  }
  next()
}

/*
 * The form the code is attached to, as captured on the office's printed
 * certificate. The office-wide layout decides which entries appear, so the
 * page follows the same template as the paper. ZA-only values (remarks, the
 * ZA comment) are left out by asking recordValues for a non-ZA view.
 */
function formFor(moduleKey, record) {
  // Monitoring has no printed certificate, so its verification card is built
  // from the record itself. Remarks stay off the public page, like the other
  // modules' internal remarks.
  if (moduleKey === 'monitoring') {
    const fields = [
      { key: 'business_name', label: 'Business Name', value: record.business_name || '' },
      { key: 'business_owner', label: 'Business Owner', value: record.business_owner || '' },
      { key: 'location', label: 'Location', value: record.location || '' },
      { key: 'lot_no', label: 'Lot No.', value: record.lot_no || '' },
      {
        key: 'inspection_date',
        label: 'Inspection Date',
        value: record.inspection_date ? formatValue({ format: 'date' }, record.inspection_date) : '',
      },
      { key: 'decision', label: 'Decision', value: record.decision || '' },
    ].filter((entry) => entry.value)
    return { title: MODULES.monitoring.label, fields }
  }

  const values = recordValues(moduleKey, record, null)
  // The LC decision is public on this page (it is the verification result),
  // even though it is a ZA field for editing and printing.
  values.decision = record.decision || ''
  const fields = layoutFor(moduleKey)
    .fields.filter((definition) => definition.type !== 'qr')
    .map((definition) => ({
      key: definition.key,
      label: definition.label,
      value: formatValue(definition, values[definition.key]),
    }))
    .filter((entry) => entry.value)
  // The LC form names the barangay; the permit and certificate identify the
  // property by lot and area, so add the location when the layout has no slot.
  if (record.location && !fields.some((entry) => entry.key === 'location')) {
    fields.splice(1, 0, { key: 'location', label: 'Location of Property', value: record.location })
  }
  return { title: MODULES[moduleKey]?.label || moduleKey.toUpperCase(), fields }
}

function resultFor(moduleKey, record) {
  const mod = MODULES[moduleKey]
  const owner =
    moduleKey === 'zc'
      ? record.registered_owner
      : moduleKey === 'monitoring'
        ? record.business_owner
        : record.owner_name
  const date =
    moduleKey === 'lc'
      ? record.doc_date
      : moduleKey === 'monitoring'
        ? record.inspection_date
        : record.date_issued
  return {
    module: moduleKey,
    moduleLabel: mod?.label,
    docNo: record.doc_no,
    owner,
    date,
    status: moduleKey === 'lc' || moduleKey === 'monitoring' ? record.decision : 'Issued',
    form: formFor(moduleKey, record),
    valid: true,
    checkedAt: new Date().toISOString(),
  }
}

/* Opaque token verification: what a printed QR opens. */
router.get(
  '/t/:token',
  limitVerification,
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
    recordScan(tokenRow, state)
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
  limitVerification,
  wrap(async (req, res) => {
    requireLanOnly(req)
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
