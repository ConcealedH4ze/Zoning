import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `workflow-${process.pid}-${Date.now()}`)
const port = 25000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'workflow.db')
const backupDir = path.join(testDir, 'backups')

let server
let serverLog = ''
let admin
let za
let encoder
let encoderId
let barangayId
let classificationId
let lcId
let opId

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

  del(endpoint) {
    return this.request(endpoint, { method: 'DELETE' })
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
  throw new Error(`The workflow-test server did not start.\n${serverLog}`)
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
  return { client, id: account.id }
}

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
    name: 'Workflow Administrator',
    username: 'workflow_admin',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)

  const zaAccount = await createStaff('workflow_za', 'Workflow ZA', 'za')
  za = zaAccount.client
  const encoderAccount = await createStaff('workflow_encoder', 'Workflow Encoder', 'encoder')
  encoder = encoderAccount.client
  encoderId = encoderAccount.id

  const barangay = await encoder.post('/api/barangays', { number: '88', name: 'Workflow Barangay' })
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

test('ZA inbox aggregates decisions, approvals, reprints and checks', async () => {
  const lc = await encoder.post('/api/lc', {
    doc_no: '2026-101',
    doc_date: '2026-02-03',
    owner_name: 'Workflow Owner',
    barangay_id: barangayId,
    classification_id: classificationId,
    land_area: '120',
    lot_no: 'LOT-WF',
    oct_tct_td_no: 'TCT-WF-01',
    total_building_area: '88.00',
    project_type: 'Residential House',
  })
  assert.equal(lc.status, 201, lc.text)
  assert.equal(lc.body.record.oct_tct_td_no, 'TCT-WF-01')
  assert.equal(lc.body.record.total_building_area, 88)
  lcId = lc.body.record.id

  const granted = await za.put(`/api/lc/${lcId}`, {
    doc_no: '2026-101',
    doc_date: '2026-02-03',
    owner_name: 'Workflow Owner',
    barangay_id: barangayId,
    classification_id: classificationId,
    land_area: '120',
    lot_no: 'LOT-WF',
    oct_tct_td_no: 'TCT-WF-01',
    total_building_area: '88.00',
    project_type: 'Residential House',
    decision: 'Granted',
    version: lc.body.record.version,
  })
  assert.equal(granted.status, 200, granted.text)

  const op = await encoder.post('/api/op', {
    doc_no: '2026-102',
    date_issued: '2026-02-10',
    owner_name: 'Workflow Owner',
    lc_id: lcId,
  })
  assert.equal(op.status, 201, op.text)
  assert.equal(op.body.record.status, 'complete', op.text)
  opId = op.body.record.id

  // The clearance points back at the permit that was issued against it.
  const lcWithPermit = await encoder.get(`/api/lc/${lcId}`)
  assert.equal(lcWithPermit.status, 200, lcWithPermit.text)
  assert.equal(lcWithPermit.body.record.op_count, 1, lcWithPermit.text)
  assert.equal(lcWithPermit.body.record.linked_permits.length, 1)
  assert.equal(lcWithPermit.body.record.linked_permits[0].id, opId)
  const lcList = await encoder.get('/api/lc?q=2026-101')
  assert.equal(lcList.status, 200, lcList.text)
  assert.equal(lcList.body.rows.find((row) => row.id === lcId).op_count, 1)

  const pending = await encoder.post('/api/lc', {
    doc_no: '2026-105',
    doc_date: '2026-02-11',
    owner_name: 'Awaiting Decision Owner',
    barangay_id: barangayId,
    classification_id: classificationId,
    land_area: '90',
    lot_no: 'LOT-WF-2',
    project_type: 'Residential House',
  })
  assert.equal(pending.status, 201, pending.text)

  const denied = await encoder.get('/api/za/inbox')
  assert.equal(denied.status, 403, denied.text)

  const inbox = await za.get('/api/za/inbox')
  assert.equal(inbox.status, 200, inbox.text)
  assert.ok(inbox.body.counts.awaitingDecision >= 1)
  assert.ok(inbox.body.counts.awaitingApproval >= 2)
  assert.ok(Array.isArray(inbox.body.checks))
  assert.ok(inbox.body.totalActionable >= 3)

})

test('linked permit drift is detected and only the ZA can refresh it', async () => {
  const current = await encoder.get(`/api/lc/${lcId}`)
  const record = current.body.record
  const updated = await encoder.put(`/api/lc/${lcId}`, {
    doc_no: record.doc_no,
    doc_date: record.doc_date,
    owner_name: record.owner_name,
    barangay_id: record.barangay_id,
    classification_id: record.classification_id,
    land_area: record.land_area,
    lot_no: record.lot_no,
    project_type: 'Commercial Building',
    version: record.version,
  })
  assert.equal(updated.status, 200, updated.text)

  const checks = await za.get(`/api/checks?module=op&recordId=${opId}`)
  assert.equal(checks.status, 200, checks.text)
  assert.equal(checks.body.items.length, 1)
  assert.equal(checks.body.items[0].kind, 'op_snapshot')

  const denied = await encoder.post(`/api/checks/op/${opId}/refresh`, {})
  assert.equal(denied.status, 403, denied.text)

  const refreshed = await za.post(`/api/checks/op/${opId}/refresh`, {})
  assert.equal(refreshed.status, 200, refreshed.text)
  assert.equal(refreshed.body.changed, 1)

  const after = await za.get(`/api/checks?module=op&recordId=${opId}`)
  assert.equal(after.body.items.length, 0)
})

test('bulk review requires the ZA, a selection and a reason to dismiss', async () => {
  const denied = await encoder.post('/api/review/bulk', { ids: [1], action: 'dismiss', reason: 'nope' })
  assert.equal(denied.status, 403, denied.text)

  const empty = await za.post('/api/review/bulk', { ids: [], action: 'dismiss', reason: 'testing' })
  assert.equal(empty.status, 422, empty.text)

  const noReason = await za.post('/api/review/bulk', { ids: [1], action: 'dismiss', reason: '' })
  assert.equal(noReason.status, 422, noReason.text)
})

test('a password cannot be reused from the last three', async () => {
  const first = await encoder.post('/api/auth/change-password', {
    currentPassword: 'InitialPass123!',
    newPassword: 'HistoricPass123!',
  })
  assert.equal(first.status, 200, first.text)

  const reuseInitial = await encoder.post('/api/auth/change-password', {
    currentPassword: 'HistoricPass123!',
    newPassword: 'InitialPass123!',
  })
  assert.equal(reuseInitial.status, 422, reuseInitial.text)
  assert.equal(reuseInitial.body.fieldErrors.newPassword, 'Choose a password you have not used here.')

  const next = await encoder.post('/api/auth/change-password', {
    currentPassword: 'HistoricPass123!',
    newPassword: 'HistoricPass456!',
  })
  assert.equal(next.status, 200, next.text)

  const reuseRecent = await encoder.post('/api/auth/change-password', {
    currentPassword: 'HistoricPass456!',
    newPassword: 'HistoricPass123!',
  })
  assert.equal(reuseRecent.status, 422, reuseRecent.text)
})

test('the administrator can list and revoke sessions, and the audit chain verifies', async () => {
  const sessions = await admin.get('/api/audit/sessions')
  assert.equal(sessions.status, 200, sessions.text)
  assert.ok(sessions.body.sessions.some((row) => row.user_id === encoderId))

  const zaSessions = await za.get('/api/audit/sessions')
  assert.equal(zaSessions.status, 200, zaSessions.text)
  assert.ok(zaSessions.body.sessions.some((row) => row.user_id === encoderId))

  const revoked = await admin.post(`/api/audit/sessions/${encoderId}/revoke`, {})
  assert.equal(revoked.status, 200, revoked.text)

  const ended = await encoder.get('/api/auth/me')
  assert.equal(ended.status, 401, ended.text)

  const integrity = await admin.get('/api/audit/integrity')
  assert.equal(integrity.status, 200, integrity.text)
  assert.equal(integrity.body.ok, true, integrity.text)
  assert.ok(integrity.body.checked > 0)

  // Later tests need the encoder again; revoking only ended the old session.
  const again = await encoder.post('/api/auth/login', {
    username: 'workflow_encoder',
    password: 'HistoricPass456!',
  })
  assert.equal(again.status, 200, again.text)
})

test('bulk review applies suggestions in one transaction', async () => {
  const now = new Date().toISOString()
  const ids = withDb((connection) => {
    const insert = connection.prepare(
      `INSERT INTO record_issues (module, record_id, category, field, issue, suggested_fix, status, created_at)
       VALUES ('lc', ?, 'bulk', 'remarks', ?, ?, 'open', ?)`,
    )
    const first = insert.run(lcId, 'First bulk item', 'Bulk note one', now)
    const second = insert.run(lcId, 'Second bulk item', 'Bulk note two', now)
    return [Number(first.lastInsertRowid), Number(second.lastInsertRowid)]
  })

  const applied = await za.post('/api/review/bulk', { ids, action: 'accept' })
  assert.equal(applied.status, 200, applied.text)
  assert.equal(applied.body.count, 2)

  const resolved = await za.get('/api/review?status=resolved')
  for (const id of ids) {
    assert.ok(resolved.body.items.some((item) => item.id === id && item.status === 'resolved'))
  }

  // A row without a usable suggestion stops the whole batch.
  const needsValue = withDb((connection) =>
    Number(
      connection
        .prepare(
          `INSERT INTO record_issues (module, record_id, category, field, issue, suggested_fix, status, created_at)
           VALUES ('lc', ?, 'bulk', 'remarks', 'Needs a value', 'Check the owner name', 'open', ?)`,
        )
        .run(lcId, now).lastInsertRowid,
    ),
  )
  const refused = await za.post('/api/review/bulk', { ids: [needsValue], action: 'accept' })
  assert.equal(refused.status, 422, refused.text)
  const stillOpen = await za.get('/api/review?status=open')
  assert.ok(stillOpen.body.items.some((item) => item.id === needsValue))
})

test('consistency checks cover receipts, areas and number formats', async () => {
  const first = await encoder.post('/api/lc', {
    doc_no: 'BAD-1',
    doc_date: '2026-03-01',
    owner_name: 'Duplicate One',
    barangay_id: barangayId,
    classification_id: classificationId,
    land_area: '50',
    project_type: 'Residential',
    lot_no: 'LOT-BAD-1',
    payments: [{ or_no: 'DUP-9', or_date: '2026-03-01', amount: '10' }],
  })
  assert.equal(first.status, 201, first.text)
  const second = await encoder.post('/api/lc', {
    doc_no: '2026-103',
    doc_date: '2026-03-02',
    owner_name: 'Duplicate Two',
    barangay_id: barangayId,
    classification_id: classificationId,
    land_area: '60',
    project_type: 'Residential',
    lot_no: 'LOT-BAD-2',
    payments: [{ or_no: 'DUP-9', or_date: '2026-03-02', amount: '20' }],
  })
  assert.equal(second.status, 201, second.text)
  const zc = await encoder.post('/api/zc', {
    doc_no: '2026-ZC-1',
    registered_owner: 'Zero Area Owner',
    total_area: '0',
    barangay_id: barangayId,
    date_issued: '2026-03-03',
  })
  assert.equal(zc.status, 201, zc.text)
  assert.equal(zc.body.record.status, 'draft', 'a zero total cannot become complete any more')

  const checks = await za.get('/api/checks')
  assert.equal(checks.status, 200, checks.text)
  const kinds = new Set(checks.body.items.map((item) => item.kind))
  assert.ok(kinds.has('duplicate_or'), checks.text)
  assert.ok(kinds.has('number_format'), checks.text)
})

test('QR scans are counted and verification can be limited to the office', async () => {
  const history = await encoder.get(`/api/qr/lc/${lcId}/history`)
  assert.equal(history.status, 200, history.text)
  const active = history.body.tokens.find((token) => token.status === 'active')
  assert.ok(active?.token)

  for (let index = 0; index < 2; index += 1) {
    const response = await fetch(`${baseUrl}/api/verify/t/${active.token}`)
    assert.equal(response.status, 200)
  }
  const after = await encoder.get(`/api/qr/lc/${lcId}/history`)
  const counted = after.body.tokens.find((token) => token.token === active.token)
  assert.equal(counted.scanCount, 2)

  const limited = await admin.patch('/api/verification', { public: false })
  assert.equal(limited.status, 200, limited.text)
  assert.equal(limited.body.public, false)
  const read = await admin.get('/api/verification')
  assert.equal(read.body.public, false)
  await admin.patch('/api/verification', { public: true })
})

test('classification usage is counted and a barangay can be merged', async () => {
  const usage = await za.get('/api/classifications/usage')
  assert.equal(usage.status, 200, usage.text)
  const row = usage.body.usage.find((entry) => entry.id === classificationId)
  assert.ok(row.total >= 1)

  const source = await encoder.post('/api/barangays', { number: '89', name: 'Workflow Duplicate' })
  assert.equal(source.status, 201, source.text)
  const sourceId = source.body.barangay.id
  const placed = await encoder.post('/api/lc', {
    doc_no: '2026-104',
    doc_date: '2026-04-01',
    owner_name: 'Merge Owner',
    barangay_id: sourceId,
    classification_id: classificationId,
    land_area: '70',
  })
  assert.equal(placed.status, 201, placed.text)

  const preview = await za.get(`/api/barangays/${sourceId}/merge-preview?into=${barangayId}`)
  assert.equal(preview.status, 200, preview.text)
  assert.equal(preview.body.counts.lc, 1)

  const refused = await za.post(`/api/barangays/${sourceId}/merge`, { intoId: barangayId })
  assert.equal(refused.status, 422, refused.text)

  const merged = await za.post(`/api/barangays/${sourceId}/merge`, { intoId: barangayId, confirm: true })
  assert.equal(merged.status, 200, merged.text)
  assert.equal(merged.body.counts.lc, 1)
  const moved = await encoder.get(`/api/lc/${placed.body.record.id}`)
  assert.equal(moved.body.record.barangay_id, barangayId)
})

test('Excel exports return real workbooks', async () => {
  const audit = await admin.get('/api/exports/audit')
  assert.equal(audit.status, 200, audit.text)
  assert.match(audit.headers.get('content-type'), /spreadsheetml/)
  assert.equal(audit.buffer.subarray(0, 2).toString(), 'PK')
})

test('reprints are open to encoders and still recorded', async () => {
  await za.post('/api/signatories', {
    office_key: 'zoning_officer',
    full_name: 'ENGR. WORKFLOW ZO',
    position: 'Zoning Officer II',
    effective_from: '2020-01-01',
    status: 'active',
  })
  await za.post('/api/signatories', {
    office_key: 'cpdc',
    full_name: 'WORKFLOW CPDC',
    position: 'City Planning and Development Coordinator',
    effective_from: '2020-01-01',
    status: 'active',
  })
  const current = await za.get(`/api/lc/${lcId}`)
  await za.put(`/api/lc/${lcId}`, {
    ...current.body.record,
    decision: 'Granted',
    lot_no: current.body.record.lot_no || '100',
    project_type: current.body.record.project_type || 'Residential',
    version: current.body.record.version,
  })

  const login = await encoder.post('/api/auth/login', {
    username: 'workflow_encoder',
    password: 'HistoricPass456!',
  })
  assert.equal(login.status, 200, login.text)

  const first = await encoder.post(`/api/printing/lc/${lcId}/pdf`, {})
  assert.equal(first.status, 200, first.text)
  const again = await encoder.post(`/api/printing/lc/${lcId}/pdf`, { reason: 'Second copy' })
  assert.equal(again.status, 200, again.text)

  const preview = await encoder.get(`/api/printing/lc/${lcId}/preview`)
  assert.equal(preview.body.printCount, 2)
  assert.equal(preview.body.canReprint, true)
})

test('tampering with an audit row breaks the hash chain', async () => {
  withDb((connection) => {
    const last = connection.prepare('SELECT MAX(id) AS id FROM audit_log').get()
    connection.prepare("UPDATE audit_log SET entry_hash = 'tampered' WHERE id = ?").run(Number(last.id))
  })
  const integrity = await admin.get('/api/audit/integrity')
  assert.equal(integrity.status, 200, integrity.text)
  assert.equal(integrity.body.ok, false)
  assert.ok(integrity.body.brokenAt)
})
