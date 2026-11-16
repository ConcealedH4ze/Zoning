import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `features-${process.pid}-${Date.now()}`)
const port = 23000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'features.db')
const backupDir = path.join(testDir, 'backups')

let server
let serverLog = ''
let admin
let za
let encoder
let barangayId
let classificationId
let seq = 0

const nextDoc = (prefix) => {
  seq += 1
  return `${prefix}-${String(seq).padStart(4, '0')}`
}

class Client {
  constructor() {
    this.cookie = ''
  }

  async request(endpoint, { method = 'GET', body, headers = {} } = {}) {
    const init = { method, headers: { ...headers } }
    if (this.cookie) init.headers.cookie = this.cookie
    if (body !== undefined) {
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

  put(endpoint, body) {
    return this.request(endpoint, { method: 'PUT', body })
  }

  patch(endpoint, body) {
    return this.request(endpoint, { method: 'PATCH', body })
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
  throw new Error(`The feature-test server did not start.\n${serverLog}`)
}

async function approve(username, name, role) {
  const pending = new Client()
  const registration = await pending.post('/api/auth/register', {
    name,
    username,
    password: 'InitialPass123!',
    role,
  })
  assert.equal(registration.status, 201, registration.text)
  const listed = await admin.get('/api/users')
  assert.equal(listed.status, 200, listed.text)
  const account = listed.body.users.find((entry) => entry.username === username)
  assert.ok(account, `${username} was not listed.`)
  const approved = await admin.post(`/api/users/${account.id}/approve`, {})
  assert.equal(approved.status, 200, approved.text)
  const client = new Client()
  const login = await client.post('/api/auth/login', { username, password: 'InitialPass123!' })
  assert.equal(login.status, 200, login.text)
  return client
}

const lcPayload = (overrides = {}) => ({
  doc_no: nextDoc('LC-FEAT'),
  doc_date: '2026-03-04',
  owner_name: 'Feature Owner',
  barangay_id: barangayId,
  classification_id: classificationId,
  land_area: '120.50',
  lot_no: 'LOT-FEAT',
  project_type: 'Residential House',
  ...overrides,
})

before(async () => {
  fs.rmSync(testDir, { recursive: true, force: true })
  fs.mkdirSync(backupDir, { recursive: true })
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      BASE_URL: baseUrl,
      DB_PATH: path.relative(root, dbPath),
      BACKUP_DIR: path.relative(root, backupDir),
      BACKUP_RETENTION: '5',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stdout.on('data', (chunk) => {
    serverLog += chunk.toString()
  })
  server.stderr.on('data', (chunk) => {
    serverLog += chunk.toString()
  })
  await waitForServer()

  admin = new Client()
  const setup = await admin.post('/api/auth/register', {
    name: 'Feature Administrator',
    username: 'feature_admin',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)

  za = await approve('feature_za', 'Feature ZA', 'za')
  encoder = await approve('feature_encoder', 'Feature Encoder', 'encoder')

  const barangay = await encoder.post('/api/barangays', { number: '77', name: 'Feature Barangay' })
  assert.equal(barangay.status, 201, barangay.text)
  barangayId = barangay.body.barangay.id
  const lookups = await encoder.get('/api/lookups')
  assert.equal(lookups.status, 200, lookups.text)
  classificationId = lookups.body.classifications[0].id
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

test('Receipt rows keep the legacy OR summary and feed the reports', async () => {
  const created = await encoder.post(
    '/api/lc',
    lcPayload({
      payments: [
        { or_no: 'OR-100', or_date: '2026-03-05', amount: '1000.00' },
        { or_no: 'OR-101', or_date: '2026-03-06', amount: '500.50' },
      ],
    }),
  )
  assert.equal(created.status, 201, created.text)
  const record = created.body.record
  assert.equal(record.status, 'complete')
  assert.equal(record.payments.length, 2)
  assert.equal(record.or_no, 'OR-100 / OR-101')
  assert.equal(record.or_date, '2026-03-05')
  assert.equal(record.amount_paid, 1500.5)
  assert.deepEqual(record.payment_warnings, [])

  const report = await za.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  assert.ok(report.body.grandTotal >= 1500.5, report.text)

  // Replacing the rows updates the legacy columns in the same save.
  const replaced = await encoder.put(`/api/lc/${record.id}`, {
    ...lcPayload({ doc_no: record.doc_no, payments: [{ or_no: 'OR-200', or_date: '2026-04-01', amount: '700' }] }),
    version: record.version,
  })
  assert.equal(replaced.status, 200, replaced.text)
  assert.equal(replaced.body.record.payments.length, 1)
  assert.equal(replaced.body.record.or_no, 'OR-200')
  assert.equal(replaced.body.record.amount_paid, 700)

  // Zoning certificates hold receipts without an OR date column.
  const zc = await encoder.post('/api/zc', {
    doc_no: nextDoc('ZC-FEAT'),
    registered_owner: 'Feature ZC Owner',
    total_area: '80',
    barangay_id: barangayId,
    date_issued: '2026-03-07',
    payments: [{ or_no: 'OR-300', or_date: '2026-03-07', amount: '250.25' }],
  })
  assert.equal(zc.status, 201, zc.text)
  assert.equal(zc.body.record.amount_paid, 250.25)
  assert.equal(zc.body.record.or_no, 'OR-300')
})

test('A QR token verifies publicly, then reports revocation and replacement', async () => {
  const created = await za.post('/api/lc', lcPayload({ decision: 'Granted' }))
  assert.equal(created.status, 201, created.text)
  const record = created.body.record

  const qr = await encoder.get(`/api/lc/${record.id}/qr`)
  assert.equal(qr.status, 200, qr.text)
  assert.equal(qr.body.content, `${baseUrl}/v/${qr.body.token}`)
  assert.notEqual(qr.body.content, `${baseUrl}/verify/lc/${record.id}`)

  const publicClient = new Client()
  const valid = await publicClient.get(`/api/verify/t/${qr.body.token}`)
  assert.equal(valid.status, 200, valid.text)
  assert.equal(valid.body.valid, true)
  assert.equal(valid.body.docNo, record.doc_no)

  const missing = await publicClient.get('/api/verify/t/does-not-exist')
  assert.equal(missing.status, 404, missing.text)
  assert.equal(missing.body.status, 'not_found')

  const revoked = await za.post(`/api/qr/lc/${record.id}/revoke`, { reason: 'Wrong certificate attached' })
  assert.equal(revoked.status, 200, revoked.text)
  const afterRevoke = await publicClient.get(`/api/verify/t/${qr.body.token}`)
  assert.equal(afterRevoke.status, 200, afterRevoke.text)
  assert.equal(afterRevoke.body.valid, false)
  assert.equal(afterRevoke.body.status, 'revoked')
  assert.equal(afterRevoke.body.docNo, undefined)

  const replaced = await za.post(`/api/qr/lc/${record.id}/replace`, { reason: 'Reissued after withdrawal' })
  assert.equal(replaced.status, 200, replaced.text)
  // A withdrawn code stays withdrawn; the new code is the active one.
  const oldCode = await publicClient.get(`/api/verify/t/${qr.body.token}`)
  assert.equal(oldCode.body.status, 'revoked')
  const newCode = await publicClient.get(`/api/verify/t/${replaced.body.token.token}`)
  assert.equal(newCode.body.valid, true)
  assert.equal(newCode.body.docNo, record.doc_no)

  // The older id-based link still verifies for the office network.
  const legacy = await publicClient.get(`/api/verify/lc/${record.id}`)
  assert.equal(legacy.status, 200, legacy.text)
  assert.equal(legacy.body.valid, true)

  // Reissuing a live code marks the old one superseded rather than revoked.
  const second = await za.post('/api/lc', lcPayload({ decision: 'Granted' }))
  assert.equal(second.status, 201, second.text)
  const secondQr = await za.get(`/api/lc/${second.body.record.id}/qr`)
  const reissue = await za.post(`/api/qr/lc/${second.body.record.id}/replace`, { reason: 'New print run' })
  assert.equal(reissue.status, 200, reissue.text)
  const superseded = await publicClient.get(`/api/verify/t/${secondQr.body.token}`)
  assert.equal(superseded.body.status, 'superseded')
  assert.equal(superseded.body.valid, false)
})

test('A certificate PDF follows role rules and every print is logged', async () => {
  const created = await encoder.post('/api/lc', lcPayload())
  assert.equal(created.status, 201, created.text)
  const record = created.body.record

  const preview = await encoder.get(`/api/printing/lc/${record.id}/preview`)
  assert.equal(preview.status, 200, preview.text)
  assert.equal(preview.body.printCount, 0)
  assert.ok(preview.body.fields.some((field) => field.key === 'doc_no'))
  assert.ok(preview.body.fields.some((field) => field.isQr))

  const first = await encoder.post(`/api/printing/lc/${record.id}/pdf`, {})
  assert.equal(first.status, 200, first.text)
  assert.match(first.headers.get('content-type'), /application\/pdf/)
  assert.equal(first.buffer.subarray(0, 5).toString(), '%PDF-')

  const again = await encoder.post(`/api/printing/lc/${record.id}/pdf`, {})
  assert.equal(again.status, 403, again.text)

  const noReason = await za.post(`/api/printing/lc/${record.id}/pdf`, {})
  assert.equal(noReason.status, 422, noReason.text)

  const reprint = await za.post(`/api/printing/lc/${record.id}/pdf`, { reason: 'Damaged copy' })
  assert.equal(reprint.status, 200, reprint.text)
  assert.equal(reprint.buffer.subarray(0, 5).toString(), '%PDF-')

  const after = await za.get(`/api/printing/lc/${record.id}/preview`)
  assert.equal(after.body.printCount, 2)
  assert.equal(after.body.lastPrint.reason, 'Damaged copy')

  const calibration = await za.get(`/api/printing/lc/${record.id}/calibration`)
  assert.equal(calibration.status, 200, calibration.text)
  assert.match(calibration.headers.get('content-type'), /application\/pdf/)
})

test('Only the ZA sets the office-wide certificate template', async () => {
  const layoutsForEncoder = await encoder.get('/api/printing/layouts')
  assert.equal(layoutsForEncoder.status, 403, layoutsForEncoder.text)

  const layoutsForZa = await za.get('/api/printing/layouts')
  assert.equal(layoutsForZa.status, 200, layoutsForZa.text)
  assert.equal(layoutsForZa.body.canTune, true)

  const denied = await encoder.patch('/api/printing/layouts/lc/fields/0', { x: 30 })
  assert.equal(denied.status, 403, denied.text)

  const accepted = await za.patch('/api/printing/layouts/lc/fields/0', { x: 30 })
  assert.equal(accepted.status, 200, accepted.text)
  assert.equal(accepted.body.field.x, 30)

  // Every role prints the layout the ZA saved, not a per-user copy.
  const created = await encoder.post('/api/lc', lcPayload())
  assert.equal(created.status, 201, created.text)
  const preview = await encoder.get(`/api/printing/lc/${created.body.record.id}/preview`)
  assert.equal(preview.status, 200, preview.text)
  assert.equal(preview.body.fields[0].xMm, 30)
  assert.equal(preview.body.canTune, false)
})

test('Reports export the workbook layout and the review queue is ZA-only', async () => {
  const report = await za.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  assert.equal(report.body.monthly.length, 12)
  assert.ok(Array.isArray(report.body.barangays.rows))
  assert.ok(report.body.reconciliation.allTimeTotal >= report.body.reconciliation.yearTotal)

  const workbook = await za.get('/api/reports/export?module=lc&year=2026')
  assert.equal(workbook.status, 200, workbook.text)
  assert.match(workbook.headers.get('content-type'), /spreadsheetml/)
  assert.equal(workbook.buffer.subarray(0, 2).toString(), 'PK')

  const encoderExport = await encoder.get('/api/reports/export?module=lc&year=2026')
  assert.equal(encoderExport.status, 403, encoderExport.text)

  const queue = await za.get('/api/review?status=open')
  assert.equal(queue.status, 200, queue.text)
  assert.ok(Array.isArray(queue.body.items))
  assert.ok(queue.body.counts && typeof queue.body.counts.open === 'number')

  // Every record role can read the queue; only the ZA can decide an item.
  const encoderQueue = await encoder.get('/api/review?status=open')
  assert.equal(encoderQueue.status, 200, encoderQueue.text)
  const encoderAccept = await encoder.post('/api/review/999999/accept', { value: 'x' })
  assert.equal(encoderAccept.status, 403, encoderAccept.text)

  const unknown = await za.post('/api/review/999999/accept', { value: 'x' })
  assert.equal(unknown.status, 404, unknown.text)
})
