/**
 * Signatory terms.
 *
 * A certificate is signed by the officer in force on the certificate's own
 * date, not by whoever holds the office today. Rows are never overwritten with
 * a new person: the outgoing term gets an end date and the incoming person gets
 * a new row, so reprints of older certificates keep the correct signatory.
 */
import { db } from './db.js'
import { recordAudit } from './audit.js'
import { HttpError, localDateIso, nowIso } from './util.js'
import { checkTimelineHealth, resolveAsOf } from './effective.js'
import {
  ACTING_MODES,
  DOCUMENT_SLOTS,
  OFFICE_KEYS,
  TERM_STATUSES,
  officeByKey,
} from '../shared/certificateOfficers.js'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ACTING_KEYS = ACTING_MODES.map((mode) => mode.key)
const STATUS_KEYS = TERM_STATUSES.map((status) => status.key)

/** The date a certificate is legally signed. */
export function documentDate(module, record) {
  const value = module === 'lc' ? record?.doc_date : record?.date_issued
  return value ? String(value).slice(0, 10) : null
}

export function publicTerm(row) {
  if (!row) return null
  return {
    id: Number(row.id),
    officeKey: row.office_key,
    fullName: row.full_name,
    position: row.position,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to || null,
    actingMode: row.acting_mode || 'none',
    status: row.status,
    signatureAssetHash: row.signature_asset_hash || null,
    signatureUrl: row.signature_asset_hash ? `/api/assets/${row.signature_asset_hash}` : null,
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdByName: row.created_by_name || null,
    updatedByName: row.updated_by_name || null,
  }
}

export function listTerms({ office = null } = {}) {
  const where = office ? 'WHERE t.office_key = ?' : ''
  const params = office ? [office] : []
  return db
    .prepare(
      `SELECT t.*, c.name AS created_by_name, u.name AS updated_by_name
         FROM official_terms t
         LEFT JOIN users c ON c.id = t.created_by
         LEFT JOIN users u ON u.id = t.updated_by
        ${where}
        ORDER BY t.office_key, t.effective_from DESC, t.id DESC`,
    )
    .all(...params)
    .map(publicTerm)
}

function activeTermRows(officeKey) {
  return db
    .prepare(
      `SELECT * FROM official_terms
        WHERE office_key = ? AND status = 'active'
        ORDER BY effective_from, id`,
    )
    .all(officeKey)
}

function hasDraftTermForDate(officeKey, date) {
  const drafts = db
    .prepare("SELECT effective_from, effective_to FROM official_terms WHERE office_key = ? AND status = 'draft'")
    .all(officeKey)
  return drafts.some((row) => {
    const from = row.effective_from ? String(row.effective_from).slice(0, 10) : ''
    const to = row.effective_to ? String(row.effective_to).slice(0, 10) : null
    if (!from || from > date) return false
    if (to && to < date) return false
    return true
  })
}

/**
 * Resolve every signature slot for one certificate.
 *
 * `overrides` maps slot -> term id and is only accepted from the ZA. It exists
 * for the edge cases the date alone cannot answer (a late reprint after a term
 * ended, or a certificate re-signed by a different officer).
 */
export function resolveForDocument(module, record, { user = null, overrides = {} } = {}) {
  const slots = DOCUMENT_SLOTS[module]
  if (!slots) {
    return { date: null, slots: [], warnings: [], blocked: false, blockReason: null }
  }
  const isZa = user?.role === 'za'
  const date = documentDate(module, record) || localDateIso()
  const warnings = []
  const resolved = []

  if (!documentDate(module, record)) {
    warnings.push('This certificate has no document date, so today was used to choose the signatories.')
  }

  for (const slot of slots) {
    // resolveAsOf() works on the database shape (snake_case effective dates);
    // only the API output is converted to the public camelCase shape.
    const rows = activeTermRows(slot.office)
    const result = resolveAsOf(rows, date)
    let chosenRow = result.item
    let overridden = false
    const requested = overrides?.[slot.slot]

    if (requested !== undefined && requested !== null && requested !== '') {
      if (!isZa) {
        throw new HttpError(403, 'Only the Zoning Administrator can choose a different signatory.', {
          code: 'signatory_override_forbidden',
        })
      }
      const chosen = rows.find((entry) => Number(entry.id) === Number(requested))
      if (!chosen) {
        throw new HttpError(422, 'That signatory is not an active term for this office.', {
          code: 'signatory_override_invalid',
        })
      }
      if (chosenRow && Number(chosenRow.id) === Number(chosen.id)) {
        // Choosing the term already in force is not an override.
      } else {
        chosenRow = chosen
        overridden = true
      }
    }

    const term = chosenRow ? publicTerm(chosenRow) : null
    const office = officeByKey(slot.office)
    const hasDraft = !term && hasDraftTermForDate(slot.office, date)
    let warning = null
    if (!term) {
      warning = hasDraft
        ? `No ${office.label} is active for ${date} (a draft term is waiting in Signatories).`
        : `No ${office.label} is on file for ${date}.`
      if (slot.required) warnings.push(warning)
    } else if (result.hasOverlap && !overridden) {
      warning = `Two ${office.label} terms cover ${date}; the latest one was used.`
      warnings.push(warning)
    }
    if (overridden) {
      warnings.push(
        `The Zoning Administrator chose ${term.fullName} (${term.position}) for ${slot.label} instead of the term in force on ${date}.`,
      )
    }
    if (term && term.effectiveTo && term.effectiveTo >= date && term.effectiveTo <= addDays(date, 60) && !overridden) {
      warnings.push(
        `${office.label} ${term.fullName} ends on ${term.effectiveTo}. Add the next term before printing certificates dated after it.`,
      )
    }

    resolved.push({
      slot: slot.slot,
      office: slot.office,
      officeLabel: office.label,
      label: slot.label,
      required: Boolean(slot.required),
      term: term || null,
      hasDraft,
      options: rows.map(publicTerm),
      overridden,
      warning,
      date,
    })
  }

  const blockedSlot = resolved.find((entry) => entry.required && !entry.term)
  const blockReason = blockedSlot
    ? blockedSlot.hasDraft
      ? `No ${blockedSlot.officeLabel} is active for ${date}. A draft term is waiting in Signatories — open Signatories and activate it.`
      : `No ${blockedSlot.officeLabel} is in force on ${date}. Add the term in Signatories, or choose one as the Zoning Administrator.`
    : null

  return {
    date,
    slots: resolved,
    warnings,
    blocked: Boolean(blockReason),
    blockReason,
  }
}

function addDays(date, days) {
  const parsed = new Date(`${date}T00:00:00`)
  if (Number.isNaN(parsed.getTime())) return date
  parsed.setDate(parsed.getDate() + days)
  return parsed.toISOString().slice(0, 10)
}

function optionalDate(value, label) {
  const text = String(value ?? '').trim()
  if (!text) return null
  if (!DATE_RE.test(text)) {
    throw new HttpError(422, `${label} must be YYYY-MM-DD.`, { code: 'validation' })
  }
  return text
}

function requiredDate(value, label) {
  const text = optionalDate(value, label)
  if (!text) throw new HttpError(422, `${label} is required.`, { code: 'validation' })
  return text
}

function termFields(body, existing = null) {
  const officeKey = String(body?.office_key ?? body?.officeKey ?? existing?.office_key ?? '').trim()
  if (!OFFICE_KEYS.includes(officeKey)) {
    throw new HttpError(422, 'Choose the office this term belongs to.', { code: 'validation' })
  }
  const fullName = String(body?.full_name ?? body?.fullName ?? existing?.full_name ?? '').trim()
  if (fullName.length < 2 || fullName.length > 160) {
    throw new HttpError(422, 'Enter the officer’s full name (2–160 characters).', { code: 'validation' })
  }
  const position = String(body?.position ?? existing?.position ?? '').trim()
  if (position.length < 2 || position.length > 160) {
    throw new HttpError(422, 'Enter the position printed under the name (2–160 characters).', { code: 'validation' })
  }
  const effectiveFrom =
    optionalDate(body?.effective_from ?? body?.effectiveFrom ?? existing?.effective_from, 'Start date') ||
    localDateIso()
  const effectiveTo = optionalDate(body?.effective_to ?? body?.effectiveTo ?? existing?.effective_to, 'End date')
  if (effectiveTo && effectiveTo < effectiveFrom) {
    throw new HttpError(422, 'The end date cannot be earlier than the start date.', { code: 'validation' })
  }
  const actingMode = String(body?.acting_mode ?? body?.actingMode ?? existing?.acting_mode ?? 'none').trim()
  if (!ACTING_KEYS.includes(actingMode)) {
    throw new HttpError(422, 'Choose a valid acting mode.', { code: 'validation' })
  }
  const status = String(body?.status ?? existing?.status ?? 'active').trim()
  if (!STATUS_KEYS.includes(status)) {
    throw new HttpError(422, 'Choose a valid term status.', { code: 'validation' })
  }
  const signatureAssetHash = String(
    body?.signature_asset_hash ?? body?.signatureAssetHash ?? existing?.signature_asset_hash ?? '',
  ).trim()
  if (signatureAssetHash && !/^[a-f0-9]{64}$/i.test(signatureAssetHash)) {
    throw new HttpError(422, 'The signature image reference is not valid.', { code: 'validation' })
  }
  const notes = String(body?.notes ?? existing?.notes ?? '').trim().slice(0, 500)
  return {
    officeKey,
    fullName,
    position,
    effectiveFrom,
    effectiveTo,
    actingMode,
    status,
    signatureAssetHash: signatureAssetHash ? signatureAssetHash.toLowerCase() : null,
    notes: notes || null,
  }
}

function audit(user, termId, action, field, oldValue, newValue) {
  recordAudit({
    entityType: 'system',
    entityId: termId,
    action,
    field,
    oldValue,
    newValue,
    userId: user?.id ?? null,
  })
}

export function createTerm(body, user) {
  const fields = termFields(body)
  const now = nowIso()
  const info = db
    .prepare(
      `INSERT INTO official_terms
         (office_key, full_name, position, effective_from, effective_to, acting_mode, status,
          signature_asset_hash, notes, created_by, created_at, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      fields.officeKey,
      fields.fullName,
      fields.position,
      fields.effectiveFrom,
      fields.effectiveTo,
      fields.actingMode,
      fields.status,
      fields.signatureAssetHash,
      fields.notes,
      user?.id ?? null,
      now,
      user?.id ?? null,
      now,
    )
  const id = Number(info.lastInsertRowid)
  audit(
    user,
    id,
    'signatory_create',
    fields.officeKey,
    null,
    `${fields.fullName} — ${fields.position} (${fields.effectiveFrom}${fields.effectiveTo ? ` to ${fields.effectiveTo}` : ''})`,
  )
  return publicTerm(db.prepare('SELECT * FROM official_terms WHERE id = ?').get(id))
}

export function updateTerm(id, body, user) {
  const existing = db.prepare('SELECT * FROM official_terms WHERE id = ?').get(Number(id))
  if (!existing) throw new HttpError(404, 'That signatory term no longer exists.')
  const fields = termFields(body, existing)
  const now = nowIso()
  db.prepare(
    `UPDATE official_terms
        SET office_key = ?, full_name = ?, position = ?, effective_from = ?, effective_to = ?,
            acting_mode = ?, status = ?, signature_asset_hash = ?, notes = ?, updated_by = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    fields.officeKey,
    fields.fullName,
    fields.position,
    fields.effectiveFrom,
    fields.effectiveTo,
    fields.actingMode,
    fields.status,
    fields.signatureAssetHash,
    fields.notes,
    user?.id ?? null,
    now,
    Number(id),
  )
  const changes = []
  if (existing.full_name !== fields.fullName) changes.push(`name: ${existing.full_name} → ${fields.fullName}`)
  if (existing.position !== fields.position) changes.push(`position: ${existing.position} → ${fields.position}`)
  if (existing.effective_from !== fields.effectiveFrom) {
    changes.push(`start: ${existing.effective_from} → ${fields.effectiveFrom}`)
  }
  if ((existing.effective_to || null) !== fields.effectiveTo) {
    changes.push(`end: ${existing.effective_to || 'open'} → ${fields.effectiveTo || 'open'}`)
  }
  if (existing.status !== fields.status) changes.push(`status: ${existing.status} → ${fields.status}`)
  if (existing.acting_mode !== fields.actingMode) changes.push(`acting: ${existing.acting_mode} → ${fields.actingMode}`)
  if ((existing.signature_asset_hash || null) !== fields.signatureAssetHash) changes.push('signature image changed')
  audit(user, Number(id), 'signatory_update', fields.officeKey, null, changes.join('; ') || 'no change')
  return publicTerm(db.prepare('SELECT * FROM official_terms WHERE id = ?').get(Number(id)))
}

export function deleteTerm(id, user) {
  const existing = db.prepare('SELECT * FROM official_terms WHERE id = ?').get(Number(id))
  if (!existing) throw new HttpError(404, 'That signatory no longer exists.')
  db.prepare('DELETE FROM official_terms WHERE id = ?').run(Number(id))
  audit(user, Number(id), 'signatory_delete', existing.office_key, `${existing.full_name} — ${existing.position}`, null)
  return { ok: true }
}

/** Offices, their terms and timeline warnings for the Printing screen. */
export function signatoryOverview(referenceDate = null) {
  const today = referenceDate || localDateIso()
  const all = listTerms()
  return {
    date: today,
    offices: OFFICE_KEYS.map((key) => {
      const office = officeByKey(key)
      const terms = all.filter((term) => term.officeKey === key)
      const active = db
        .prepare("SELECT * FROM official_terms WHERE office_key = ? AND status = 'active' ORDER BY effective_from, id")
        .all(key)
      const resolved = resolveAsOf(active, today)
      const health = checkTimelineHealth(
        active.map((row) => ({
          id: row.id,
          name: row.full_name,
          role_key: row.office_key,
          effective_from: row.effective_from,
          effective_to: row.effective_to,
          acting_mode: row.acting_mode,
          status: row.status,
        })),
        today,
      )
      return {
        key,
        label: office.label,
        help: office.help,
        current: resolved.item ? publicTerm(active.find((row) => Number(row.id) === Number(resolved.item.id))) : null,
        terms,
        warnings: {
          gap: resolved.hasGap,
          overlap: resolved.hasOverlap,
          expiringSoon: health.expiringSoon,
          overlaps: health.overlaps.map((entry) => ({
            first: entry.first.name,
            second: entry.second.name,
            start: entry.overlapStart,
            end: entry.overlapEnd,
          })),
        },
      }
    }),
  }
}
