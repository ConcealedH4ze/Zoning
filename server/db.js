import { DatabaseSync } from 'node:sqlite'
import { config } from './config.js'
import { nowIso } from './util.js'
import { runMigrations } from './migrations.js'
import { seedLookups } from './schema.js'

export const db = new DatabaseSync(config.dbPath)

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 8000;
`)

runMigrations(db)
seedLookups(db, nowIso())

let inTransaction = false

/** Run a function inside a write transaction. */
export function tx(fn) {
  if (inTransaction) return fn()
  inTransaction = true
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* connection already rolled back */
    }
    throw error
  } finally {
    inTransaction = false
  }
}

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)
  return row ? row.value : fallback
}

export function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(key, value === null || value === undefined ? null : String(value), nowIso())
}

export function roleLabels() {
  const rows = db.prepare('SELECT slug, label FROM roles').all()
  return Object.fromEntries(rows.map((row) => [row.slug, row.label]))
}

export function barangayLabel(row) {
  if (!row || !row.brgy_name) return null
  // The number is optional: some places are recorded by name only.
  return row.brgy_no ? `Brgy. ${row.brgy_no} \u2013 ${row.brgy_name}` : `Brgy. ${row.brgy_name}`
}
