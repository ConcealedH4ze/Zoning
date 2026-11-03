import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { db, getSetting, setSetting } from './db.js'
import { config } from './config.js'
import { localDateIso, nowIso } from './util.js'
import { snapshotTo } from './snapshot.js'

const PREFIX = 'zoning-laoag-'

function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${localDateIso(date)}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function prune(retention) {
  const files = fs
    .readdirSync(config.backupDir)
    .filter((name) => name.startsWith(PREFIX) && name.endsWith('.db'))
    .map((name) => ({ name, time: fs.statSync(path.join(config.backupDir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time)
  for (const file of files.slice(retention)) {
    try {
      fs.unlinkSync(path.join(config.backupDir, file.name))
    } catch {
      /* ignore a file locked by another process */
    }
  }
}

export function createBackup(kind = 'manual') {
  const filename = `${PREFIX}${kind === 'daily' ? localDateIso() : stamp()}${kind === 'daily' ? '' : `-${kind}`}.db`
  const destination = path.join(config.backupDir, filename)
  snapshotTo(db, destination)
  prune(config.backupRetention)
  setSetting('last_backup_at', nowIso())
  if (kind === 'daily') setSetting('last_daily_backup', localDateIso())
  const stats = fs.statSync(destination)
  return {
    filename,
    path: destination,
    size: stats.size,
    at: nowIso(),
    kind,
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

export function backupInfo() {
  return {
    folder: config.backupDir,
    retention: config.backupRetention,
    lastBackupAt: getSetting('last_backup_at'),
    files: listBackups(),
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
      log.info(`[backup] Daily backup written to ${result.path}`)
    } catch (error) {
      log.error('[backup] Automatic backup failed:', error.message)
    }
  }
  setTimeout(run, 6000)
  setInterval(run, 30 * 60 * 1000)
}
