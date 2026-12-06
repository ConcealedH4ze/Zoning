#!/usr/bin/env node
/**
 * Take a verified backup from the command line, the same way the
 * Settings -> Back up now button does.
 *
 *   node scripts/backup.js [--kind manual|pre-update|pre-restore] [--json]
 *
 * Safe while the server is running: the snapshot is SQLite's VACUUM INTO, the
 * file is reopened and integrity-checked by server/snapshot.js, copied to
 * BACKUP_MIRROR_DIR only after it passes, and the action is written to the
 * hash-chained audit log through recordAudit.
 *
 * Exit codes: 0 verified, 1 not done or failed verification, 2 verified but the
 * mirror copy failed.
 */
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { config } from '../server/config.js'
import { LATEST_VERSION } from '../server/migrations.js'

const args = process.argv.slice(2)
const asJson = args.includes('--json')
const kindIndex = args.indexOf('--kind')
const kind = kindIndex >= 0 ? String(args[kindIndex + 1] || '') : 'manual'

function finish(code, payload, message) {
  // writeSync so the text is not lost to process.exit when stdout is a pipe.
  if (asJson) fs.writeSync(1, `${JSON.stringify({ ok: code === 0, exitCode: code, ...payload })}\n`)
  else if (message) fs.writeSync(code === 0 ? 1 : 2, `${message}\n`)
  process.exit(code)
}

if (!/^[a-z][a-z-]{0,23}$/.test(kind) || kind === 'daily') {
  finish(1, { error: 'invalid_kind' }, `\nBackup not done: --kind must be a short lowercase word (not "daily").\n`)
}

if (!fs.existsSync(config.dbPath)) {
  finish(1, { error: 'no_database' }, `\nBackup not done: there is no database at ${config.dbPath} yet.\n`)
}

// Opening server/db.js runs migrations. Refuse instead of upgrading a database
// that a running server (possibly an older build) still owns.
let version = 0
try {
  const probe = new DatabaseSync(config.dbPath, { readOnly: true })
  try {
    const row = probe.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_version').get()
    version = Number(row?.version || 0)
  } finally {
    probe.close()
  }
} catch (error) {
  finish(1, { error: 'unreadable', detail: error.message }, `\nBackup not done: the database could not be read (${error.message}).\n`)
}
if (version !== LATEST_VERSION) {
  finish(
    1,
    { error: 'schema_mismatch', schemaVersion: version, latestVersion: LATEST_VERSION },
    `\nBackup not done: the database is at schema ${version} but this code expects ${LATEST_VERSION}.\n` +
      'Start the server once so it upgrades the database (it snapshots first), or back up from Settings.\n',
  )
}

const { tx } = await import('../server/db.js')
const { createBackup } = await import('../server/backup.js')
const { recordAudit } = await import('../server/audit.js')

let backup
try {
  backup = createBackup(kind)
} catch (error) {
  finish(1, { error: 'backup_failed', detail: error.message }, `\nBackup not done: ${error.message}\n`)
}

tx(() =>
  recordAudit({
    entityType: 'system',
    entityId: 0,
    action: 'backup_create',
    field: 'backup',
    newValue: backup.filename,
    userId: null,
  }),
)

if (!backup.verified) {
  finish(1, { backup }, `\nBackup FAILED verification: ${backup.integrity}\n  File: ${backup.path}\n`)
}

const lines = [
  '',
  'Backup verified.',
  `  File:      ${backup.path}`,
  `  Size:      ${(backup.size / 1024 / 1024).toFixed(2)} MB`,
  `  Integrity: ${backup.integrity}`,
]
if (backup.mirroredTo) lines.push(`  Mirror:    ${backup.mirroredTo}`)
if (backup.mirrorError) lines.push(`  Mirror copy FAILED: ${backup.mirrorError}`)
lines.push('')
finish(backup.mirrorError ? 2 : 0, { backup }, lines.join('\n'))
