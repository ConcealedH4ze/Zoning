import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `monitoring-${process.pid}-${Date.now()}`)
const port = 27000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'monitoring.db')
const backupDir = path.join(testDir, 'backups')

let server
let serverLog = ''
let admin
let monitoring
let monitoringId
let encoder
let encoderId
let za
let barangayId
let recordId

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
  throw new Error(`The monitoring-test server did not start.\n${serverLog}`)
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
    name: 'Monitoring Administrator',
    username: 'monitoring_admin',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)

  const monitoringAccount = await createStaff('monitoring_staff', 'Monitoring Staff', 'monitoring')
  monitoring = monitoringAccount.client
  monitoringId = monitoringAccount.id
  const encoderAccount = await createStaff('monitoring_encoder', 'Monitoring Encoder', 'encoder')
  encoder = encoderAccount.client
  encoderId = encoderAccount.id
  const zaAccount = await createStaff('monitoring_za', 'Monitoring ZA', 'za')
  za = zaAccount.client

  const barangay = await monitoring.post('/api/barangays', { number: '96', name: 'Monitoring Barangay' })
  assert.equal(barangay.status, 201, barangay.text)
  barangayId = barangay.body.barangay.id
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

test('a draft starts from a business name and completes with the inspection result', async () => {
  const created = await monitoring.post('/api/monitoring', {
    business_name: 'Laoag Hardware Supply',
    inspection_date: '2026-03-04',
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.status, 'draft')
  // The signed-in Monitoring user is the inspector unless another is chosen.
  assert.equal(created.body.record.inspector_id, monitoringId)
  recordId = created.body.record.id

  const completed = await monitoring.patch(`/api/monitoring/${recordId}/merge`, {
    version: created.body.record.version,
    changes: {
      business_owner: { from: null, to: 'Juan Dela Cruz' },
      barangay_id: { from: null, to: barangayId },
      lot_no: { from: null, to: 'LOT-MON-1' },
      decision: { from: null, to: 'Compliant' },
      remarks: { from: null, to: 'Fire exits are clear.' },
    },
  })
  assert.equal(completed.status, 200, completed.text)
  assert.equal(completed.body.record.status, 'complete')
  assert.equal(completed.body.record.decision, 'Compliant')
  assert.equal(completed.body.record.remarks, 'Fire exits are clear.')
  assert.equal(completed.body.record.inspector_name, 'Monitoring Staff')
  assert.equal(completed.body.record.location, 'Brgy. 96 – Monitoring Barangay')
})

test('only an active Monitoring account can be the inspector', async () => {
  const bad = await monitoring.post('/api/monitoring', {
    business_name: 'Wrong Inspector Store',
    inspection_date: '2026-03-05',
    inspector_id: encoderId,
  })
  assert.equal(bad.status, 422, bad.text)
  assert.match(bad.body.fieldErrors.inspector_id, /Monitoring/)
})

test('Decision and Remarks are ordinary fields, export follows the registry, and Encoder is blocked from Monitoring', async () => {
  const fresh = await monitoring.get(`/api/monitoring/${recordId}`)
  const edited = await monitoring.patch(`/api/monitoring/${recordId}/merge`, {
    version: fresh.body.record.version,
    changes: {
      remarks: { from: 'Fire exits are clear.', to: 'Follow up on parking.' },
      oct_tct_td_no: { from: null, to: 'TCT No. 012-2023/001,234' },
    },
  })
  assert.equal(edited.status, 200, edited.text)
  assert.equal(edited.body.record.remarks, 'Follow up on parking.')
  assert.equal(edited.body.record.oct_tct_td_no, 'TCT No. 012-2023/001,234')

  const reloaded = await monitoring.get(`/api/monitoring/${recordId}`)
  assert.equal(reloaded.status, 200, reloaded.text)
  assert.equal(reloaded.body.record.oct_tct_td_no, 'TCT No. 012-2023/001,234')

  const list = await monitoring.get(`/api/monitoring?decision=Compliant&inspector_id=${monitoringId}&q=012-2023`)
  assert.equal(list.status, 200, list.text)
  assert.equal(list.body.total, 1)
  assert.equal(list.body.summary.totalCollection, 0)
  assert.equal(list.body.rows[0].business_name, 'Laoag Hardware Supply')
  assert.equal(list.body.rows[0].oct_tct_td_no, 'TCT No. 012-2023/001,234')

  const csv = await monitoring.get('/api/monitoring/export?format=csv')
  assert.equal(csv.status, 200, csv.text)
  assert.match(csv.text, /Business Name/)
  assert.match(csv.text, /OCT\/TCT\/TD No\./)
  assert.match(csv.text, /Laoag Hardware Supply/)
  assert.match(csv.text, /TCT No\. 012-2023\/001,234/)

  // Encoder has no access to Monitoring endpoints (only Monitoring and ZA do).
  assert.equal((await encoder.get('/api/monitoring')).status, 403)
  assert.equal((await encoder.get(`/api/monitoring/${recordId}`)).status, 403)
  assert.equal((await encoder.post('/api/monitoring', { business_name: 'Encoder Attempt' })).status, 403)
  assert.equal((await encoder.get('/api/monitoring/sources?module=lc')).status, 403)
  assert.equal((await encoder.get('/api/monitoring/export')).status, 403)

  const adminDenied = await admin.get('/api/monitoring')
  assert.equal(adminDenied.status, 403, adminDenied.text)
  assert.equal(adminDenied.body.code, 'admin_no_record_access')
})

test('a monitoring record gets a QR that verifies with its inspection details', async () => {
  const qr = await monitoring.get(`/api/monitoring/${recordId}/qr`)
  assert.equal(qr.status, 200, qr.text)
  assert.match(qr.body.url, /\/v\//)

  const verify = await new Client().get(`/api/verify/t/${qr.body.token}`)
  assert.equal(verify.status, 200, verify.text)
  assert.equal(verify.body.valid, true)
  const fields = Object.fromEntries(verify.body.form.fields.map((entry) => [entry.key, entry.value]))
  assert.equal(fields.business_name, 'Laoag Hardware Supply')
  assert.equal(fields.business_owner, 'Juan Dela Cruz')
  assert.equal(fields.decision, 'Compliant')
  assert.equal(fields.lot_no, 'LOT-MON-1')
  // Internal remarks and title number stay off the public page.
  assert.equal(fields.remarks, undefined)
  assert.equal(fields.oct_tct_td_no, undefined)
})

test('monitoring inspections do not require ZA approval and stay editable by Monitoring staff', async () => {
  const current = await za.get(`/api/monitoring/${recordId}`)
  const approvalAttempt = await za.post(`/api/monitoring/${recordId}/approval`, {
    version: current.body.record.version,
  })
  assert.equal(approvalAttempt.status, 404, approvalAttempt.text)

  const updated = await monitoring.patch(`/api/monitoring/${recordId}/merge`, {
    version: current.body.record.version,
    changes: { lot_no: { from: 'LOT-MON-1', to: 'LOT-MON-2' } },
  })
  assert.equal(updated.status, 200, updated.text)
  assert.equal(updated.body.record.lot_no, 'LOT-MON-2')
})

test('the database is at least on schema 30 with monitoring follow-up columns, indexes and QR module', () => {
  const database = new DatabaseSync(dbPath)
  try {
    assert.ok(Number(database.prepare('SELECT MAX(version) AS version FROM schema_version').get().version) >= 30)
    assert.ok(
      database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'monitoring_records'").get(),
    )
    const columns = database.prepare('PRAGMA table_info(monitoring_records)').all().map((c) => c.name)
    for (const col of [
      'source_module',
      'source_record_id',
      'source_doc_no',
      'follow_up_status',
      'follow_up_date',
      'conditions_json',
    ]) {
      assert.ok(columns.includes(col), `missing column ${col}`)
    }
    const indexes = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'monitoring_records'")
      .all()
      .map((i) => i.name)
    assert.ok(indexes.includes('monitoring_source'), 'missing monitoring_source index')
    assert.ok(indexes.includes('monitoring_follow_up'), 'missing monitoring_follow_up index')
    const qrSql = database.prepare("SELECT sql FROM sqlite_master WHERE name = 'qr_tokens'").get().sql
    assert.match(qrSql, /monitoring/)
  } finally {
    database.close()
  }
})

test('optional LC source link, prefill lookup, follow-up validation, overdue, summary, conditions, dashboard, reports, search and timeline', async () => {
  // Fetch a classification id so we can create a complete LC fixture.
  const lookups = await monitoring.get('/api/lookups')
  assert.equal(lookups.status, 200, lookups.text)
  const classificationId = lookups.body.classifications[0].id

  // Create a draft LC (must not appear in /sources) and a complete LC.
  const draftLc = await encoder.post('/api/lc', {
    doc_no: '2026-LC-DRAFT',
    owner_name: 'Draft Owner',
  })
  assert.equal(draftLc.status, 201, draftLc.text)
  assert.equal(draftLc.body.record.status, 'draft')

  const completeLc = await za.post('/api/lc', {
    doc_date: '2026-02-10',
    doc_no: '2026-LC-101',
    owner_name: 'Maria Clara Enterprises',
    barangay_id: barangayId,
    classification_id: classificationId,
    land_area: 250,
    lot_no: 'LOT-LINK-101',
    oct_tct_td_no: 'TCT No. 012-2023/LINK-101',
    project_type: 'Commercial Building',
    decision: 'Granted',
    remarks: 'ZA-only private note',
    inspection_remarks: 'Internal LC inspection remark',
    amount_paid: 1500,
    or_no: 'OR-101',
    or_date: '2026-02-10',
  })
  assert.equal(completeLc.status, 201, completeLc.text)
  assert.equal(completeLc.body.record.status, 'complete')
  const lcId = completeLc.body.record.id

  // 3. Prefill data: /api/monitoring/sources returns only complete live records + LC conditions, no ZA-only fields.
  const sources = await monitoring.get('/api/monitoring/sources?module=lc&q=2026-LC')
  assert.equal(sources.status, 200, sources.text)
  assert.equal(sources.body.rows.length, 1)
  assert.equal(sources.body.rows[0].id, lcId)
  assert.equal(sources.body.rows[0].doc_no, '2026-LC-101')
  // The title number comes from the clearance so the inspector can prefill it.
  assert.equal(sources.body.rows[0].oct_tct_td_no, 'TCT No. 012-2023/LINK-101')
  assert.equal(sources.body.rows[0].decision, 'Granted')
  assert.ok(Array.isArray(sources.body.rows[0].conditions) && sources.body.rows[0].conditions.length > 0)
  assert.equal(sources.body.rows[0].remarks, undefined)
  assert.equal(sources.body.rows[0].inspection_remarks, undefined)

  // 2. Link validation: missing/deleted source and mismatched module/id rejected 422.
  const badMissing = await monitoring.post('/api/monitoring', {
    business_name: 'Bad Link Shop',
    inspection_date: '2026-03-10',
    source_module: 'lc',
    source_record_id: 999999,
  })
  assert.equal(badMissing.status, 422, badMissing.text)

  const badHalf = await monitoring.post('/api/monitoring', {
    business_name: 'Half Link Shop',
    inspection_date: '2026-03-10',
    source_module: 'lc',
  })
  assert.equal(badHalf.status, 422, badHalf.text)

  // 4. Follow-up validation: for_follow_up without date fails; date before inspection_date fails.
  const noDate = await monitoring.post('/api/monitoring', {
    business_name: 'No Followup Date Shop',
    inspection_date: '2026-03-10',
    follow_up_status: 'for_follow_up',
  })
  assert.equal(noDate.status, 422, noDate.text)
  assert.ok(noDate.body.fieldErrors.follow_up_date)

  const beforeInspection = await monitoring.post('/api/monitoring', {
    business_name: 'Early Followup Shop',
    inspection_date: '2026-03-10',
    follow_up_status: 'for_follow_up',
    follow_up_date: '2026-03-01',
  })
  assert.equal(beforeInspection.status, 422, beforeInspection.text)
  assert.ok(beforeInspection.body.fieldErrors.follow_up_date)

  // Create an overdue Non-compliant monitoring record linked to the complete LC with unsorted conditions.
  const overdueRec = await monitoring.post('/api/monitoring', {
    inspection_date: '2026-02-15',
    business_name: 'Maria Clara Cafe',
    business_owner: 'Maria Clara Enterprises',
    barangay_id: barangayId,
    lot_no: 'LOT-LINK-101',
    decision: 'Non-compliant',
    remarks: 'Missing off-street parking.',
    source_module: 'lc',
    source_record_id: lcId,
    follow_up_status: 'for_follow_up',
    follow_up_date: '2026-03-01',
    conditions_json: JSON.stringify([
      { text: 'Provide fire extinguishers', result: 'met' },
      { text: 'Adequate off-street parking', result: 'not_met' },
    ]),
  })
  assert.equal(overdueRec.status, 201, overdueRec.text)
  assert.equal(overdueRec.body.record.status, 'complete')
  assert.equal(overdueRec.body.record.source_doc_no, '2026-LC-101')
  assert.equal(overdueRec.body.record.source_label, 'LC 2026-LC-101')
  assert.equal(overdueRec.body.record.source_missing, false)

  // 7. Conditions round-trip and normalize order without false field_conflicts on merge.
  const parsedConds = JSON.parse(overdueRec.body.record.conditions_json)
  assert.equal(parsedConds[0].text, 'Adequate off-street parking')
  assert.equal(parsedConds[1].text, 'Provide fire extinguishers')
  const sameOrderReversed = JSON.stringify([
    { text: 'Provide fire extinguishers', result: 'met' },
    { text: 'Adequate off-street parking', result: 'not_met' },
  ])
  const noConflict = await monitoring.patch(`/api/monitoring/${overdueRec.body.record.id}/merge`, {
    version: overdueRec.body.record.version,
    changes: {
      conditions_json: {
        from: sameOrderReversed,
        to: JSON.stringify([
          { text: 'Provide fire extinguishers', result: 'met' },
          { text: 'Adequate off-street parking', result: 'met' },
        ]),
      },
    },
  })
  assert.equal(noConflict.status, 200, noConflict.text)

  // Create a future follow-up record (must NOT be overdue) and a resolved record.
  const futureRec = await monitoring.post('/api/monitoring', {
    inspection_date: '2026-03-10',
    business_name: 'Future Check Bakery',
    business_owner: 'Pedro Penduko',
    barangay_id: barangayId,
    lot_no: 'LOT-FUT-2',
    decision: 'Non-compliant',
    follow_up_status: 'for_follow_up',
    follow_up_date: '2099-12-31',
  })
  assert.equal(futureRec.status, 201, futureRec.text)

  const resolvedRec = await monitoring.post('/api/monitoring', {
    inspection_date: '2026-03-11',
    business_name: 'Resolved Pharmacy',
    business_owner: 'Ana Reyes',
    barangay_id: barangayId,
    lot_no: 'LOT-RES-3',
    decision: 'Non-compliant',
    follow_up_status: 'resolved',
    follow_up_date: '2026-03-20',
  })
  assert.equal(resolvedRec.status, 201, resolvedRec.text)

  // 5 & 6. Overdue filter & summary counts match for Monitoring, Encoder, and ZA.
  const overdueList = await monitoring.get('/api/monitoring?overdue=1')
  assert.equal(overdueList.status, 200, overdueList.text)
  assert.equal(overdueList.body.total, 1)
  assert.equal(overdueList.body.rows[0].business_name, 'Maria Clara Cafe')

  for (const client of [monitoring, za]) {
    const res = await client.get('/api/monitoring')
    assert.equal(res.status, 200, res.text)
    assert.equal(res.body.summary.forFollowUp, 2)
    assert.equal(res.body.summary.overdue, 1)
    assert.equal(res.body.summary.nonCompliant, 3)
    assert.equal(res.body.summary.resolved, 1)
  }

  // 9. Export contains new follow-up and source columns; Encoder still 403.
  const csv = await monitoring.get('/api/monitoring/export?format=csv')
  assert.equal(csv.status, 200, csv.text)
  assert.match(csv.text, /Monitored Record/)
  assert.match(csv.text, /Follow-up Status/)
  assert.match(csv.text, /Follow-up Date/)
  assert.match(csv.text, /Conditions/)
  assert.match(csv.text, /LC 2026-LC-101/)
  assert.match(csv.text, /For follow-up/)

  const encoderExport = await encoder.get('/api/monitoring/export?format=csv')
  assert.equal(encoderExport.status, 403, encoderExport.text)

  // Single-record Excel export works on LC and Monitoring for Monitoring/ZA, redacts ZA-only columns, and blocks Encoder/Admin.
  const singleMonXlsx = await monitoring.get(`/api/monitoring/${overdueRec.body.record.id}/export?format=xlsx`)
  assert.equal(singleMonXlsx.status, 200)
  assert.match(singleMonXlsx.headers.get('content-disposition') || '', /Laoag_Monitoring_Maria_Clara_Cafe\.xlsx/)

  const singleLcCsvMon = await monitoring.get(`/api/lc/${lcId}/export?format=csv`)
  assert.equal(singleLcCsvMon.status, 200, singleLcCsvMon.text)
  assert.match(singleLcCsvMon.text, /2026-LC-101/)
  assert.doesNotMatch(singleLcCsvMon.text, /ZA-only private note/)

  const singleLcCsvZa = await za.get(`/api/lc/${lcId}/export?format=csv`)
  assert.equal(singleLcCsvZa.status, 200, singleLcCsvZa.text)
  assert.match(singleLcCsvZa.text, /ZA-only private note/)

  // Encoder can export a single LC record (with ZA fields redacted), but is still blocked from Monitoring and Admin is blocked from all.
  const singleLcCsvEnc = await encoder.get(`/api/lc/${lcId}/export?format=csv`)
  assert.equal(singleLcCsvEnc.status, 200, singleLcCsvEnc.text)
  assert.match(singleLcCsvEnc.text, /2026-LC-101/)
  assert.doesNotMatch(singleLcCsvEnc.text, /ZA-only private note/)
  assert.equal((await encoder.get(`/api/monitoring/${overdueRec.body.record.id}/export?format=xlsx`)).status, 403)
  assert.equal((await admin.get(`/api/lc/${lcId}/export?format=xlsx`)).status, 403)

  // 10. Dashboard includes monitoring counts for record roles and 403 for Admin.
  const dash = await monitoring.get('/api/dashboard')
  assert.equal(dash.status, 200, dash.text)
  assert.equal(dash.body.monitoring.openFollowUps, 2)
  assert.equal(dash.body.monitoring.overdue, 1)
  assert.equal(dash.body.monitoring.nonCompliantOpen, 2)
  assert.equal(dash.body.monitoring.myOpen, 2)

  const adminDash = await admin.get('/api/dashboard')
  assert.equal(adminDash.status, 403, adminDash.text)

  const encoderDash = await encoder.get('/api/dashboard')
  assert.equal(encoderDash.status, 200, encoderDash.text)
  assert.equal(encoderDash.body.monitoring, undefined)

  // 11. Reports include monitoring section without affecting collection totals.
  const report = await monitoring.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  assert.equal(report.body.grandTotal, 1500)
  assert.equal(report.body.monitoring.inspections, 4)
  assert.equal(report.body.monitoring.compliant, 1)
  assert.equal(report.body.monitoring.nonCompliant, 3)
  assert.equal(report.body.monitoring.openFollowUps, 2)
  assert.equal(report.body.monitoring.overdue, 1)
  assert.equal(report.body.monitoring.resolved, 1)
  assert.ok(report.body.monitoring.byInspector.some((row) => row.name === 'Monitoring Staff' && row.inspections === 4))
  assert.ok(report.body.monitoring.byBarangay.some((row) => row.inspections === 4))
  assert.equal(report.body.monitoring.byMonth.length, 12)

  const reportXlsx = await monitoring.get('/api/reports/export?module=monitoring&year=2026')
  assert.equal(reportXlsx.status, 200)
  assert.match(reportXlsx.headers.get('content-disposition') || '', /Monitoring_Records_2026\.xlsx/)

  // 12. Search & property timeline include monitoring records.
  const search = await monitoring.get('/api/search?q=Maria%20Clara%20Cafe')
  assert.equal(search.status, 200, search.text)
  const monGroup = search.body.groups.find((g) => g.module === 'monitoring')
  assert.ok(monGroup, 'monitoring group missing from search')
  assert.equal(monGroup.rows[0].business_name, 'Maria Clara Cafe')
  assert.equal(monGroup.rows[0].owner, 'Maria Clara Enterprises')

  const timeline = await monitoring.get(`/api/timeline?barangay_id=${barangayId}&lot_no=LOT-LINK-101`)
  assert.equal(timeline.status, 200, timeline.text)
  const monEvent = timeline.body.records.find((r) => r.module === 'monitoring')
  assert.ok(monEvent, 'monitoring record missing from timeline')
  assert.equal(monEvent.business_name, 'Maria Clara Cafe')

  // Encoder does not see monitoring records in global search or property timeline.
  const encSearch = await encoder.get('/api/search?q=Maria%20Clara%20Cafe')
  assert.equal(encSearch.status, 200, encSearch.text)
  assert.equal(encSearch.body.groups.find((g) => g.module === 'monitoring'), undefined)

  const encTimeline = await encoder.get(`/api/timeline?barangay_id=${barangayId}&lot_no=LOT-LINK-101`)
  assert.equal(encTimeline.status, 200, encTimeline.text)
  assert.equal(encTimeline.body.records.find((r) => r.module === 'monitoring'), undefined)
})
