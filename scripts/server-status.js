#!/usr/bin/env node
/**
 * Read-only status of the zoning server's data, for the Windows scripts.
 *
 *   node scripts/server-status.js [--json] [--verify] [--check]
 *
 *   --json    machine-readable output
 *   --verify  reopen the newest backup (and mirror copy) and run PRAGMA integrity_check
 *   --check   exit 1 when any problem is found (used by the scheduled backup check)
 *
 * Never runs migrations and never writes to the database.
 */
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { config } from '../server/config.js'
import { LATEST_VERSION } from '../server/migrations.js'
import { verifySnapshot } from '../server/snapshot.js'

const args = new Set(process.argv.slice(2))
const PREFIX = 'zoning-laoag-'
const hoursSince = (time) => (time ? Math.round(((Date.now() - new Date(time).getTime()) / 3_600_000) * 10) / 10 : null)

function newestBackup(folder) {
  if (!folder || !fs.existsSync(folder)) return { count: 0, newest: null }
  const files = fs
    .readdirSync(folder)
    .filter((name) => name.startsWith(PREFIX) && name.endsWith('.db'))
    .map((name) => {
      const stats = fs.statSync(path.join(folder, name))
      return { file: path.join(folder, name), name, sizeBytes: stats.size, at: stats.mtime.toISOString() }
    })
    .sort((a, b) => new Date(b.at) - new Date(a.at))
  const newest = files[0] ? { ...files[0], ageHours: hoursSince(files[0].at) } : null
  if (newest && args.has('--verify')) {
    const check = verifySnapshot(newest.file)
    newest.verified = check.ok
    newest.integrity = check.ok ? `ok (${check.tables} tables)` : check.error
  }
  return { count: files.length, newest }
}

function freeBytes(folder) {
  try {
    const stats = fs.statfsSync(folder)
    return Number(stats.bavail ?? stats.bfree) * Number(stats.bsize)
  } catch {
    return null
  }
}

const status = {
  generatedAt: new Date().toISOString(),
  paths: {
    root: config.root,
    dataDir: config.dataDir,
    dbPath: config.dbPath,
    backupDir: config.backupDir,
    backupMirrorDir: config.backupMirrorDir || null,
    assetDir: config.assetDir,
    logDir: path.join(config.dataDir, 'logs'),
  },
  port: config.port,
  baseUrl: config.baseUrl || null,
  database: { exists: fs.existsSync(config.dbPath), sizeBytes: null, schemaVersion: null, latestVersion: LATEST_VERSION, users: null },
  backups: {
    lastOkAt: null,
    ageHours: null,
    maxAgeHours: config.backupMaxAgeHours,
    error: null,
    mirrorError: null,
    retention: config.backupRetention,
    diskFreeBytes: freeBytes(config.backupDir),
    minFreeBytes: config.backupMinFreeMb * 1024 * 1024,
    folder: newestBackup(config.backupDir),
    mirror: config.backupMirrorDir ? newestBackup(config.backupMirrorDir) : null,
  },
  problems: [],
}

if (status.database.exists) {
  status.database.sizeBytes = fs.statSync(config.dbPath).size
  let db
  try {
    db = new DatabaseSync(config.dbPath, { readOnly: true })
    const has = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
    if (has('schema_version')) {
      status.database.schemaVersion = Number(db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_version').get().v)
    }
    if (has('users')) status.database.users = Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n)
    if (has('settings')) {
      const setting = (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null
      status.backups.lastOkAt = setting('last_backup_ok_at')
      status.backups.error = setting('last_backup_error')
      status.backups.mirrorError = setting('last_backup_mirror_error')
      status.backups.ageHours = hoursSince(status.backups.lastOkAt)
    }
  } catch (error) {
    status.problems.push(`The database could not be read: ${error.message}`)
  } finally {
    try {
      db?.close()
    } catch {
      /* already closed */
    }
  }
}

const { problems } = status
const b = status.backups
if (!status.database.exists) problems.push(`No database yet at ${config.dbPath} (it is created on first start).`)
if (status.database.schemaVersion !== null && status.database.schemaVersion !== LATEST_VERSION) {
  problems.push(`Database schema is ${status.database.schemaVersion}; this code expects ${LATEST_VERSION}. Restart the server to upgrade.`)
}
if (status.database.users) {
  if (!b.lastOkAt) problems.push('No verified backup has been recorded yet.')
  else if (b.ageHours > b.maxAgeHours) problems.push(`The last verified backup is ${b.ageHours} hours old (limit ${b.maxAgeHours}).`)
}
if (b.error) problems.push(`The last backup reported an error: ${b.error}`)
if (b.mirrorError) problems.push(`The last mirror copy failed: ${b.mirrorError}`)
if (b.diskFreeBytes !== null && b.diskFreeBytes < b.minFreeBytes) {
  problems.push(`Only ${Math.round(b.diskFreeBytes / 1024 / 1024)} MB free in the backup folder.`)
}
if (status.database.users && !b.folder.newest) problems.push(`No backup files in ${config.backupDir}.`)
if (b.folder.newest?.verified === false) problems.push(`The newest backup failed its integrity check: ${b.folder.newest.integrity}`)
if (b.mirror) {
  if (status.database.users && !b.mirror.newest) problems.push(`No backup files in the mirror folder ${config.backupMirrorDir}.`)
  if (b.mirror.newest?.verified === false) problems.push(`The newest mirror copy failed its integrity check: ${b.mirror.newest.integrity}`)
  if (b.mirror.newest && b.mirror.newest.ageHours > b.maxAgeHours) {
    problems.push(`The newest mirror copy is ${b.mirror.newest.ageHours} hours old.`)
  }
}

if (args.has('--json')) {
  fs.writeSync(1, `${JSON.stringify(status, null, 2)}\n`)
} else {
  const mb = (bytes) => (bytes === null ? 'unknown' : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
  const describe = (entry) =>
    entry?.newest
      ? `${entry.newest.name} (${entry.newest.ageHours} h old${entry.newest.verified === undefined ? '' : `, ${entry.newest.integrity}`})`
      : 'none'
  const out = [
    `Database:       ${config.dbPath}`,
    `  size:         ${mb(status.database.sizeBytes)}`,
    `  schema:       ${status.database.schemaVersion ?? 'n/a'} (code expects ${LATEST_VERSION})`,
    `  accounts:     ${status.database.users ?? 'n/a'}`,
    `Backups:        ${config.backupDir}`,
    `  last verified:${b.lastOkAt ? ` ${b.lastOkAt} (${b.ageHours} h ago)` : ' never'}`,
    `  newest file:  ${describe(b.folder)}`,
    `  files kept:   ${b.folder.count} of ${b.retention}`,
    `  free space:   ${mb(b.diskFreeBytes)}`,
    `Mirror:         ${config.backupMirrorDir || 'not configured'}`,
  ]
  if (b.mirror) out.push(`  newest file:  ${describe(b.mirror)}`)
  out.push(problems.length ? `\nProblems:\n${problems.map((p) => `  - ${p}`).join('\n')}` : '\nNo problems found.')
  fs.writeSync(1, `${out.join('\n')}\n`)
}

process.exit(args.has('--check') && problems.length ? 1 : 0)
