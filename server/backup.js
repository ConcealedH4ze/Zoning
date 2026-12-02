import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { db, getSetting, setSetting } from './db.js'
import { config } from './config.js'
import { localDateIso, nowIso } from './util.js'
import { snapshotTo, verifySnapshot } from './snapshot.js'

const PREFIX = 'zoning-laoag-'

function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${localDateIso(date)}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function pruneIn(folder, retention) {
  let files
  try {
    files = fs
      .readdirSync(folder)
      .filter((name) => name.startsWith(PREFIX) && name.endsWith('.db'))
      .map((name) => ({ name, time: fs.statSync(path.join(folder, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time)
  } catch {
    return
  }
  for (const file of files.slice(retention)) {
    try {
      fs.unlinkSync(path.join(folder, file.name))
    } catch {
      /* ignore a file locked by another process */
    }
  }
}

export { verifySnapshot }

function mirrorCopy(destination, filename) {
  if (!config.backupMirrorDir) return { path: null, error: null }
  try {
    fs.mkdirSync(config.backupMirrorDir, { recursive: true })
    const target = path.join(config.backupMirrorDir, filename)
    fs.copyFileSync(destination, target)
    return { path: target, error: null }
  } catch (error) {
    return { path: null, error: error.message }
  }
}

export function createBackup(kind = 'manual') {
  const filename = `${PREFIX}${kind === 'daily' ? localDateIso() : stamp()}${kind === 'daily' ? '' : `-${kind}`}.db`
  const destination = path.join(config.backupDir, filename)
  snapshotTo(db, destination)

  const checkedAt = nowIso()
  const check = verifySnapshot(destination)
  setSetting('last_backup_check_at', checkedAt)
  setSetting('last_backup_error', check.ok ? null : check.error || 'The snapshot failed its integrity check.')
  if (check.ok) {
    setSetting('last_backup_ok_at', checkedAt)
    setSetting('last_backup_at', checkedAt)
    if (kind === 'daily') setSetting('last_daily_backup', localDateIso())
  }

  const mirror = check.ok ? mirrorCopy(destination, filename) : { path: null, error: null }
  setSetting('last_backup_mirror_error', mirror.error)

  pruneIn(config.backupDir, config.backupRetention)
  if (config.backupMirrorDir) pruneIn(config.backupMirrorDir, config.backupRetention)

  const stats = fs.statSync(destination)
  return {
    filename,
    path: destination,
    size: stats.size,
    at: checkedAt,
    kind,
    verified: check.ok,
    integrity: check.ok ? `ok (${check.tables} tables)` : check.error,
    mirroredTo: mirror.path,
    mirrorError: mirror.error,
  }
}

export function listBackups() {
  if (!fs.existsSync(config.backupDir)) return []
  return fs
    .readdirSync(config.backupDir)
    .filter((name) => name.startsWith(PREFIX) && name.endsWith('.db'))
    .map((name) => {
      const stats = fs.statSync(path.join(config.backupDir, name))
      return { filename: name, size: stats.size, at: stats.mtime.toISOString() }
    })
    .sort((a, b) => new Date(b.at) - new Date(a.at))
}

/** Whether anyone actually checked the latest backup, and whether it still counts as fresh. */
export function backupHealth() {
  const lastOkAt = getSetting('last_backup_ok_at')
  const lastCheckAt = getSetting('last_backup_check_at')
  const error = getSetting('last_backup_error')
  const mirrorError = getSetting('last_backup_mirror_error')
  const ageHours = lastOkAt ? (Date.now() - new Date(lastOkAt).getTime()) / 3_600_000 : null
  let diskFreeBytes = null
  try {
    const stats = fs.statfsSync(config.backupDir)
    diskFreeBytes = Number(stats.bavail ?? stats.bfree) * Number(stats.bsize)
  } catch {
    /* statfs is not available on every platform */
  }
  const lowDisk = diskFreeBytes !== null && diskFreeBytes < config.backupMinFreeMb * 1024 * 1024
  return {
    lastOkAt,
    lastCheckAt,
    error,
    mirrorError,
    mirrorConfigured: Boolean(config.backupMirrorDir),
    ageHours: ageHours === null ? null : Math.round(ageHours * 10) / 10,
    maxAgeHours: config.backupMaxAgeHours,
    stale: !lastOkAt || ageHours > config.backupMaxAgeHours,
    diskFreeBytes,
    lowDisk,
  }
}

export function backupInfo() {
  return {
    folder: config.backupDir,
    mirrorFolder: config.backupMirrorDir || null,
    retention: config.backupRetention,
    lastBackupAt: getSetting('last_backup_at'),
    files: listBackups(),
    health: backupHealth(),
  }
}

export function downloadSnapshot() {
  const filename = `${PREFIX}download-${stamp()}.db`
  const destination = path.join(os.tmpdir(), `laoag-${crypto.randomUUID()}.db`)
  snapshotTo(db, destination)
  return { path: destination, filename }
}

export function startBackupScheduler(log = console) {
  const run = () => {
    try {
      const today = localDateIso()
      if (getSetting('last_daily_backup') === today) return
      if (new Date().getHours() < 2) return
      // Do not mark today as backed up before the office has any data.
      if (db.prepare('SELECT COUNT(*) AS count FROM users').get().count === 0) return
      const result = createBackup('daily')
      if (!result.verified) {
        log.error(`[backup] Daily backup failed verification: ${result.integrity}`)
        return
      }
      log.info(`[backup] Daily backup verified at ${result.path}`)
      if (result.mirrorError) log.error(`[backup] Mirror copy failed: ${result.mirrorError}`)
    } catch (error) {
      setSetting('last_backup_error', error.message)
      log.error('[backup] Automatic backup failed:', error.message)
    }
  }
  setTimeout(run, 6000)
  setInterval(run, 30 * 60 * 1000)
}
