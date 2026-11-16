import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import {
  normalizeDate,
  normalizeArea,
  normalizeAmount,
  normalizeClassification,
  normalizeDecision,
  normalizeText,
  isNonRecordRow,
  detectDateColumnAmbiguity,
} from '../server/excel.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `salvage-${process.pid}-${Date.now()}`)
const port = 24000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'salvage-test.db')
const backupDir = path.join(testDir, 'salvage-backups')
const importDir = path.join(testDir, 'salvage-imports')
const fixturePath = path.join(testDir, 'salvage-fixture.xlsx')

let server
let serverLog = ''
let adminCookie = ''
let zaCookie = ''
let encoderCookie = ''

class Client {
  constructor(cookie = '') {
    this.cookie = cookie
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
    return { status: response.status, body: json, text }
  }

  get(endpoint) {
    return this.request(endpoint)
  }

  post(endpoint, body) {
    return this.request(endpoint, { method: 'POST', body })
  }
}

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.ok) return
    } catch {
      /* wait */
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Test server did not start:\n${serverLog}`)
}

async function createSalvageWorkbook(filePath) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Locational Clearance_2026')

  // Header row
  ws.addRow([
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
    'Amount paid',
    'Remarks',
  ])

  // Row 2: Title row in middle (should be skipped)
  ws.addRow(['LOCATIONAL CLEARANCE 2026 SUMMARY', null, null, null, null, null, null, null, null, null, null, null, null, null, null])

  // Row 3: Exact & Cleaned record (units, currency, hectares)
  ws.addRow([
    '2026-02-01',
    '2026-001',
    'Cleaned Owner',
    'Brgy. 1 – San Lorenzo',
    'R1',
    '0.5 ha', // Area with hectares -> 5000
    'Lot 1',
    '150 sqm', // Area with sqm -> 150
    'Residential',
    'GRANTED',
    'Standard',
    '12345',
    '2026-02-01',
    '₱2,500.00', // Amount with currency symbol -> 2500
    'Remarks text',
  ])

  // Row 4: Multi-line and Mapped classification record
  ws.addRow([
    'March 15, 2026',
    '2026-002',
    'Mapped Owner\nC/O Representative', // Multi-line text -> first line
    'Brgy. 1 – San Lorenzo',
    'Tourism', // Unknown classification -> to be mapped by worker
    '300',
    'Lot 2',
    '100',
    'Commercial',
    'Approved',
    null,
    '12346',
    '2026-03-15',
    '1500',
    null,
  ])

  // Row 5: Unreadable required field (area "73/67" and date "6467-C-3") -> rescues into DRAFT with needs_checking
  ws.addRow([
    '6467-C-3', // Unreadable date
    '2026-003',
    'Rescued Draft Owner',
    'Brgy. 1 – San Lorenzo',
    'C1',
    '73/67', // Ambiguous area -> null, makes draft
    'Lot 3',
    'INSIDE SM', // Ambiguous building coverage -> null
    'Commercial',
    'GRANTED',
    null,
    '12347',
    '2026-03-16',
    'P 2,310.00 / P 500.00 Admin Fine', // Compound amount -> null
    null,
  ])

  // Row 6: No identity row (missing both doc_no and owner) -> rejected to problems
  ws.addRow([
    '2026-02-05',
    '', // No doc_no
    '', // No owner
    'Brgy. 1 – San Lorenzo',
    'R1',
    '500',
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ])

  // Row 7: Total row (should be skipped)
  ws.addRow(['TOTAL', null, null, null, null, '5950', null, null, null, null, null, null, null, null, null])

  await wb.xlsx.writeFile(filePath)
}

before(async () => {
  fs.rmSync(testDir, { recursive: true, force: true })
  fs.mkdirSync(backupDir, { recursive: true })
  fs.mkdirSync(importDir, { recursive: true })

  await createSalvageWorkbook(fixturePath)

  server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      BASE_URL: baseUrl,
      DB_PATH: path.relative(root, dbPath),
      BACKUP_DIR: path.relative(root, backupDir),
      IMPORT_DIR: path.relative(root, importDir),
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

  // Setup admin, ZA, and encoder
  const adminClient = new Client()
  const regAdmin = await adminClient.post('/api/auth/register', {
    name: 'Admin User',
    username: 'admin_salvage',
    password: 'Password123!',
    role: 'admin',
  })
  assert.equal(regAdmin.status, 201)
  adminCookie = adminClient.cookie

  const zaClient = new Client()
  const regZa = await zaClient.post('/api/auth/register', {
    name: 'ZA User',
    username: 'za_salvage',
    password: 'Password123!',
    role: 'za',
  })
  assert.equal(regZa.status, 201)

  const encClient = new Client()
  const regEnc = await encClient.post('/api/auth/register', {
    name: 'Encoder User',
    username: 'encoder_salvage',
    password: 'Password123!',
    role: 'encoder',
  })
  assert.equal(regEnc.status, 201)

  // Approve users via Admin
  const usersRes = await adminClient.get('/api/users')
  const zaId = usersRes.body.users.find((u) => u.username === 'za_salvage')?.id
  const encId = usersRes.body.users.find((u) => u.username === 'encoder_salvage')?.id
  await adminClient.post(`/api/users/${zaId}/approve`, {})
  await adminClient.post(`/api/users/${encId}/approve`, {})

  // Login ZA and Encoder
  const loginZa = await zaClient.post('/api/auth/login', {
    username: 'za_salvage',
    password: 'Password123!',
  })
  assert.equal(loginZa.status, 200)
  zaCookie = zaClient.cookie

  const loginEnc = await encClient.post('/api/auth/login', {
    username: 'encoder_salvage',
    password: 'Password123!',
  })
  assert.equal(loginEnc.status, 200)
  encoderCookie = encClient.cookie
})

after(() => {
  if (server) server.kill('SIGTERM')
  try {
    fs.rmSync(testDir, { recursive: true, force: true })
  } catch {}
})

test('Salvage normalizers handle units, hectares, multiline, ambiguous dates and amounts', () => {
  // Area hectares
  const ha = normalizeArea('0.5 ha', { label: 'Area' })
  assert.equal(ha.outcome, 'cleaned')
  assert.equal(ha.value, 5000)

  // Area sqm
  const sqm = normalizeArea('250 sqm', { label: 'Area' })
  assert.equal(sqm.outcome, 'cleaned')
  assert.equal(sqm.value, 250)

  // Ambiguous area
  const ambArea = normalizeArea('73/67', { label: 'Area' })
  assert.equal(ambArea.outcome, 'unreadable')
  assert.equal(ambArea.value, null)

  // Amount with currency
  const cur = normalizeAmount('₱1,500.00', { label: 'Amount' })
  assert.equal(cur.outcome, 'cleaned')
  assert.equal(cur.value, 1500)

  // Compound amount
  const ambAmt = normalizeAmount('P 2,310 / P 500', { label: 'Amount' })
  assert.equal(ambAmt.outcome, 'unreadable')
  assert.equal(ambAmt.value, null)

  // Multiline text
  const multi = normalizeText('First Line\nSecond Line')
  assert.equal(multi.outcome, 'cleaned')
  assert.equal(multi.value, 'First Line')

  // Date named month
  const dt = normalizeDate('March 10, 2026')
  assert.equal(dt.outcome, 'cleaned')
  assert.equal(dt.value, '2026-03-10')

  // Ambiguous date string
  const unreadableDate = normalizeDate('6467-C-3')
  assert.equal(unreadableDate.outcome, 'unreadable')
  assert.equal(unreadableDate.value, null)
})

test('Salvage preview returns cleaned, needsChecking, skipped, candidates and no identity rejection', async () => {
  const fileBytes = fs.readFileSync(fixturePath)
  const form = new FormData()
  form.append('sheet', 'Locational Clearance_2026')
  form.append(
    'file',
    new Blob([fileBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'salvage.xlsx',
  )

  const res = await fetch(`${baseUrl}/api/lc/import/preview`, {
    method: 'POST',
    headers: { cookie: zaCookie },
    body: form,
  })
  assert.equal(res.status, 200)
  const preview = await res.json()

  // 1. Check groupings
  assert.equal(preview.analysis.problemCount, 1, 'Only identity-less row is rejected to problems')
  assert.ok(preview.analysis.skippedCount >= 2, 'Title row and TOTAL row are skipped')
  assert.ok(preview.analysis.cleanedCount >= 1, 'Cleaned units/currency/multiline rows counted')
  assert.ok(preview.analysis.needsCheckingCount >= 1, 'Rows with unreadable fields are flagged for checking')

  // 2. Check value mapping candidate for Tourism
  const candidates = preview.analysis.valueMappingCandidates
  assert.ok(candidates.classification.some((c) => c.value === 'Tourism'), 'Tourism detected as mapping candidate')
})

test('Commit accepts worker value-mappings and stores import_source with original cell values', async () => {
  const fileBytes = fs.readFileSync(fixturePath)
  const form = new FormData()
  form.append('sheet', 'Locational Clearance_2026')
  form.append(
    'file',
    new Blob([fileBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'salvage.xlsx',
  )

  const prevRes = await fetch(`${baseUrl}/api/lc/import/preview`, {
    method: 'POST',
    headers: { cookie: zaCookie },
    body: form,
  })
  assert.equal(prevRes.status, 200)
  const preview = await prevRes.json()

  const zaClient = new Client(zaCookie)
  // Map "Tourism" -> "Res-GRZ"
  const commitRes = await zaClient.post('/api/lc/import/commit', {
    token: preview.token,
    sheet: preview.sheet,
    mapping: preview.suggested,
    approvedBarangays: preview.analysis.newBarangays,
    valueMappings: {
      classification: {
        Tourism: 'Res-GRZ',
      },
    },
  })
  assert.equal(commitRes.status, 200)
  assert.equal(commitRes.body.imported, 3, '3 rows imported (1 complete, 2 drafts)')
  assert.equal(commitRes.body.needsChecking, 1, 'Row with unreadable area 73/67 flagged as needsChecking')

  // Check the mapped record in database
  const listRes = await zaClient.get('/api/lc?q=2026-002')
  assert.equal(listRes.status, 200)
  const mappedRec = listRes.body.rows.find((r) => r.doc_no === '2026-002')
  assert.ok(mappedRec)
  assert.equal(mappedRec.classification_name, 'Res-GRZ', 'Worker mapping successfully applied')

  // Check import_source endpoint
  const sourceRes = await zaClient.get(`/api/lc/${mappedRec.id}/import-source`)
  assert.equal(sourceRes.status, 200)
  assert.equal(sourceRes.body.original.classification_name, 'Tourism', 'Original unmapped value kept in import_source')
  assert.ok(sourceRes.body.issues.mapped.some((m) => m.field === 'classification_name' && m.stored === 'Res-GRZ'))

  // Check unreadable record
  const unreadableRec = (await zaClient.get('/api/lc?q=2026-003')).body.rows.find((r) => r.doc_no === '2026-003')
  assert.ok(unreadableRec)
  assert.equal(unreadableRec.status, 'draft', 'Missing required land_area makes record a draft')
  const unreadableSource = await zaClient.get(`/api/lc/${unreadableRec.id}/import-source`)
  assert.equal(unreadableSource.status, 200)
  assert.equal(unreadableSource.body.original.land_area, '73/67', 'Original unreadable area preserved in import_source')
  assert.ok(unreadableSource.body.issues.unreadable.some((u) => u.field === 'land_area'))
})

test('Tampered mappings and non-ZA mapping attempts are rejected', async () => {
  const encClient = new Client(encoderCookie)

  // 1. Invalid classification target
  const invalidClass = await encClient.post('/api/lc/import/commit', {
    token: '00000000-0000-0000-0000-000000000000',
    mapping: { doc_no: 1, owner_name: 2 },
    valueMappings: {
      classification: {
        Unknown: 'TotallyFakeClassificationTarget',
      },
    },
  })
  assert.equal(invalidClass.status, 422, 'Invalid classification target returns 422')

  // 2. Non-ZA attempting to map decisions -> 403
  const nonZaDecision = await encClient.post('/api/lc/import/commit', {
    token: '00000000-0000-0000-0000-000000000000',
    mapping: { doc_no: 1, owner_name: 2 },
    valueMappings: {
      decision: {
        Pending: 'Granted',
      },
    },
  })
  assert.equal(nonZaDecision.status, 403, 'Non-ZA attempting decision mapping returns 403')

  // 3. Invalid column answer -> 422
  const zaClient = new Client(zaCookie)
  const invalidAnswer = await zaClient.post('/api/lc/import/commit', {
    token: '00000000-0000-0000-0000-000000000000',
    mapping: { doc_no: 1, owner_name: 2 },
    columnAnswers: {
      doc_date: 'decade/century',
    },
  })
  assert.equal(invalidAnswer.status, 422, 'Invalid column answer returns 422')
})

test('Non-ZA imports and queries strictly redact ZA-only fields from import_source', async () => {
  const encClient = new Client(encoderCookie)
  const zaClient = new Client(zaCookie)

  // Look up record 2026-001 created earlier
  const rec = (await zaClient.get('/api/lc?q=2026-001')).body.rows[0]
  assert.ok(rec)

  // ZA can see decision in import_source
  const zaSource = await zaClient.get(`/api/lc/${rec.id}/import-source`)
  assert.equal(zaSource.status, 200)
  assert.equal(zaSource.body.original.decision, 'GRANTED', 'ZA sees decision in import_source')

  // Encoder query of the same record's import_source MUST redact decision and remarks
  const encSource = await encClient.get(`/api/lc/${rec.id}/import-source`)
  assert.equal(encSource.status, 200)
  assert.equal(encSource.body.original.decision, undefined, 'Encoder never sees decision in import_source')
  assert.equal(encSource.body.original.remarks, undefined, 'Encoder never sees remarks in import_source')
})

test('Prompt 3: GET /:module/:id includes importSource with sheet coordinates and issue breakdowns', async () => {
  const zaClient = new Client(zaCookie)
  const mappedRec = (await zaClient.get('/api/lc?q=2026-002')).body.rows.find((r) => r.doc_no === '2026-002')
  assert.ok(mappedRec)

  const detailRes = await zaClient.get(`/api/lc/${mappedRec.id}`)
  assert.equal(detailRes.status, 200)
  assert.ok(detailRes.body.importSource, 'Record detail payload includes importSource')
  assert.equal(detailRes.body.importSource.sheet_name, 'Locational Clearance_2026')
  assert.equal(detailRes.body.importSource.sheet_row, 4)
  assert.ok(Array.isArray(detailRes.body.importSource.issues.cleaned))
  assert.ok(Array.isArray(detailRes.body.importSource.issues.mapped))
  assert.ok(Array.isArray(detailRes.body.importSource.issues.unreadable))
  assert.ok(detailRes.body.importSource.issues.mapped.some((m) => m.field === 'classification_name'))
})

test('Prompt 4: Decisions from sheet mode — ZA preview, non-ZA 403 isolation, empty-only writes, owner mismatch flag, and undo batch', async () => {
  const zaClient = new Client(zaCookie)
  const encClient = new Client(encoderCookie)

  // 1. Create auxiliary test records in LC
  const rec4Res = await zaClient.post('/api/lc', {
    doc_no: '2026-004',
    owner_name: 'Original Owner',
    doc_date: '2026-03-01',
  })
  assert.equal(rec4Res.status, 201)

  const rec5Res = await zaClient.post('/api/lc', {
    doc_no: '2026-005',
    owner_name: 'Mapping Candidate Owner',
    doc_date: '2026-03-01',
  })
  assert.equal(rec5Res.status, 201)

  // 2. Build decisions workbook
  const decFilePath = path.join(testDir, 'decisions-fixture.xlsx')
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Locational Clearance_2026')
  ws.addRow([
    'Date',
    'Locational Decision No.',
    'Name of Owner',
    'Decision',
    'Remarks',
  ])
  // Row 2: Title row in middle
  ws.addRow(['DECISIONS 2026', null, null, null, null])
  // Row 3: 2026-003 (needs decision, matches owner)
  ws.addRow(['2026-03-01', '2026-003', 'Rescued Draft Owner', 'Granted', 'Approved by ZA offline'])
  // Row 4: 2026-001 (already has decision 'Granted' -> should NOT be applied/overwritten)
  ws.addRow(['2026-02-01', '2026-001', 'Cleaned Owner', 'Denied', 'Should not overwrite'])
  // Row 5: 2026-004 (owner mismatch)
  ws.addRow(['2026-03-10', '2026-004', 'Completely Different Name', 'Granted', 'Mismatch test'])
  // Row 6: 2026-999 (unmatched)
  ws.addRow(['2026-04-01', '2026-999', 'Ghost Owner', 'Granted', 'No such record'])
  // Row 7: 2026-005 (non-standard decision 'APPROVED_OFFLINE')
  ws.addRow(['2026-03-12', '2026-005', 'Mapping Candidate Owner', 'APPROVED_OFFLINE', 'Mapped offline'])
  await wb.xlsx.writeFile(decFilePath)

  // 3. Upload file as ZA to obtain token
  const fileBuffer = fs.readFileSync(decFilePath)
  const formData = new FormData()
  formData.append('file', new Blob([fileBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'decisions-fixture.xlsx')
  const uploadRes = await zaClient.request('/api/lc/import/preview', {
    method: 'POST',
    body: formData,
  })
  assert.equal(uploadRes.status, 200)
  const token = uploadRes.body.token
  assert.ok(token)

  // 4. Non-ZA attempts to access decisions endpoints -> 403 Forbidden
  const encPreview = await encClient.post('/api/lc/import/decisions/preview', { token })
  assert.equal(encPreview.status, 403, 'Non-ZA cannot access decisions preview')

  const encCommit = await encClient.post('/api/lc/import/decisions/commit', { token, selectedRows: [3] })
  assert.equal(encCommit.status, 403, 'Non-ZA cannot commit decisions')

  // 5. ZA preview decisions
  const zaPreview1 = await zaClient.post('/api/lc/import/decisions/preview', { token })
  assert.equal(zaPreview1.status, 200)
  assert.equal(zaPreview1.body.summary.matchedCount, 4)
  assert.equal(zaPreview1.body.summary.unmatchedCount, 1)
  assert.equal(zaPreview1.body.summary.mismatchedCount, 1)

  // Check 2026-003: already has decision 'Granted', but remarks can be filled
  const row003 = zaPreview1.body.matched.find((m) => m.docNo === '2026-003')
  assert.ok(row003)
  assert.equal(row003.canApply, true)
  assert.equal(row003.decisionCanBeFilled, false, 'Decision already exists on 2026-003 so cannot be filled')
  assert.equal(row003.remarksCanBeFilled, true, 'Remarks was empty on 2026-003 so can be filled')
  assert.equal(row003.applyByDefault, true)
  assert.equal(row003.currentDecision, 'Granted')
  assert.equal(row003.proposedRemarks, 'Approved by ZA offline')

  // Check 2026-001: already decided -> canApply is false
  const row001 = zaPreview1.body.matched.find((m) => m.docNo === '2026-001')
  assert.ok(row001)
  assert.equal(row001.canApply, false)
  assert.equal(row001.currentDecision, 'Granted')

  // Check 2026-004: owner mismatch -> applyByDefault is false
  const row004 = zaPreview1.body.matched.find((m) => m.docNo === '2026-004')
  assert.ok(row004)
  assert.equal(row004.ownerMismatch, true)
  assert.equal(row004.applyByDefault, false)

  // Check unmatched: 2026-999
  const unmatched999 = zaPreview1.body.unmatched.find((u) => u.docNo === '2026-999')
  assert.ok(unmatched999)

  // Check decision mapping candidate: APPROVED_OFFLINE
  const unmappedCand = zaPreview1.body.valueMappingCandidates.decision.find((c) => c.value === 'APPROVED_OFFLINE')
  assert.ok(unmappedCand)

  // 6. Preview with value mapping
  const zaPreview2 = await zaClient.post('/api/lc/import/decisions/preview', {
    token,
    valueMappings: {
      decision: {
        APPROVED_OFFLINE: 'Granted',
      },
    },
  })
  assert.equal(zaPreview2.status, 200)
  const row005 = zaPreview2.body.matched.find((m) => m.docNo === '2026-005')
  assert.ok(row005)
  assert.equal(row005.proposedDecision, 'Granted')
  assert.equal(row005.canApply, true)

  // 7. ZA commits decisions for row 3 (2026-003) and row 7 (2026-005)
  const commitRes = await zaClient.post('/api/lc/import/decisions/commit', {
    token,
    selectedRows: [3, 7],
    valueMappings: {
      decision: {
        APPROVED_OFFLINE: 'Granted',
      },
    },
  })
  assert.equal(commitRes.status, 200)
  assert.equal(commitRes.body.updatedCount, 2)
  assert.equal(commitRes.body.kind, 'decisions')
  const batchId = commitRes.body.batchId
  assert.ok(batchId)

  // Verify records in DB
  const updated003 = (await zaClient.get('/api/lc?q=2026-003')).body.rows.find((r) => r.doc_no === '2026-003')
  assert.equal(updated003.decision, 'Granted')
  assert.equal(updated003.remarks, 'Approved by ZA offline')

  const updated005 = (await zaClient.get('/api/lc?q=2026-005')).body.rows.find((r) => r.doc_no === '2026-005')
  assert.equal(updated005.decision, 'Granted')
  assert.equal(updated005.remarks, 'Mapped offline')

  // Verify 2026-001 was NOT changed
  const unchanged001 = (await zaClient.get('/api/lc?q=2026-001')).body.rows.find((r) => r.doc_no === '2026-001')
  assert.equal(unchanged001.decision, 'Granted')
  assert.equal(unchanged001.remarks, 'Remarks text')

  // 8. Non-ZA batches endpoint must NOT list decisions batch
  const encBatches = await encClient.get('/api/lc/import/batches')
  assert.equal(encBatches.status, 200)
  assert.ok(!encBatches.body.batches.some((b) => b.id === batchId), 'Encoder cannot see decisions batches')

  const zaBatches = await zaClient.get('/api/lc/import/batches')
  assert.equal(zaBatches.status, 200)
  const foundZaBatch = zaBatches.body.batches.find((b) => b.id === batchId)
  assert.ok(foundZaBatch, 'ZA can see decisions batch')
  assert.equal(foundZaBatch.kind, 'decisions')

  // 9. Batch undo for decisions
  const undoRes = await zaClient.post(`/api/lc/import/batches/${batchId}/undo`)
  assert.equal(undoRes.status, 200)
  assert.equal(undoRes.body.undoneCount, 2)
  assert.equal(undoRes.body.kind, 'decisions')

  // Verify fields reverted properly
  const reverted003 = (await zaClient.get('/api/lc?q=2026-003')).body.rows.find((r) => r.doc_no === '2026-003')
  assert.equal(reverted003.decision, 'Granted', 'Pre-existing decision on 2026-003 is preserved on undo')
  assert.equal(reverted003.remarks, null, 'Remarks applied by this batch on 2026-003 is reverted to null')

  const reverted005 = (await zaClient.get('/api/lc?q=2026-005')).body.rows.find((r) => r.doc_no === '2026-005')
  assert.equal(reverted005.decision, null, 'Decision applied by this batch on 2026-005 is reverted to null')
  assert.equal(reverted005.remarks, null, 'Remarks applied by this batch on 2026-005 is reverted to null')
})
