import crypto from 'node:crypto'

/**
 * Canonical hash for one audit row. The previous row's hash is included, so
 * changing or removing an older entry breaks every hash after it.
 */
export function auditHash(entry, previousHash = '') {
  const payload = [
    previousHash || '',
    entry.entityType ?? '',
    entry.entityId ?? '',
    entry.action ?? '',
    entry.field ?? '',
    entry.oldValue ?? '',
    entry.newValue ?? '',
    entry.userId ?? '',
    entry.createdAt ?? '',
  ].join('|')
  return crypto.createHash('sha256').update(payload).digest('hex')
}
