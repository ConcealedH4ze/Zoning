#!/usr/bin/env node
/**
 * Keep the zoning server running. This is what the Windows startup task runs.
 *
 *   node scripts/serve.js
 *
 * - Starts server/index.js and restarts it if it stops (2 s, doubling to 60 s
 *   while it keeps failing; back to 2 s after it has stayed up for 5 minutes).
 * - Writes the server's output to <DATA_DIR>/logs/server.log, rotated at 5 MB
 *   with 5 old files kept.
 * - The server is connected over an IPC channel. If this supervisor is stopped
 *   or killed (Task Scheduler "End"), the channel closes and the server shuts
 *   down cleanly on its own instead of being left orphaned.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { config } from '../server/config.js'

const entry = process.env.ZONING_SERVER_ENTRY
  ? path.resolve(config.root, process.env.ZONING_SERVER_ENTRY)
  : path.join(config.root, 'server', 'index.js')
const logDir = path.join(config.dataDir, 'logs')
const logFile = path.join(logDir, 'server.log')
const MAX_LOG_BYTES = 5 * 1024 * 1024
const KEEP_LOGS = 5
const MIN_DELAY = 2000
const MAX_DELAY = 60_000
const HEALTHY_AFTER_MS = 5 * 60 * 1000

fs.mkdirSync(logDir, { recursive: true })
let logSize = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0

function rotate() {
  try {
    for (let index = KEEP_LOGS - 1; index >= 1; index -= 1) {
      const from = `${logFile}.${index}`
      if (fs.existsSync(from)) fs.renameSync(from, `${logFile}.${index + 1}`)
    }
    fs.renameSync(logFile, `${logFile}.1`)
    const oldest = `${logFile}.${KEEP_LOGS + 1}`
    if (fs.existsSync(oldest)) fs.unlinkSync(oldest)
  } catch {
    /* a reader holds the file; keep appending and retry on the next write */
    return
  }
  logSize = 0
}

function log(chunk) {
  const text = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
  if (logSize + text.length > MAX_LOG_BYTES && logSize > 0) rotate()
  try {
    fs.appendFileSync(logFile, text)
    logSize += text.length
  } catch {
    /* never let logging take the server down */
  }
  if (process.stdout.isTTY) process.stdout.write(text)
}

const note = (message) => log(`[${new Date().toISOString()}] [supervisor] ${message}\n`)

let child = null
let stopping = false
let delay = MIN_DELAY
let timer = null

function start() {
  timer = null
  if (stopping) return
  const startedAt = Date.now()
  note(`starting ${entry}`)
  child = spawn(process.execPath, [entry], {
    cwd: config.root,
    env: { ...process.env, OCPDC_SUPERVISED: '1' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  })
  child.stdout.on('data', log)
  child.stderr.on('data', log)
  child.on('error', (error) => note(`could not start the server: ${error.message}`))
  child.on('exit', (code, signal) => {
    child = null
    note(`server stopped (code ${code ?? 'none'}${signal ? `, signal ${signal}` : ''})`)
    if (stopping) return
    if (Date.now() - startedAt >= HEALTHY_AFTER_MS) delay = MIN_DELAY
    note(`restarting in ${Math.round(delay / 1000)} s`)
    timer = setTimeout(start, delay)
    delay = Math.min(delay * 2, MAX_DELAY)
  })
}

function stop() {
  if (stopping) return
  stopping = true
  note('stopping')
  if (timer) clearTimeout(timer)
  if (!child) process.exit(0)
  const running = child
  running.once('exit', () => process.exit(0))
  try {
    running.disconnect() // the server treats a closed channel as "shut down now"
  } catch {
    /* already disconnected */
  }
  setTimeout(() => {
    try {
      running.kill()
    } catch {
      /* already gone */
    }
    process.exit(0)
  }, 8000).unref()
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('SIGBREAK', stop)

start()
