import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { lcCertificateDates, zcAreaProblem } from '../server/certificateDocuments.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `guards-${process.pid}-${Date.now()}`)
const port = 27000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'guards.db')
const backupDir = path.join(testDir, 'backups')

let server
let serverLog = ''
let admin
let za
let encoder
let barangayId
let classificationId
let grantedLcId

class Client {
  constructor() {
    this.cookie = ''
  }

  async request(endpoint, { method = 'GET', body } = {}) {
    const init = { method, headers: {} }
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
    return { status: response.status, body: json, text: buffer.toString('utf8') }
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

const withDb = (fn) => {
  const connection = new DatabaseSync(dbPath)
  try {
    connection.exec('PRAGMA busy_timeout = 4000')
    return fn(connection)
  } finally {
    connection.close()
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
  throw new Error(`The guard-test server did not start.\n${serverLog}`)
}

async function createStaff(username, name, role) {
  const pending = new Client()
  const registered = await pending.post('/api/auth/register', {
    name,
    username,
    password: 'InitialPass123!',
    role,
  })
  assert.equal(registered.status, 201, registered.text)
  const listed = await admin.get('/api/users')
  const account = listed.body.users.find((entry) => entry.username === username)
  assert.ok(account, `${username} was not listed`)
  const approved = await admin.post(`/api/users/${account.id}/approve`, {})
  assert.equal(approved.status, 200, approved.text)
  const client = new Client()
  const login = await client.post('/api/auth/login', { username, password: 'InitialPass123!' })
  assert.equal(login.status, 200, login.text)
  return client
}

function lcBody(docNo, overrides = {}) {
  return {
    doc_no: docNo,
    doc_date: '2026-01-05',
    owner_name: 'Guard Owner',
    barangay_id: barangayId,
    classification_id: classificationId,
    land_area: '100',
    lot_no: `LOT-${docNo}`,
    project_type: 'Residential',
    ...overrides,
  }
}

const opBody = (docNo, overrides = {}) => ({
  doc_no: docNo,
  date_issued: '2026-11-01',
  owner_name: 'Guard Owner',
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
    name: 'Guard Administrator',
    username: 'guard_admin',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)

  za = await createStaff('guard_za', 'Guard ZA', 'za')
  encoder = await createStaff('guard_encoder', 'Guard Encoder', 'encoder')

  const barangay = await encoder.post('/api/barangays', { number: '77', name: 'Guard Barangay' })
  assert.equal(barangay.status, 201, barangay.text)
  barangayId = barangay.body.barangay.id
  const lookups = await encoder.get('/api/lookups')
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

test('an OP only links a complete, granted, non-expired LC', async () => {
  const granted = await za.post('/api/lc', lcBody('LC-GUARD-0001', { decision: 'Granted' }))
  assert.equal(granted.status, 201, granted.text)
  assert.equal(granted.body.record.status, 'complete', granted.text)
  grantedLcId = granted.body.record.id

  const accepted = await encoder.post('/api/op', opBody('OP-GUARD-0001', { lc_id: grantedLcId }))
  assert.equal(accepted.status, 201, accepted.text)
  assert.equal(accepted.body.record.status, 'complete', accepted.text)

  const deniedLc = await za.post('/api/lc', lcBody('LC-GUARD-DENIED', { decision: 'Denied' }))
  assert.equal(deniedLc.status, 201, deniedLc.text)
  const denied = await encoder.post('/api/op', opBody('OP-GUARD-DENIED', { lc_id: deniedLc.body.record.id }))
  assert.equal(denied.status, 422, denied.text)
  assert.match(denied.body.fieldErrors.lc_id, /denied/i)

  const pendingLc = await encoder.post('/api/lc', lcBody('LC-GUARD-PENDING'))
  assert.equal(pendingLc.status, 201, pendingLc.text)
  const pending = await encoder.post('/api/op', opBody('OP-GUARD-PENDING', { lc_id: pendingLc.body.record.id }))
  assert.equal(pending.status, 422, pending.text)
  assert.match(pending.body.fieldErrors.lc_id, /no decision/i)

  const oldLc = await za.post(
    '/api/lc',
    lcBody('LC-GUARD-OLD', { doc_date: '2025-09-01', decision: 'Granted' }),
  )
  assert.equal(oldLc.status, 201, oldLc.text)
  const expired = await encoder.post('/api/op', opBody('OP-GUARD-OLD', { lc_id: oldLc.body.record.id }))
  assert.equal(expired.status, 422, expired.text)
  assert.match(expired.body.fieldErrors.lc_id, /one year/i)

  const manual = await encoder.post(
    '/api/op',
    opBody('OP-GUARD-MANUAL', { manual_override: true, lc_no: 'LC-LEGACY-9' }),
  )
  assert.equal(manual.status, 201, manual.text)
  assert.equal(manual.body.record.status, 'complete', manual.text)
  assert.equal(manual.body.record.lc_id, null)

  const lookup = await encoder.get(`/api/lc/lookup?q=LC-GUARD-0001&op_date=2026-11-01`)
  assert.equal(lookup.status, 200, lookup.text)
  const row = lookup.body.rows.find((entry) => entry.id === grantedLcId)
  assert.ok(row, lookup.text)
  assert.equal(row.decision_state, 'Granted')
  assert.equal(row.linkable, true, JSON.stringify(row))

  const deniedLookup = await encoder.get(`/api/lc/lookup?q=LC-GUARD-DENIED&op_date=2026-11-01`)
  const deniedRow = deniedLookup.body.rows.find((entry) => entry.id === deniedLc.body.record.id)
  assert.equal(deniedRow.decision_state, 'Denied')
  assert.equal(deniedRow.linkable, false)
  assert.match(deniedRow.link_reason, /denied/i)
})

test('Zoning Certificate area arithmetic blocks completion and printing', async () => {
  const created = await za.post('/api/zc', {
    doc_no: 'ZC-GUARD-0001',
    registered_owner: 'Guard ZC Owner',
    lot_no: 'LOT-GUARD-ZC',
    total_area: '100.00',
    barangay_id: barangayId,
    date_issued: '2026-02-01',
    areas: [{ classification_id: classificationId, area: '50.00' }],
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.status, 'draft', '50 of 100 cannot complete')

  const reloaded = await encoder.get(`/api/zc/${created.body.record.id}`)
  assert.equal(reloaded.status, 200, reloaded.text)
  const fixed = await encoder.patch(`/api/zc/${created.body.record.id}/merge`, {
    version: reloaded.body.record.version,
    changes: {
      areas: {
        from: reloaded.body.record.areas,
        to: [{ classification_id: classificationId, area: '100.00' }],
      },
    },
  })
  assert.equal(fixed.status, 200, fixed.text)
  assert.equal(fixed.body.record.status, 'complete', fixed.text)

  assert.match(zcAreaProblem({ total_area: 100, area_to_classify: null, areas: [{ area: 40 }] }), /adds up/)
  assert.match(zcAreaProblem({ total_area: 0, areas: [] }), /more than 0/)
  assert.match(
    zcAreaProblem({ total_area: 100, area_to_classify: 120, areas: [] }),
    /bigger than the total/,
  )
  assert.equal(zcAreaProblem({ total_area: 100, area_to_classify: null, areas: [{ area: 100 }] }), null)
})

test('zero areas and future dates keep new records as drafts', async () => {
  const zero = await encoder.post('/api/lc', lcBody('LC-GUARD-ZERO', { land_area: '0' }))
  assert.equal(zero.status, 201, zero.text)
  assert.equal(zero.body.record.status, 'draft', zero.text)

  const future = await za.post(
    '/api/lc',
    lcBody('LC-GUARD-2099', { doc_date: '2099-01-01', decision: 'Granted' }),
  )
  assert.equal(future.status, 201, future.text)
  assert.equal(future.body.record.status, 'draft', future.text)
})

test('editing a complete record to a future date is refused', async () => {
  const created = await za.post('/api/lc', lcBody('LC-GUARD-EDIT', { decision: 'Granted' }))
  assert.equal(created.status, 201, created.text)
  const record = created.body.record
  const edited = await za.put(`/api/lc/${record.id}`, {
    doc_no: record.doc_no,
    doc_date: '2099-01-01',
    owner_name: record.owner_name,
    barangay_id: record.barangay_id,
    classification_id: record.classification_id,
    land_area: record.land_area,
    lot_no: record.lot_no,
    project_type: record.project_type,
    decision: 'Granted',
    version: record.version,
  })
  assert.equal(edited.status, 422, edited.text)
})

test('duplicate receipt numbers are reported for the collection', async () => {
  const payments = [{ or_no: 'OR-GUARD-1', or_date: '2026-03-01', amount: '75.00' }]
  const first = await za.post('/api/lc', lcBody('LC-GUARD-OR-1', { decision: 'Granted', payments }))
  assert.equal(first.status, 201, first.text)
  const second = await za.post('/api/lc', lcBody('LC-GUARD-OR-2', { decision: 'Granted', payments }))
  assert.equal(second.status, 201, second.text)

  const report = await za.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  assert.ok(report.body.receipts, report.text)
  assert.ok(report.body.receipts.duplicateTotal >= 75, report.text)
  const duplicate = report.body.receipts.duplicates.find((entry) => entry.or_no === 'OR-GUARD-1')
  assert.ok(duplicate, report.text)
  assert.equal(duplicate.records.length, 2)
  assert.deepEqual(
    duplicate.records.map((entry) => entry.recordId).sort((a, b) => a - b),
    [first.body.record.id, second.body.record.id].sort((a, b) => a - b),
  )
})

test('the LC receipt date round-trips and falls back to the issue date', async () => {
  const created = await za.post(
    '/api/lc',
    lcBody('LC-GUARD-RECEIPT', {
      decision: 'Granted',
      doc_date: '2026-04-10',
      date_received: '2026-04-08',
    }),
  )
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.date_received, '2026-04-08', created.text)

  const reloaded = await za.get(`/api/lc/${created.body.record.id}`)
  assert.equal(reloaded.status, 200, reloaded.text)
  assert.equal(reloaded.body.record.date_received, '2026-04-08')
  assert.deepEqual(lcCertificateDates(reloaded.body.record), {
    receipt: '2026-04-08',
    issue: '2026-04-10',
  })
  assert.deepEqual(lcCertificateDates({ doc_date: '2026-04-10', date_received: null }), {
    receipt: '2026-04-10',
    issue: '2026-04-10',
  })

  const later = await za.post(
    '/api/lc',
    lcBody('LC-GUARD-RECEIPT-BAD', { decision: 'Granted', date_received: '2026-04-11' }),
  )
  assert.equal(later.status, 422, later.text)
})

test('legacy zero-area certificates still show a consistency check', async () => {
  const created = await za.post('/api/zc', {
    doc_no: 'ZC-GUARD-LEGACY',
    registered_owner: 'Legacy Area Owner',
    lot_no: 'LOT-GUARD-LEGACY',
    total_area: '80.00',
    barangay_id: barangayId,
    date_issued: '2026-07-01',
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.status, 'complete', created.text)

  // Simulate a row saved before the guard existed.
  withDb((database) => {
    database.prepare('UPDATE zoning_certificates SET total_area = 0 WHERE id = ?').run(created.body.record.id)
  })

  const checks = await za.get(`/api/checks?module=zc&recordId=${created.body.record.id}`)
  assert.equal(checks.status, 200, checks.text)
  assert.ok(
    checks.body.items.some((item) => item.kind === 'zc_area'),
    checks.text,
  )
})
