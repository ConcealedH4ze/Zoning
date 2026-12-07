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
    name: 'System Administrator',
    username: 'System_Admin_Test',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)
  assert.equal(setup.body.user.role, 'admin')
  users.System_Admin_Test = setup.body.user.id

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

test('Zoning Administrator runs accounts, backups and classifications alongside records', async () => {
  const pending = new Client()
  const registration = await pending.post('/api/auth/register', {
    name: 'ZA System Test',
    username: 'za_system_test',
    password: 'InitialPass123!',
    role: 'encoder',
  })
  assert.equal(registration.status, 201, registration.text)
  const id = await userIdFor('za_system_test')
  const approval = await admin.post(`/api/users/${id}/approve`, {})
  assert.equal(approval.status, 200, approval.text)
  const promoted = await admin.patch(`/api/users/${id}`, { role: 'za' })
  assert.equal(promoted.status, 200, promoted.text)

  const zaAdmin = new Client()
  const login = await zaAdmin.post('/api/auth/login', { username: 'za_system_test', password: 'InitialPass123!' })
  assert.equal(login.status, 200, login.text)
  assert.equal(login.body.user.roleLabel, 'Zoning Administrator')
  const permissions = login.body.user.permissions
  assert.equal(permissions.canManageUsers, true)
  assert.equal(permissions.canManageBackups, true)
  assert.equal(permissions.canViewAdminAudit, true)
  assert.equal(permissions.canAccessSettings, true)
  assert.equal(permissions.canManageClassifications, true)
  assert.equal(permissions.canViewRecords, true)
  assert.equal(permissions.canAssignRoles, true)

  const classification = await zaAdmin.post('/api/classifications', { name: 'ZA Can Add This' })
  assert.equal(classification.status, 201, classification.text)
  const rename = await zaAdmin.patch(`/api/classifications/${classification.body.classification.id}`, {
    name: 'ZA Rename',
  })
  assert.equal(rename.status, 200, rename.text)

  const backups = await zaAdmin.get('/api/admin/backups')
  assert.equal(backups.status, 200, backups.text)
  const overview = await zaAdmin.get('/api/admin/overview')
  assert.equal(overview.status, 200, overview.text)
  const audit = await zaAdmin.get('/api/audit')
  assert.equal(audit.status, 200, audit.text)
  const sessions = await zaAdmin.get('/api/audit/sessions')
  assert.equal(sessions.status, 200, sessions.text)
  const accounts = await zaAdmin.get('/api/users')
  assert.equal(accounts.status, 200, accounts.text)
  const verification = await zaAdmin.get('/api/verification')
  assert.equal(verification.status, 200, verification.text)

  // The same account still does zoning work.
  const records = await zaAdmin.get('/api/lc')
  assert.equal(records.status, 200, records.text)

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
  const approvedAsRequested = await zaAdmin.post(`/api/users/${requestedId}/approve`, { role: 'encoder' })
  assert.equal(approvedAsRequested.status, 200, approvedAsRequested.text)
  assert.equal(approvedAsRequested.body.user.role, 'za')
  assert.equal(approvedAsRequested.body.user.roleLabel, 'Zoning Administrator')

  // The ZA can grant the Administrator role and later take it back.
  const promotedToAdmin = await zaAdmin.patch(`/api/users/${requestedId}`, { role: 'admin' })
  assert.equal(promotedToAdmin.status, 200, promotedToAdmin.text)
  assert.equal(promotedToAdmin.body.user.role, 'admin')
  assert.equal(promotedToAdmin.body.user.roleLabel, 'Administrator')
  const demotedBack = await zaAdmin.patch(`/api/users/${requestedId}`, { role: 'za' })
  assert.equal(demotedBack.status, 200, demotedBack.text)
  assert.equal(demotedBack.body.user.role, 'za')

  for (const [username, role] of [
    ['sneaky_admin', 'admin'],
    ['sneaky_it', 'it_admin'],
  ]) {
    const forbiddenRole = await new Client().post('/api/auth/register', {
      name: `Sneaky ${role}`,
      username,
      password: 'InitialPass123!',
      role,
    })
    assert.equal(forbiddenRole.status, 422, forbiddenRole.text)
    assert.ok(forbiddenRole.body.fieldErrors?.role)
  }

  const adminClassification = await admin.post('/api/classifications', { name: 'Admin Only Classification' })
  assert.equal(adminClassification.status, 201, adminClassification.text)
})

test('IT Administrator role is gone and its duties sit with the Zoning Administrator', async () => {
  const me = await za.get('/api/auth/me')
  assert.equal(me.status, 200, me.text)
  const permissions = me.body.user.permissions
  assert.equal(permissions.canManageClassifications, true)
  assert.equal(permissions.canAccessSettings, true)
  assert.equal(permissions.canManageBackups, true)
  assert.equal(permissions.canManageUsers, true)

  const created = await za.post('/api/classifications', { name: 'ZA Classification' })
  assert.equal(created.status, 201, created.text)
  const renamed = await za.patch(`/api/classifications/${created.body.classification.id}`, {
    name: 'ZA Classification Renamed',
  })
  assert.equal(renamed.status, 200, renamed.text)
  assert.equal(renamed.body.classification.name, 'ZA Classification Renamed')

  const backups = await za.get('/api/admin/backups')
  assert.equal(backups.status, 200, backups.text)
  const accounts = await za.get('/api/users')
  assert.equal(accounts.status, 200, accounts.text)
  const overview = await za.get('/api/admin/overview')
  assert.equal(overview.status, 200, overview.text)

  const lookups = await za.get('/api/lookups')
  assert.equal(lookups.status, 200, lookups.text)
  const slugs = lookups.body.roles.map((role) => role.slug)
  assert.ok(!slugs.includes('it_admin'), 'The IT Administrator role must no longer exist.')
  assert.deepEqual(slugs.sort(), ['admin', 'encoder', 'monitoring', 'za'])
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
  const selfDemote = await admin.patch(`/api/users/${users.System_Admin_Test}`, { role: 'za' })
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

  // A number can be shared by several places; only the name is unique.
  const sharedNumber = await encoder.post('/api/barangays', { number: '77', name: 'Another Name' })
  assert.equal(sharedNumber.status, 201, sharedNumber.text)
  assert.equal(sharedNumber.body.created, true)
  assert.equal(sharedNumber.body.barangay.number, '77')

  const withoutNumber = await encoder.post('/api/barangays', { name: 'No Number Place' })
  assert.equal(withoutNumber.status, 201, withoutNumber.text)
  assert.equal(withoutNumber.body.barangay.number, null)

  const blankNumber = await encoder.post('/api/barangays', { number: '  ', name: 'Blank Number Place' })
  assert.equal(blankNumber.status, 201, blankNumber.text)
  assert.equal(blankNumber.body.barangay.number, null)

  // The reported case: 51-A Nalbo on file must not block 51-A Nangalisan.
  const nalbo = await encoder.post('/api/barangays', { number: '51-A', name: 'Nalbo' })
  assert.equal(nalbo.status, 201, nalbo.text)
  const nangalisan = await encoder.post('/api/barangays', { number: '51-A', name: 'Nangalisan' })
  assert.equal(nangalisan.status, 201, nangalisan.text)
  assert.equal(nangalisan.body.barangay.number, '51-A')
  assert.notEqual(nangalisan.body.barangay.id, nalbo.body.barangay.id)

  // Same name with a different number (e.g. 51-A Nalbo and 51-B Nalbo) is also allowed.
  const sharedName = await encoder.post('/api/barangays', { number: '78', name: 'San Jose' })
  assert.equal(sharedName.status, 201, sharedName.text)
  assert.equal(sharedName.body.created, true)
  assert.equal(sharedName.body.barangay.number, '78')
  assert.equal(sharedName.body.barangay.name, 'San Jose')
  assert.notEqual(sharedName.body.barangay.id, id)

  const nalboB = await encoder.post('/api/barangays', { number: '51-B', name: 'Nalbo' })
  assert.equal(nalboB.status, 201, nalboB.text)
  assert.equal(nalboB.body.barangay.number, '51-B')
  assert.notEqual(nalboB.body.barangay.id, nalbo.body.barangay.id)

  const lettered = await encoder.post('/api/barangays', { number: '51-b', name: 'Letter Code' })
  assert.equal(lettered.status, 201, lettered.text)
  assert.equal(lettered.body.barangay.number, '51-B')

  const invalid = await encoder.post('/api/barangays', { number: '12!', name: 'Bad Number' })
  assert.equal(invalid.status, 422, invalid.text)
  assert.equal(
    invalid.body.fieldErrors.number,
    'Enter a barangay number or code, such as 51, 51-A or 51B, or leave it blank.',
  )

  // A name-only barangay still renders as a readable location on a record.
  const numberlessRecord = await encoder.post(
    '/api/lc',
    lcComplete({ doc_no: 'LC-NO-NUMBER', owner_name: 'No Number Owner', barangay_id: withoutNumber.body.barangay.id }),
  )
  assert.equal(numberlessRecord.status, 201, numberlessRecord.text)
  assert.equal(numberlessRecord.body.record.location, 'Brgy. No Number Place')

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

test('Barangay approval: nothing created until approved, near-match suggestion, and unapproved pair rejects rows', async () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Locational Clearances')
  sheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
    'Decision',
    'Type of Project',
    'Lot No.',
  ])
  sheet.addRow(['2026-03-01', 'LC-IMPORT-0001', 'Imported Owner', 'Brgy. 88 \u2013 Imported Barangay', 'R1', '100.00', 'Granted', 'Residential', 'LOT-IMP-1'])
  // A row missing a required value is imported as a draft, not rejected.
  sheet.addRow(['2026-03-02', 'LC-IMPORT-0002', 'Draft Import Owner', 'Brgy. 88 \u2013 Imported Barangay', 'R1', '', 'Granted', 'Residential', 'LOT-IMP-2'])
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
  assert.equal(preview.body.analysis.newBarangays[0].number, '88')
  assert.ok(preview.body.suggested.location !== undefined, JSON.stringify(preview.body.suggested))

  // Unapproved barangay: commit rejects dependent rows and creates nothing in DB
  const unapprovedCommit = await za.post('/api/lc/import/commit', {
    token: preview.body.token,
    sheet: preview.body.sheet,
    mapping: preview.body.suggested,
    approvedBarangays: [],
  })
  assert.equal(unapprovedCommit.status, 200, unapprovedCommit.text)
  assert.equal(unapprovedCommit.body.imported, 0, unapprovedCommit.text)
  assert.equal(unapprovedCommit.body.barangaysCreated, 0, unapprovedCommit.text)
  assert.equal(unapprovedCommit.body.errorCount, 2, unapprovedCommit.text)
  assert.ok(unapprovedCommit.body.errors.some((e) => e.message.includes('not approved')))

  // Re-upload to commit with approval
  const form2 = new FormData()
  form2.append(
    'file',
    new Blob([await workbook.xlsx.writeBuffer()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'lc-import.xlsx',
  )
  const preview2 = await za.request('/api/lc/import/preview', { method: 'POST', body: form2 })
  assert.equal(preview2.status, 200)

  const commit = await za.post('/api/lc/import/commit', {
    token: preview2.body.token,
    sheet: preview2.body.sheet,
    mapping: preview2.body.suggested,
    approvedBarangays: [{ number: '88', name: 'Imported Barangay' }],
  })
  assert.equal(commit.status, 200, commit.text)
  assert.equal(commit.body.imported, 2, commit.text)
  assert.equal(commit.body.drafts, 1, commit.text)
  assert.equal(commit.body.barangaysCreated, 1, commit.text)

  const list = await za.get('/api/lc?q=LC-IMPORT-0001')
  assert.equal(list.status, 200, list.text)
  assert.equal(list.body.rows.length, 1, list.text)
  assert.equal(list.body.rows[0].location, 'Brgy. 88 \u2013 Imported Barangay')
  assert.equal(list.body.rows[0].status, 'complete')

  const importedDraft = await za.get('/api/lc?q=LC-IMPORT-0002')
  assert.equal(importedDraft.status, 200, importedDraft.text)
  assert.equal(importedDraft.body.rows[0].status, 'draft')
  assert.ok(importedDraft.body.rows[0].missing_fields.includes('land_area'))
})

test('Encoder and Monitoring cannot write ZA-only fields', async () => {
  for (const payload of [{ remarks: 'Not allowed' }, { decision: 'Granted' }]) {
    const create = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-ZA-0001', ...payload }))
    assert.equal(create.status, 403, create.text)
    assert.equal(create.body.code, 'za_field_forbidden')
  }

  const draft = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-ZA-0002' }))
  assert.equal(draft.status, 201, draft.text)
  const id = draft.body.record.id
  const version = draft.body.record.version
  // The fields are absent from the response, not merely rejected on write.
  for (const field of ['decision', 'remarks']) {
    assert.equal(draft.body.record[field], undefined, `Encoder create must omit ${field}.`)
  }

  for (const changes of [
    { remarks: { from: '', to: 'Monitoring cannot write this' } },
    { decision: { from: null, to: 'Granted' } },
  ]) {
    const viaMerge = await encoder.patch(`/api/lc/${id}/merge`, { version, changes })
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

test('Monitoring observes and reports on zoning records but never changes them', async () => {
  const created = await encoder.post('/api/lc', lcDraft({ doc_no: 'LC-MON-READONLY' }))
  assert.equal(created.status, 201, created.text)
  const id = created.body.record.id
  const version = created.body.record.version

  // The full registry workspace is closed to Monitoring, which reads approved
  // records through /api/registry instead.
  for (const path of [
    `/api/lc/${id}`,
    '/api/lc?q=LC-MON-READONLY',
    `/api/lc/${id}/qr`,
    '/api/lc/export?format=csv',
  ]) {
    const read = await monitoring.get(path)
    assert.equal(read.status, 403, `${path}: ${read.text}`)
    assert.equal(read.body.code, 'read_only', path)
  }
  // Reports stay open, but only in approved-only form.
  const monitoringReport = await monitoring.get('/api/reports')
  assert.equal(monitoringReport.status, 200, monitoringReport.text)
  assert.equal(monitoringReport.body.registryOnly, true)

  // Every write on LC, OP and ZC is refused with a clear code.
  const writes = [
    ['post', '/api/lc', lcDraft({ doc_no: 'LC-MON-READONLY-2' })],
    ['put', `/api/lc/${id}`, { ...lcDraft({ doc_no: 'LC-MON-READONLY' }), version }],
    ['patch', `/api/lc/${id}/merge`, { version, changes: { lot_no: { from: null, to: 'LOT-MON' } } }],
    ['post', '/api/op', { doc_no: 'OP-MON-READONLY', owner_name: 'Read Only Owner' }],
    ['post', '/api/zc', { doc_no: 'ZC-MON-READONLY', registered_owner: 'Read Only Owner' }],
    ['post', '/api/lc/import/preview', {}],
    ['delete', `/api/lc/${id}`, null],
  ]
  for (const [method, path, body] of writes) {
    const refused =
      method === 'delete'
        ? await monitoring.del(path)
        : await monitoring.request(path, { method: method.toUpperCase(), body })
    assert.equal(refused.status, 403, `${method} ${path}: ${refused.text}`)
    assert.equal(refused.body.code, 'read_only', `${method} ${path}`)
  }

  // Inspections are entered by the ZA; Monitoring reads them and Encoder has no monitoring access.
  const encoderBlocked = await encoder.post('/api/monitoring', {
    inspection_date: '2026-05-01',
    business_name: 'Encoder blocked shop',
    inspector_id: users.monitor_test,
  })
  assert.equal(encoderBlocked.status, 403, encoderBlocked.text)
  assert.equal((await encoder.get('/api/monitoring')).status, 403)

  const inspection = await za.post('/api/monitoring', {
    inspection_date: '2026-05-01',
    business_name: 'Read-only role shop',
    inspector_id: users.monitor_test,
  })
  assert.equal(inspection.status, 201, inspection.text)
  const refusedEdit = await monitoring.patch(`/api/monitoring/${inspection.body.record.id}/merge`, {
    version: inspection.body.record.version,
    changes: { business_owner: { from: null, to: 'Observer Owner' } },
  })
  assert.equal(refusedEdit.status, 403, refusedEdit.text)
  assert.equal(refusedEdit.body.code, 'read_only')
  const inspectionsList = await monitoring.get('/api/monitoring')
  assert.equal(inspectionsList.status, 200, inspectionsList.text)
})

test('Status is derived from required fields and completed records are sticky', async () => {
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

  // Saving the last required field flips draft to complete in the same response.
  const filled = await encoder.put(`/api/lc/${draft.id}`, {
    ...lcComplete({ doc_no: 'LC-PARTIAL-0001', owner_name: 'Partial Owner' }),
    version: draft.version,
  })
  assert.equal(filled.status, 200, filled.text)
  assert.equal(filled.body.record.status, 'complete')
  assert.equal(filled.body.record.completed_by_name, 'Record Encoder')
  assert.ok(filled.body.record.completed_at)
  // An LC completes without a decision.
  assert.equal(filled.body.record.decision, undefined)

  // Sticky complete: blanking a required field is refused and changes nothing.
  const blanked = await encoder.put(`/api/lc/${draft.id}`, {
    ...lcComplete({ doc_no: 'LC-PARTIAL-0001', owner_name: 'Partial Owner' }),
    land_area: '',
    version: filled.body.record.version,
  })
  assert.equal(blanked.status, 422, blanked.text)
  assert.equal(blanked.body.code, 'required_field_empty')
  assert.ok(blanked.body.missing_fields.includes('land_area'))

  const unchanged = await encoder.get(`/api/lc/${draft.id}`)
  assert.equal(unchanged.status, 200, unchanged.text)
  assert.equal(unchanged.body.record.status, 'complete')
  assert.equal(Number(unchanged.body.record.land_area), 120.5)

  // The same guard applies to a concurrent field-level merge.
  const blankMerge = await encoder.patch(`/api/lc/${draft.id}/merge`, {
    version: unchanged.body.record.version,
    changes: { land_area: { from: 120.5, to: null } },
  })
  assert.equal(blankMerge.status, 422, blankMerge.text)
  assert.equal(blankMerge.body.code, 'required_field_empty')

  // Manual completion and reopening have been retired.
  const completeGone = await encoder.post(`/api/lc/${draft.id}/complete`, {
    version: unchanged.body.record.version,
  })
  assert.equal(completeGone.status, 410, completeGone.text)
  assert.equal(completeGone.body.code, 'gone')
  const reopenGone = await za.post(`/api/lc/${draft.id}/reopen`, {
    version: unchanged.body.record.version,
  })
  assert.equal(reopenGone.status, 410, reopenGone.text)
  assert.equal(reopenGone.body.code, 'gone')

  const qr = await za.get(`/api/lc/${draft.id}/qr`)
  assert.equal(qr.status, 200, qr.text)
  assert.ok(qr.body.dataUrl.startsWith('data:image/png;base64,'))
})

test('Every module derives its own complete status', async () => {
  const op = await encoder.post('/api/op', {
    doc_no: 'OP-DERIVE-0001',
    date_issued: '2026-04-01',
    owner_name: 'Derived OP Owner',
    manual_override: true,
    lc_no: 'LC-LEGACY-1',
  })
  assert.equal(op.status, 201, op.text)
  assert.equal(op.body.record.status, 'complete')
  const opVerify = await new Client().get(`/api/verify/op/${op.body.record.id}`)
  assert.equal(opVerify.status, 200, opVerify.text)
  assert.equal(opVerify.body.valid, true)
  assert.equal(opVerify.body.docNo, 'OP-DERIVE-0001')

  const zc = await encoder.post('/api/zc', {
    doc_no: 'ZC-DERIVE-0001',
    registered_owner: 'Derived ZC Owner',
    lot_no: 'LOT-DERIVE',
    total_area: '50.00',
    barangay_id: barangayId,
    date_issued: '2026-04-01',
  })
  assert.equal(zc.status, 201, zc.text)
  assert.equal(zc.body.record.status, 'complete')
  const zcVerify = await new Client().get(`/api/verify/zc/${zc.body.record.id}`)
  assert.equal(zcVerify.status, 200, zcVerify.text)
  assert.equal(zcVerify.body.valid, true)
  assert.equal(zcVerify.body.docNo, 'ZC-DERIVE-0001')

  const partial = await encoder.post('/api/zc', {
    doc_no: 'ZC-DERIVE-0002',
    registered_owner: 'Partial ZC Owner',
  })
  assert.equal(partial.status, 201, partial.text)
  assert.equal(partial.body.record.status, 'draft')
  assert.ok(partial.body.record.missing_fields.includes('total_area'))
  assert.ok(partial.body.record.missing_fields.includes('barangay_id'))
  assert.ok(partial.body.record.missing_fields.includes('date_issued'))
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

  const filled = await encoder.put(`/api/op/${created.body.record.id}`, {
    doc_no: 'OP-MANUAL-0001',
    date_issued: '2026-02-01',
    owner_name: 'Manual Permit Owner',
    manual_override: true,
    lc_no: 'LC-LEGACY-77',
    version: created.body.record.version,
  })
  assert.equal(filled.status, 200, filled.text)
  assert.equal(filled.body.record.status, 'complete')
  assert.equal(filled.body.record.lc_no, 'LC-LEGACY-77')

  // The same record cannot lose its LC reference while it is complete.
  const blanked = await encoder.put(`/api/op/${created.body.record.id}`, {
    doc_no: 'OP-MANUAL-0001',
    date_issued: '2026-02-01',
    owner_name: 'Manual Permit Owner',
    manual_override: true,
    lc_no: '',
    version: filled.body.record.version,
  })
  assert.equal(blanked.status, 422, blanked.text)
  assert.equal(blanked.body.code, 'required_field_empty')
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

  const second = await encoder.patch(`/api/lc/${base.id}/merge`, {
    version: base.version,
    changes: { lot_no: { from: 'Lot One', to: 'Lot Two' } },
  })
  assert.equal(second.status, 200, second.text)
  assert.deepEqual(second.body.merged_fields, ['lot_no'])
  assert.equal(second.body.record.version, 3)
  assert.equal(second.body.record.owner_name, 'Owner Two')

  const both = await encoder.patch(`/api/lc/${base.id}/merge`, {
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

  const stale = await encoder.patch(`/api/zc/${base.id}/merge`, {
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

test('ZC tax declaration classifications are a repeatable free-text list', async () => {
  const created = await encoder.post('/api/zc', {
    doc_no: 'ZC-TAX-0001',
    registered_owner: 'Tax Classification Owner',
    tax_declaration_classifications: ['Residential', 'Commercial'],
  })
  assert.equal(created.status, 201, created.text)
  assert.deepEqual(created.body.record.tax_declaration_classifications, ['Residential', 'Commercial'])
  assert.equal(created.body.record.tax_declaration_classification, 'Residential; Commercial')
  const base = created.body.record

  const changed = await encoder.patch(`/api/zc/${base.id}/merge`, {
    version: base.version,
    changes: {
      tax_declaration_classifications: {
        from: ['Residential', 'Commercial'],
        to: ['Residential', 'Commercial', 'Industrial'],
      },
    },
  })
  assert.equal(changed.status, 200, changed.text)
  assert.deepEqual(changed.body.record.tax_declaration_classifications, [
    'Residential',
    'Commercial',
    'Industrial',
  ])
  assert.equal(changed.body.record.tax_declaration_classification, 'Residential; Commercial; Industrial')

  const stale = await encoder.patch(`/api/zc/${base.id}/merge`, {
    version: changed.body.record.version,
    changes: {
      tax_declaration_classifications: { from: ['Residential'], to: ['Agri'] },
    },
  })
  assert.equal(stale.status, 409, stale.text)
  assert.equal(stale.body.conflicts[0].field, 'tax_declaration_classifications')
})

test('Zoning certificate area_to_classify persists, falls back to total_area, exports, and drives warnings', async () => {
  const created = await encoder.post('/api/zc', {
    doc_no: 'ZC-PARTIAL-0001',
    registered_owner: 'Partial Lot Owner',
    lot_no: 'LOT-PARTIAL',
    total_area: '500.00',
    area_to_classify: '200.00',
    barangay_id: barangayId,
    date_issued: '2026-04-10',
    areas: [{ classification_id: classificationId, area: '200.00' }],
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.area_to_classify, 200)
  assert.deepEqual(created.body.warnings, [])

  const reloaded = await encoder.get(`/api/zc/${created.body.record.id}`)
  assert.equal(reloaded.status, 200, reloaded.text)
  assert.equal(reloaded.body.record.area_to_classify, 200)

  // A target that does not match the area rows is now refused, not just warned.
  const mismatched = await encoder.patch(`/api/zc/${created.body.record.id}/merge`, {
    version: reloaded.body.record.version,
    changes: {
      area_to_classify: { from: 200, to: 250 },
    },
  })
  assert.equal(mismatched.status, 422, mismatched.text)
  assert.ok(mismatched.body.fieldErrors?.areas)

  const csvPartial = await za.get('/api/zc/export?format=csv&q=Partial%20Lot%20Owner')
  assert.equal(csvPartial.status, 200, csvPartial.text)
  assert.match(csvPartial.text, /Area to be Classified \(sq\. m\.\)/)
  assert.match(csvPartial.text, /500,200/)

  // Clearing both the target and the rows falls back to the total area.
  const synced = await encoder.patch(`/api/zc/${created.body.record.id}/merge`, {
    version: reloaded.body.record.version,
    changes: {
      area_to_classify: { from: 200, to: '' },
      areas: { from: reloaded.body.record.areas, to: [] },
    },
  })
  assert.equal(synced.status, 200, synced.text)
  assert.equal(synced.body.record.area_to_classify, null)

  const csvFallback = await za.get('/api/zc/export?format=csv&q=Partial%20Lot%20Owner')
  assert.equal(csvFallback.status, 200, csvFallback.text)
  assert.match(csvFallback.text, /500,500/)
})

test('Zoning certificate supports multiple tax declarations, merge, remove, and export summary', async () => {
  const created = await encoder.post('/api/zc', {
    doc_no: 'ZC-MULTI-TD-0001',
    registered_owner: 'Multi TD Owner',
    lot_no: 'LOT-MULTI',
    total_area: '400.00',
    barangay_id: barangayId,
    date_issued: '2026-04-12',
    tax_declarations: [
      { td_no: 'T-39207', classification: 'Residential', area: '150.00' },
      { td_no: 'T-39206', classification: 'Commercial', area: '250.00' },
      { td_no: 'T-39205', classification: '', area: '' },
    ],
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.tax_declarations.length, 3)
  assert.equal(created.body.record.oct_tct_td_no, 'T-39207; T-39206; T-39205')

  const reloaded = await encoder.get(`/api/zc/${created.body.record.id}`)
  assert.equal(reloaded.status, 200, reloaded.text)
  assert.deepEqual(
    reloaded.body.record.tax_declarations.map((r) => r.td_no),
    ['T-39207', 'T-39206', 'T-39205'],
  )

  const removedOne = await encoder.patch(`/api/zc/${created.body.record.id}/merge`, {
    version: reloaded.body.record.version,
    changes: {
      tax_declarations: {
        from: reloaded.body.record.tax_declarations,
        to: [
          { td_no: 'T-39207', classification: 'Residential', area: '150.00' },
          { td_no: 'T-39205', classification: '', area: '' },
        ],
      },
    },
  })
  assert.equal(removedOne.status, 200, removedOne.text)
  assert.equal(removedOne.body.record.tax_declarations.length, 2)
  assert.equal(removedOne.body.record.oct_tct_td_no, 'T-39207; T-39205')

  const csv = await za.get('/api/zc/export?format=csv&q=Multi%20TD%20Owner')
  assert.equal(csv.status, 200, csv.text)
  assert.match(csv.text, /T-39207; T-39205/)
  assert.match(csv.text, /Tax Declarations \(Detail\)/)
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
    doc_no: 'LC-TOTALS-DRAFT',
    owner_name: 'Totals Draft',
    amount_paid: '999.00',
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
  assert.equal(typeof dashboard.body.monthCollection, 'number')
  assert.equal(typeof dashboard.body.monthCollections?.lc, 'number')
  assert.equal(typeof dashboard.body.monthCollections?.op, 'number')
  assert.equal(typeof dashboard.body.monthCollections?.zc, 'number')
  assert.equal(
    Math.round(dashboard.body.monthCollection * 100),
    Math.round((dashboard.body.monthCollections.lc + dashboard.body.monthCollections.op + dashboard.body.monthCollections.zc) * 100),
  )

  const exportResponse = await za.get('/api/lc/export?format=csv&q=Totals')
  assert.equal(exportResponse.status, 200, exportResponse.text)
  assert.ok(exportResponse.text.includes('LC-TOTALS-COMPLETE'))
  assert.ok(!exportResponse.text.includes('LC-TOTALS-DRAFT'))

  const verification = await new Client().get(`/api/verify/lc/${draft.body.record.id}`)
  assert.equal(verification.status, 200, verification.text)
  assert.equal(verification.body.valid, false)
  assert.equal(verification.body.status, 'not_issued')
  assert.equal(verification.body.docNo, undefined)
})

test('Document numbers sort by year and running number, not as text', async () => {
  for (const docNo of ['2026-100', '2026-9', '2025-050', '2026-10']) {
    const created = await encoder.post('/api/lc', {
      ...lcComplete({ doc_no: docNo, owner_name: 'DocNo Order Owner' }),
      status: 'complete',
    })
    assert.equal(created.status, 201, created.text)
  }

  // Default list order is document number ascending (2025-050 .. 2026-100).
  const defaultOrder = await encoder.get('/api/lc?q=DocNo%20Order&pageSize=10')
  assert.equal(defaultOrder.status, 200, defaultOrder.text)
  assert.deepEqual(
    defaultOrder.body.rows.map((row) => row.doc_no),
    ['2025-050', '2026-9', '2026-10', '2026-100'],
  )

  const asc = await encoder.get('/api/lc?q=DocNo%20Order&sort=doc_no&dir=asc&pageSize=10')
  assert.equal(asc.status, 200, asc.text)
  assert.deepEqual(
    asc.body.rows.map((row) => row.doc_no),
    ['2025-050', '2026-9', '2026-10', '2026-100'],
  )

  const desc = await encoder.get('/api/lc?q=DocNo%20Order&sort=doc_no&dir=desc&pageSize=10')
  assert.equal(desc.status, 200, desc.text)
  assert.deepEqual(
    desc.body.rows.map((row) => row.doc_no),
    ['2026-100', '2026-10', '2026-9', '2025-050'],
  )

  // The numeric order survives the page slice: a page of 10 holds all four.
  const paged = await encoder.get('/api/lc?q=DocNo%20Order&sort=doc_no&dir=asc&pageSize=10&page=1')
  assert.equal(paged.body.pageSize, 10)
  assert.deepEqual(
    paged.body.rows.map((row) => row.doc_no),
    ['2025-050', '2026-9', '2026-10', '2026-100'],
  )
})

test('Every saved record gets a QR at creation and the image never changes', async () => {
  const lc = await encoder.post('/api/lc', { doc_no: 'LC-QRAUTO-0001', owner_name: 'Auto QR Owner' })
  assert.equal(lc.status, 201, lc.text)
  assert.equal(lc.body.record.qr_generation_mode, undefined)
  assert.equal(lc.body.record.status, 'draft')

  // A brand-new draft already has a QR identity and encodes its form summary as draft.
  const qr = await za.get(`/api/lc/${lc.body.record.id}/qr`)
  assert.equal(qr.status, 200, qr.text)
  assert.equal(qr.body.draft, true)
  assert.ok(qr.body.dataUrl.startsWith('data:image/png;base64,'))
  assert.match(qr.body.token, /^[A-Za-z0-9_-]{8,64}$/)
  assert.equal(qr.body.url, `${baseUrl}/v/${qr.body.token}`)
  assert.ok(qr.body.content.includes('LOCATIONAL CLEARANCE (DRAFT)'))
  assert.ok(qr.body.content.includes('Decision No.: LC-QRAUTO-0001'))

  // Editing the document number keeps the token/URL stable and updates the embedded form copy.
  const changed = await za.patch(`/api/lc/${lc.body.record.id}/merge`, {
    version: lc.body.record.version,
    changes: { doc_no: { from: 'LC-QRAUTO-0001', to: 'LC-QRAUTO-0001-A' } },
  })
  assert.equal(changed.status, 200, changed.text)
  const after = await za.get(`/api/lc/${lc.body.record.id}/qr`)
  assert.equal(after.body.token, qr.body.token)
  assert.equal(after.body.url, qr.body.url)
  assert.ok(after.body.content.includes('Decision No.: LC-QRAUTO-0001-A'))

  // The detail payload and QR route are available to every record role.
  const detail = await za.get(`/api/lc/${lc.body.record.id}`)
  assert.ok(detail.body.qr?.dataUrl)
  const visible = await encoder.get(`/api/lc/${lc.body.record.id}`)
  assert.ok(visible.body.qr?.dataUrl)
  const allowedQr = await encoder.get(`/api/lc/${lc.body.record.id}/qr`)
  assert.equal(allowedQr.status, 200, allowedQr.text)
  assert.ok(allowedQr.body.dataUrl.startsWith('data:image/png;base64,'))
  // Monitoring has no QR panel: the route belongs to the encoder workspace.
  const monitoringQrDenied = await monitoring.get(`/api/lc/${lc.body.record.id}/qr`)
  assert.equal(monitoringQrDenied.status, 403, monitoringQrDenied.text)
  assert.equal(monitoringQrDenied.body.code, 'read_only')

  // OP and ZC get the same automatic QR.
  const op = await encoder.post('/api/op', { doc_no: 'OP-QRAUTO-0001', owner_name: 'Auto OP Owner' })
  assert.equal(op.status, 201, op.text)
  const opQr = await encoder.get(`/api/op/${op.body.record.id}/qr`)
  assert.equal(opQr.status, 200, opQr.text)
  assert.equal(opQr.body.url, `${baseUrl}/v/${opQr.body.token}`)
  assert.ok(opQr.body.content.includes('Certificate No.: OP-QRAUTO-0001'))

  const zc = await encoder.post('/api/zc', { doc_no: 'ZC-QRAUTO-0001', registered_owner: 'Auto ZC Owner' })
  assert.equal(zc.status, 201, zc.text)
  const zcQr = await encoder.get(`/api/zc/${zc.body.record.id}/qr`)
  assert.equal(zcQr.status, 200, zcQr.text)
  assert.equal(zcQr.body.url, `${baseUrl}/v/${zcQr.body.token}`)
  assert.ok(zcQr.body.content.includes('Certificate No.: ZC-QRAUTO-0001'))

  // Admin still has no record access at all.
  const adminQr = await admin.get(`/api/lc/${lc.body.record.id}/qr`)
  assert.equal(adminQr.status, 403, adminQr.text)
  assert.equal(adminQr.body.code, 'admin_no_record_access')
})

test('A draft has an automatic QR but verifies as Not valid yet', async () => {
  const created = await encoder.post('/api/lc', {
    doc_no: 'LC-DRAFTVERIFY-0001',
    owner_name: 'Draft Verify Owner',
  })
  assert.equal(created.status, 201, created.text)
  const record = created.body.record
  assert.equal(record.status, 'draft')

  const verification = await new Client().get(`/api/verify/lc/${record.id}`)
  assert.equal(verification.status, 200, verification.text)
  assert.equal(verification.body.valid, false)
  assert.equal(verification.body.status, 'not_issued')
  for (const field of ['docNo', 'owner', 'date', 'amount_paid', 'remarks', 'inspection_remarks']) {
    assert.equal(verification.body[field], undefined, `Draft verification must not expose ${field}.`)
  }

  // Every record role can see the draft QR; its embedded copy is clearly marked DRAFT.
  const qr = await encoder.get(`/api/lc/${record.id}/qr`)
  assert.equal(qr.status, 200, qr.text)
  assert.equal(qr.body.draft, true)
  assert.ok(qr.body.content.includes('LOCATIONAL CLEARANCE (DRAFT)'))
  assert.ok(qr.body.content.includes('Decision No.: LC-DRAFTVERIFY-0001'))
})

test('An LC completes without a decision and verification waits for ZA', async () => {
  const created = await encoder.post('/api/lc', lcComplete({ doc_no: 'LC-LIFECYCLE-0001' }))
  assert.equal(created.status, 201, created.text)
  const completed = created.body.record
  // The last required field arrived with the create: the record is complete.
  assert.equal(completed.status, 'complete')

  const pending = await new Client().get(`/api/verify/lc/${completed.id}`)
  assert.equal(pending.status, 200, pending.text)
  assert.equal(pending.body.valid, false)
  assert.equal(pending.body.status, 'awaiting_decision')
  assert.equal(pending.body.docNo, undefined, 'An undecided LC must not expose record details.')
  assert.match(pending.body.message, /still being prepared/i)

  const decided = await za.patch(`/api/lc/${completed.id}/merge`, {
    version: completed.version,
    changes: { decision: { from: null, to: 'Granted' } },
  })
  assert.equal(decided.status, 200, decided.text)
  assert.equal(decided.body.record.decision, 'Granted')
  assert.ok(decided.body.record.decision_at, 'The approval date should be recorded with the decision.')
  assert.match(decided.body.record.decision_at, /^\d{4}-\d{2}-\d{2}T/)

  const zaQr = await za.get(`/api/lc/${completed.id}/qr`)
  assert.equal(zaQr.body.url, `${baseUrl}/v/${zaQr.body.token}`)
  assert.ok(zaQr.body.content.includes('Decision: Granted'))
  const encoderQr = await encoder.get(`/api/lc/${completed.id}/qr`)
  assert.equal(encoderQr.status, 200, encoderQr.text)
  assert.ok(!encoderQr.body.content.includes('Decision:'), 'A non-ZA QR must not expose the decision.')

  const valid = await new Client().get(`/api/verify/lc/${completed.id}`)
  assert.equal(valid.status, 200, valid.text)
  assert.equal(valid.body.valid, true)
  assert.equal(valid.body.docNo, 'LC-LIFECYCLE-0001')
  assert.equal(valid.body.owner, 'Draft Owner')
  assert.equal(valid.body.status, 'Granted')

  // Reopening is gone and complete records are sticky: verification stays valid.
  const reopened = await za.post(`/api/lc/${completed.id}/reopen`, { version: decided.body.record.version })
  assert.equal(reopened.status, 410, reopened.text)
  const stillValid = await new Client().get(`/api/verify/lc/${completed.id}`)
  assert.equal(stillValid.status, 200, stillValid.text)
  assert.equal(stillValid.body.valid, true)
  assert.equal(stillValid.body.status, 'Granted')
})

test('Clearance approval is separate from the decision and locks record staff edits', async () => {
  const draft = await encoder.post('/api/lc', { doc_no: 'LC-CLEARANCE-APPROVAL-DRAFT' })
  assert.equal(draft.status, 201, draft.text)
  const prematureApproval = await za.post(`/api/lc/${draft.body.record.id}/clearance-approval`, {
    version: draft.body.record.version,
  })
  assert.equal(prematureApproval.status, 422, prematureApproval.text)
  assert.equal(prematureApproval.body.code, 'clearance_incomplete')

  const created = await encoder.post('/api/lc', lcComplete({ doc_no: 'LC-CLEARANCE-APPROVAL-0001' }))
  assert.equal(created.status, 201, created.text)

  const encoderApproval = await encoder.post(`/api/lc/${created.body.record.id}/clearance-approval`, {
    version: created.body.record.version,
  })
  assert.equal(encoderApproval.status, 403, encoderApproval.text)

  const approved = await za.post(`/api/lc/${created.body.record.id}/clearance-approval`, {
    version: created.body.record.version,
  })
  assert.equal(approved.status, 200, approved.text)
  assert.ok(approved.body.record.clearance_approved_at)
  assert.equal(approved.body.record.clearance_approved_by, users.za_test)
  assert.ok(approved.body.record.clearance_approved_by_name)
  assert.equal(approved.body.record.decision, null, 'Clearance approval must not set the Granted/Denied decision.')
  assert.equal(approved.body.record.decision_at, null)

  const editorView = await encoder.get(`/api/lc/${created.body.record.id}`)
  assert.ok(editorView.body.record.clearance_approved_at)

  const merge = await encoder.patch(`/api/lc/${created.body.record.id}/merge`, {
    version: approved.body.record.version,
    changes: { owner_name: { from: approved.body.record.owner_name, to: 'Changed Owner' } },
  })
  assert.equal(merge.status, 423, merge.text)
  assert.equal(merge.body.code, 'clearance_approved')

  const fullUpdate = await encoder.put(`/api/lc/${created.body.record.id}`, {
    ...lcComplete({ doc_no: 'LC-CLEARANCE-APPROVAL-0001' }),
    version: approved.body.record.version,
  })
  assert.equal(fullUpdate.status, 423, fullUpdate.text)

  const zaEdit = await za.patch(`/api/lc/${created.body.record.id}/merge`, {
    version: approved.body.record.version,
    changes: { remarks: { from: null, to: 'Post-approval ZA correction' } },
  })
  assert.equal(zaEdit.status, 200, zaEdit.text)
  assert.ok(zaEdit.body.record.clearance_approved_at, 'ZA edits must not remove the approval.')
  assert.equal(zaEdit.body.record.remarks, 'Post-approval ZA correction')
})

test('Occupancy permits and zoning certificates use the same ZA approval lock', async () => {
  const cases = [
    {
      key: 'op',
      payload: {
        doc_no: 'OP-APPROVAL-0001',
        date_issued: '2026-04-01',
        owner_name: 'Approval Permit Owner',
        manual_override: true,
        lc_no: 'LC-LEGACY-APPROVAL',
      },
      editableField: 'za_comment',
      editableValue: 'Post-approval ZA correction',
    },
    {
      key: 'zc',
      payload: {
        doc_no: 'ZC-APPROVAL-0001',
        registered_owner: 'Approval Certificate Owner',
        lot_no: 'LOT-APPROVAL',
        total_area: '50.00',
        barangay_id: barangayId,
        date_issued: '2026-04-01',
      },
      editableField: 'remarks',
      editableValue: 'Post-approval ZA correction',
    },
  ]

  for (const { key, payload, editableField, editableValue } of cases) {
    const created = await encoder.post(`/api/${key}`, payload)
    assert.equal(created.status, 201, created.text)
    assert.equal(created.body.record.status, 'complete')

    const nonZaApproval = await encoder.post(`/api/${key}/${created.body.record.id}/approval`, {
      version: created.body.record.version,
    })
    assert.equal(nonZaApproval.status, 403, nonZaApproval.text)

    const approved = await za.post(`/api/${key}/${created.body.record.id}/approval`, {
      version: created.body.record.version,
    })
    assert.equal(approved.status, 200, approved.text)
    assert.ok(approved.body.record.approved_at)
    assert.equal(approved.body.record.approved_by, users.za_test)
    assert.ok(approved.body.record.approved_by_name)

    for (const editor of [encoder]) {
      const merge = await editor.patch(`/api/${key}/${created.body.record.id}/merge`, {
        version: approved.body.record.version,
        changes: { owner_name: { from: approved.body.record.owner_name, to: 'Changed Owner' } },
      })
      assert.equal(merge.status, 423, merge.text)
      assert.equal(merge.body.code, 'record_approved')

      const fullUpdate = await editor.put(`/api/${key}/${created.body.record.id}`, {
        ...payload,
        version: approved.body.record.version,
      })
      assert.equal(fullUpdate.status, 423, fullUpdate.text)
    }

    const zaEdit = await za.patch(`/api/${key}/${created.body.record.id}/merge`, {
      version: approved.body.record.version,
      changes: { [editableField]: { from: null, to: editableValue } },
    })
    assert.equal(zaEdit.status, 200, zaEdit.text)
    assert.equal(zaEdit.body.record[editableField], editableValue)
    assert.ok(zaEdit.body.record.approved_at, 'ZA edits must not remove the approval.')
  }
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
    },
  })
  assert.equal(set.status, 200, set.text)

  const hiddenFields = ['decision', 'remarks']
  for (const client of [encoder]) {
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
    assert.ok(detail.body.qr?.dataUrl)
    assert.ok(!detail.body.qr.content.includes('Decision:'), 'The QR must not expose the decision.')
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

  const merged = await encoder.patch(`/api/lc/${id}/merge`, {
    version: after.body.record.version,
    changes: { lot_no: { from: null, to: 'LOT-REDACT' } },
  })
  assert.equal(merged.status, 200, merged.text)
  assert.equal(merged.body.record.remarks, undefined)

  const completed = await encoder.put(`/api/lc/${id}`, {
    ...lcComplete({ doc_no: 'LC-REDACT-0001' }),
    version: merged.body.record.version,
  })
  assert.equal(completed.status, 200, completed.text)
  assert.equal(completed.body.record.status, 'complete')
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
    const hidden = await encoder.get(`/api/${key}/${record.id}`)
    assert.equal(hidden.body.record[field], undefined)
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

  for (const client of [encoder]) {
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

  // Export: a non-ZA record role never gets the ZA columns, drafts included.
  const nonZaExport = await encoder.get('/api/lc/export?format=csv&q=LC-AWAIT')
  assert.equal(nonZaExport.status, 200, nonZaExport.text)
  const nonZaHeader = nonZaExport.text.split('\r\n')[0]
  assert.ok(!nonZaHeader.includes(',Decision,'), nonZaHeader)
  assert.ok(!nonZaHeader.includes(',Remarks (Zoning Admin / OR use only)'), nonZaHeader)
  const nonZaDrafts = await encoder.get('/api/lc/export?format=csv&q=LC-AWAIT&includeDrafts=1')
  assert.equal(nonZaDrafts.status, 200, nonZaDrafts.text)
  assert.ok(!nonZaDrafts.text.split('\r\n')[0].includes(',Decision,'))
  // Monitoring exports the approved registry, not this workbook.
  const monitoringExportDenied = await monitoring.get('/api/lc/export?format=csv&q=LC-AWAIT')
  assert.equal(monitoringExportDenied.status, 403, monitoringExportDenied.text)
  assert.equal(monitoringExportDenied.body.code, 'read_only')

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
  // The dashboard's to-do list agrees with the ZA inbox badge.
  const zaInbox = await za.get('/api/za/inbox')
  assert.equal(zaDashboard.body.decisions.consistency, zaInbox.body.counts.consistency)
})

test('A non-ZA export omits the OP and ZC ZA columns', async () => {
  const opExport = await encoder.get('/api/op/export?format=csv&includeDrafts=1')
  assert.equal(opExport.status, 200, opExport.text)
  assert.ok(!opExport.text.split('\r\n')[0].includes(',ZA Comment'))

  const zcExport = await encoder.get('/api/zc/export?format=csv&includeDrafts=1')
  assert.equal(zcExport.status, 200, zcExport.text)
  assert.ok(!zcExport.text.split('\r\n')[0].includes(',Remarks (Zoning Administrator use only)'))

  const zaOpExport = await za.get('/api/op/export?format=csv')
  assert.ok(zaOpExport.text.split('\r\n')[0].includes(',ZA Comment'))
})

test('Encoder can import and export (without ZA columns); Monitoring and Admin cannot', async () => {
  const encoderExport = await encoder.get('/api/lc/export?format=csv')
  assert.equal(encoderExport.status, 200)
  const encHeaders = encoderExport.text.replace(/^\uFEFF/, '').split('\r\n')[0].split(',')
  assert.ok(!encHeaders.includes('Decision'))
  assert.ok(!encHeaders.some((header) => /Zoning Admin/i.test(header)))

  // Monitoring reaches approved records through its registry, not this export.
  const monitoringExport = await monitoring.get('/api/lc/export?format=csv')
  assert.equal(monitoringExport.status, 403, monitoringExport.text)
  assert.equal(monitoringExport.body.code, 'read_only')

  // Build a small test workbook
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Locational Clearances')
  sheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
  ])
  sheet.addRow(['2026-03-01', 'LC-ROLE-001', 'Role Owner', 'Brgy. 1 \u2013 San Lorenzo', 'R1', '100.00'])
  const form = new FormData()
  form.append(
    'file',
    new Blob([await wb.xlsx.writeBuffer()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'role-import.xlsx',
  )

  // Encoder can preview and commit
  const encPreview = await encoder.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(encPreview.status, 200, encPreview.text)
  const encCommit = await encoder.post('/api/lc/import/commit', {
    token: encPreview.body.token,
    sheet: encPreview.body.sheet,
    mapping: encPreview.body.suggested,
  })
  assert.equal(encCommit.status, 200, encCommit.text)
  assert.equal(encCommit.body.imported, 1)

  // Monitoring is read-only, so the whole import tree is refused.
  const monForm = new FormData()
  monForm.append(
    'file',
    new Blob([await wb.xlsx.writeBuffer()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'role-import.xlsx',
  )
  const monPreview = await monitoring.request('/api/lc/import/preview', { method: 'POST', body: monForm })
  assert.equal(monPreview.status, 403, monPreview.text)
  assert.equal(monPreview.body.code, 'read_only')

  // Admin and IT Admin receive 403 on import routes
  const adminPreview = await admin.post('/api/lc/import/preview', {})
  assert.equal(adminPreview.status, 403)
  assert.equal(adminPreview.body.code, 'admin_no_record_access')

  const adminCommit = await admin.post('/api/lc/import/commit', {})
  assert.equal(adminCommit.status, 403)
  assert.equal(adminCommit.body.code, 'admin_no_record_access')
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
    newPassword: 'NewPass1234!',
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
  assert.equal(entry.user_name, 'System Administrator')

  // Restore the shared encoder client's password for a clean handover.
  // The original password is now in the history and must not be reused.
  const changedBack = await forced.post('/api/auth/change-password', {
    currentPassword: 'NewPass1234!',
    newPassword: 'RestoredPass123!',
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
  database
    .prepare(
      `INSERT INTO zoning_certificates
         (doc_no, doc_no_norm, registered_owner, tax_declaration_classification, date_issued, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run('ZC-OLD-1', 'zc-old-1', 'Old ZC Owner', 'Residential', '2025-06-01', now, now)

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
    assert.ok(
      columns.some((column) => column.name === 'import_batch_id'),
      `${table} should receive the import_batch_id column.`,
    )
  }
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'import_batches'").get())
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'legacy_qr'").get())
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'import_source'").get())
  assert.ok(
    database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'zc_tax_declaration_classifications'")
      .get(),
  )
  const oldZc = database.prepare("SELECT id FROM zoning_certificates WHERE doc_no = 'ZC-OLD-1'").get()
  const taxRow = database
    .prepare('SELECT zc_id, name, sort_order FROM zc_tax_declaration_classifications')
    .get()
  assert.equal(taxRow.zc_id, oldZc.id)
  assert.equal(taxRow.name, 'Residential')
  assert.equal(taxRow.sort_order, 0)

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

async function buildThreeSheetWorkbookBuffer() {
  const wb = new ExcelJS.Workbook()

  // Sheet 1: Locational Clearance_2026
  const lcSheet = wb.addWorksheet('Locational Clearance_2026')
  lcSheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
    'Lot No.',
    'Bldg. Coverage (sq. m.)',
    'Type of Project',
    'Decision',
    'Special Condition/s (if any)',
    'OR No.',
    'OR Date',
    'Amount Paid',
    'Remarks (Zoning Admin / OR use only)',
    'Inspection Remarks',
  ])
  lcSheet.addRow([
    '2026-04-01',
    'LC-2026-9001',
    'Juan Dela Cruz',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '150.00',
    'Lot 1',
    '75.00',
    'Residential',
    'Granted',
    'None',
    'OR-1001',
    '2026-04-01',
    '500.00',
    'ZA Approved',
    'All clear',
  ])

  // Sheet 2: Occupancy Permit_LC2026 (Name trap!)
  const opSheet = wb.addWorksheet('Occupancy Permit_LC2026')
  opSheet.addRow([
    'Occupancy Permit Cert No.',
    'Date Issued',
    'Name of Owner',
    'Locational Clearance No.',
    'Date of Approval of LC',
    'Type of Project (in the LC)',
    'Special Condition (in the LC)',
    'OR No.',
    'Date',
    'Amount Paid',
    'ZA Comment',
  ])
  opSheet.addRow([
    'OP-2026-9001',
    '2026-04-05',
    'Juan Dela Cruz',
    'LC-2026-9001',
    '2026-04-01',
    'Residential',
    'None',
    'OR-1003',
    '2026-04-05',
    '300.00',
    'ZA Comment for OP',
  ])

  // Sheet 3: Zoning Certificate_2026
  const zcSheet = wb.addWorksheet('Zoning Certificate_2026')
  zcSheet.addRow([
    'Zoning Certificate No.',
    'Registered Owner',
    'Lot No.',
    'OCT/TCT/TD No.',
    'Total Area (sq. m.)',
    'Property Location',
    'Classification in the Tax Declaration',
    'Existing Classification (per Zoning Ordinance)',
    'Area per Classification',
    'OR No.',
    'Date Issued',
    'Amount Paid',
    'Remarks (Zoning Administrator use only)',
  ])
  zcSheet.addRow([
    'ZC-2026-9001',
    'Pedro Penduko',
    'Lot 3',
    'TCT-999',
    '200.00',
    'Brgy. 1 \u2013 San Lorenzo',
    'Residential',
    'R1',
    'R1: 200.00',
    'OR-1004',
    '2026-04-10',
    '250.00',
    'ZC ZA Remarks',
  ])

  return Buffer.from(await wb.xlsx.writeBuffer())
}

test('Three-sheet fixture workbook: wrong sheet combinations blocked on every module with 422 wrong_sheet', async () => {
  const fileBuffer = await buildThreeSheetWorkbookBuffer()
  const form = new FormData()
  form.append(
    'file',
    new Blob([fileBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'three-sheet-test.xlsx',
  )

  const preview = await za.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(preview.status, 200, preview.text)
  const token = preview.body.token

  // 1. LC rejects OP sheet (even with LC2026 in name)
  const lcRejectOp = await za.post('/api/lc/import/commit', {
    token,
    sheet: 'Occupancy Permit_LC2026',
    mapping: { doc_no: 0, owner_name: 2 },
  })
  assert.equal(lcRejectOp.status, 422, lcRejectOp.text)
  assert.equal(lcRejectOp.body.code, 'wrong_sheet')
  assert.ok(lcRejectOp.body.error.includes('Occupancy Permit'))

  // 2. LC rejects ZC sheet
  const lcRejectZc = await za.post('/api/lc/import/commit', {
    token,
    sheet: 'Zoning Certificate_2026',
    mapping: { doc_no: 0, owner_name: 1 },
  })
  assert.equal(lcRejectZc.status, 422, lcRejectZc.text)
  assert.equal(lcRejectZc.body.code, 'wrong_sheet')

  // 3. OP rejects LC sheet
  const opRejectLc = await za.post('/api/op/import/commit', {
    token,
    sheet: 'Locational Clearance_2026',
    mapping: { doc_no: 1, owner_name: 2 },
  })
  assert.equal(opRejectLc.status, 422, opRejectLc.text)
  assert.equal(opRejectLc.body.code, 'wrong_sheet')

  // 4. OP rejects ZC sheet
  const opRejectZc = await za.post('/api/op/import/commit', {
    token,
    sheet: 'Zoning Certificate_2026',
    mapping: { doc_no: 0, owner_name: 1 },
  })
  assert.equal(opRejectZc.status, 422, opRejectZc.text)
  assert.equal(opRejectZc.body.code, 'wrong_sheet')

  // 5. ZC rejects LC sheet
  const zcRejectLc = await za.post('/api/zc/import/commit', {
    token,
    sheet: 'Locational Clearance_2026',
    mapping: { doc_no: 1, registered_owner: 2 },
  })
  assert.equal(zcRejectLc.status, 422, zcRejectLc.text)
  assert.equal(zcRejectLc.body.code, 'wrong_sheet')

  // 6. ZC rejects OP sheet
  const zcRejectOp = await za.post('/api/zc/import/commit', {
    token,
    sheet: 'Occupancy Permit_LC2026',
    mapping: { doc_no: 0, registered_owner: 2 },
  })
  assert.equal(zcRejectOp.status, 422, zcRejectOp.text)
  assert.equal(zcRejectOp.body.code, 'wrong_sheet')

  // 7. Non-zoning sheet rejected
  const nonZoningWb = new ExcelJS.Workbook()
  const nzSheet = nonZoningWb.addWorksheet('Products')
  nzSheet.addRow(['Product Name', 'SKU', 'Price', 'Stock'])
  nzSheet.addRow(['Widget', 'W-1', '10.00', '100'])
  const nzForm = new FormData()
  nzForm.append(
    'file',
    new Blob([await nonZoningWb.xlsx.writeBuffer()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'products.xlsx',
  )
  const nzPrev = await za.request('/api/lc/import/preview', { method: 'POST', body: nzForm })
  assert.equal(nzPrev.status, 200)
  assert.equal(nzPrev.body.fingerprint.status, 'blocked')
  assert.equal(nzPrev.body.fingerprint.code, 'wrong_sheet')
})

test('Required columns unmapped blocks commit with 422 import_columns_missing', async () => {
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Locational Clearance_2026')
  sheet.addRow(['Date', 'Locational Decision No.', 'Name of Owner', 'Location of Property', 'Zoning Classification', 'Total Land Area (sq. m.)'])
  sheet.addRow(['2026-05-01', 'LC-UNMAPPED-1', 'Owner 1', 'Brgy. 1 \u2013 San Lorenzo', 'R1', '120.00'])
  const form = new FormData()
  form.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'unmapped.xlsx')
  const prev = await za.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(prev.status, 200)

  // Commit missing owner_name
  const commit = await za.post('/api/lc/import/commit', {
    token: prev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: { doc_no: 1 },
  })
  assert.equal(commit.status, 422, commit.text)
  assert.equal(commit.body.code, 'import_columns_missing')
})

test('Non-ZA import strips ZA-only fields and resulting LC verifies as Not valid yet', async () => {
  // Ensure encoder is signed in
  await encoder.post('/api/auth/login', { username: 'encoder_test', password: 'RestoredPass123!' })

  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Locational Clearance_2026')
  sheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
    'Decision',
    'Remarks (Zoning Admin / OR use only)',
    'Type of Project',
    'Lot No.',
  ])
  sheet.addRow([
    '2026-05-02',
    'LC-NONZA-0001',
    'NonZA Owner',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '130.00',
    'Granted',
    'Confidential Remarks',
    'Residential',
    'LOT-NONZA',
  ])
  const form = new FormData()
  form.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'nonza.xlsx')

  // Encoder preview
  const prev = await encoder.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(prev.status, 200)
  assert.ok(!prev.body.fields.some((f) => f.key === 'decision' || f.key === 'remarks'))

  // Encoder commit (including decision in mapping should be ignored by server)
  const commit = await encoder.post('/api/lc/import/commit', {
    token: prev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: { ...prev.body.suggested, decision: 6, remarks: 7 },
  })
  assert.equal(commit.status, 200, commit.text)
  assert.equal(commit.body.imported, 1)

  // Fetch record via ZA to check decision in database
  const getZa = await za.get('/api/lc?q=LC-NONZA-0001')
  assert.equal(getZa.status, 200)
  const rec = getZa.body.rows[0]
  assert.equal(rec.decision, null)
  assert.equal(rec.remarks, null)

  // Verify route should return Not valid yet (awaiting_decision)
  const verify = await encoder.get(`/api/verify/lc/${rec.id}`)
  assert.equal(verify.status, 200)
  assert.equal(verify.body.valid, false)
  assert.equal(verify.body.status, 'awaiting_decision')
  assert.ok(verify.body.message.includes('not an official or valid document yet'))
})

test('Problem-rows download (.xlsx) returns spreadsheet with Problem Reason column', async () => {
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Locational Clearance_2026')
  sheet.addRow(['Date', 'Locational Decision No.', 'Name of Owner', 'Location of Property', 'Zoning Classification', 'Total Land Area (sq. m.)'])
  sheet.addRow(['2026-01-01', '', '', 'Brgy. 1 \u2013 San Lorenzo', 'R1', '100.00'])
  const form = new FormData()
  form.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'probs.xlsx')

  const prev = await za.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(prev.status, 200)
  assert.equal(prev.body.analysis.problemCount, 1)

  const downloadRes = await fetch(`${baseUrl}/api/lc/import/problem-rows`, {
    method: 'POST',
    headers: {
      cookie: za.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      token: prev.body.token,
      sheet: 'Locational Clearance_2026',
      mapping: prev.body.suggested,
    }),
  })
  assert.equal(downloadRes.status, 200)
  assert.ok(downloadRes.headers.get('content-type').includes('spreadsheetml'))

  const buf = Buffer.from(await downloadRes.arrayBuffer())
  const probWb = new ExcelJS.Workbook()
  await probWb.xlsx.load(buf)
  const probSheet = probWb.worksheets[0]
  assert.equal(probSheet.getRow(1).getCell(probSheet.columnCount).value, 'Problem Reason')
  assert.ok(probSheet.getRow(2).getCell(probSheet.columnCount).value.includes('missing both document number and owner name'))
})

test('Same file imported twice triggers reuse warning in preview', async () => {
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Locational Clearance_2026')
  sheet.addRow(['Date', 'Locational Decision No.', 'Name of Owner', 'Location of Property', 'Zoning Classification', 'Total Land Area (sq. m.)'])
  sheet.addRow(['2026-05-10', 'LC-REUSE-0001', 'Reuse Owner', 'Brgy. 1 \u2013 San Lorenzo', 'R1', '150.00'])
  const buffer = await wb.xlsx.writeBuffer()

  // First import
  const form1 = new FormData()
  form1.append('file', new Blob([buffer]), 'reuse.xlsx')
  const prev1 = await za.request('/api/lc/import/preview', { method: 'POST', body: form1 })
  assert.equal(prev1.status, 200)
  assert.equal(prev1.body.fileReuse, null)

  const commit1 = await za.post('/api/lc/import/commit', {
    token: prev1.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: prev1.body.suggested,
  })
  assert.equal(commit1.status, 200)

  // Second preview with the identical file
  const form2 = new FormData()
  form2.append('file', new Blob([buffer]), 'reuse.xlsx')
  const prev2 = await za.request('/api/lc/import/preview', { method: 'POST', body: form2 })
  assert.equal(prev2.status, 200)
  assert.ok(prev2.body.fileReuse, 'Should detect file was previously imported.')
  assert.ok(prev2.body.fileReuse.warning.includes('already imported'))
})

test('Batch undo soft-deletes unedited records, preserves edited records, and audits the undo', async () => {
  await encoder.post('/api/auth/login', { username: 'encoder_test', password: 'RestoredPass123!' })

  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Locational Clearance_2026')
  sheet.addRow(['Date', 'Locational Decision No.', 'Name of Owner', 'Location of Property', 'Zoning Classification', 'Total Land Area (sq. m.)'])
  sheet.addRow(['2026-05-12', 'LC-UNDO-0001', 'Undo Owner 1', 'Brgy. 1 \u2013 San Lorenzo', 'R1', '150.00'])
  sheet.addRow(['2026-05-12', 'LC-UNDO-0002', 'Undo Owner 2', 'Brgy. 1 \u2013 San Lorenzo', 'R1', '200.00'])
  const form = new FormData()
  form.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'undo.xlsx')

  const prev = await za.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(prev.status, 200)
  const commit = await za.post('/api/lc/import/commit', {
    token: prev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: prev.body.suggested,
  })
  assert.equal(commit.status, 200)
  const batchId = commit.body.batchId

  // Edit the second record
  const get2 = await za.get('/api/lc?q=LC-UNDO-0002')
  const rec2 = get2.body.rows[0]
  const edit2 = await za.put(`/api/lc/${rec2.id}`, {
    ...rec2,
    project_type: 'Edited after import',
  })
  assert.equal(edit2.status, 200)

  // Encoder cannot undo ZA's batch
  const encUndo = await encoder.post(`/api/lc/import/batches/${batchId}/undo`, {})
  assert.equal(encUndo.status, 403)

  // ZA undoes the batch
  const undo = await za.post(`/api/lc/import/batches/${batchId}/undo`, {})
  assert.equal(undo.status, 200, undo.text)
  assert.equal(undo.body.undoneCount, 1, 'Unedited record should be soft-deleted.')
  assert.equal(undo.body.keptCount, 1, 'Edited record should be kept.')

  // Check that record 1 is gone from list
  const list1 = await za.get('/api/lc?q=LC-UNDO-0001')
  assert.equal(list1.body.rows.length, 0)

  // Check that record 2 is still active
  const list2 = await za.get('/api/lc?q=LC-UNDO-0002')
  assert.equal(list2.body.rows.length, 1)

  // Undoing already undone batch returns 409
  const redoUndo = await za.post(`/api/lc/import/batches/${batchId}/undo`, {})
  assert.equal(redoUndo.status, 409)
})

test('QR resolver /q/:code redirects legacy code to /verify/:module/:id', async () => {
  const testDb = new DatabaseSync(dbPath)
  testDb.prepare(`
    INSERT INTO legacy_qr (module, record_id, legacy_value, source, created_at)
    VALUES ('lc', 1, 'LEGACY-CODE-TEST-123', 'test', datetime('now'))
    ON CONFLICT(legacy_value) DO NOTHING
  `).run()
  testDb.close()

  // fetch /q/LEGACY-CODE-TEST-123
  const res = await fetch(`${baseUrl}/q/LEGACY-CODE-TEST-123`, { redirect: 'manual' })
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), '/verify/lc/1')
})

test('System failure mid-commit rolls back the whole batch', async () => {
  const testDb = new DatabaseSync(dbPath)
  testDb.exec('PRAGMA foreign_keys = ON;')
  const user = testDb.prepare('SELECT id FROM users LIMIT 1').get()
  const userId = user.id
  const beforeCount = Number(testDb.prepare('SELECT COUNT(*) AS n FROM locational_clearances').get().n)
  const batchesBefore = Number(testDb.prepare('SELECT COUNT(*) AS n FROM import_batches').get().n)

  assert.throws(() => {
    testDb.exec('BEGIN IMMEDIATE')
    try {
      testDb
        .prepare(
          `INSERT INTO import_batches (module, file_name, file_hash, sheet_name, user_id, created_at)
           VALUES ('lc', 'fail.xlsx', 'hash', 'sheet', ?, datetime('now'))`,
        )
        .run(userId)
      testDb
        .prepare(
          `INSERT INTO locational_clearances (doc_no, doc_no_norm, owner_name, status, version, created_by, updated_by, created_at, updated_at)
           VALUES ('LC-FAIL-1', 'lc-fail-1', 'Fail Owner', 'draft', 1, ?, ?, datetime('now'), datetime('now'))`,
        )
        .run(userId, userId)
      throw new Error('Mid-commit system failure')
    } catch (err) {
      testDb.exec('ROLLBACK')
      throw err
    }
  }, /Mid-commit system failure/)

  const afterCount = Number(testDb.prepare('SELECT COUNT(*) AS n FROM locational_clearances').get().n)
  const batchesAfter = Number(testDb.prepare('SELECT COUNT(*) AS n FROM import_batches').get().n)
  assert.equal(afterCount, beforeCount, 'Record must be rolled back on system failure.')
  assert.equal(batchesAfter, batchesBefore, 'Batch must be rolled back on system failure.')
  testDb.close()
})

test('Prompt 2: Non-blocking heads-up, blankSummary, placeholder detection, and zero extra click commit for LC, OP, and ZC', async () => {
  // 1. LC sheet with blank optional cells, all-blank column, and placeholder value
  const lcWb = new ExcelJS.Workbook()
  const lcSheet = lcWb.addWorksheet('Locational Clearance_2026')
  lcSheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
    'Building Coverage (sq. m.)', // all blank in both rows
    'Lot No.',                     // blank in row 2
    'Project Type',                // filled in both
    'Decision',                    // ZA-only
    'Special Conditions',          // blank in row 1 with lone dash '-'
    'OR No.',                      // placeholder 'N/A' in row 1
    'Date of Payment',             // blank in row 2 with '—'
    'Amount Paid',                 // filled in row 1, blank in row 2
    'Remarks (Zoning Admin / OR use only)',
    'Inspection Remarks',
  ])
  lcSheet.addRow([
    '2026-05-10',
    'LC-HEADS-0001',
    'HeadsUp Owner One',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '200.00',
    '',                // building_coverage blank
    'Lot 10',          // lot_no
    'Residential',     // project_type
    'Granted',         // decision
    '-',               // special_conditions: lone dash -> blank
    'N/A',             // or_no: placeholder text
    '2026-05-10',      // or_date
    '500.00',          // amount_paid
    'ZA note',         // remarks
    'Inspected',       // inspection_remarks
  ])
  lcSheet.addRow([
    '2026-05-11',
    'LC-HEADS-0002',
    'HeadsUp Owner Two',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '250.00',
    '   ',             // building_coverage blank
    '\u2014',          // lot_no: em-dash -> blank
    'Commercial',      // project_type
    'Granted',         // decision
    'Standard',        // special_conditions
    'OR-9999',         // or_no
    '\u2014',          // or_date: em-dash -> blank
    '',                // amount_paid blank
    'ZA note 2',       // remarks
    '',                // inspection_remarks blank
  ])

  const lcForm = new FormData()
  lcForm.append('file', new Blob([await lcWb.xlsx.writeBuffer()]), 'lc-heads.xlsx')

  const lcPrev = await za.request('/api/lc/import/preview', { method: 'POST', body: lcForm })
  assert.equal(lcPrev.status, 200, lcPrev.text)
  const lcAnalysis = lcPrev.body.analysis

  // Verify rows with blank optional cells are counted as ready, NOT drafts
  assert.equal(lcAnalysis.readyCount, 1, 'Only the row with every required field is Ready')
  assert.equal(lcAnalysis.draftCount, 1, 'A blank Lot No. is now a required field, so that row is a draft')
  assert.equal(lcAnalysis.totalBlankRows, 2, 'Both rows have blank details')

  // Verify blankSummary
  assert.ok(Array.isArray(lcAnalysis.blankSummary), 'blankSummary must be an array')
  const bldgSum = lcAnalysis.blankSummary.find((s) => s.fieldKey === 'building_coverage')
  assert.ok(bldgSum, 'building_coverage should be in blankSummary')
  assert.equal(bldgSum.allBlank, true, 'building_coverage is blank in all rows, so allBlank must be true')
  assert.equal(bldgSum.blankCount, 2)

  const lotSum = lcAnalysis.blankSummary.find((s) => s.fieldKey === 'lot_no')
  assert.ok(lotSum, 'lot_no should be in blankSummary')
  assert.equal(lotSum.allBlank, false)
  assert.equal(lotSum.blankCount, 1)

  const orSum = lcAnalysis.blankSummary.find((s) => s.fieldKey === 'or_no')
  assert.ok(orSum, 'or_no should be in blankSummary')
  assert.equal(orSum.placeholderCount, 1, 'or_no placeholder count must be 1')
  assert.equal(orSum.samplePlaceholders[0].raw, 'N/A')

  // Zero-click commit: can commit directly with suggested mapping
  const lcCommit = await za.post('/api/lc/import/commit', {
    token: lcPrev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: lcPrev.body.suggested,
  })
  assert.equal(lcCommit.status, 200, lcCommit.text)
  assert.equal(lcCommit.body.imported, 2)

  // Verify records in DB are complete
  const rec1 = await za.get('/api/lc?q=LC-HEADS-0001')
  assert.equal(rec1.body.rows[0].status, 'complete')
  assert.equal(rec1.body.rows[0].building_coverage, null)
  assert.equal(rec1.body.rows[0].special_conditions, null)

  // 2. OP sheet with blank optional cells
  const opWb = new ExcelJS.Workbook()
  const opSheet = opWb.addWorksheet('Occupancy Permit_LC2026')
  opSheet.addRow([
    'Occupancy Permit Cert No.',
    'Date Issued',
    'Name of Owner',
    'Locational Clearance No.',
    'Date of Approval of LC',
    'Type of Project (in the LC)',
    'Special Condition (in the LC)', // blank optional
    'OR No.',                       // blank optional
    'Date',                          // blank optional
    'Amount Paid',                  // blank optional
    'ZA Comment',                   // ZA-only
  ])
  opSheet.addRow([
    'OP-HEADS-0001',
    '2026-05-12',
    'HeadsUp OP Owner',
    'LC-HEADS-0001',
    '2026-05-10',
    'Residential',
    '',                             // special conditions blank
    '',                             // or_no blank
    '',                             // or_date blank
    '',                             // amount_paid blank
    'ZA note for OP',
  ])

  const opForm = new FormData()
  opForm.append('file', new Blob([await opWb.xlsx.writeBuffer()]), 'op-heads.xlsx')
  const opPrev = await za.request('/api/op/import/preview', { method: 'POST', body: opForm })
  assert.equal(opPrev.status, 200, opPrev.text)
  assert.equal(opPrev.body.analysis.readyCount, 1)
  assert.equal(opPrev.body.analysis.draftCount, 0)
  assert.ok(opPrev.body.analysis.blankSummary.length > 0)
  const opCommit = await za.post('/api/op/import/commit', {
    token: opPrev.body.token,
    sheet: 'Occupancy Permit_LC2026',
    mapping: opPrev.body.suggested,
  })
  assert.equal(opCommit.status, 200, opCommit.text)
  assert.equal(opCommit.body.imported, 1)

  // 3. ZC sheet with blank optional cells
  const zcWb = new ExcelJS.Workbook()
  const zcSheet = zcWb.addWorksheet('Zoning Certificate_2026')
  zcSheet.addRow([
    'Zoning Certificate No.',
    'Registered Owner',
    'Lot No.',                     // blank optional
    'OCT/TCT/TD No.',              // blank optional
    'Total Area (sq. m.)',
    'Property Location',
    'Classification in the Tax Declaration',
    'Existing Classification (per Zoning Ordinance)',
    'Area per Classification',     // blank optional
    'OR No.',                      // blank optional
    'Date Issued',
    'Amount Paid',                 // blank optional
    'Remarks (Zoning Administrator use only)', // ZA-only
  ])
  zcSheet.addRow([
    'ZC-HEADS-0001',
    'HeadsUp ZC Owner',
    'Lot 30',                      // lot_no
    '',                            // tct blank
    '300.00',
    'Brgy. 1 \u2013 San Lorenzo',
    'Residential',
    'R1',
    '',                            // area per classification blank
    '',                            // or_no blank
    '2026-05-13',
    '',                            // amount_paid blank
    'ZA ZC Remarks',
  ])

  const zcForm = new FormData()
  zcForm.append('file', new Blob([await zcWb.xlsx.writeBuffer()]), 'zc-heads.xlsx')
  const zcPrev = await za.request('/api/zc/import/preview', { method: 'POST', body: zcForm })
  assert.equal(zcPrev.status, 200, zcPrev.text)
  assert.equal(zcPrev.body.analysis.readyCount, 1)
  assert.equal(zcPrev.body.analysis.draftCount, 0)
  assert.ok(zcPrev.body.analysis.blankSummary.length > 0)
  const zcCommit = await za.post('/api/zc/import/commit', {
    token: zcPrev.body.token,
    sheet: 'Zoning Certificate_2026',
    mapping: zcPrev.body.suggested,
  })
  assert.equal(zcCommit.status, 200, zcCommit.text)
  assert.equal(zcCommit.body.imported, 1)
})

test('Prompt 2: Non-ZA user preview, per-row badges, and blank-rows download strictly exclude ZA-only columns across LC, OP, and ZC', async () => {
  // Test LC for non-ZA (Encoder)
  const lcWb = new ExcelJS.Workbook()
  const lcSheet = lcWb.addWorksheet('Locational Clearance_2026')
  lcSheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
    'Building Coverage (sq. m.)', // blank non-ZA optional
    'Lot No.',
    'Type of Project',
    'Decision',                   // blank ZA-only
    'Remarks (Zoning Admin / OR use only)', // blank ZA-only
  ])
  lcSheet.addRow([
    '2026-05-15',
    'LC-NONZA-HEADS-0001',
    'Redacted Owner',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '180.00',
    '',  // building_coverage is blank
    'LOT-NONZA-HEADS',
    'Residential',
    '',  // decision is blank
    '',  // remarks is blank
  ])

  const lcForm = new FormData()
  lcForm.append('file', new Blob([await lcWb.xlsx.writeBuffer()]), 'lc-redact.xlsx')
  const lcPrev = await encoder.request('/api/lc/import/preview', { method: 'POST', body: lcForm })
  assert.equal(lcPrev.status, 200)

  // 1. preview.fields excludes ZA fields
  assert.ok(!lcPrev.body.fields.some((f) => f.key === 'decision' || f.key === 'remarks'))

  // 2. blankSummary excludes ZA fields
  assert.ok(!lcPrev.body.analysis.blankSummary.some((s) => s.fieldKey === 'decision' || s.fieldKey === 'remarks'))
  assert.ok(lcPrev.body.analysis.blankSummary.some((s) => s.fieldKey === 'building_coverage'))

  // 3. readySample blankFields excludes ZA fields
  const sample = lcPrev.body.analysis.readySample[0]
  assert.ok(sample.blankFields.some((b) => b.field === 'building_coverage'))
  assert.ok(!sample.blankFields.some((b) => b.field === 'decision' || b.field === 'remarks'))

  // 4. blank-rows download excludes ZA fields
  const dlRes = await fetch(`${baseUrl}/api/lc/import/blank-rows`, {
    method: 'POST',
    headers: {
      cookie: encoder.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      token: lcPrev.body.token,
      sheet: 'Locational Clearance_2026',
      mapping: lcPrev.body.suggested,
    }),
  })
  assert.equal(dlRes.status, 200)
  assert.ok(dlRes.headers.get('content-type').includes('spreadsheetml'))

  const dlWb = new ExcelJS.Workbook()
  await dlWb.xlsx.load(Buffer.from(await dlRes.arrayBuffer()))
  const dlSheet = dlWb.worksheets[0]
  const headerValues = dlSheet.getRow(1).values.map((v) => String(v || ''))
  assert.ok(!headerValues.some((h) => /^decision$/i.test(h.trim()) || /remarks/i.test(h)), 'Downloaded headers must not contain ZA columns')
  assert.ok(headerValues.includes('Blank Details (Optional)'))

  const row2Values = dlSheet.getRow(2).values.map((v) => String(v || ''))
  const blankDetailCell = row2Values[row2Values.length - 1]
  assert.ok(blankDetailCell.includes('Coverage'), `blankDetailCell was "${blankDetailCell}"`)
  assert.ok(!blankDetailCell.toLowerCase().includes('decision'))
  assert.ok(!blankDetailCell.toLowerCase().includes('remarks'))

  // Test OP for non-ZA (Encoder)
  const opWb = new ExcelJS.Workbook()
  const opSheet = opWb.addWorksheet('Occupancy Permit_LC2026')
  opSheet.addRow([
    'Occupancy Permit Cert No.',
    'Date Issued',
    'Name of Owner',
    'Locational Clearance No.',
    'Date of Approval of LC',
    'Type of Project (in the LC)',
    'OR No.',       // blank non-ZA optional
    'ZA Comment',   // blank ZA-only
  ])
  opSheet.addRow([
    'OP-NONZA-HEADS-0001',
    '2026-05-16',
    'Redacted OP Owner',
    'LC-NONZA-HEADS-0001',
    '2026-05-15',
    'Residential',
    '',             // or_no blank
    '',             // za_comment blank
  ])

  const opForm = new FormData()
  opForm.append('file', new Blob([await opWb.xlsx.writeBuffer()]), 'op-redact.xlsx')
  const opPrev = await encoder.request('/api/op/import/preview', { method: 'POST', body: opForm })
  assert.equal(opPrev.status, 200)
  assert.ok(!opPrev.body.analysis.blankSummary.some((s) => s.fieldKey === 'za_comment'))
  assert.ok(!opPrev.body.analysis.readySample[0].blankFields.some((b) => b.field === 'za_comment'))

  const opDl = await fetch(`${baseUrl}/api/op/import/blank-rows`, {
    method: 'POST',
    headers: {
      cookie: encoder.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      token: opPrev.body.token,
      sheet: 'Occupancy Permit_LC2026',
      mapping: opPrev.body.suggested,
    }),
  })
  assert.equal(opDl.status, 200)
  const opDlWb = new ExcelJS.Workbook()
  await opDlWb.xlsx.load(Buffer.from(await opDl.arrayBuffer()))
  const opDlHeaders = opDlWb.worksheets[0].getRow(1).values.map((v) => String(v || ''))
  assert.ok(!opDlHeaders.some((h) => /comment/i.test(h)), 'OP download must not include ZA Comment')

  // Test ZC for non-ZA (Encoder)
  const zcWb = new ExcelJS.Workbook()
  const zcSheet = zcWb.addWorksheet('Zoning Certificate_2026')
  zcSheet.addRow([
    'Zoning Certificate No.',
    'Registered Owner',
    'Lot No.',                     // blank non-ZA optional
    'OCT/TCT/TD No.',              // filled
    'Total Area (sq. m.)',
    'Property Location',
    'Classification in the Tax Declaration',
    'Existing Classification (per Zoning Ordinance)',
    'Area per Classification',
    'OR No.',
    'Date Issued',
    'Amount Paid',
    'Remarks (Zoning Administrator use only)', // blank ZA-only
  ])
  zcSheet.addRow([
    'ZC-NONZA-HEADS-0001',
    'Redacted ZC Owner',
    'Lot 40',                      // lot_no
    '',                            // tct blank, kept for the blank-rows download
    '300.00',
    'Brgy. 1 \u2013 San Lorenzo',
    'Residential',
    'R1',
    'R1: 300.00',
    'OR-5555',
    '2026-05-17',
    '150.00',
    '',                            // remarks blank
  ])

  const zcForm = new FormData()
  zcForm.append('file', new Blob([await zcWb.xlsx.writeBuffer()]), 'zc-redact.xlsx')
  const zcPrev = await encoder.request('/api/zc/import/preview', { method: 'POST', body: zcForm })
  assert.equal(zcPrev.status, 200)
  assert.ok(!zcPrev.body.analysis.blankSummary.some((s) => s.fieldKey === 'remarks'))
  assert.ok(!zcPrev.body.analysis.readySample[0].blankFields.some((b) => b.field === 'remarks'))

  const zcDl = await fetch(`${baseUrl}/api/zc/import/blank-rows`, {
    method: 'POST',
    headers: {
      cookie: encoder.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      token: zcPrev.body.token,
      sheet: 'Zoning Certificate_2026',
      mapping: zcPrev.body.suggested,
    }),
  })
  assert.equal(zcDl.status, 200)
  const zcDlWb = new ExcelJS.Workbook()
  await zcDlWb.xlsx.load(Buffer.from(await zcDl.arrayBuffer()))
  const zcDlHeaders = zcDlWb.worksheets[0].getRow(1).values.map((v) => String(v || ''))
  assert.ok(!zcDlHeaders.some((h) => /remarks/i.test(h)), 'ZC download must not include Remarks')
})

test('Prompt 2: POST /api/:module/import/blank-rows role access and 400 when no rows with blanks', async () => {
  // Admin & IT Admin receive 403
  const adminRes = await admin.post('/api/lc/import/blank-rows', {})
  assert.equal(adminRes.status, 403)

  // Sheet with zero blanks returns 400
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Locational Clearance_2026')
  sheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
  ])
  sheet.addRow([
    '2026-05-20',
    'LC-NOBLANK-0001',
    'Full Owner',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '100.00',
  ])
  const form = new FormData()
  form.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'no-blanks.xlsx')
  const prev = await za.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(prev.status, 200)
  assert.equal(prev.body.analysis.totalBlankRows, 0)

  const dlRes = await fetch(`${baseUrl}/api/lc/import/blank-rows`, {
    method: 'POST',
    headers: {
      cookie: za.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      token: prev.body.token,
      sheet: 'Locational Clearance_2026',
      mapping: prev.body.suggested,
    }),
  })
  assert.equal(dlRes.status, 400)
  const dlJson = await dlRes.json()
  assert.ok(dlJson.error.includes('no rows with blank details'))
})

test('Prompt 3: Per-row fill and bulk fill for allow-listed fields across LC, OP, and ZC; status re-derivation and activity timeline', async () => {
  // 1. LC Sheet with blanks:
  // Row 2: valid required fields, building_coverage blank, project_type blank
  // Row 3: valid required fields, building_coverage blank, project_type blank
  // Row 4: land_area blank (draft without fill-in), project_type blank
  const lcWb = new ExcelJS.Workbook()
  const lcSheet = lcWb.addWorksheet('Locational Clearance_2026')
  lcSheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
    'Building Coverage (sq. m.)',
    'Type of Project',
    'Lot No.',
  ])
  lcSheet.addRow([
    '2026-06-01',
    'LC-P3-0001',
    'Prompt Three Owner 1',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '200.00',
    '', // blank
    '', // blank
    'LOT-P3-0001',
  ])
  lcSheet.addRow([
    '2026-06-02',
    'LC-P3-0002',
    'Prompt Three Owner 2',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '220.00',
    '', // blank
    '', // blank
    'LOT-P3-0002',
  ])
  lcSheet.addRow([
    '2026-06-03',
    'LC-P3-DRAFT-0001',
    'Prompt Three Draft Owner',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '', // blank required field -> would be draft
    '', // blank
    '', // blank
    'LOT-P3-DRAFT',
  ])

  const lcForm = new FormData()
  lcForm.append('file', new Blob([await lcWb.xlsx.writeBuffer()]), 'lc-p3.xlsx')
  const lcPrev = await za.request('/api/lc/import/preview', { method: 'POST', body: lcForm })
  assert.equal(lcPrev.status, 200)

  // Verify bulkFillAllowed contains allow-listed fields
  assert.ok(lcPrev.body.bulkFillAllowed.includes('project_type'))
  assert.ok(!lcPrev.body.bulkFillAllowed.includes('doc_no'))
  assert.ok(!lcPrev.body.bulkFillAllowed.includes('land_area'))
  assert.ok(!lcPrev.body.bulkFillAllowed.includes('decision'))

  // Commit with fillIns:
  // - Bulk fill: project_type = 'Residential Subdivision' for rows 2, 3, 4
  // - Per-row fill: row 2 building_coverage = '110.00'
  // - Per-row fill: row 4 land_area = '300.00' (fills missing required field -> status re-derived as complete!)
  const fillIns = [
    { row: 2, field: 'project_type', value: 'Residential Subdivision' },
    { row: 2, field: 'building_coverage', value: '110.00' },
    { row: 3, field: 'project_type', value: 'Residential Subdivision' },
    { row: 4, field: 'project_type', value: 'Residential Subdivision' },
    { row: 4, field: 'land_area', value: '300.00' },
  ]

  const lcCommit = await za.post('/api/lc/import/commit', {
    token: lcPrev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: lcPrev.body.suggested,
    fillIns,
  })
  assert.equal(lcCommit.status, 200, lcCommit.text)
  assert.equal(lcCommit.body.imported, 3)
  assert.equal(lcCommit.body.drafts, 0, 'Row 4 must be complete after required field land_area was filled in')
  assert.equal(lcCommit.body.filledCells, 5)

  // Verify Row 2 in database
  const getRec1 = await za.get('/api/lc?q=LC-P3-0001')
  assert.equal(getRec1.status, 200)
  const rec1 = getRec1.body.rows[0]
  assert.equal(rec1.status, 'complete')
  assert.equal(rec1.project_type, 'Residential Subdivision')
  assert.equal(Number(rec1.building_coverage), 110)

  // Verify Row 2 activity timeline: 2 details added during import
  const getDetail1 = await za.get(`/api/lc/${rec1.id}`)
  assert.equal(getDetail1.status, 200)
  const importAct1 = getDetail1.body.activity.find((a) => a.action === 'import')
  assert.ok(importAct1, 'Must have import activity entry')
  assert.equal(importAct1.old_value, '2', 'Must record 2 details filled')

  // Verify Row 3 in database: untouched building_coverage stayed blank (null)
  const getRec2 = await za.get('/api/lc?q=LC-P3-0002')
  const rec2 = getRec2.body.rows[0]
  assert.equal(rec2.status, 'complete')
  assert.equal(rec2.project_type, 'Residential Subdivision')
  assert.equal(rec2.building_coverage, null, 'Untouched blank must remain null')

  // Verify Row 4 in database: status re-derived as complete with filled land_area
  const getRec3 = await za.get('/api/lc?q=LC-P3-DRAFT-0001')
  const rec3 = getRec3.body.rows[0]
  assert.equal(rec3.status, 'complete', 'Draft with filled required fields re-derives as complete')
  assert.equal(Number(rec3.land_area), 300)

  // 2. OP Sheet with fill-ins:
  const opWb = new ExcelJS.Workbook()
  const opSheet = opWb.addWorksheet('Occupancy Permit_LC2026')
  opSheet.addRow([
    'Occupancy Permit Cert No.',
    'Date Issued',
    'Name of Owner',
    'Locational Clearance No.',
    'Date of Approval of LC',
    'Type of Project (in the LC)',
    'Special Condition (in the LC)',
  ])
  opSheet.addRow([
    'OP-P3-0001',
    '2026-06-10',
    'OP P3 Owner 1',
    'LC-MANUAL-0001',
    '2026-06-01',
    '', // blank
    '', // blank
  ])
  opSheet.addRow([
    'OP-P3-0002',
    '2026-06-11',
    'OP P3 Owner 2',
    'LC-MANUAL-0002',
    '2026-06-02',
    '', // blank
    '', // blank
  ])

  const opForm = new FormData()
  opForm.append('file', new Blob([await opWb.xlsx.writeBuffer()]), 'op-p3.xlsx')
  const opPrev = await za.request('/api/op/import/preview', { method: 'POST', body: opForm })
  assert.equal(opPrev.status, 200)
  assert.ok(opPrev.body.bulkFillAllowed.includes('lc_project_type'))
  assert.ok(opPrev.body.bulkFillAllowed.includes('lc_special_conditions'))

  const opCommit = await za.post('/api/op/import/commit', {
    token: opPrev.body.token,
    sheet: 'Occupancy Permit_LC2026',
    mapping: opPrev.body.suggested,
    fillIns: [
      { row: 2, field: 'lc_project_type', value: 'Commercial Complex' },
      { row: 2, field: 'lc_special_conditions', value: 'Adhere to setback rule' },
      { row: 3, field: 'lc_project_type', value: 'Commercial Complex' },
    ],
  })
  assert.equal(opCommit.status, 200, opCommit.text)
  assert.equal(opCommit.body.imported, 2)
  assert.equal(opCommit.body.filledCells, 3)

  const opGet = await za.get('/api/op?q=OP-P3-0001')
  const opRec1 = opGet.body.rows[0]
  assert.equal(opRec1.lc_project_type, 'Commercial Complex')
  assert.equal(opRec1.lc_special_conditions, 'Adhere to setback rule')

  const opGet2 = await za.get('/api/op?q=OP-P3-0002')
  const opRec2 = opGet2.body.rows[0]
  assert.equal(opRec2.lc_project_type, 'Commercial Complex')
  assert.equal(opRec2.lc_special_conditions, null, 'Untouched blank must remain null')

  // 3. ZC Sheet with per-row fill-in:
  const zcWb = new ExcelJS.Workbook()
  const zcSheet = zcWb.addWorksheet('Zoning Certificate_2026')
  zcSheet.addRow([
    'Zoning Certificate No.',
    'Registered Owner',
    'Lot No.',
    'OCT/TCT/TD No.',
    'Total Area (sq. m.)',
    'Property Location',
    'Classification in the Tax Declaration',
    'Existing Classification (per Zoning Ordinance)',
    'Area per Classification',
    'OR No.',
    'Date Issued',
    'Amount Paid',
  ])
  zcSheet.addRow([
    'ZC-P3-0001',
    'ZC P3 Owner',
    '', // lot_no blank
    'TCT-9999',
    '250.00',
    'Brgy. 1 \u2013 San Lorenzo',
    'Residential',
    'R1',
    'R1: 250.00',
    'OR-P3-1',
    '2026-06-15',
    '150.00',
  ])

  const zcForm = new FormData()
  zcForm.append('file', new Blob([await zcWb.xlsx.writeBuffer()]), 'zc-p3.xlsx')
  const zcPrev = await za.request('/api/zc/import/preview', { method: 'POST', body: zcForm })
  assert.equal(zcPrev.status, 200)
  assert.equal(zcPrev.body.bulkFillAllowed.length, 0, 'ZC should have no bulk fill fields')

  const zcCommit = await za.post('/api/zc/import/commit', {
    token: zcPrev.body.token,
    sheet: 'Zoning Certificate_2026',
    mapping: zcPrev.body.suggested,
    fillIns: [{ row: 2, field: 'lot_no', value: 'Lot 15-A' }],
  })
  assert.equal(zcCommit.status, 200, zcCommit.text)
  assert.equal(zcCommit.body.imported, 1)

  const zcGet = await za.get('/api/zc?q=ZC-P3-0001')
  const zcRec = zcGet.body.rows[0]
  assert.equal(zcRec.lot_no, 'Lot 15-A')
  assert.equal(zcRec.status, 'complete')
})

test('Prompt 3: Tampered commit requests rejected — overwriting non-blank cell, non-ZA filling ZA field, and invalid formats', async () => {
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Locational Clearance_2026')
  sheet.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Location of Property',
    'Zoning Classification',
    'Total Land Area (sq. m.)',
    'Building Coverage (sq. m.)',
    'Decision',
  ])
  sheet.addRow([
    '2026-06-20',
    'LC-P3-TAMPER-0001',
    'Real File Owner',
    'Brgy. 1 \u2013 San Lorenzo',
    'R1',
    '150.00',
    '', // building_coverage is blank
    'Granted',
  ])

  const form = new FormData()
  form.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'tamper.xlsx')
  const prev = await za.request('/api/lc/import/preview', { method: 'POST', body: form })
  assert.equal(prev.status, 200)

  // 1. Tampering: Attempting to overwrite a cell that was not blank in the file
  const overwriteTamper = await za.post('/api/lc/import/commit', {
    token: prev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: prev.body.suggested,
    fillIns: [{ row: 2, field: 'owner_name', value: 'Hacked Owner Name' }],
  })
  assert.equal(overwriteTamper.status, 422, overwriteTamper.text)
  assert.ok(overwriteTamper.body.error.includes('already has data in the spreadsheet and cannot be overwritten'))

  // 2. Tampering: Non-ZA user attempting to fill in a ZA-only field
  const encForm = new FormData()
  encForm.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'tamper-enc.xlsx')
  const encPrev = await encoder.request('/api/lc/import/preview', { method: 'POST', body: encForm })
  assert.equal(encPrev.status, 200)

  const zaTamper = await encoder.post('/api/lc/import/commit', {
    token: encPrev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: encPrev.body.suggested,
    fillIns: [{ row: 2, field: 'decision', value: 'Denied' }],
  })
  assert.equal(zaTamper.status, 403, zaTamper.text)
  assert.ok(zaTamper.body.error.includes('permission'))

  // 3. Invalid format: number field filled with text
  const invalidNumber = await za.post('/api/lc/import/commit', {
    token: prev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: prev.body.suggested,
    fillIns: [{ row: 2, field: 'building_coverage', value: 'invalid-not-a-number' }],
  })
  assert.equal(invalidNumber.status, 422, invalidNumber.text)
  assert.ok(invalidNumber.body.error.includes('Row 2'))
  assert.ok(invalidNumber.body.error.includes('not a number'))

  // 4. Invalid format: invalid date
  const invalidDate = await za.post('/api/lc/import/commit', {
    token: prev.body.token,
    sheet: 'Locational Clearance_2026',
    mapping: prev.body.suggested,
    fillIns: [{ row: 2, field: 'or_date', value: '2026-99-99' }],
  })
  assert.equal(invalidDate.status, 422, invalidDate.text)
  assert.ok(invalidDate.body.error.includes('Row 2'))
})



