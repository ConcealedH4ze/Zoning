import { db } from './db.js'
import { nowIso } from './util.js'
import { auditHash } from './auditHash.js'

const serialize = (value) => {
  if (value === null || value === undefined) return null
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export function recordAudit({ entityType, entityId, action, field = null, oldValue = null, newValue = null, userId }) {
  const createdAt = nowIso()
  const previous = db.prepare('SELECT entry_hash FROM audit_log ORDER BY id DESC LIMIT 1').get()
  const prevHash = previous?.entry_hash || ''
  const oldText = serialize(oldValue)
  const newText = serialize(newValue)
  const entryHash = auditHash(
    { entityType, entityId: entityId ?? null, action, field, oldValue: oldText, newValue: newText, userId: userId ?? null, createdAt },
    prevHash,
  )
  db.prepare(
    `INSERT INTO audit_log (entity_type, entity_id, action, field, old_value, new_value, user_id, created_at, prev_hash, entry_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(entityType, entityId, action, field, oldText, newText, userId ?? null, createdAt, prevHash, entryHash)
}

/** Recompute the chain and report the first row that no longer matches. */
export function verifyAuditChain() {
  const rows = db
    .prepare(
      `SELECT id, entity_type, entity_id, action, field, old_value, new_value, user_id, created_at, prev_hash, entry_hash
         FROM audit_log ORDER BY id`,
    )
    .all()
  let previous = ''
  for (const row of rows) {
    const expected = auditHash(
      {
        entityType: row.entity_type,
        entityId: row.entity_id,
        action: row.action,
        field: row.field,
        oldValue: row.old_value,
        newValue: row.new_value,
        userId: row.user_id,
        createdAt: row.created_at,
      },
      previous,
    )
    if (row.prev_hash !== previous || row.entry_hash !== expected) {
      return { ok: false, checked: rows.length, brokenAt: row.id }
    }
    previous = row.entry_hash
  }
  return { ok: true, checked: rows.length, brokenAt: null }
}

/**
 * Audit helper for system-level administrative entities:
 * administrations, signatory terms, templates, printer profiles, numbering schemes, and year closures.
 * Actions: 'create', 'change', 'activate', 'retire', 'close', 'reopen'.
 */
export function recordSystemAction({ entityType, entityId, action, oldValue = null, newValue = null, userId, notes = null }) {
  recordAudit({
    entityType,
    entityId,
    action,
    field: notes || null,
    oldValue,
    newValue,
    userId,
  })
}

export function recordChanges({ entityType, entityId, changes, userId }) {
  for (const change of changes) {
    recordAudit({
      entityType,
      entityId,
      action: change.action || 'update',
      field: change.field,
      oldValue: change.oldValue,
      newValue: change.newValue,
      userId,
    })
  }
}

export function fieldHistory({ entityType, entityId, field }) {
  return db
    .prepare(
      `SELECT a.id, a.action, a.old_value, a.new_value, a.created_at, u.name AS user_name
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id
        WHERE a.entity_type = ? AND a.entity_id = ? AND a.field = ?
        ORDER BY a.id DESC`,
    )
    .all(entityType, entityId, field)
}
