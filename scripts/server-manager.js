#!/usr/bin/env node
/**
 * OCPDC Zoning — Local Server Manager (loopback-only GUI backend).
 *
 *   node scripts/server-manager.js [--port 0] [--no-open]
 *
 * Binds strictly to 127.0.0.1 and requires a per-launch random token on every
 * API request so no other device on the LAN (or random web page) can touch it.
 * Double-click "OCPDC Server Manager.cmd" in the project root to launch with
 * Administrator rights and open the GUI in your browser.
 */
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const winDir = path.join(root, 'deploy', 'windows')
const htmlPath = path.join(winDir, 'manager.html')
const args = process.argv.slice(2)
const noOpen = args.includes('--no-open')
const portIdx = args.indexOf('--port')
const requestedPort = portIdx >= 0 ? Number(args[portIdx + 1]) || 0 : 0
const TOKEN = crypto.randomBytes(24).toString('hex')
const isWindows = process.platform === 'win32'

const ALLOWED_ENV_KEYS = new Set([
  'PORT',
  'BASE_URL',
  'MDNS_HOST',
  'BACKUP_MIRROR_DIR',
  'BACKUP_RETENTION',
  'SESSION_IDLE_MINUTES',
  'VERIFY_PUBLIC',
])

// ---------------------------------------------------------------- helpers

function readEnvFile() {
  const envPath = path.join(root, '.env')
  const values = {}
  if (!fs.existsSync(envPath)) return values
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!match) continue
    let val = match[2].trim()
    if (val.length >= 2 && ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))) {
      val = val.slice(1, -1)
    }
    values[match[1]] = val
  }
  return values
}

function writeEnvValues(updates) {
  const envPath = path.join(root, '.env')
  const examplePath = path.join(root, '.env.example')
  if (!fs.existsSync(envPath) && fs.existsSync(examplePath)) {
    fs.copyFileSync(examplePath, envPath)
  }
  const lines = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : []
  for (const [key, raw] of Object.entries(updates)) {
    if (!ALLOWED_ENV_KEYS.has(key)) continue
    const value = String(raw ?? '').trim()
    let replaced = false
    for (let i = 0; i < lines.length; i++) {
      if (new RegExp(`^\\s*${key}\\s*=`).test(lines[i])) {
        lines[i] = `${key}=${value}`
        replaced = true
        break
      }
    }
    if (!replaced) {
      for (let i = 0; i < lines.length; i++) {
        if (new RegExp(`^\\s*#\\s*${key}\\s*=`).test(lines[i])) {
          lines[i] = `${key}=${value}`
          replaced = true
          break
        }
      }
    }
    if (!replaced) lines.push(`${key}=${value}`)
  }
  fs.writeFileSync(envPath, `${lines.join('\r\n').replace(/(\r\n)+$/, '')}\r\n`, 'utf8')
}

function getLanAddresses() {
  const ips = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.')) {
        ips.push(entry.address)
      }
    }
  }
  return ips
}

function checkIsAdmin() {
  if (!isWindows) return false
  const res = spawnSync('net.exe', ['session'], { stdio: 'ignore', windowsHide: true })
  return res.status === 0
}
const IS_ADMIN = checkIsAdmin()

function runServerStatus(verify = false) {
  const cmdArgs = ['--no-warnings', path.join(root, 'scripts', 'server-status.js'), '--json']
  if (verify) cmdArgs.push('--verify')
  const res = spawnSync(process.execPath, cmdArgs, {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  })
  if (res.status !== 0 || !res.stdout) return null
  try {
    return JSON.parse(res.stdout)
  } catch {
    return null
  }
}

function queryWindowsState() {
  if (!isWindows) {
    return { supported: false, serverTask: null, checkTask: null, firewallRule: null }
  }
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$st = Get-ScheduledTask -TaskPath '\\OCPDC\\' -TaskName 'OCPDC Zoning Server'
$sti = if ($st) { Get-ScheduledTaskInfo -TaskPath '\\OCPDC\\' -TaskName 'OCPDC Zoning Server' } else { $null }
$ct = Get-ScheduledTask -TaskPath '\\OCPDC\\' -TaskName 'OCPDC Zoning Backup Check'
$fw = Get-NetFirewallRule -Name 'OCPDC-Zoning-LAN'
$out = @{
  supported = $true
  serverTask = if ($st) { @{ installed = $true; state = "$($st.State)"; user = "$($st.Principal.UserId)"; lastRun = if ($sti -and $sti.LastRunTime.Year -gt 2000) { $sti.LastRunTime.ToString('o') } else { $null } } } else { @{ installed = $false; state = 'NotInstalled'; user = $null; lastRun = $null } }
  checkTask = if ($ct) { @{ installed = $true; state = "$($ct.State)" } } else { @{ installed = $false; state = 'NotInstalled' } }
  firewallRule = if ($fw) { @{ present = $true; enabled = ("$($fw.Enabled)" -eq 'True'); displayName = "$($fw.DisplayName)" } } else { @{ present = $false; enabled = $false; displayName = $null } }
}
$out | ConvertTo-Json -Depth 4 -Compress
`
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  })
  if (res.status !== 0 || !res.stdout) {
    return { supported: true, serverTask: { installed: false, state: 'Unknown' }, checkTask: { installed: false }, firewallRule: { present: false } }
  }
  try {
    return JSON.parse(res.stdout.trim())
  } catch {
    return { supported: true, serverTask: { installed: false, state: 'Unknown' }, checkTask: { installed: false }, firewallRule: { present: false } }
  }
}

async function probeHealth(port) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2000)
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: controller.signal })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function listAllBackups(status) {
  const list = []
  const folders = [
    { label: 'Local', dir: status?.paths?.backupDir },
    { label: 'Mirror', dir: status?.paths?.backupMirrorDir },
  ]
  for (const { label, dir } of folders) {
    if (!dir || !fs.existsSync(dir)) continue
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!name.startsWith('zoning-laoag-') || !name.endsWith('.db')) continue
        const full = path.join(dir, name)
        const stat = fs.statSync(full)
        if (!stat.isFile()) continue
        list.push({
          name,
          path: full,
          location: label,
          sizeBytes: stat.size,
          at: stat.mtime.toISOString(),
        })
      }
    } catch {
      /* ignore unreadable folder */
    }
  }
  return list.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 30)
}

function readLogTail(kind, maxLines = 150) {
  const status = runServerStatus(false)
  const logDir = status?.paths?.logDir || path.join(root, 'data', 'logs')
  const file = path.join(logDir, kind === 'backup-check' ? 'backup-check.log' : 'server.log')
  if (!fs.existsSync(file)) return { file, exists: false, lines: [] }
  const content = fs.readFileSync(file, 'utf8')
  const all = content.split(/\r?\n/)
  if (all.length && all[all.length - 1] === '') all.pop()
  return { file, exists: true, lines: all.slice(-Math.max(10, Math.min(1000, maxLines))) }
}

// ---------------------------------------------------------------- SSE & jobs

const sseClients = new Set()
let activeJob = null
let lastJob = null
let activeBrowseChild = null

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of sseClients) {
    try {
      res.write(payload)
    } catch {
      sseClients.delete(res)
    }
  }
}

async function collectStatus(verify = false) {
  const env = readEnvFile()
  const port = Number(env.PORT) || 80
  const mdnsHost = env.MDNS_HOST !== undefined ? env.MDNS_HOST : 'ocpdczoning.local'
  const serverStatus = runServerStatus(verify)
  const health = await probeHealth(port)
  const windows = queryWindowsState()
  return {
    appRoot: root,
    hostname: os.hostname(),
    platform: process.platform,
    nodeVersion: process.versions.node,
    isAdmin: IS_ADMIN,
    lanAddresses: getLanAddresses(),
    port,
    mdnsHost,
    env: {
      PORT: env.PORT || '80',
      BASE_URL: env.BASE_URL || '',
      MDNS_HOST: mdnsHost,
      BACKUP_MIRROR_DIR: env.BACKUP_MIRROR_DIR || '',
      BACKUP_RETENTION: env.BACKUP_RETENTION || '30',
      SESSION_IDLE_MINUTES: env.SESSION_IDLE_MINUTES || '30',
      VERIFY_PUBLIC: env.VERIFY_PUBLIC ?? '1',
    },
    health,
    serverStatus,
    windows,
    backups: listAllBackups(serverStatus),
    activeJob: activeJob
      ? { id: activeJob.id, action: activeJob.action, label: activeJob.label, startedAt: activeJob.startedAt }
      : null,
    lastJob: lastJob
      ? { id: lastJob.id, action: lastJob.action, label: lastJob.label, exitCode: lastJob.exitCode, finishedAt: lastJob.finishedAt }
      : null,
  }
}

async function broadcastStatus() {
  if (sseClients.size === 0) return
  try {
    broadcast('status', await collectStatus(false))
  } catch {
    /* ignore */
  }
}

function startJob(action, label, command, cmdArgs) {
  if (activeJob) {
    return { error: `Another action ("${activeJob.label}") is already running.` }
  }
  const job = {
    id: crypto.randomUUID(),
    action,
    label,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    running: true,
    output: '',
  }
  activeJob = job
  broadcast('job_start', { id: job.id, action, label, startedAt: job.startedAt })

  const child = spawn(command, cmdArgs, {
    cwd: root,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  const onData = (chunk) => {
    const text = chunk.toString('utf8')
    job.output = (job.output + text).slice(-60_000)
    broadcast('log', { id: job.id, text })
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', onData)
  child.on('error', (err) => {
    onData(`\n[error] Failed to start command: ${err.message}\n`)
  })
  child.on('close', (code) => {
    job.running = false
    job.exitCode = code ?? 1
    job.finishedAt = new Date().toISOString()
    lastJob = job
    activeJob = null
    broadcast('job_end', {
      id: job.id,
      action: job.action,
      label: job.label,
      exitCode: job.exitCode,
      finishedAt: job.finishedAt,
    })
    broadcastStatus()
  })
  return { job: { id: job.id, action, label, startedAt: job.startedAt } }
}

function validateBaseUrl(raw) {
  const value = String(raw ?? '').trim()
  if (!value) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'BASE_URL must start with http:// or https:// (for example, http://192.168.1.20:8080), or leave it blank to auto-detect.'
    }
    if (!parsed.hostname) {
      return 'BASE_URL must include a server address (for example, http://192.168.1.20:8080), or leave it blank.'
    }
    return null
  } catch {
    return 'BASE_URL must be a full web address starting with http:// or https:// (for example, http://192.168.1.20:8080), or leave it blank.'
  }
}

function buildActionCommand(action, body = {}) {
  const psBase = ['-NoProfile', '-ExecutionPolicy', 'Bypass']
  const commonDot = `. '${path.join(winDir, 'common.ps1').replace(/'/g, "''")}'`

  switch (action) {
    case 'setup': {
      const baseErr = validateBaseUrl(body.baseUrl)
      if (baseErr) return { error: baseErr }
      const a = [...psBase, '-File', path.join(winDir, 'setup.ps1'), '-Yes']
      if (body.port && Number(body.port) > 0) a.push('-Port', String(Number(body.port)))
      if (body.baseUrl && String(body.baseUrl).trim()) a.push('-BaseUrl', String(body.baseUrl).trim())
      if (body.mirrorDir && String(body.mirrorDir).trim()) a.push('-MirrorDir', String(body.mirrorDir).trim())
      if (body.runAsSystem) a.push('-RunAsSystem')
      return { label: 'Make this PC the Server', command: 'powershell.exe', args: a }
    }
    case 'uninstall': {
      const a = [...psBase, '-File', path.join(winDir, 'uninstall.ps1'), '-Yes']
      if (body.skipBackup) a.push('-SkipBackup')
      return { label: 'Remove this PC as Server', command: 'powershell.exe', args: a }
    }
    case 'start': {
      const cmd = `${commonDot}; $p = Get-AppPort; Write-Step 'Starting OCPDC Zoning server'; Start-ZoningServer; $h = Wait-Health $p 60; if ($h) { Write-Ok "Server is up on port $p." } else { Show-LogTail 30; Stop-WithError "Server did not answer on port $p." }`
      return { label: 'Start Server', command: 'powershell.exe', args: [...psBase, '-Command', cmd] }
    }
    case 'stop': {
      const cmd = `${commonDot}; $p = Get-AppPort; Write-Step 'Stopping OCPDC Zoning server'; Stop-ZoningServer $p; Write-Ok 'Server stopped.'`
      return { label: 'Stop Server', command: 'powershell.exe', args: [...psBase, '-Command', cmd] }
    }
    case 'restart': {
      const cmd = `${commonDot}; $p = Get-AppPort; Write-Step 'Restarting OCPDC Zoning server'; Stop-ZoningServer $p; Write-Ok 'Stopped.'; Start-ZoningServer; $h = Wait-Health $p 60; if ($h) { Write-Ok "Server is back up on port $p." } else { Show-LogTail 30; Stop-WithError "Server did not come back on port $p." }`
      return { label: 'Restart Server', command: 'powershell.exe', args: [...psBase, '-Command', cmd] }
    }
    case 'backup': {
      return {
        label: 'Take Verified Backup',
        command: process.execPath,
        args: ['--no-warnings', path.join(root, 'scripts', 'backup.js'), '--kind', 'manual'],
      }
    }
    case 'verify': {
      return {
        label: 'Verify Backups & Database Status',
        command: process.execPath,
        args: ['--no-warnings', path.join(root, 'scripts', 'server-status.js'), '--verify', '--check'],
      }
    }
    case 'check-backups': {
      return {
        label: 'Run Daily Backup Check',
        command: 'powershell.exe',
        args: [...psBase, '-File', path.join(winDir, 'check-backups.ps1')],
      }
    }
    case 'restore': {
      const file = String(body.file || '').trim()
      if (!file || !fs.existsSync(file) || !file.toLowerCase().endsWith('.db')) {
        return { error: 'Please select a valid .db backup file to restore.' }
      }
      return {
        label: `Restore ${path.basename(file)}`,
        command: 'powershell.exe',
        args: [...psBase, '-File', path.join(winDir, 'restore.ps1'), '-File', file, '-Yes'],
      }
    }
    case 'update': {
      const a = [...psBase, '-File', path.join(winDir, 'update.ps1'), '-Yes']
      if (body.from && String(body.from).trim()) a.push('-From', String(body.from).trim())
      return { label: 'Update Server', command: 'powershell.exe', args: a }
    }
    default:
      return { error: `Unknown action: ${action}` }
  }
}

// ---------------------------------------------------------------- HTTP helpers

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 100_000) reject(new Error('Body too large'))
    })
    req.on('end', () => {
      if (!raw.trim()) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('Invalid JSON'))
      }
    })
    req.on('error', reject)
  })
}

function hasValidToken(req, urlObj) {
  const provided = req.headers['x-manager-token'] || urlObj.searchParams.get('token') || ''
  if (typeof provided !== 'string' || provided.length !== TOKEN.length) return false
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(TOKEN))
}

// ---------------------------------------------------------------- server

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1')

  // Serve HTML GUI at /
  if (req.method === 'GET' && urlObj.pathname === '/') {
    if (!fs.existsSync(htmlPath)) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(`Missing UI file: ${htmlPath}`)
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(fs.readFileSync(htmlPath, 'utf8'))
    return
  }

  // All API endpoints require the per-launch token
  if (!hasValidToken(req, urlObj)) {
    sendJson(res, 401, { error: 'Unauthorized. Open the Server Manager using OCPDC Server Manager.cmd.' })
    return
  }

  // SSE stream
  if (req.method === 'GET' && urlObj.pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    res.write(': connected\n\n')
    sseClients.add(res)
    if (activeJob) {
      res.write(`event: job_start\ndata: ${JSON.stringify({ id: activeJob.id, action: activeJob.action, label: activeJob.label, startedAt: activeJob.startedAt })}\n\n`)
      if (activeJob.output) res.write(`event: log\ndata: ${JSON.stringify({ id: activeJob.id, text: activeJob.output })}\n\n`)
    }
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        clearInterval(heartbeat)
        sseClients.delete(res)
      }
    }, 20_000)
    heartbeat.unref?.()
    req.on('close', () => {
      clearInterval(heartbeat)
      sseClients.delete(res)
    })
    return
  }

  if (req.method === 'GET' && urlObj.pathname === '/api/status') {
    const verify = urlObj.searchParams.get('verify') === '1'
    sendJson(res, 200, await collectStatus(verify))
    return
  }

  if (req.method === 'GET' && urlObj.pathname === '/api/logs') {
    const kind = urlObj.searchParams.get('kind') || 'server'
    const lines = Number(urlObj.searchParams.get('lines')) || 150
    sendJson(res, 200, readLogTail(kind, lines))
    return
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/action') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    const spec = buildActionCommand(String(body.action || ''), body)
    if (spec.error) {
      sendJson(res, 400, { error: spec.error })
      return
    }
    if (!isWindows && spec.command === 'powershell.exe') {
      sendJson(res, 400, { error: 'This action requires Windows.' })
      return
    }
    const result = startJob(String(body.action), spec.label, spec.command, spec.args)
    if (result.error) {
      sendJson(res, 409, { error: result.error })
      return
    }
    sendJson(res, 202, result)
    return
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/settings') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    if (body.PORT !== undefined && body.PORT !== '') {
      const p = Number(body.PORT)
      if (!Number.isInteger(p) || (p !== 80 && (p < 1024 || p > 65535))) {
        sendJson(res, 400, { error: 'PORT must be 80 or a number between 1024 and 65535.' })
        return
      }
    }
    if (body.BASE_URL !== undefined) {
      const baseErr = validateBaseUrl(body.BASE_URL)
      if (baseErr) {
        sendJson(res, 400, { error: baseErr })
        return
      }
    }
    writeEnvValues(body)
    broadcastStatus()
    sendJson(res, 200, { ok: true, env: readEnvFile() })
    return
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/open-folder') {
    if (!isWindows) {
      sendJson(res, 400, { error: 'Only supported on Windows.' })
      return
    }
    const body = await readJsonBody(req).catch(() => ({}))
    const status = runServerStatus(false)
    const dataDir = status?.paths?.dataDir || path.join(root, 'data')
    const defaultMirror = path.join(dataDir, 'backup-mirror')
    const map = {
      root,
      data: dataDir,
      backups: status?.paths?.backupDir || path.join(dataDir, 'backups'),
      mirror: status?.paths?.backupMirrorDir || defaultMirror,
      logs: status?.paths?.logDir || path.join(dataDir, 'logs'),
    }
    const target = map[body.target]
    if (!target) {
      sendJson(res, 400, { error: `Unknown folder target: ${body.target}` })
      return
    }
    let created = false
    if (!fs.existsSync(target)) {
      try {
        fs.mkdirSync(target, { recursive: true })
        created = true
      } catch (err) {
        sendJson(res, 500, { error: `Could not create folder ${target}: ${err.message}` })
        return
      }
    }
    if (body.target === 'mirror' && !status?.paths?.backupMirrorDir) {
      writeEnvValues({ BACKUP_MIRROR_DIR: target })
    }
    spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref()
    sendJson(res, 200, { ok: true, path: target, created })
    return
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/browse-folder') {
    if (!isWindows) {
      sendJson(res, 400, { error: 'Only supported on Windows.' })
      return
    }
    const body = await readJsonBody(req).catch(() => ({}))
    const description = String(body.description || 'Select a folder').replace(/'/g, "''")
    const initialPath = String(body.initialPath || '').trim().replace(/'/g, "''")
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$top = New-Object System.Windows.Forms.Form
$top.Text = 'OCPDC Zoning'
$top.TopMost = $true
$top.ShowInTaskbar = $true
$top.StartPosition = 'CenterScreen'
$top.FormBorderStyle = 'FixedToolWindow'
$top.Width = 1
$top.Height = 1
$top.Opacity = 0
$top.Show()
$top.Activate()
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '${description}'
$dlg.ShowNewFolderButton = $true
if ('${initialPath}' -and (Test-Path '${initialPath}')) { $dlg.SelectedPath = '${initialPath}' }
$result = $dlg.ShowDialog($top)
$top.Close()
$top.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }
`
    if (activeBrowseChild) {
      try {
        activeBrowseChild.kill()
      } catch {
        /* ignore */
      }
      activeBrowseChild = null
    }
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    activeBrowseChild = child
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
    }, 120_000)
    child.on('close', () => {
      clearTimeout(timer)
      if (activeBrowseChild === child) activeBrowseChild = null
      const chosen = stdout.trim()
      if (stderr.trim() && !chosen) {
        sendJson(res, 500, { error: stderr.trim() })
      } else {
        sendJson(res, 200, { path: chosen || null })
      }
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      if (activeBrowseChild === child) activeBrowseChild = null
      sendJson(res, 500, { error: err.message })
    })
    return
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/quit') {
    if (activeBrowseChild) {
      try {
        activeBrowseChild.kill()
      } catch {
        /* ignore */
      }
      activeBrowseChild = null
    }
    for (const client of sseClients) {
      try {
        client.end()
      } catch {
        /* ignore */
      }
    }
    sseClients.clear()
    sendJson(res, 200, { ok: true })
    setTimeout(() => {
      server.close(() => process.exit(0))
      process.exit(0)
    }, 100)
    return
  }

  sendJson(res, 404, { error: 'Not found' })
})

server.listen(requestedPort, '127.0.0.1', () => {
  const { port } = server.address()
  const url = `http://127.0.0.1:${port}/?token=${TOKEN}`
  console.log(`\nOCPDC Zoning — Server Manager`)
  console.log(`  Local UI: ${url}`)
  console.log(`  Admin:    ${IS_ADMIN ? 'yes' : 'no (some actions will ask for admin permission)'}`)
  console.log(`  Close this window (or click "Exit Manager") when done.\n`)
  if (!noOpen && isWindows) {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  }
})
