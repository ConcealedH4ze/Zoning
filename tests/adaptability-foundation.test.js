import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { resolveAsOf, checkTimelineHealth } from '../server/effective.js'
import { permissionsFor } from '../server/auth.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `adapt-foundation-${process.pid}-${Date.now()}`)
const port = 25000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'adapt.db')
const backupDir = path.join(testDir, 'backups')
const assetDir = path.join(testDir, 'assets')

let server
let serverLog = ''
let admin
let za
let encoder
let monitoring

class Client {
  constructor() {
    this.cookie = ''
  }

  async request(endpoint, { method = 'GET', body, headers = {} } = {}) {
    const init = { method, headers: { ...headers } }
    if (this.cookie) init.headers.cookie = this.cookie
    if (body instanceof FormData) {
      init.body = body
    } else if (body !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    const response = await fetch(`${baseUrl}${endpoint}`, init)
    for (const line of response.headers.getSetCookie?.() || []) {
      const [pair] = line.split(';')
      const [name, value] = pair.split('=')
      if (name.trim() === 'laoag_session') this.cookie = `laoag_session=${value}`
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    let json = null
    try {
      json = JSON.parse(buffer.toString('utf8'))
    } catch {
      /* not JSON */
    }
    return { status: response.status, body: json, text: buffer.toString('utf8'), buffer, headers: response.headers }
  }

  get(endpoint) {
    return this.request(endpoint)
  }

  post(endpoint, body) {
    return this.request(endpoint, { method: 'POST', body })
  }
}

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.ok) return
    } catch {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`The test server did not start.\n${serverLog}`)
}

async function registerAndApprove(name, username, role) {
  const client = new Client()
  const reg = await client.post('/api/auth/register', {
    name,
    username,
    password: 'Password123!',
    role,
  })
  assert.equal(reg.status, 201, reg.text)

  const users = await admin.get('/api/users')
  const user = users.body.users.find((u) => u.username === username)
  assert.ok(user, `User ${username} not found`)

  const approved = await admin.post(`/api/users/${user.id}/approve`, {})
  assert.equal(approved.status, 200, approved.text)

  // Sign in to establish active session
  const signin = await client.post('/api/auth/login', {
    username,
    password: 'Password123!',
  })
  assert.equal(signin.status, 200, signin.text)
  return client
}

// 1x1 valid PNG (68 bytes)
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG magic
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR chunk
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
])

// Valid minimal JPEG
const VALID_JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48]),
  Buffer.alloc(50, 0x00),
  Buffer.from([0xff, 0xd9]),
])

// Valid minimal WebP
const VALID_WEBP = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x20, 0x00, 0x00, 0x00]), // size
  Buffer.from('WEBPVP8 ', 'ascii'),
  Buffer.alloc(24, 0x00),
])

before(async () => {
  fs.rmSync(testDir, { recursive: true, force: true })
  fs.mkdirSync(backupDir, { recursive: true })
  fs.mkdirSync(assetDir, { recursive: true })

  server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      BASE_URL: baseUrl,
      DB_PATH: path.relative(root, dbPath),
      BACKUP_DIR: path.relative(root, backupDir),
      ASSET_DIR: path.relative(root, assetDir),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stdout.on('data', (d) => {
    serverLog += d.toString()
  })
  server.stderr.on('data', (d) => {
    serverLog += d.toString()
  })

  await waitForServer()

  // First account is admin
  admin = new Client()
  const regAdmin = await admin.post('/api/auth/register', {
    name: 'Admin User',
    username: 'admin_adapt',
    password: 'Password123!',
    role: 'admin',
  })
  assert.equal(regAdmin.status, 201)

  za = await registerAndApprove('Zoning Admin', 'za_adapt', 'za')
  encoder = await registerAndApprove('Encoder User', 'encoder_adapt', 'encoder')
  monitoring = await registerAndApprove('Monitoring User', 'monitoring_adapt', 'monitoring')
})

after(async () => {
  if (server) {
    server.kill('SIGTERM')
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 4000)
      server.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
  fs.rmSync(testDir, { recursive: true, force: true })
})

test('Phase 1: Permission flags matrix for adaptability', () => {
  const zaPerms = permissionsFor('za')
  assert.equal(zaPerms.canManageTerms, true)
  assert.equal(zaPerms.canManageTemplates, true)
  assert.equal(zaPerms.canManagePrinters, true)
  assert.equal(zaPerms.canPrintOfficial, true)
  assert.equal(zaPerms.canCloseYear, true)
  assert.equal(zaPerms.canViewReports, true)

  const encPerms = permissionsFor('encoder')
  assert.equal(encPerms.canManageTerms, false)
  assert.equal(encPerms.canManageTemplates, false)
  assert.equal(encPerms.canPrintOfficial, false)
  assert.equal(encPerms.canCloseYear, false)
  assert.equal(encPerms.canViewReports, false)
  assert.equal(encPerms.canViewMonitoring, false)
  assert.equal(encPerms.canWriteMonitoring, false)

  const monPerms = permissionsFor('monitoring')
  assert.equal(monPerms.canManageTerms, false)
  assert.equal(monPerms.canManageTemplates, false)
  assert.equal(monPerms.canPrintOfficial, false)
  assert.equal(monPerms.canCloseYear, false)
  assert.equal(monPerms.canViewReports, true)
  // Monitoring is a pure observer on LC/OP/ZC: read, export, report, inspect.
  assert.equal(monPerms.canViewRecords, true)
  assert.equal(monPerms.canEditRecords, false)
  assert.equal(monPerms.canCompleteRecords, false)
  assert.equal(monPerms.canImport, false)
  assert.equal(monPerms.canExport, true)
  assert.equal(monPerms.canViewMonitoring, true)

  const adminPerms = permissionsFor('admin')
  assert.equal(adminPerms.canManageTerms, false)
  assert.equal(adminPerms.canManageTemplates, false)
  assert.equal(adminPerms.canPrintOfficial, false)
  assert.equal(adminPerms.canCloseYear, false)
  assert.equal(adminPerms.canViewReports, false)

})

test('Phase 1: Pure effective-dating resolution with resolveAsOf and checkTimelineHealth', () => {
  const terms = [
    { id: 1, role_key: 'mayor', name: 'Mayor Alpha', effective_from: '2022-07-01', effective_to: '2025-06-30', status: 'active', acting_mode: 'none' },
    { id: 2, role_key: 'mayor', name: 'OIC Beta', effective_from: '2025-01-10', effective_to: '2025-01-20', status: 'active', acting_mode: 'oic' },
    { id: 3, role_key: 'mayor', name: 'Mayor Gamma', effective_from: '2025-07-01', effective_to: null, status: 'active', acting_mode: 'none' },
  ]

  // Normal term resolution
  const res1 = resolveAsOf(terms, '2024-05-15')
  assert.equal(res1.item?.name, 'Mayor Alpha')
  assert.equal(res1.hasGap, false)
  assert.equal(res1.hasOverlap, false)

  // OIC override resolution during overlap period
  const resOic = resolveAsOf(terms, '2025-01-15')
  assert.equal(resOic.item?.name, 'OIC Beta', 'OIC term takes priority during overlap')
  assert.equal(resOic.hasOverlap, true)

  // Reverts back to Mayor Alpha after OIC period
  const resRevert = resolveAsOf(terms, '2025-01-25')
  assert.equal(resRevert.item?.name, 'Mayor Alpha')

  // Open-ended future term
  const resFuture = resolveAsOf(terms, '2027-01-01')
  assert.equal(resFuture.item?.name, 'Mayor Gamma')
  assert.equal(resFuture.hasGap, false)

  // Historical date with gap (before 2022-07-01)
  const resGap = resolveAsOf(terms, '2020-01-01')
  assert.equal(resGap.item, null)
  assert.equal(resGap.hasGap, true)

  // Timeline health check
  const health = checkTimelineHealth(terms, '2025-05-15')
  assert.equal(health.hasOverlaps, true)
  assert.equal(health.overlaps.length, 1)
  // Mayor Alpha expires 2025-06-30 (within 60 days of 2025-05-15)
  assert.ok(health.expiringSoon.some((e) => e.name === 'Mayor Alpha'))
})

test('Phase 1: Asset storage upload limits, signature checking, deduplication and immutability', async () => {
  // 1. ZA uploads valid PNG
  const formPng = new FormData()
  formPng.append('file', new Blob([VALID_PNG], { type: 'image/png' }), 'seal.png')
  const uploadPng = await za.request('/api/assets', { method: 'POST', body: formPng })
  assert.equal(uploadPng.status, 201, uploadPng.text)
  const hash = uploadPng.body.asset.hash
  assert.ok(hash)
  assert.equal(uploadPng.body.asset.mime_type, 'image/png')
  assert.equal(uploadPng.body.asset.file_size, VALID_PNG.length)

  // 2. Fetch asset by hash
  const fetchAsset = await za.get(`/api/assets/${hash}`)
  assert.equal(fetchAsset.status, 200)
  assert.equal(fetchAsset.headers.get('content-type'), 'image/png')
  assert.match(fetchAsset.headers.get('cache-control'), /immutable/)
  assert.equal(fetchAsset.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(fetchAsset.buffer.length, VALID_PNG.length)

  // 3. Upload same PNG again -> Deduplicated, returns existing row with 200 OK
  const uploadDuplicate = await za.request('/api/assets', { method: 'POST', body: formPng })
  assert.equal(uploadDuplicate.status, 200)
  assert.equal(uploadDuplicate.body.asset.hash, hash)
  assert.equal(uploadDuplicate.body.asset.alreadyExisted, true)

  // 4. Upload valid JPEG and WebP
  const formJpg = new FormData()
  formJpg.append('file', new Blob([VALID_JPEG], { type: 'image/jpeg' }), 'mayor.jpg')
  const uploadJpg = await za.request('/api/assets', { method: 'POST', body: formJpg })
  assert.equal(uploadJpg.status, 201)
  assert.equal(uploadJpg.body.asset.mime_type, 'image/jpeg')

  const formWebp = new FormData()
  formWebp.append('file', new Blob([VALID_WEBP], { type: 'image/webp' }), 'logo.webp')
  const uploadWebp = await za.request('/api/assets', { method: 'POST', body: formWebp })
  assert.equal(uploadWebp.status, 201)
  assert.equal(uploadWebp.body.asset.mime_type, 'image/webp')

  // 5. SVG upload is rejected
  const svgBuffer = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>')
  const formSvg = new FormData()
  formSvg.append('file', new Blob([svgBuffer], { type: 'image/svg+xml' }), 'evil.svg')
  const uploadSvg = await za.request('/api/assets', { method: 'POST', body: formSvg })
  assert.equal(uploadSvg.status, 422, 'SVG upload must be rejected')

  // 6. Fake extension (text file claiming to be PNG) is rejected by signature check
  const fakePng = Buffer.from('This is clearly plain text, not a PNG image')
  const formFake = new FormData()
  formFake.append('file', new Blob([fakePng], { type: 'image/png' }), 'fake.png')
  const uploadFake = await za.request('/api/assets', { method: 'POST', body: formFake })
  assert.equal(uploadFake.status, 422, 'Fake PNG with text contents must be rejected')

  // 7. Oversized file (> 2 MB) is rejected
  const oversized = Buffer.alloc(2.5 * 1024 * 1024, 0x00)
  const formOver = new FormData()
  formOver.append('file', new Blob([oversized], { type: 'image/png' }), 'huge.png')
  const uploadOver = await za.request('/api/assets', { method: 'POST', body: formOver })
  assert.equal(uploadOver.status, 422, 'Files > 2 MB must be rejected')

  // 8. Non-ZA users cannot upload assets
  const encUpload = await encoder.request('/api/assets', { method: 'POST', body: formPng })
  assert.equal(encUpload.status, 403, 'Encoder cannot upload assets')

  const monUpload = await monitoring.request('/api/assets', { method: 'POST', body: formPng })
  assert.equal(monUpload.status, 403, 'Monitoring cannot upload assets')

  const adminUpload = await admin.request('/api/assets', { method: 'POST', body: formPng })
  assert.equal(adminUpload.status, 403, 'Admin cannot upload assets')
})
