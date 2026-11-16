import { db } from './db.js'
import { nowIso } from './util.js'

const serialize = (value) => {
  if (value === null || value === undefined) return null
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export function recordAudit({ entityType, entityId, action, field = null, oldValue = null, newValue = null, userId }) {
  db.prepare(
    `INSERT INTO audit_log (entity_type, entity_id, action, field, old_value, new_value, user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(entityType, entityId, action, field, serialize(oldValue), serialize(newValue), userId ?? null, nowIso())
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
