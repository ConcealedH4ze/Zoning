import { db } from './db.js'
import { nowIso } from './util.js'
import { verifyPassword } from './auth.js'

const KEEP = 3

/** Remember the hash that is being replaced, keeping the last three per user. */
export function rememberPassword(userId, passwordHash) {
  if (!passwordHash) return
  db.prepare('INSERT INTO password_history (user_id, password_hash, created_at) VALUES (?, ?, ?)').run(
    userId,
    passwordHash,
    nowIso(),
  )
  const keep = db
    .prepare('SELECT id FROM password_history WHERE user_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, KEEP)
    .map((row) => row.id)
  if (keep.length) {
    const placeholders = keep.map(() => '?').join(', ')
    db.prepare(`DELETE FROM password_history WHERE user_id = ? AND id NOT IN (${placeholders})`).run(userId, ...keep)
  }
}

/** True when the proposed password matches the current one or the last three. */
export async function passwordReused(userId, password) {
  const current = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId)
  const history = db
    .prepare('SELECT password_hash FROM password_history WHERE user_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, KEEP)
  for (const row of [current, ...history]) {
    if (row?.password_hash && (await verifyPassword(password, row.password_hash))) return true
  }
  return false
}
