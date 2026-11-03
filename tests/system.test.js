import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `system-${process.pid}-${Date.now()}`)
const port = 21000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'http-test.db')
const backupDir = path.join(testDir, 'http-backups')

let server
let serverLog = ''
let admin
let za
let encoder
let monitoring
let barangayId
let classificationId
const users = {}

class Client {
  constructor() {
    this.cookie = ''
  }

  async request(endpoint, { method = 'GET', body, headers = {}, raw = false } = {}) {
    const init = { method, headers: { ...headers } }
    if (this.cookie) init.headers.cookie = this.cookie
    if (body instanceof FormData) {
      init.body = body
    } else if (body !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    const response = await fetch(`${baseUrl}${endpoint}`, init)
    const cookies = response.headers.getSetCookie?.() || []
    for (const line of cookies) {
      const [pair] = line.split(';')
      const [name, value] = pair.split('=')
      if (name.trim() === 'laoag_session') this.cookie = `laoag_session=${value}`
    }
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    return { status: response.status, body: json, text, raw, headers: response.headers }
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

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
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

async function userIdFor(username) {
  const response = await admin.get('/api/users')
  assert.equal(response.status, 200, response.text)
  const user = response.body.users.find((entry) => entry.username === username)
  assert.ok(user, `User ${username} was not listed.`)
  return user.id
}

async function registerAndApprove(username, name, role) {
  const pending = new Client()
  const registration = await pending.post('/api/auth/register', {
    name,
    username,
    password: 'InitialPass123!',
    role,
  })
  assert.equal(registration.status, 201, registration.text)
  assert.equal(registration.body.status, 'pending')
  const id = await userIdFor(username)
  const approval = await admin.post(`/api/users/${id}/approve`, {})
  assert.equal(approval.status, 200, approval.text)
  const client = new Client()
  const login = await client.post('/api/auth/login', { username, password: 'InitialPass123!' })
  assert.equal(login.status, 200, login.text)
  users[username] = id
  return client
}

// Decision is ZA-only, so non-ZA fixtures never send it.
const lcDraft = (overrides = {}) => ({
  doc_no: 'LC-DRAFT-0001',
  doc_date: '2026-01-10',
  owner_name: 'Draft Owner',
  barangay_id: barangayId,
  classification_id: classificationId,
  land_area: '120.50',
  ...overrides,
})

const lcComplete = (overrides = {}) => ({
  ...lcDraft(),
  lot_no: '1234-A',
  project_type: 'Residential House',
  amount_paid: '100.00',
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
    name: 'IT Administrator',
    username: 'IT_Admin_Test',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)
  assert.equal(setup.body.user.role, 'admin')
  users.IT_Admin_Test = setup.body.user.id

  za = await registerAndApprove('za_test', 'Zoning Administrator', 'za')
  encoder = await registerAndApprove('encoder_test', 'Record Encoder', 'encoder')
  monitoring = await registerAndApprove('monitor_test', 'Monitoring Staff', 'monitoring')

  const barangay = await encoder.post('/api/barangays', { number: '1', name: 'Test Barangay' })
  assert.equal(barangay.status, 201, barangay.text)
  barangayId = barangay.body.barangay.id
  const lookups = await admin.get('/api/lookups')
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

test('IT Administrator runs accounts and backups but not zoning classifications', async () => {
  const pending = new Client()
  const registration = await pending.post('/api/auth/register', {
    name: 'IT Role Test',
    username: 'it_role_test',
    password: 'InitialPass123!',
    role: 'encoder',
  })
  assert.equal(registration.status, 201, registration.text)
  const id = await userIdFor('it_role_test')
  const approval = await admin.post(`/api/users/${id}/approve`, {})
  assert.equal(approval.status, 200, approval.text)
  const promoted = await admin.patch(`/api/users/${id}`, { role: 'it_admin' })
  assert.equal(promoted.status, 200, promoted.text)

  const itAdmin = new Client()
  const login = await itAdmin.post('/api/auth/login', { username: 'it_role_test', password: 'InitialPass123!' })
  assert.equal(login.status, 200, login.text)
  assert.equal(login.body.user.roleLabel, 'IT Administrator')
  const permissions = login.body.user.permissions
  assert.equal(permissions.canManageUsers, true)
  assert.equal(permissions.canManageBackups, true)
  assert.equal(permissions.canViewAdminAudit, true)
  assert.equal(permissions.canAccessSettings, true)
  assert.equal(permissions.canManageClassifications, false)
  assert.equal(permissions.canViewRecords, false)
  assert.equal(permissions.canAssignRoles, true)

  const classification = await itAdmin.post('/api/classifications', { name: 'IT Should Not Add This' })
  assert.equal(classification.status, 403, classification.text)
  const rename = await itAdmin.patch(`/api/classifications/${classificationId}`, { name: 'IT Rename' })
  assert.equal(rename.status, 403, rename.text)

  const backups = await itAdmin.get('/api/admin/backups')
  assert.equal(backups.status, 200, backups.text)
  const overview = await itAdmin.get('/api/admin/overview')
  assert.equal(overview.status, 200, overview.text)
  const audit = await itAdmin.get('/api/audit')
  assert.equal(audit.status, 200, audit.text)
  const accounts = await itAdmin.get('/api/users')
  assert.equal(accounts.status, 200, accounts.text)

  const records = await itAdmin.get('/api/lc')
  assert.equal(records.status, 403, records.text)
  assert.equal(records.body.code, 'admin_no_record_access')

  // Approval keeps the role the employee requested and cannot be used to assign one.
  const requested = new Client()
  const requestedRegistration = await requested.post('/api/auth/register', {
    name: 'Requested ZA',
    username: 'requested_za',
    password: 'InitialPass123!',
    role: 'za',
  })
  assert.equal(requestedRegistration.status, 201, requestedRegistration.text)
  const requestedId = await userIdFor('requested_za')
  const approvedAsRequested = await itAdmin.post(`/api/users/${requestedId}/approve`, { role: 'encoder' })
  assert.equal(approvedAsRequested.status, 200, approvedAsRequested.text)
  assert.equal(approvedAsRequested.body.user.role, 'za')
  assert.equal(approvedAsRequested.body.user.roleLabel, 'Zoning Administrator')

  // An IT Administrator can grant the Administrator role and later take it back.
  const promotedToAdmin = await itAdmin.patch(`/api/users/${requestedId}`, { role: 'admin' })
  assert.equal(promotedToAdmin.status, 200, promotedToAdmin.text)
  assert.equal(promotedToAdmin.body.user.role, 'admin')
  assert.equal(promotedToAdmin.body.user.roleLabel, 'Administrator')
  const demotedBack = await itAdmin.patch(`/api/users/${requestedId}`, { role: 'za' })
  assert.equal(demotedBack.status, 200, demotedBack.text)
  assert.equal(demotedBack.body.user.role, 'za')

  const forbiddenRole = await new Client().post('/api/auth/register', {
    name: 'Sneaky Admin',
    username: 'sneaky_admin',
    password: 'InitialPass123!',
    role: 'admin',
  })
  assert.equal(forbiddenRole.status, 422, forbiddenRole.text)
  assert.ok(forbiddenRole.body.fieldErrors?.role)

  const adminClassification = await admin.post('/api/classifications', { name: 'Admin Only Classification' })
  assert.equal(adminClassification.status, 201, adminClassification.text)
})

test('Zoning Administrator manages zoning classifications but not backups or accounts', async () => {
  const me = await za.get('/api/auth/me')
  assert.equal(me.status, 200, me.text)
  const permissions = me.body.user.permissions
  assert.equal(permissions.canManageClassifications, true)
  assert.equal(permissions.canAccessSettings, true)
  assert.equal(permissions.canManageBackups, false)
  assert.equal(permissions.canManageUsers, false)

  const created = await za.post('/api/classifications', { name: 'ZA Classification' })
  assert.equal(created.status, 201, created.text)
  const renamed = await za.patch(`/api/classifications/${created.body.classification.id}`, {
    name: 'ZA Classification Renamed',
  })
  assert.equal(renamed.status, 200, renamed.text)
  assert.equal(renamed.body.classification.name, 'ZA Classification Renamed')

  const backups = await za.get('/api/admin/backups')
  assert.equal(backups.status, 403, backups.text)
  const accounts = await za.get('/api/users')
  assert.equal(accounts.status, 403, accounts.text)
  const overview = await za.get('/api/admin/overview')
  assert.equal(overview.status, 403, overview.text)
})

test('Admin is rejected by every zoning-record and dashboard endpoint', async () => {
  const endpoints = [
    ['get', '/api/lc'],
    ['get', '/api/lc/1'],
    ['get', '/api/lc/1/qr'],
    ['get', '/api/lc/export'],
    ['post', '/api/lc/import/preview'],
    ['post', '/api/lc'],
    ['put', '/api/lc/1'],
    ['patch', '/api/lc/1/merge'],
    ['post', '/api/lc/1/complete'],
    ['post', '/api/lc/1/reopen'],
    ['del', '/api/lc/1'],
    ['get', '/api/lc/project-types'],
    ['get', '/api/lc/lookup'],
    ['get', '/api/op'],
    ['get', '/api/op/1'],
    ['get', '/api/op/1/qr'],
    ['get', '/api/op/export'],
    ['post', '/api/op/import/preview'],
    ['post', '/api/op'],
    ['put', '/api/op/1'],
    ['patch', '/api/op/1/merge'],
    ['post', '/api/op/1/complete'],
    ['post', '/api/op/1/reopen'],
    ['del', '/api/op/1'],
    ['get', '/api/zc'],
    ['get', '/api/zc/1'],
    ['get', '/api/zc/1/qr'],
    ['get', '/api/zc/export'],
    ['post', '/api/zc/import/preview'],
    ['post', '/api/zc'],
    ['put', '/api/zc/1'],
    ['patch', '/api/zc/1/merge'],
    ['post', '/api/zc/1/complete'],
    ['post', '/api/zc/1/reopen'],
    ['del', '/api/zc/1'],
    ['get', '/api/dashboard'],
  ]
  for (const [method, endpoint] of endpoints) {
    const response = await admin[method](endpoint)
    assert.equal(response.status, 403, `${method.toUpperCase()} ${endpoint} returned ${response.status}: ${response.text}`)
    assert.equal(response.body.code, 'admin_no_record_access', `${method.toUpperCase()} ${endpoint}`)
  }

  const adminBarangay = await admin.post('/api/barangays', { number: '9', name: 'Admin Blocked' })
  assert.equal(adminBarangay.status, 403, adminBarangay.text)
  assert.equal(adminBarangay.body.code, 'admin_no_record_access')
  const adminRename = await admin.put(`/api/barangays/${barangayId}`, { number: '1', name: 'Admin Rename' })
  assert.equal(adminRename.status, 403, adminRename.text)
  assert.equal(adminRename.body.code, 'admin_no_record_access')

  const userList = await admin.get('/api/users')
  assert.equal(userList.status, 200)
  const selfDemote = await admin.patch(`/api/users/${users.IT_Admin_Test}`, { role: 'za' })
  assert.equal(selfDemote.status, 409, selfDemote.text)
  assert.equal(selfDemote.body.code, 'self_change')
  const stillAdmin = await admin.get('/api/auth/me')
  assert.equal(stillAdmin.body.user.role, 'admin')
  const overview = await admin.get('/api/admin/overview')
  assert.equal(overview.status, 200)
  assert.equal(overview.body.pendingUsers, 0)
  const audit = await admin.get('/api/audit')
  assert.equal(audit.status, 200)
  const metaAudit = audit.body.entries.find((entry) => entry.action === 'approve' && entry.entity_id === users.za_test)
  assert.ok(metaAudit, 'Approval should be recorded in the user audit log.')
})

test('Barangays are created, reused, renamed and audited inline', async () => {
  const created = await encoder.post('/api/barangays', { number: '77', name: '  San   Jose ' })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.created, true)
  assert.equal(created.body.barangay.name, 'San Jose')
  const id = created.body.barangay.id

  const reused = await encoder.post('/api/barangays', { number: '77', name: 'san jose' })
  assert.equal(reused.status, 200, reused.text)
  assert.equal(reused.body.created, false)
  assert.equal(reused.body.barangay.id, id)

  const numberConflict = await encoder.post('/api/barangays', { number: '77', name: 'Another Name' })
  assert.equal(numberConflict.status, 409, numberConflict.text)
  assert.equal(numberConflict.body.code, 'barangay_conflict')
  assert.equal(numberConflict.body.existing.id, id)

  const nameConflict = await encoder.post('/api/barangays', { number: '78', name: 'San Jose' })
  assert.equal(nameConflict.status, 409, nameConflict.text)
  assert.equal(nameConflict.body.code, 'barangay_conflict')
  assert.equal(nameConflict.body.existing.number, '77')

  const invalid = await encoder.post('/api/barangays', { number: '12-A', name: 'Bad Number' })
  assert.equal(invalid.status, 422, invalid.text)
  assert.equal(invalid.body.fieldErrors.number, 'Use a whole number from 1 to 999.')

  const renamed = await encoder.put(`/api/barangays/${id}`, { number: '77', name: 'San Jose Proper' })
  assert.equal(renamed.status, 200, renamed.text)
  assert.equal(renamed.body.barangay.name, 'San Jose Proper')

  const auditDb = new DatabaseSync(dbPath, { readOnly: true })
  const auditRows = auditDb
    .prepare("SELECT action, old_value, new_value FROM audit_log WHERE entity_type = 'barangay' AND entity_id = ? ORDER BY id")
    .all(id)
  auditDb.close()
  assert.deepEqual(auditRows.map((row) => row.action), ['create', 'update'])
  assert.equal(JSON.parse(auditRows[0].new_value).name, 'San Jose')
  assert.equal(JSON.parse(auditRows[1].old_value).name, 'San Jose')
  assert.equal(JSON.parse(auditRows[1].new_value).name, 'San Jose Proper')

  const adminLookups = await admin.get('/api/lookups')
  assert.equal(adminLookups.status, 200, adminLookups.text)
  assert.equal(adminLookups.body.barangays.length, 0)

  const adminCreate = await admin.post('/api/barangays', { number: '79', name: 'Admin Should Not' })
  assert.equal(adminCreate.status, 403, adminCreate.text)
  assert.equal(adminCreate.body.code, 'admin_no_record_access')

  const adminRename = await admin.put(`/api/barangays/${id}`, { number: '77', name: 'Admin Rename' })
  assert.equal(adminRename.status, 403, adminRename.text)
  assert.equal(adminRename.body.code, 'admin_no_record_access')
})

test('Import adds unknown barangays automatically and reports the count', async () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('LC')
  sheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
    'Decision',
  ])
  sheet.addRow(['2026-03-01', 'LC-IMPORT-0001', 'Imported Owner', 'Brgy. 88 \u2013 Imported Barangay', 'R1', '100.00', 'Granted'])
  const form = new FormData()
  form.append(
    'file',
    new Blob([await workbook.xlsx.writeBuffer()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'lc-import.xlsx',
  )

  const preview = await za.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(preview.status, 200, preview.text)
  assert.equal(preview.body.newBarangays, 1, preview.text)
  assert.ok(preview.body.suggested.location !== undefined, JSON.stringify(preview.body.suggested))

  const commit = await za.post('/api/lc/import/commit', {
    token: preview.body.token,
    sheet: preview.body.sheet,
    mapping: preview.body.suggested,
  })
  assert.equal(commit.status, 200, commit.text)
  assert.equal(commit.body.imported, 1, commit.text)
  assert.equal(commit.body.barangaysCreated, 1, commit.text)

  const list = await za.get('/api/lc?q=LC-IMPORT-0001')
  assert.equal(list.status, 200, list.text)
  assert.equal(list.body.rows.length, 1, list.text)
  assert.equal(list.body.rows[0].location, 'Brgy. 88 \u2013 Imported Barangay')
})

test('Encoder and Monitoring cannot write ZA-only fields', async () => {
  for (const payload of [
    { remarks: 'Not allowed' },
    { decision: 'Granted' },
    { qr_generation_mode: 'during_draft' },
  ]) {
    const create = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-ZA-0001', ...payload }))
    assert.equal(create.status, 403, create.text)
    assert.equal(create.body.code, 'za_field_forbidden')
  }

  const draft = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-ZA-0002' }))
  assert.equal(draft.status, 201, draft.text)
  const id = draft.body.record.id
  const version = draft.body.record.version
  // The fields are absent from the response, not merely rejected on write.
  for (const field of ['decision', 'remarks', 'qr_generation_mode']) {
    assert.equal(draft.body.record[field], undefined, `Encoder create must omit ${field}.`)
  }

  for (const changes of [
    { remarks: { from: '', to: 'Monitoring cannot write this' } },
    { decision: { from: null, to: 'Granted' } },
    { qr_generation_mode: { from: 'on_complete', to: 'during_draft' } },
  ]) {
    const viaMerge = await monitoring.patch(`/api/lc/${id}/merge`, { version, changes })
    assert.equal(viaMerge.status, 403, viaMerge.text)
    assert.equal(viaMerge.body.code, 'za_field_forbidden')
  }

  const viaPut = await encoder.put(`/api/lc/${id}`, {
    ...lcDraft({ doc_no: 'LC-ZA-0002', remarks: 'Still not allowed' }),
    version,
  })
  assert.equal(viaPut.status, 403, viaPut.text)
  assert.equal(viaPut.body.code, 'za_field_forbidden')

  const zaEdit = await za.patch(`/api/lc/${id}/merge`, {
    version,
    changes: { remarks: { from: '', to: 'ZA approved remark' } },
  })
  assert.equal(zaEdit.status, 200, zaEdit.text)
  assert.equal(zaEdit.body.record.remarks, 'ZA approved remark')
})

test('Draft saves partial data, reports missing fields, and completes', async () => {
  const created = await encoder.post('/api/lc', {
    doc_no: 'LC-PARTIAL-0001',
    owner_name: 'Partial Owner',
  })
  assert.equal(created.status, 201, created.text)
  const draft = created.body.record
  assert.equal(draft.status, 'draft')
  assert.ok(draft.missing_fields.includes('doc_date'))
  assert.ok(draft.missing_fields.includes('barangay_id'))
  assert.ok(draft.missing_fields.includes('land_area'))

  const incomplete = await encoder.post(`/api/lc/${draft.id}/complete`, { version: draft.version })
  assert.equal(incomplete.status, 422, incomplete.text)
  assert.equal(incomplete.body.code, 'validation')
  assert.ok(incomplete.body.missing_fields.includes('doc_date'), JSON.stringify(incomplete.body))

  const filled = await encoder.put(`/api/lc/${draft.id}`, {
    ...lcComplete({ doc_no: 'LC-PARTIAL-0001', owner_name: 'Partial Owner' }),
    version: draft.version,
  })
  assert.equal(filled.status, 200, filled.text)
  assert.equal(filled.body.record.status, 'draft')

  const completed = await encoder.post(`/api/lc/${draft.id}/complete`, {
    ...lcComplete({ doc_no: 'LC-PARTIAL-0001', owner_name: 'Partial Owner' }),
    version: filled.body.record.version,
  })
  assert.equal(completed.status, 200, completed.text)
  assert.equal(completed.body.record.status, 'complete')
  assert.equal(completed.body.record.completed_by_name, 'Record Encoder')
  assert.ok(completed.body.record.completed_at)

  const qr = await za.get(`/api/lc/${draft.id}/qr`)
  assert.equal(qr.status, 200, qr.text)
  assert.ok(qr.body.dataUrl.startsWith('data:image/png;base64,'))
})

test('A completed OP requires a linked LC or a manual LC number', async () => {
  const created = await encoder.post('/api/op', {
    doc_no: 'OP-MANUAL-0001',
    date_issued: '2026-02-01',
    owner_name: 'Manual Permit Owner',
    manual_override: true,
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.status, 'draft')
  assert.ok(
    created.body.record.missing_fields.includes('lc_no'),
    JSON.stringify(created.body.record.missing_fields),
  )

  const incomplete = await encoder.post(`/api/op/${created.body.record.id}/complete`, {
    doc_no: 'OP-MANUAL-0001',
    date_issued: '2026-02-01',
    owner_name: 'Manual Permit Owner',
    manual_override: true,
    version: created.body.record.version,
  })
  assert.equal(incomplete.status, 422, incomplete.text)
  assert.equal(incomplete.body.fieldErrors.lc_no, 'Select a Locational Clearance or enter the LC number.')

  const filled = await encoder.put(`/api/op/${created.body.record.id}`, {
    doc_no: 'OP-MANUAL-0001',
    date_issued: '2026-02-01',
    owner_name: 'Manual Permit Owner',
    manual_override: true,
    lc_no: 'LC-LEGACY-77',
    version: created.body.record.version,
  })
  assert.equal(filled.status, 200, filled.text)
  assert.equal(filled.body.record.status, 'draft')

  const completed = await encoder.post(`/api/op/${created.body.record.id}/complete`, {
    doc_no: 'OP-MANUAL-0001',
    date_issued: '2026-02-01',
    owner_name: 'Manual Permit Owner',
    manual_override: true,
    lc_no: 'LC-LEGACY-77',
    version: filled.body.record.version,
  })
  assert.equal(completed.status, 200, completed.text)
  assert.equal(completed.body.record.status, 'complete')
  assert.equal(completed.body.record.lc_no, 'LC-LEGACY-77')
})

test('A draft rejects a duplicate number while blank numbers remain allowed', async () => {
  const first = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-DUP-0001' }))
  assert.equal(first.status, 201, first.text)
  const duplicate = await encoder.post('/api/lc', lcDraft({ doc_no: '  lc-dup-0001  ' }))
  assert.equal(duplicate.status, 409, duplicate.text)
  assert.equal(duplicate.body.code, 'duplicate_doc_no')

  const blankOne = await encoder.post('/api/lc', { owner_name: 'Blank Number One' })
  assert.equal(blankOne.status, 201, blankOne.text)
  const blankTwo = await encoder.post('/api/lc', { owner_name: 'Blank Number Two' })
  assert.equal(blankTwo.status, 201, blankTwo.text)
  assert.equal(blankOne.body.record.doc_no, null)
  assert.equal(blankTwo.body.record.doc_no, null)
})

test('Field-level merge applies independent edits and conflicts on the same field', async () => {
  const created = await encoder.post('/api/lc', {
    doc_no: 'LC-MERGE-0001',
    owner_name: 'Owner One',
    lot_no: 'Lot One',
  })
  assert.equal(created.status, 201, created.text)
  const base = created.body.record
  assert.equal(base.version, 1)

  const first = await encoder.patch(`/api/lc/${base.id}/merge`, {
    version: base.version,
    changes: { owner_name: { from: 'Owner One', to: 'Owner Two' } },
  })
  assert.equal(first.status, 200, first.text)
  assert.deepEqual(first.body.merged_fields, ['owner_name'])
  assert.equal(first.body.record.version, 2)

  const second = await monitoring.patch(`/api/lc/${base.id}/merge`, {
    version: base.version,
    changes: { lot_no: { from: 'Lot One', to: 'Lot Two' } },
  })
  assert.equal(second.status, 200, second.text)
  assert.deepEqual(second.body.merged_fields, ['lot_no'])
  assert.equal(second.body.record.version, 3)
  assert.equal(second.body.record.owner_name, 'Owner Two')

  const both = await monitoring.patch(`/api/lc/${base.id}/merge`, {
    version: second.body.record.version,
    changes: { owner_name: { from: 'Owner Two', to: 'Owner Three' } },
  })
  assert.equal(both.status, 200, both.text)
  assert.equal(both.body.record.owner_name, 'Owner Three')

  const stale = await encoder.patch(`/api/lc/${base.id}/merge`, {
    version: second.body.record.version,
    changes: { owner_name: { from: 'Owner Two', to: 'Owner Four' } },
  })
  assert.equal(stale.status, 409, stale.text)
  assert.equal(stale.body.code, 'field_conflicts')
  assert.equal(stale.body.conflicts[0].field, 'owner_name')
})

test('Field-level merge handles the ZC area breakdown', async () => {
  const created = await encoder.post('/api/zc', {
    doc_no: 'ZC-MERGE-0001',
    registered_owner: 'Area Owner',
    areas: [{ classification_id: classificationId, area: '10.00' }],
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.areas.length, 1)
  const base = created.body.record

  const changed = await encoder.patch(`/api/zc/${base.id}/merge`, {
    version: base.version,
    changes: {
      areas: {
        from: [{ classification_id: classificationId, area: '10.00' }],
        to: [{ classification_id: classificationId, area: '20.00' }],
      },
    },
  })
  assert.equal(changed.status, 200, changed.text)
  assert.equal(changed.body.record.areas.length, 1)
  assert.equal(changed.body.record.areas[0].area, 20)

  const stale = await monitoring.patch(`/api/zc/${base.id}/merge`, {
    version: changed.body.record.version,
    changes: {
      areas: {
        from: [{ classification_id: classificationId, area: '10.00' }],
        to: [{ classification_id: classificationId, area: '30.00' }],
      },
    },
  })
  assert.equal(stale.status, 409, stale.text)
  assert.equal(stale.body.conflicts[0].field, 'areas')
})

test('Updates require a version', async () => {
  const created = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-VERSION-0001' }))
  assert.equal(created.status, 201, created.text)
  const response = await encoder.put(`/api/lc/${created.body.record.id}`, lcDraft({ doc_no: 'LC-VERSION-0001' }))
  assert.equal(response.status, 422, response.text)
  assert.equal(response.body.code, 'version_required')
})

test('Drafts are excluded from collections, dashboard counts, default export and verification', async () => {
  const complete = await encoder.post('/api/lc', {
    ...lcComplete({ doc_no: 'LC-TOTALS-COMPLETE', owner_name: 'Totals Complete', amount_paid: '123.00' }),
    status: 'complete',
  })
  assert.equal(complete.status, 201, complete.text)
  assert.equal(complete.body.record.status, 'complete')

  const draft = await encoder.post('/api/lc', {
    ...lcDraft({ doc_no: 'LC-TOTALS-DRAFT', owner_name: 'Totals Draft', amount_paid: '999.00' }),
  })
  assert.equal(draft.status, 201, draft.text)

  const list = await encoder.get('/api/lc?q=Totals')
  assert.equal(list.status, 200, list.text)
  assert.equal(list.body.summary.count, 2)
  assert.equal(list.body.summary.completeCount, 1)
  assert.equal(list.body.summary.draftCount, 1)
  assert.equal(list.body.summary.totalCollection, 123)

  const draftsOnly = await encoder.get('/api/lc?q=Totals&status=draft')
  assert.equal(draftsOnly.status, 200, draftsOnly.text)
  assert.equal(draftsOnly.body.total, 1)
  assert.equal(draftsOnly.body.summary.count, 2)
  assert.equal(draftsOnly.body.summary.completeCount, 1)
  assert.equal(draftsOnly.body.summary.draftCount, 1)

  const dashboard = await encoder.get('/api/dashboard')
  assert.equal(dashboard.status, 200, dashboard.text)
  assert.ok(dashboard.body.drafts.lc >= 1)
  assert.ok(dashboard.body.recent.every((record) => record.doc_no !== 'LC-TOTALS-DRAFT'))

  const exportResponse = await za.get('/api/lc/export?format=csv&q=Totals')
  assert.equal(exportResponse.status, 200, exportResponse.text)
  assert.ok(exportResponse.text.includes('LC-TOTALS-COMPLETE'))
  assert.ok(!exportResponse.text.includes('LC-TOTALS-DRAFT'))

  const verification = await new Client().get(`/api/verify/lc/${draft.body.record.id}`)
  assert.equal(verification.status, 200, verification.text)
  assert.equal(verification.body.valid, false)
  assert.equal(verification.body.status, 'draft')
  assert.equal(verification.body.docNo, undefined)
})

test('QR generation preference is ZA-only', async () => {
  const lc = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-QRMODE-0001' }))
  assert.equal(lc.status, 201, lc.text)
  // Non-ZA never sees the preference at all.
  assert.equal(lc.body.record.qr_generation_mode, undefined)

  const zc = await encoder.post('/api/zc', { doc_no: 'ZC-QRMODE-0001', registered_owner: 'QR Mode Owner' })
  assert.equal(zc.status, 201, zc.text)
  assert.equal(zc.body.record.qr_generation_mode, undefined)

  const op = await encoder.post('/api/op', { doc_no: 'OP-QRMODE-0001', owner_name: 'QR Mode Permit Owner' })
  assert.equal(op.status, 201, op.text)
  assert.equal(op.body.record.qr_generation_mode, undefined)

  for (const [key, id, version] of [
    ['lc', lc.body.record.id, lc.body.record.version],
    ['zc', zc.body.record.id, zc.body.record.version],
    ['op', op.body.record.id, op.body.record.version],
  ]) {
    for (const client of [encoder, monitoring]) {
      const denied = await client.patch(`/api/${key}/${id}/merge`, {
        version,
        changes: { qr_generation_mode: { from: 'on_complete', to: 'during_draft' } },
      })
      assert.equal(denied.status, 403, `${key}: ${denied.text}`)
      assert.equal(denied.body.code, 'za_field_forbidden')
    }

    const changed = await za.patch(`/api/${key}/${id}/merge`, {
      version,
      changes: { qr_generation_mode: { from: 'on_complete', to: 'during_draft' } },
    })
    assert.equal(changed.status, 200, `${key}: ${changed.text}`)
    assert.equal(changed.body.record.qr_generation_mode, 'during_draft')
    assert.deepEqual(changed.body.merged_fields, ['qr_generation_mode'])

    const reread = await za.get(`/api/${key}/${id}`)
    assert.equal(reread.status, 200, reread.text)
    assert.equal(reread.body.record.qr_generation_mode, 'during_draft')

    // Other roles read the same record without the preference.
    const other = await monitoring.get(`/api/${key}/${id}`)
    assert.equal(other.status, 200, other.text)
    assert.equal(other.body.record.qr_generation_mode, undefined)
  }

  const invalid = await za.put(`/api/lc/${lc.body.record.id}`, {
    ...lcDraft({ doc_no: 'LC-QRMODE-0001' }),
    qr_generation_mode: 'sometimes',
    version: 2,
  })
  assert.equal(invalid.status, 422, invalid.text)
  assert.equal(invalid.body.fieldErrors.qr_generation_mode, 'Choose when the QR code is generated.')
})

test('A persisted draft gets a QR only for ZA when early generation is enabled', async () => {
  const created = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-EARLY-0001' }))
  assert.equal(created.status, 201, created.text)
  const record = created.body.record

  const blocked = await za.get(`/api/lc/${record.id}/qr`)
  assert.equal(blocked.status, 409, blocked.text)
  assert.equal(blocked.body.code, 'draft')

  // QR access is ZA-only, for drafts and completed records alike.
  for (const client of [encoder, monitoring]) {
    const denied = await client.get(`/api/lc/${record.id}/qr`)
    assert.equal(denied.status, 403, denied.text)
    assert.equal(denied.body.code, 'forbidden')
  }

  const enabled = await za.patch(`/api/lc/${record.id}/merge`, {
    version: record.version,
    changes: { qr_generation_mode: { from: 'on_complete', to: 'during_draft' } },
  })
  assert.equal(enabled.status, 200, enabled.text)

  const qr = await za.get(`/api/lc/${record.id}/qr`)
  assert.equal(qr.status, 200, qr.text)
  assert.ok(qr.body.dataUrl.startsWith('data:image/png;base64,'))
  assert.equal(qr.body.draft, true)
  assert.equal(qr.body.content.split('\n')[0], `${baseUrl}/verify/lc/${record.id}`)
  assert.match(qr.body.content, /DRAFT/)
  assert.ok(!qr.body.content.includes('LC-EARLY-0001'), 'Draft QR payload must not embed draft details.')

  const detail = await za.get(`/api/lc/${record.id}`)
  assert.equal(detail.status, 200, detail.text)
  assert.ok(detail.body.qr?.dataUrl, 'A saved draft with early QR should preview its code.')

  // Another role sees the record without any QR payload.
  const hidden = await encoder.get(`/api/lc/${record.id}`)
  assert.equal(hidden.status, 200, hidden.text)
  assert.equal(hidden.body.qr, null)
  assert.equal(hidden.body.record.qr_generation_mode, undefined)

  const adminQr = await admin.get(`/api/lc/${record.id}/qr`)
  assert.equal(adminQr.status, 403, adminQr.text)
  assert.equal(adminQr.body.code, 'admin_no_record_access')

  const verification = await new Client().get(`/api/verify/lc/${record.id}`)
  assert.equal(verification.status, 200, verification.text)
  assert.equal(verification.body.valid, false)
  assert.equal(verification.body.status, 'draft')
  for (const field of ['docNo', 'owner', 'date', 'amount_paid', 'remarks', 'inspection_remarks']) {
    assert.equal(verification.body[field], undefined, `Draft verification must not expose ${field}.`)
  }

  // Changing the document number does not change the QR identity.
  const changed = await za.patch(`/api/lc/${record.id}/merge`, {
    version: detail.body.record.version,
    changes: { doc_no: { from: 'LC-EARLY-0001', to: 'LC-EARLY-0001-A' } },
  })
  assert.equal(changed.status, 200, changed.text)
  const qrAfter = await za.get(`/api/lc/${record.id}/qr`)
  assert.equal(qrAfter.status, 200, qrAfter.text)
  assert.equal(qrAfter.body.content, qr.body.content)

  // OP and ZC expose the same early-QR behavior.
  const op = await encoder.post('/api/op', { doc_no: 'OP-EARLY-0001', owner_name: 'Early OP Owner' })
  assert.equal(op.status, 201, op.text)
  const opEnabled = await za.patch(`/api/op/${op.body.record.id}/merge`, {
    version: op.body.record.version,
    changes: { qr_generation_mode: { from: 'on_complete', to: 'during_draft' } },
  })
  assert.equal(opEnabled.status, 200, opEnabled.text)
  const opQr = await za.get(`/api/op/${op.body.record.id}/qr`)
  assert.equal(opQr.status, 200, opQr.text)
  assert.equal(opQr.body.content.split('\n')[0], `${baseUrl}/verify/op/${op.body.record.id}`)

  const zc = await encoder.post('/api/zc', { doc_no: 'ZC-EARLY-0001', registered_owner: 'Early ZC Owner' })
  assert.equal(zc.status, 201, zc.text)
  const zcEnabled = await za.patch(`/api/zc/${zc.body.record.id}/merge`, {
    version: zc.body.record.version,
    changes: { qr_generation_mode: { from: 'on_complete', to: 'during_draft' } },
  })
  assert.equal(zcEnabled.status, 200, zcEnabled.text)
  const zcQr = await za.get(`/api/zc/${zc.body.record.id}/qr`)
  assert.equal(zcQr.status, 200, zcQr.text)
  assert.equal(zcQr.body.content.split('\n')[0], `${baseUrl}/verify/zc/${zc.body.record.id}`)
})

test('An LC completes without a decision and verification waits for ZA', async () => {
  const created = await encoder.post('/api/lc', lcComplete({ doc_no: 'LC-LIFECYCLE-0001' }))
  assert.equal(created.status, 201, created.text)
  const draft = created.body.record
  assert.equal(draft.status, 'draft')

  // Option A: Decision is not a completion requirement for any role.
  const completed = await encoder.post(`/api/lc/${draft.id}/complete`, {
    ...lcComplete({ doc_no: 'LC-LIFECYCLE-0001' }),
    version: draft.version,
  })
  assert.equal(completed.status, 200, completed.text)
  assert.equal(completed.body.record.status, 'complete')

  const pending = await new Client().get(`/api/verify/lc/${draft.id}`)
  assert.equal(pending.status, 200, pending.text)
  assert.equal(pending.body.valid, false)
  assert.equal(pending.body.status, 'awaiting_decision')
  assert.equal(pending.body.docNo, undefined, 'An undecided LC must not expose record details.')
  assert.match(pending.body.message, /still being prepared/i)

  const decided = await za.patch(`/api/lc/${draft.id}/merge`, {
    version: completed.body.record.version,
    changes: { decision: { from: null, to: 'Granted' } },
  })
  assert.equal(decided.status, 200, decided.text)
  assert.equal(decided.body.record.decision, 'Granted')

  const valid = await new Client().get(`/api/verify/lc/${draft.id}`)
  assert.equal(valid.status, 200, valid.text)
  assert.equal(valid.body.valid, true)
  assert.equal(valid.body.docNo, 'LC-LIFECYCLE-0001')
  assert.equal(valid.body.owner, 'Draft Owner')
  assert.equal(valid.body.status, 'Granted')

  // Reopening keeps the ZA decision and invalidates verification again.
  const reopened = await za.post(`/api/lc/${draft.id}/reopen`, { version: decided.body.record.version })
  assert.equal(reopened.status, 200, reopened.text)
  assert.equal(reopened.body.record.status, 'draft')
  assert.equal(reopened.body.record.decision, 'Granted')

  const invalid = await new Client().get(`/api/verify/lc/${draft.id}`)
  assert.equal(invalid.status, 200, invalid.text)
  assert.equal(invalid.body.valid, false)
  assert.equal(invalid.body.docNo, undefined)
})

test('ZA fields are absent for other roles and a full PUT never wipes them', async () => {
  const created = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-REDACT-0001' }))
  assert.equal(created.status, 201, created.text)
  const id = created.body.record.id

  const set = await za.patch(`/api/lc/${id}/merge`, {
    version: created.body.record.version,
    changes: {
      decision: { from: null, to: 'Granted' },
      remarks: { from: null, to: 'ZA only remark' },
      qr_generation_mode: { from: 'on_complete', to: 'during_draft' },
    },
  })
  assert.equal(set.status, 200, set.text)

  const hiddenFields = ['decision', 'remarks', 'qr_generation_mode']
  for (const client of [encoder, monitoring]) {
    const list = await client.get('/api/lc?q=LC-REDACT-0001')
    assert.equal(list.status, 200, list.text)
    for (const field of hiddenFields) {
      assert.equal(list.body.rows[0][field], undefined, `List must omit ${field}.`)
    }
    const detail = await client.get(`/api/lc/${id}`)
    assert.equal(detail.status, 200, detail.text)
    for (const field of hiddenFields) {
      assert.equal(detail.body.record[field], undefined, `Record must omit ${field}.`)
    }
    assert.equal(detail.body.qr, null)
    const activity = await client.get(`/api/lc/${id}/activity`)
    assert.equal(activity.status, 200, activity.text)
    assert.ok(
      !activity.body.activity.some((entry) => hiddenFields.includes(entry.field)),
      'The activity timeline must not mention ZA-only fields.',
    )
  }

  // A conflict probe on a ZA field is refused before any value is returned.
  const probe = await encoder.patch(`/api/lc/${id}/merge`, {
    version: set.body.record.version,
    changes: { remarks: { from: 'guess', to: 'other' } },
  })
  assert.equal(probe.status, 403, probe.text)
  assert.equal(probe.body.code, 'za_field_forbidden')
  assert.equal(probe.body.conflicts, undefined)

  // A non-ZA full PUT omits the keys; the stored values must survive.
  const current = await za.get(`/api/lc/${id}`)
  const put = await encoder.put(`/api/lc/${id}`, {
    ...lcDraft({ doc_no: 'LC-REDACT-0001' }),
    version: current.body.record.version,
  })
  assert.equal(put.status, 200, put.text)
  for (const field of hiddenFields) assert.equal(put.body.record[field], undefined)

  const after = await za.get(`/api/lc/${id}`)
  assert.equal(after.body.record.decision, 'Granted')
  assert.equal(after.body.record.remarks, 'ZA only remark')
  assert.equal(after.body.record.qr_generation_mode, 'during_draft')

  const merged = await monitoring.patch(`/api/lc/${id}/merge`, {
    version: after.body.record.version,
    changes: { lot_no: { from: null, to: 'LOT-REDACT' } },
  })
  assert.equal(merged.status, 200, merged.text)
  assert.equal(merged.body.record.remarks, undefined)

  const completed = await encoder.post(`/api/lc/${id}/complete`, {
    ...lcComplete({ doc_no: 'LC-REDACT-0001' }),
    version: merged.body.record.version,
  })
  assert.equal(completed.status, 200, completed.text)
  assert.equal(completed.body.record.decision, undefined)

  // OP and ZC use the same redaction for their ZA field.
  const op = await encoder.post('/api/op', { doc_no: 'OP-REDACT-0001', owner_name: 'Redact OP' })
  const zc = await encoder.post('/api/zc', { doc_no: 'ZC-REDACT-0001', registered_owner: 'Redact ZC' })
  for (const [key, record, field] of [
    ['op', op.body.record, 'za_comment'],
    ['zc', zc.body.record, 'remarks'],
  ]) {
    const saved = await za.patch(`/api/${key}/${record.id}/merge`, {
      version: record.version,
      changes: { [field]: { from: null, to: 'ZA note' } },
    })
    assert.equal(saved.status, 200, saved.text)
    const hidden = await monitoring.get(`/api/${key}/${record.id}`)
    assert.equal(hidden.body.record[field], undefined)
    assert.equal(hidden.body.record.qr_generation_mode, undefined)
    const zaView = await za.get(`/api/${key}/${record.id}`)
    assert.equal(zaView.body.record[field], 'ZA note')
  }
})

test('Decision filters, sorting, export columns and dashboard figures are ZA-only', async () => {
  const undecided = await encoder.post('/api/lc', {
    ...lcComplete({ doc_no: 'LC-AWAIT-0001', owner_name: 'Awaiting Owner' }),
    status: 'complete',
  })
  assert.equal(undecided.status, 201, undecided.text)
  const decided = await encoder.post('/api/lc', {
    ...lcComplete({ doc_no: 'LC-AWAIT-0002', owner_name: 'Decided Owner' }),
    status: 'complete',
  })
  assert.equal(decided.status, 201, decided.text)
  const decidedSet = await za.patch(`/api/lc/${decided.body.record.id}/merge`, {
    version: decided.body.record.version,
    changes: { decision: { from: null, to: 'Denied' } },
  })
  assert.equal(decidedSet.status, 200, decidedSet.text)

  const zaAwaiting = await za.get('/api/lc?awaitingDecision=1&q=LC-AWAIT')
  assert.equal(zaAwaiting.status, 200, zaAwaiting.text)
  assert.deepEqual(
    zaAwaiting.body.rows.map((row) => row.doc_no),
    ['LC-AWAIT-0001'],
  )
  assert.ok(zaAwaiting.body.summary.awaitingDecision >= 1)

  for (const client of [encoder, monitoring]) {
    const deniedFilter = await client.get('/api/lc?awaitingDecision=1')
    assert.equal(deniedFilter.status, 403, deniedFilter.text)
    const deniedSort = await client.get('/api/lc?sort=decision')
    assert.equal(deniedSort.status, 403, deniedSort.text)
    const ignoredFilter = await client.get('/api/lc?q=LC-AWAIT&decision=Denied')
    assert.equal(ignoredFilter.status, 200, ignoredFilter.text)
    assert.equal(ignoredFilter.body.total, 2, 'A decision filter must be ignored, not applied.')
    assert.equal(ignoredFilter.body.summary.granted, undefined)
    assert.equal(ignoredFilter.body.summary.awaitingDecision, undefined)
  }

  // Export: Monitoring never gets the ZA columns, with or without drafts.
  const monitoringExport = await monitoring.get('/api/lc/export?format=csv&q=LC-AWAIT')
  assert.equal(monitoringExport.status, 200, monitoringExport.text)
  const monitoringHeader = monitoringExport.text.split('\r\n')[0]
  assert.ok(!monitoringHeader.includes(',Decision,'), monitoringHeader)
  assert.ok(!monitoringHeader.includes(',Remarks (Zoning Admin / OR use only)'), monitoringHeader)
  const monitoringDrafts = await monitoring.get('/api/lc/export?format=csv&q=LC-AWAIT&includeDrafts=1')
  assert.equal(monitoringDrafts.status, 200, monitoringDrafts.text)
  assert.ok(!monitoringDrafts.text.split('\r\n')[0].includes(',Decision,'))

  const zaExport = await za.get('/api/lc/export?format=csv&q=LC-AWAIT')
  assert.equal(zaExport.status, 200, zaExport.text)
  const zaHeader = zaExport.text.split('\r\n')[0]
  assert.ok(zaHeader.includes(',Decision,'), zaHeader)
  assert.ok(zaHeader.includes(',Remarks (Zoning Admin / OR use only)'), zaHeader)

  // Dashboard: Granted/Denied and awaitingDecision are ZA-only.
  const encoderDashboard = await encoder.get('/api/dashboard')
  assert.equal(encoderDashboard.status, 200, encoderDashboard.text)
  assert.equal(encoderDashboard.body.decisions, undefined)
  const zaDashboard = await za.get('/api/dashboard')
  assert.equal(zaDashboard.status, 200, zaDashboard.text)
  assert.ok(zaDashboard.body.decisions)
  assert.ok(zaDashboard.body.decisions.denied >= 1)
  assert.ok(zaDashboard.body.decisions.awaitingDecision >= 1)
})

test('Monitoring export omits the OP and ZC ZA columns', async () => {
  const opExport = await monitoring.get('/api/op/export?format=csv&includeDrafts=1')
  assert.equal(opExport.status, 200, opExport.text)
  assert.ok(!opExport.text.split('\r\n')[0].includes(',ZA Comment'))

  const zcExport = await monitoring.get('/api/zc/export?format=csv&includeDrafts=1')
  assert.equal(zcExport.status, 200, zcExport.text)
  assert.ok(!zcExport.text.split('\r\n')[0].includes(',Remarks (Zoning Administrator use only)'))

  const zaOpExport = await za.get('/api/op/export?format=csv')
  assert.ok(zaOpExport.text.split('\r\n')[0].includes(',ZA Comment'))
})

test('Encoders cannot export or import; Monitoring can export but not import', async () => {
  const encoderExport = await encoder.get('/api/lc/export?format=csv')
  assert.equal(encoderExport.status, 403)
  const encoderPreview = await encoder.post('/api/lc/import/preview', {})
  assert.equal(encoderPreview.status, 403)

  const monitoringExport = await monitoring.get('/api/lc/export?format=csv')
  assert.equal(monitoringExport.status, 200)
  const monitoringPreview = await monitoring.post('/api/lc/import/preview', {})
  assert.equal(monitoringPreview.status, 403)
  const monitoringCreate = await monitoring.post('/api/lc', lcDraft({ doc_no: 'LC-MON-0001' }))
  assert.equal(monitoringCreate.status, 201, monitoringCreate.text)
})

test('Admin password reset forces a change and is audit-logged', async () => {
  const reset = await admin.post(`/api/users/${users.encoder_test}/password`, { password: 'TempPass123!' })
  assert.equal(reset.status, 200, reset.text)
  assert.equal(reset.body.mustChangePassword, true)

  const forced = new Client()
  const login = await forced.post('/api/auth/login', {
    username: 'encoder_test',
    password: 'TempPass123!',
  })
  assert.equal(login.status, 200, login.text)
  assert.equal(login.body.user.mustChangePassword, true)

  const blocked = await forced.get('/api/lc')
  assert.equal(blocked.status, 403, blocked.text)
  assert.equal(blocked.body.code, 'password_change_required')

  const changed = await forced.post('/api/auth/change-password', {
    currentPassword: 'TempPass123!',
    newPassword: 'NewPass123!',
  })
  assert.equal(changed.status, 200, changed.text)
  assert.equal(changed.body.user.mustChangePassword, false)

  const allowed = await forced.get('/api/lc')
  assert.equal(allowed.status, 200, allowed.text)

  const audit = await admin.get('/api/audit')
  assert.equal(audit.status, 200)
  const entry = audit.body.entries.find(
    (row) => row.action === 'password_reset' && row.entity_id === users.encoder_test,
  )
  assert.ok(entry, 'Password reset must appear in the user audit log.')
  assert.equal(entry.user_name, 'IT Administrator')

  // Restore the shared encoder client's password for a clean handover.
  const changedBack = await forced.post('/api/auth/change-password', {
    currentPassword: 'NewPass123!',
    newPassword: 'InitialPass123!',
  })
  assert.equal(changedBack.status, 200, changedBack.text)
})

test('Schema migration upgrades a populated v1 database, keeps rows complete and backs up first', async () => {
  const previousDb = process.env.DB_PATH
  const previousBackup = process.env.BACKUP_DIR
  const migrationDir = path.join(testDir, 'migration')
  fs.mkdirSync(path.join(migrationDir, 'backups'), { recursive: true })
  process.env.DB_PATH = path.join(migrationDir, 'old.db')
  process.env.BACKUP_DIR = path.join(migrationDir, 'backups')

  const { createBaseline } = await import('../server/schema.js')
  const { runMigrations, LATEST_VERSION } = await import('../server/migrations.js')
  const database = new DatabaseSync(process.env.DB_PATH)
  database.exec('PRAGMA foreign_keys = ON;')
  createBaseline(database)
  const now = new Date().toISOString()
  database
    .prepare(
      `INSERT INTO locational_clearances
         (doc_date, doc_no, doc_no_norm, owner_name, decision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run('2025-06-01', 'LC-OLD-1', 'lc-old-1', 'Old Owner', 'Granted', now, now)

  const result = runMigrations(database, { info() {} })
  assert.equal(result.to, LATEST_VERSION)
  assert.ok(result.backup, 'A pre-migration backup must be written.')
  assert.equal(fs.existsSync(result.backup), true)
  const row = database
    .prepare('SELECT status, doc_no, version, qr_generation_mode FROM locational_clearances')
    .get()
  assert.equal(row.status, 'complete')
  assert.equal(row.doc_no, 'LC-OLD-1')
  assert.equal(row.version, 1)
  assert.equal(row.qr_generation_mode, 'on_complete')
  assert.equal(Number(database.prepare('SELECT MAX(version) AS version FROM schema_version').get().version), LATEST_VERSION)
  for (const table of ['locational_clearances', 'occupancy_permits', 'zoning_certificates']) {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all()
    assert.ok(
      columns.some((column) => column.name === 'qr_generation_mode'),
      `${table} should receive the QR preference column.`,
    )
  }

  database
    .prepare(
      `INSERT INTO locational_clearances (owner_name, status, created_at, updated_at)
       VALUES (?, 'draft', ?, ?)`,
    )
    .run('No Number Draft', now, now)
  database
    .prepare(
      `INSERT INTO locational_clearances (owner_name, status, created_at, updated_at)
       VALUES (?, 'draft', ?, ?)`,
    )
    .run('Another No Number Draft', now, now)
  const blanks = database.prepare('SELECT COUNT(*) AS n FROM locational_clearances WHERE doc_no IS NULL').get()
  assert.equal(Number(blanks.n), 2)
  database.close()

  process.env.DB_PATH = previousDb
  process.env.BACKUP_DIR = previousBackup
})
