import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import cookieParser from 'cookie-parser'
import { config, formatOrigin, isPrivateAddress, lanAddress, qrBaseUrl } from './config.js'
import { startMdnsResponder } from './mdns.js'
import { db } from './db.js'
import { cleanupSessions, requireAuth } from './auth.js'
import { closeAllLiveClients, liveEventsHandler, liveEventsMiddleware } from './events.js'
import { cleanupImports } from './excel.js'
import { cleanupQrScans } from './qr.js'
import { backupHealth, startBackupScheduler } from './backup.js'
import { HttpError, wrap } from './util.js'
import accounts from './routes/accounts.js'
import users from './routes/users.js'
import settings from './routes/settings.js'
import dashboard from './routes/dashboard.js'
import admin from './routes/admin.js'
import audit from './routes/audit.js'
import verify from './routes/verify.js'
import backups from './routes/backups.js'
import printing from './routes/printing.js'
import signatories from './routes/signatories.js'
import reports from './routes/reports.js'
import review from './routes/review.js'
import checks from './routes/checks.js'
import za from './routes/za.js'
import qr from './routes/qr.js'
import find from './routes/find.js'
import registry from './routes/registry.js'
import assets from './routes/assets.js'
import exportsRoutes from './routes/exports.js'
import { recordRoutes } from './routes/records.js'

const app = express()
app.disable('x-powered-by')
if (config.trustProxy) app.set('trust proxy', 1)

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'",
  )
  next()
})

app.use(express.json({ limit: '2mb' }))
app.use(cookieParser())

// A browser sends Origin on state-changing requests. Refuse writes that a
// page on another site initiated, without breaking curl or LAN tools (no Origin).
if (process.env.ENFORCE_ORIGIN !== '0') {
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next()
    const origin = req.get('origin')
    if (!origin) return next()
    let host = ''
    let originName = ''
    try {
      const parsed = new URL(origin)
      host = parsed.host
      originName = parsed.hostname
    } catch {
      host = ''
    }
    const loopback = (name) => name === 'localhost' || name === '127.0.0.1' || name === '::1'
    const targetName = String(req.get('host') || '').replace(/:\d+$/, '')
    // In development Vite proxies /api from another loopback port, so the two
    // loopback names may differ. A non-loopback Origin is still refused.
    const localDevelopment = loopback(originName) && loopback(targetName)
    if (!host || (host !== req.get('host') && !localDevelopment)) {
      return next(new HttpError(403, 'Requests from another site are not allowed.', { code: 'bad_origin' }))
    }
    next()
  })
}

// Shared office PCs and proxies must never cache authenticated API JSON.
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

app.get('/api/health', (req, res) => {
  const address = req.ip || req.socket?.remoteAddress || ''
  const payload = {
    ok: true,
    app: 'OCPDC Zoning',
    time: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
  }
  // Operational details (DB size, backup age) stay on the private/VPN network.
  if (isPrivateAddress(address)) {
    let dbSizeBytes = null
    try {
      dbSizeBytes = fs.statSync(config.dbPath).size
    } catch {
      /* the database file is created on first use */
    }
    const backup = backupHealth()
    payload.dbSizeBytes = dbSizeBytes
    payload.backupOk = !backup.stale && !backup.error && !backup.mirrorError
    payload.backupAgeHours = backup.ageHours
  }
  res.json(payload)
})

app.get('/api/events', requireAuth, liveEventsHandler)
app.use(liveEventsMiddleware)

app.use('/api/auth', accounts)
app.use('/api/users', users)
app.use('/api', settings)
app.use('/api/dashboard', dashboard)
app.use('/api/admin', admin)
app.use('/api/admin/backups', backups)
app.use('/api/audit', audit)
app.use('/api/verify', verify)
app.use('/api/printing', printing)
app.use('/api/signatories', signatories)
app.use('/api/reports', reports)
app.use('/api/review', review)
app.use('/api/checks', checks)
app.use('/api/za', za)
app.use('/api/qr', qr)
app.use('/api/assets', assets)
app.use('/api', exportsRoutes)
app.use('/api/registry', registry)
app.use('/api/lc', recordRoutes('lc'))
app.use('/api/op', recordRoutes('op'))
app.use('/api/zc', recordRoutes('zc'))
app.use('/api/monitoring', recordRoutes('monitoring'))
// Mounted last because its router-level guard refuses Monitoring: every
// /api/* request reaching it must already have been handled by the routers above.
app.use('/api', find)

app.get(
  '/q/:code',
  wrap(async (req, res) => {
    const address = req.ip || req.socket?.remoteAddress || ''
    if (!isPrivateAddress(address)) {
      throw new HttpError(403, 'Verification is available only inside the LGU Laoag network.', { code: 'lan_only' })
    }
    const code = String(req.params.code || '').trim()
    const legacy = db.prepare('SELECT module, record_id FROM legacy_qr WHERE legacy_value = ? LIMIT 1').get(code)
    if (legacy) {
      return res.redirect(302, `/verify/${legacy.module}/${legacy.record_id}`)
    }
    const match = code.match(/^(lc|op|zc)-(\d+)$/i)
    if (match) {
      return res.redirect(302, `/verify/${match[1].toLowerCase()}/${match[2]}`)
    }
    return res.redirect(302, `/verify?code=${encodeURIComponent(code)}`)
  }),
)

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpoint not found.' })
})

const indexHtml = path.join(config.distDir, 'index.html')
if (fs.existsSync(config.distDir)) {
  app.use('/assets', express.static(path.join(config.distDir, 'assets'), { maxAge: '30d', immutable: true }))
  app.use(express.static(config.distDir, { index: false, maxAge: 0 }))
}

app.get('/v/:token', (req, res, next) => {
  // The public verification page is part of the SPA; keep it out of search.
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  const index = path.join(config.distDir, 'index.html')
  if (!fs.existsSync(index)) return next()
  res.setHeader('Cache-Control', 'no-store, must-revalidate')
  res.sendFile(index)
})

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next()
  // Hashed assets are immutable, but the HTML shell must never be reused: a
  // cached shell keeps loading an old bundle after a rebuild.
  res.setHeader('Cache-Control', 'no-store, must-revalidate')
  if (!fs.existsSync(indexHtml)) {
    res.status(200).type('html').send(`<!doctype html>
      <html><head><meta charset="utf-8"><title>OCPDC Zoning — City of Laoag</title>
      <style>body{font-family:system-ui,sans-serif;background:#faf9f6;color:#1b1a17;display:grid;place-items:center;height:100vh;margin:0}
      div{max-width:520px;padding:32px;border:1px solid #e5e2da;background:#fff;border-radius:10px}
      code{background:#f2f0e9;padding:2px 6px;border-radius:4px}</style></head>
      <body><div><h1 style="font-size:20px;margin:0 0 12px">OCPDC Zoning</h1>
      <p style="color:#605c53;line-height:1.6">The server is running. The web interface has not been built yet.</p>
      <p style="color:#605c53;line-height:1.6">Run <code>npm run build</code> once, then restart with <code>npm start</code>. For development, open the Vite address printed by <code>npm run dev</code>.</p></div></body></html>`)
    return
  }
  res.sendFile(indexHtml)
})

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  let status = err instanceof HttpError ? err.status : 500
  let message = err instanceof HttpError ? err.message : 'Something went wrong on the server.'
  let extra = err instanceof HttpError ? err.extra : {}
  if (err.name === 'MulterError') {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400
    message =
      err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large (maximum 15 MB).' : 'The file could not be uploaded.'
    extra = {}
  } else if (err.type === 'entity.parse.failed') {
    status = 400
    message = 'The request body is not valid JSON.'
    extra = {}
  }
  if (status >= 500) console.error('[api]', err)
  res.status(status).json({ error: message, ...extra })
})

cleanupSessions()
cleanupImports()
cleanupQrScans()
setInterval(cleanupSessions, 60 * 60 * 1000).unref()
setInterval(cleanupImports, 60 * 60 * 1000).unref()
setInterval(cleanupQrScans, 60 * 60 * 1000).unref()
startBackupScheduler({
  info: (...args) => console.log(...args),
  error: (...args) => console.error(...args),
})

function lanAddresses() {
  const addresses = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address)
    }
  }
  return addresses
}

function preflight() {
  const problems = []
  if (!config.baseUrl) {
    if (!lanAddress()) {
      problems.push('No LAN address was found: QR codes will contain localhost and will not open on a phone. Set BASE_URL.')
    }
  } else {
    try {
      const host = new URL(config.baseUrl).hostname.toLowerCase()
      const known = ['localhost', '127.0.0.1', ...lanAddresses(), ...(config.mdnsHost ? [config.mdnsHost] : [])]
      if (!known.includes(host)) problems.push(`BASE_URL host ${host} is not an address of this computer (${known.join(', ')}).`)
    } catch {
      problems.push('BASE_URL is not a valid URL.')
    }
  }
  if (config.trustProxy && (!config.baseUrl || !config.baseUrl.startsWith('https://'))) {
    problems.push('TRUST_PROXY=1 is set, but BASE_URL is not https:// — confirm the reverse proxy terminates HTTPS so session cookies are marked Secure.')
  }
  for (const [label, dir] of [
    ['Data', config.dataDir],
    ['Backup', config.backupDir],
    ['Mirror', config.backupMirrorDir],
  ]) {
    if (!dir) continue
    try {
      fs.accessSync(dir, fs.constants.W_OK)
    } catch {
      problems.push(`${label} folder is not writable: ${dir}`)
    }
  }
  const health = backupHealth()
  if (health.stale) problems.push('No verified backup is recent. Check Settings → Database & backups.')
  if (health.mirrorError) problems.push(`The backup mirror copy failed: ${health.mirrorError}`)
  return problems
}

const hostIsLocalOnly = config.host === '127.0.0.1' || config.host === 'localhost' || config.host === '::1'
let mdns = null

const server = app.listen(config.port, config.host, () => {
  if (config.mdnsHost && !hostIsLocalOnly) {
    mdns = startMdnsResponder(config.mdnsHost)
  }
  const addresses = lanAddresses()
  console.log(`\nOCPDC Zoning — City of Laoag`)
  console.log(`  Local:   ${formatOrigin('http', 'localhost', config.port)}`)
  if (mdns) console.log(`  Office:  ${formatOrigin('http', mdns.hostname, config.port)} (mDNS)`)
  for (const address of addresses) console.log(`  Network: ${formatOrigin('http', address, config.port)}`)
  console.log(`  QR links: ${qrBaseUrl()}${config.baseUrl ? ' (BASE_URL)' : ' (auto-detected; set BASE_URL to change it)'}`)
  console.log(`  Database: ${config.dbPath}`)
  console.log(`  Backups:  ${config.backupDir}${config.backupMirrorDir ? ` (mirror ${config.backupMirrorDir})` : ''}`)
  const problems = preflight()
  if (problems.length) {
    console.warn('\nStartup checks need attention:')
    for (const problem of problems) console.warn(`  - ${problem}`)
    console.warn('')
  } else {
    console.log('  Startup checks: ok\n')
  }
})

const shutdown = () => {
  mdns?.stop()
  closeAllLiveClients()
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
// Started by scripts/serve.js: when the supervisor stops or is killed, the IPC
// channel closes and the server shuts down instead of being left orphaned.
if (process.send) process.on('disconnect', shutdown)
