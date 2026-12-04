import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { lcEvaluationCitation } from '../server/certificateDocuments.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `certificates-${process.pid}-${Date.now()}`)
const port = 28000 + Math.floor(Math.random() * 1500)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'certificates.db')
const backupDir = path.join(testDir, 'backups')
const assetDir = path.join(testDir, 'assets')

let server
let serverLog = ''
let admin
let za
let encoder
let barangayId
let classificationId
let aliceId
let bobId
let oicId

class Client {
  constructor() {
    this.cookie = ''
  }

  async request(endpoint, { method = 'GET', body } = {}) {
    const init = { method, headers: {} }
    if (this.cookie) init.headers.cookie = this.cookie
    if (body instanceof FormData) init.body = body
    else if (body !== undefined) {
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

  patch(endpoint, body) {
    return this.request(endpoint, { method: 'PATCH', body })
  }

  put(endpoint, body) {
    return this.request(endpoint, { method: 'PUT', body })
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

async function userIdFor(username) {
  const response = await admin.get('/api/users')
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
  const id = await userIdFor(username)
  const approval = await admin.post(`/api/users/${id}/approve`, {})
  assert.equal(approval.status, 200, approval.text)
  const client = new Client()
  const login = await client.post('/api/auth/login', { username, password: 'InitialPass123!' })
  assert.equal(login.status, 200, login.text)
  return client
}

const pageCount = (buffer) =>
  (buffer.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length

const lcPayload = (overrides = {}) => ({
  doc_no: 'LC-2026-001',
  doc_date: '2026-03-15',
  owner_name: 'JUAN DELA CRUZ',
  barangay_id: barangayId,
  classification_id: classificationId,
  land_area: '795',
  lot_no: '23629',
  oct_tct_td_no: 'T-12345',
  project_type: 'RESIDENTIAL GARAGE, STORE, OFFICE, STORAGE',
  building_coverage: '80',
  total_building_area: '80',
  decision: 'Granted',
  or_no: '3078851',
  or_date: overrides.doc_date || '2026-03-15',
  amount_paid: '216',
  ...overrides,
})

const zcPayload = (overrides = {}) => ({
  doc_no: '2026-133',
  registered_owner: 'JOHNNY C. TOPINIO',
  lot_no: '23629',
  oct_tct_td_no: 'TD-4455',
  total_area: '795',
  barangay_id: barangayId,
  existing_classification_id: classificationId,
  date_issued: '2026-09-23',
  project_type: 'One Residential Garage, Store and Office',
  lc_no: '2026-220',
  lc_approval_date: '2025-07-17',
  or_no: '3078851',
  amount_paid: '216',
  ...overrides,
})

const slotTerm = (preview, slot) =>
  preview.body.document.slots.find((entry) => entry.slot === slot)?.term || null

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
    username: 'cert_admin',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)
  za = await registerAndApprove('cert_za', 'Zoning Administrator', 'za')
  encoder = await registerAndApprove('cert_encoder', 'Record Encoder', 'encoder')

  const barangay = await za.post('/api/barangays', { number: '23', name: 'San Matias' })
  assert.equal(barangay.status, 201, barangay.text)
  barangayId = barangay.body.barangay.id
  const lookups = await za.get('/api/lookups')
  classificationId = lookups.body.classifications[0].id

  const alice = await za.post('/api/signatories', {
    office_key: 'zoning_officer',
    full_name: 'ALICE Z. OFFICER',
    position: 'Zoning Officer II',
    effective_from: '2025-01-01',
    effective_to: '2026-06-30',
    acting_mode: 'none',
    status: 'active',
  })
  assert.equal(alice.status, 201, alice.text)
  aliceId = alice.body.term.id

  const bob = await za.post('/api/signatories', {
    office_key: 'zoning_officer',
    full_name: 'BOB M. SUCCESSOR',
    position: 'Zoning Officer III',
    effective_from: '2026-07-01',
    effective_to: '',
    acting_mode: 'none',
    status: 'active',
  })
  assert.equal(bob.status, 201, bob.text)
  bobId = bob.body.term.id

  const oic = await za.post('/api/signatories', {
    office_key: 'zoning_officer',
    full_name: 'CARLO T. OIC',
    position: 'Zoning Officer I',
    effective_from: '2026-03-01',
    effective_to: '2026-03-31',
    acting_mode: 'oic',
    status: 'active',
  })
  assert.equal(oic.status, 201, oic.text)
  oicId = oic.body.term.id

  const cpdc = await za.post('/api/signatories', {
    office_key: 'cpdc',
    full_name: 'RUBY ANN R. BUNALADE, EnP',
    position: 'City Planning and Development Coordinator and Zoning Administrator',
    effective_from: '2024-01-01',
    effective_to: '',
    acting_mode: 'none',
    status: 'active',
  })
  assert.equal(cpdc.status, 201, cpdc.text)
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

test('migration 20 adds the certificate fields and seeds draft signatories', () => {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  const version = db.prepare('SELECT version FROM schema_version ORDER BY version DESC LIMIT 1').get()
  assert.ok(version.version >= 20)
  const lcColumns = db.prepare('PRAGMA table_info(locational_clearances)').all().map((row) => row.name)
  assert.ok(lcColumns.includes('applicant_address'))
  assert.ok(lcColumns.includes('corporation_name'))
  assert.ok(lcColumns.includes('corporation_address'))
  assert.ok(lcColumns.includes('right_over_land'))
  const zcColumns = db.prepare('PRAGMA table_info(zoning_certificates)').all().map((row) => row.name)
  assert.ok(zcColumns.includes('project_type'))
  assert.ok(zcColumns.includes('lc_no'))
  assert.ok(zcColumns.includes('lc_approval_date'))
  const classificationColumns = db.prepare('PRAGMA table_info(classifications)').all().map((row) => row.name)
  assert.ok(classificationColumns.includes('citation'))
  const printColumns = db.prepare('PRAGMA table_info(print_logs)').all().map((row) => row.name)
  assert.ok(printColumns.includes('signatories_json'))
  const seeded = db.prepare("SELECT full_name, status FROM official_terms WHERE status = 'draft'").all()
  assert.equal(seeded.length, 2)
  assert.ok(seeded.some((row) => row.full_name.includes('GREGORY')))
  db.close()
})

test('the signatory in force on the certificate date signs the full LC', async () => {
  const created = await za.post('/api/lc', lcPayload())
  assert.equal(created.status, 201, created.text)
  const lcId = created.body.record.id

  // 15 March 2026 sits inside the OIC term, which outranks the regular term.
  const preview = await encoder.get(`/api/printing/lc/${lcId}/preview`)
  assert.equal(preview.status, 200, preview.text)
  assert.equal(slotTerm(preview, 'recommending').fullName, 'CARLO T. OIC')
  assert.equal(slotTerm(preview, 'approving').fullName, 'RUBY ANN R. BUNALADE, EnP')
  assert.equal(preview.body.document.blocked, false)

  const pdf = await encoder.post(`/api/printing/lc/${lcId}/pdf`, { mode: 'document' })
  assert.equal(pdf.status, 200, pdf.text)
  assert.equal(pdf.buffer.subarray(0, 5).toString(), '%PDF-')
  assert.equal(pageCount(pdf.buffer), 1, 'the reference LC content must fit on one page')

  // The print log keeps who signed, so an auditor can reconstruct the copy.
  const after = await za.get(`/api/printing/lc/${lcId}/preview`)
  assert.ok(after.body.lastPrint.signatories_json)
  const snapshot = JSON.parse(after.body.lastPrint.signatories_json)
  assert.ok(snapshot.some((entry) => entry.name === 'CARLO T. OIC' && entry.slot === 'recommending'))

  // A later certificate gets the successor automatically.
  const later = await za.post('/api/lc', lcPayload({ doc_no: 'LC-2026-002', doc_date: '2026-08-15' }))
  assert.equal(later.status, 201, later.text)
  const laterPreview = await encoder.get(`/api/printing/lc/${later.body.record.id}/preview`)
  assert.equal(slotTerm(laterPreview, 'recommending').fullName, 'BOB M. SUCCESSOR')

  // The earlier certificate still resolves the officer in force on its date.
  const reprint = await encoder.get(`/api/printing/lc/${lcId}/preview`)
  assert.equal(slotTerm(reprint, 'recommending').fullName, 'CARLO T. OIC')
})

test('a date with no officer in force is blocked, and only the ZA can override', async () => {
  const created = await za.post('/api/lc', lcPayload({ doc_no: 'LC-2024-009', doc_date: '2024-12-01', or_date: '2024-12-01' }))
  assert.equal(created.status, 201, created.text)
  const lcId = created.body.record.id

  const preview = await za.get(`/api/printing/lc/${lcId}/preview`)
  assert.equal(preview.status, 200, preview.text)
  assert.equal(preview.body.document.blocked, true)
  assert.ok(preview.body.document.blockers.some((entry) => /No Zoning Officer/.test(entry)))

  const blocked = await za.post(`/api/printing/lc/${lcId}/pdf`, { mode: 'document' })
  assert.equal(blocked.status, 409, blocked.text)
  assert.equal(blocked.body.code, 'signatory_unresolved')

  const forbidden = await encoder.post(`/api/printing/lc/${lcId}/pdf`, {
    mode: 'document',
    signatories: { recommending: aliceId },
  })
  assert.equal(forbidden.status, 403, forbidden.text)

  const override = await za.post(`/api/printing/lc/${lcId}/pdf`, {
    mode: 'document',
    signatories: { recommending: aliceId },
  })
  assert.equal(override.status, 200, override.text)
  assert.equal(override.buffer.subarray(0, 5).toString(), '%PDF-')
  const log = await za.get(`/api/printing/lc/${lcId}/preview`)
  const snapshot = JSON.parse(log.body.lastPrint.signatories_json)
  const recommending = snapshot.find((entry) => entry.slot === 'recommending')
  assert.equal(recommending.name, 'ALICE Z. OFFICER')
  assert.equal(recommending.overridden, true)
})

test('the ZC certification prints from its certificate fields', async () => {
  const citation = await za.patch(`/api/classifications/${classificationId}`, {
    citation: 'ANNEX “C” I. URBAN CORE A. Residential-1 Zone (RZ-1) ITEM 12. All lots 15 meters inward …',
  })
  assert.equal(citation.status, 200, citation.text)

  // A classification added later can carry its citation straight away.
  const fresh = await za.post('/api/classifications', {
    name: 'Fresh Zone',
    citation: 'ANNEX “C” II. URBAN CORE B. Residential-2 Zone (RZ-2) ITEM 3.',
  })
  assert.equal(fresh.status, 201, fresh.text)
  assert.equal(fresh.body.classification.citation, 'ANNEX “C” II. URBAN CORE B. Residential-2 Zone (RZ-2) ITEM 3.')
  const lookupsAfter = await za.get('/api/lookups')
  assert.equal(
    lookupsAfter.body.classifications.find((entry) => entry.id === fresh.body.classification.id)?.citation,
    'ANNEX “C” II. URBAN CORE B. Residential-2 Zone (RZ-2) ITEM 3.',
  )

  const created = await za.post('/api/zc', zcPayload())
  assert.equal(created.status, 201, created.text)
  const zcId = created.body.record.id

  const preview = await encoder.get(`/api/printing/zc/${zcId}/preview`)
  assert.equal(preview.status, 200, preview.text)
  assert.equal(
    preview.body.document.blocked,
    false,
    JSON.stringify(preview.body.document?.blockers || preview.body),
  )
  assert.equal(slotTerm(preview, 'recommending').fullName, 'BOB M. SUCCESSOR')
  assert.equal(
    preview.body.document.warnings.some((entry) => /certification paragraph needs/i.test(entry)),
    false,
    JSON.stringify(preview.body.document.warnings),
  )

  const pdf = await encoder.post(`/api/printing/zc/${zcId}/pdf`, { mode: 'document' })
  assert.equal(pdf.status, 200, pdf.text)
  assert.equal(pdf.buffer.subarray(0, 5).toString(), '%PDF-')
  assert.equal(pageCount(pdf.buffer), 1)

  // The LC evaluation citation now prints, so the warning is gone.
  const lc = await za.post('/api/lc', lcPayload({ doc_no: 'LC-2026-003', doc_date: '2026-09-01' }))
  assert.equal(lc.status, 201, lc.text)
  const lcPreview = await encoder.get(`/api/printing/lc/${lc.body.record.id}/preview`)
  assert.equal(
    lcPreview.body.document.warnings.some((entry) => /Evaluation of Facts citation/i.test(entry)),
    false,
  )
  const lcPdf = await encoder.post(`/api/printing/lc/${lc.body.record.id}/pdf`, { mode: 'document' })
  assert.equal(lcPdf.status, 200, lcPdf.text)
  assert.equal(pageCount(lcPdf.buffer), 1)
})

test('only the ZA manages signatory terms', async () => {
  const deniedList = await encoder.get('/api/signatories')
  assert.equal(deniedList.status, 403, deniedList.text)

  const deniedCreate = await encoder.post('/api/signatories', {
    office_key: 'zoning_officer',
    full_name: 'SHOULD NOT SAVE',
    position: 'Zoning Officer I',
    effective_from: '2026-01-01',
    status: 'active',
  })
  assert.equal(deniedCreate.status, 403, deniedCreate.text)

  const badDates = await za.post('/api/signatories', {
    office_key: 'zoning_officer',
    full_name: 'BAD DATES',
    position: 'Zoning Officer I',
    effective_from: '2026-05-01',
    effective_to: '2026-04-01',
    status: 'active',
  })
  assert.equal(badDates.status, 422, badDates.text)

  const overview = await za.get('/api/signatories')
  assert.equal(overview.status, 200, overview.text)
  const office = overview.body.offices.find((entry) => entry.key === 'zoning_officer')
  assert.equal(office.current.fullName, 'BOB M. SUCCESSOR')
})

test('a barangay citation overrides the classification citation on the LC', async () => {
  assert.equal(
    lcEvaluationCitation({ classification_citation: 'CITY WIDE', barangay_citation: 'BRGY 23 ITEM 4' }),
    'BRGY 23 ITEM 4',
  )
  assert.equal(lcEvaluationCitation({ classification_citation: 'CITY WIDE' }), 'CITY WIDE')
  assert.equal(lcEvaluationCitation({}), null)

  const secondBarangay = await za.post('/api/barangays', { number: '24', name: 'Barangay Citation Test' })
  assert.equal(secondBarangay.status, 201, secondBarangay.text)
  const secondId = secondBarangay.body.barangay.id

  // A classification with no city-wide citation: without an override the
  // certificate warns and the printed item is blank.
  const fresh = await za.post('/api/classifications', { name: 'Barangay Citation Zone' })
  assert.equal(fresh.status, 201, fresh.text)
  assert.equal(fresh.body.classification.citation, null)
  const zoneId = fresh.body.classification.id

  const first = await za.post('/api/lc', lcPayload({ doc_no: 'LC-2026-101', classification_id: zoneId }))
  assert.equal(first.status, 201, first.text)
  const firstPreview = await encoder.get(`/api/printing/lc/${first.body.record.id}/preview`)
  assert.ok(
    firstPreview.body.document.warnings.some((entry) => /Evaluation of Facts citation/i.test(entry)),
    JSON.stringify(firstPreview.body.document.warnings),
  )

  const saved = await za.put(`/api/classifications/${zoneId}/citations/${secondId}`, {
    citation: 'ANNEX “C” I. URBAN CORE A. Residential-1 Zone (RZ-1) ITEM 7, Barangay 24 only.',
  })
  assert.equal(saved.status, 200, saved.text)
  assert.equal(saved.body.citations.length, 1)

  const second = await za.post(
    '/api/lc',
    lcPayload({ doc_no: 'LC-2026-102', classification_id: zoneId, barangay_id: secondId }),
  )
  assert.equal(second.status, 201, second.text)
  const secondPreview = await encoder.get(`/api/printing/lc/${second.body.record.id}/preview`)
  assert.equal(
    secondPreview.body.document.warnings.some((entry) => /Evaluation of Facts citation/i.test(entry)),
    false,
    JSON.stringify(secondPreview.body.document.warnings),
  )
  const pdf = await encoder.post(`/api/printing/lc/${second.body.record.id}/pdf`, { mode: 'document' })
  assert.equal(pdf.status, 200, pdf.text)
  assert.equal(pageCount(pdf.buffer), 1)

  const record = await encoder.get(`/api/lc/${second.body.record.id}`)
  assert.equal(record.status, 200, record.text)
  assert.equal(
    record.body.record.barangay_citation,
    'ANNEX “C” I. URBAN CORE A. Residential-1 Zone (RZ-1) ITEM 7, Barangay 24 only.',
  )

  // The original barangay still warns: the override is per barangay.
  const firstAgain = await encoder.get(`/api/printing/lc/${first.body.record.id}/preview`)
  assert.ok(
    firstAgain.body.document.warnings.some((entry) => /Evaluation of Facts citation/i.test(entry)),
  )

  const forbidden = await encoder.put(`/api/classifications/${zoneId}/citations/${secondId}`, {
    citation: 'SHOULD NOT SAVE',
  })
  assert.equal(forbidden.status, 403, forbidden.text)

  const cleared = await za.put(`/api/classifications/${zoneId}/citations/${secondId}`, { citation: '' })
  assert.equal(cleared.status, 200, cleared.text)
  assert.equal(cleared.body.citations.length, 0)
})
