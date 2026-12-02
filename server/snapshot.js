import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

/** Consistent SQLite snapshot using VACUUM INTO. */
export function snapshotTo(db, destination) {
  if (fs.existsSync(destination)) fs.unlinkSync(destination)
  const escaped = destination.replace(/'/g, "''")
  db.exec(`VACUUM INTO '${escaped}'`)
}

/**
 * Read a finished snapshot back the way a restore would and let SQLite check
 * every page. A backup that cannot pass this is not a backup.
 */
export function verifySnapshot(file) {
  let snapshot
  try {
    snapshot = new DatabaseSync(file, { readOnly: true })
    const result = snapshot.prepare('PRAGMA integrity_check').get()
    const value = result ? Object.values(result)[0] : null
    if (String(value).toLowerCase() !== 'ok') {
      throw new Error(`integrity check reported “${value}”`)
    }
    const tables = snapshot
      .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .get()
    return { ok: true, tables: Number(tables?.n || 0) }
  } catch (error) {
    return { ok: false, error: error.message }
  } finally {
    try {
      snapshot?.close()
    } catch {
      /* already closed */
    }
  }
}

export function timestampForFile(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(
    date.getMinutes(),
  )}${pad(date.getSeconds())}`
}
