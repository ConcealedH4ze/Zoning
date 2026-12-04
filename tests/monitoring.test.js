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

  const barangay = await encoder.post('/api/barangays', { number: '96', name: 'Monitoring Barangay' })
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
  // Inspections are entered by the ZA, who picks the inspector.
  const created = await za.post('/api/monitoring', {
    business_name: 'Laoag Hardware Supply',
    inspection_date: '2026-03-04',
    inspector_id: monitoringId,
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.record.status, 'draft')
  assert.equal(created.body.record.inspector_id, monitoringId)
  recordId = created.body.record.id

  const completed = await za.patch(`/api/monitoring/${recordId}/merge`, {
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
  const bad = await za.post('/api/monitoring', {
    business_name: 'Wrong Inspector Store',
    inspection_date: '2026-03-05',
    inspector_id: encoderId,
  })
  assert.equal(bad.status, 422, bad.text)
  assert.match(bad.body.fieldErrors.inspector_id, /Monitoring/)
})

test('Decision and Remarks are ordinary fields, export follows the registry, Monitoring stays read-only, and Encoder is blocked', async () => {
  const fresh = await monitoring.get(`/api/monitoring/${recordId}`)
  assert.equal(fresh.status, 200, fresh.text)
  const edited = await za.patch(`/api/monitoring/${recordId}/merge`, {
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

  // Monitoring may read inspections but never writes one.
  const refused = await monitoring.patch(`/api/monitoring/${recordId}/merge`, {
    version: reloaded.body.record.version,
    changes: { remarks: { from: 'Follow up on parking.', to: 'Nope' } },
  })
  assert.equal(refused.status, 403, refused.text)
  assert.equal(refused.body.code, 'read_only')

  // Encoder has no monitoring record permissions at all.
  assert.equal((await encoder.get('/api/monitoring')).status, 403)
  assert.equal((await encoder.get(`/api/monitoring/${recordId}`)).status, 403)
  assert.equal((await encoder.get('/api/monitoring/sources?module=lc')).status, 403)
  assert.equal((await encoder.get('/api/monitoring/export')).status, 403)
  assert.equal((await encoder.get(`/api/monitoring/${recordId}/qr`)).status, 403)
  assert.equal((await encoder.get(`/api/qr/monitoring/${recordId}/image`)).status, 403)
  assert.equal((await encoder.get('/api/qr/bulk?module=monitoring')).status, 403)
  assert.equal(
    (
      await encoder.post('/api/monitoring', {
        business_name: 'Encoder Blocked Shop',
        inspection_date: '2026-03-06',
        inspector_id: monitoringId,
      })
    ).status,
    403,
  )

  const adminDenied = await admin.get('/api/monitoring')
  assert.equal(adminDenied.status, 403, adminDenied.text)
  assert.equal(adminDenied.body.code, 'admin_no_record_access')
})

test('a monitoring record gets a QR that verifies with its inspection details', async () => {
  const qr = await za.get(`/api/monitoring/${recordId}/qr`)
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

test('monitoring inspections do not require ZA approval and are edited by the ZA', async () => {
  const current = await za.get(`/api/monitoring/${recordId}`)
  const approvalAttempt = await za.post(`/api/monitoring/${recordId}/approval`, {
    version: current.body.record.version,
  })
  assert.equal(approvalAttempt.status, 404, approvalAttempt.text)

  const updated = await za.patch(`/api/monitoring/${recordId}/merge`, {
    version: current.body.record.version,
    changes: { lot_no: { from: 'LOT-MON-1', to: 'LOT-MON-2' } },
  })
  assert.equal(updated.status, 200, updated.text)
  assert.equal(updated.body.record.lot_no, 'LOT-MON-2')

  const refused = await monitoring.patch(`/api/monitoring/${recordId}/merge`, {
    version: updated.body.record.version,
    changes: { lot_no: { from: 'LOT-MON-2', to: 'LOT-MON-3' } },
  })
  assert.equal(refused.status, 403, refused.text)
  assert.equal(refused.body.code, 'read_only')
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
  const badMissing = await za.post('/api/monitoring', {
    business_name: 'Bad Link Shop',
    inspection_date: '2026-03-10',
    source_module: 'lc',
    source_record_id: 999999,
  })
  assert.equal(badMissing.status, 422, badMissing.text)

  const badHalf = await za.post('/api/monitoring', {
    business_name: 'Half Link Shop',
    inspection_date: '2026-03-10',
    source_module: 'lc',
  })
  assert.equal(badHalf.status, 422, badHalf.text)

  // 4. Follow-up validation: for_follow_up without date fails; date before inspection_date fails.
  const noDate = await za.post('/api/monitoring', {
    business_name: 'No Followup Date Shop',
    inspection_date: '2026-03-10',
    follow_up_status: 'for_follow_up',
  })
  assert.equal(noDate.status, 422, noDate.text)
  assert.ok(noDate.body.fieldErrors.follow_up_date)

  const beforeInspection = await za.post('/api/monitoring', {
    business_name: 'Early Followup Shop',
    inspection_date: '2026-03-10',
    follow_up_status: 'for_follow_up',
    follow_up_date: '2026-03-01',
  })
  assert.equal(beforeInspection.status, 422, beforeInspection.text)
  assert.ok(beforeInspection.body.fieldErrors.follow_up_date)

  // Create an overdue Non-compliant monitoring record linked to the complete LC with unsorted conditions.
  const overdueRec = await za.post('/api/monitoring', {
    inspection_date: '2026-02-15',
    business_name: 'Maria Clara Cafe',
    business_owner: 'Maria Clara Enterprises',
    barangay_id: barangayId,
    lot_no: 'LOT-LINK-101',
    decision: 'Non-compliant',
    remarks: 'Missing off-street parking.',
    source_module: 'lc',
    source_record_id: lcId,
    inspector_id: monitoringId,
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
  const noConflict = await za.patch(`/api/monitoring/${overdueRec.body.record.id}/merge`, {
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
  const futureRec = await za.post('/api/monitoring', {
    inspection_date: '2026-03-10',
    business_name: 'Future Check Bakery',
    business_owner: 'Pedro Penduko',
    barangay_id: barangayId,
    lot_no: 'LOT-FUT-2',
    inspector_id: monitoringId,
    decision: 'Non-compliant',
    follow_up_status: 'for_follow_up',
    follow_up_date: '2099-12-31',
  })
  assert.equal(futureRec.status, 201, futureRec.text)

  const resolvedRec = await za.post('/api/monitoring', {
    inspection_date: '2026-03-11',
    business_name: 'Resolved Pharmacy',
    business_owner: 'Ana Reyes',
    barangay_id: barangayId,
    lot_no: 'LOT-RES-3',
    inspector_id: monitoringId,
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

  // Monitoring does not export individual clearance workbooks.
  const singleLcCsvMon = await monitoring.get(`/api/lc/${lcId}/export?format=csv`)
  assert.equal(singleLcCsvMon.status, 403, singleLcCsvMon.text)
  assert.equal(singleLcCsvMon.body.code, 'read_only')

  const singleLcCsvZa = await za.get(`/api/lc/${lcId}/export?format=csv`)
  assert.equal(singleLcCsvZa.status, 200, singleLcCsvZa.text)
  assert.match(singleLcCsvZa.text, /ZA-only private note/)

  // Encoder can export a single LC record (with ZA fields redacted), but is blocked from Monitoring and Admin is blocked from all.
  const singleLcCsvEnc = await encoder.get(`/api/lc/${lcId}/export?format=csv`)
  assert.equal(singleLcCsvEnc.status, 200, singleLcCsvEnc.text)
  assert.match(singleLcCsvEnc.text, /2026-LC-101/)
  assert.doesNotMatch(singleLcCsvEnc.text, /ZA-only private note/)
  assert.equal((await encoder.get(`/api/monitoring/${overdueRec.body.record.id}/export?format=xlsx`)).status, 403)
  assert.equal((await admin.get(`/api/lc/${lcId}/export?format=xlsx`)).status, 403)

  // 10. Monitoring's dashboard is the approved registry, without collections.
  const dash = await monitoring.get('/api/dashboard')
  assert.equal(dash.status, 200, dash.text)
  assert.equal(dash.body.registryOnly, true)
  assert.equal(dash.body.monitoring, undefined)
  assert.equal(dash.body.monthCollection, undefined)
  assert.ok(dash.body.registry)

  const adminDash = await admin.get('/api/dashboard')
  assert.equal(adminDash.status, 403, adminDash.text)

  const encoderDash = await encoder.get('/api/dashboard')
  assert.equal(encoderDash.status, 200, encoderDash.text)
  assert.equal(encoderDash.body.monitoring, undefined)

  // 11. Monitoring's report is the approved registry summary: no money figures.
  const report = await monitoring.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  assert.equal(report.body.registryOnly, true)
  assert.equal(report.body.grandTotal, undefined)
  assert.ok(report.body.summary)

  // The collection workbook belongs to the office, not the observer.
  const reportXlsx = await monitoring.get('/api/reports/export?module=monitoring&year=2026')
  assert.equal(reportXlsx.status, 403, reportXlsx.text)
  assert.equal(reportXlsx.body.code, 'read_only')

  // 12. Global search and the property timeline are part of the encoder
  // workspace, so Monitoring does not get them.
  const search = await monitoring.get('/api/search?q=Maria%20Clara%20Cafe')
  assert.equal(search.status, 403, search.text)
  assert.equal(search.body.code, 'read_only')

  const timeline = await monitoring.get(`/api/timeline?barangay_id=${barangayId}&lot_no=LOT-LINK-101`)
  assert.equal(timeline.status, 403, timeline.text)
  assert.equal(timeline.body.code, 'read_only')

  // Encoder does not see monitoring records in global search or property timeline.
  const encSearch = await encoder.get('/api/search?q=Maria%20Clara%20Cafe')
  assert.equal(encSearch.status, 200, encSearch.text)
  assert.equal(encSearch.body.groups.find((g) => g.module === 'monitoring'), undefined)

  const encTimeline = await encoder.get(`/api/timeline?barangay_id=${barangayId}&lot_no=LOT-LINK-101`)
  assert.equal(encTimeline.status, 200, encTimeline.text)
  assert.equal(encTimeline.body.records.find((r) => r.module === 'monitoring'), undefined)
})

test('Monitoring reports list approved reclassifications and exclude unapproved or denied records', async () => {
  const lookups = await za.get('/api/lookups')
  assert.equal(lookups.status, 200, lookups.text)
  const [first, second, third] = lookups.body.classifications
  assert.ok(first && second && third, 'expected at least three classifications')

  const lot = 'LOT-MON-RECLASS-1'

  // 1. First approved LC establishes the initial classification.
  const firstLc = await za.post('/api/lc', {
    doc_no: '2026-LC-RECLASS-1',
    doc_date: '2026-02-10',
    owner_name: 'Reclass Owner',
    barangay_id: barangayId,
    lot_no: lot,
    oct_tct_td_no: 'TCT-RECLASS-1',
    classification_id: first.id,
    project_type: 'Residential House',
    land_area: 200,
    building_coverage: 100,
    total_building_area: 100,
    decision: 'Granted',
    or_no: 'OR-RECLASS-1',
    or_date: '2026-02-10',
    amount_paid: 500,
  })
  assert.equal(firstLc.status, 201, firstLc.text)
  const approveFirst = await za.post(`/api/lc/${firstLc.body.record.id}/clearance-approval`, {
    version: firstLc.body.record.version,
  })
  assert.equal(approveFirst.status, 200, approveFirst.text)

  // 2. An unapproved ZC on the same lot with a different classification must NOT appear in Monitoring reports.
  const unapprovedZc = await encoder.post('/api/zc', {
    doc_no: '2026-ZC-RECLASS-UNAPPROVED',
    date_issued: '2026-05-01',
    registered_owner: 'Reclass Owner',
    barangay_id: barangayId,
    lot_no: lot,
    oct_tct_td_no: 'TCT-RECLASS-1',
    existing_classification_id: second.id,
    total_area: 200,
    area_to_classify: 200,
    project_type: 'Commercial Store',
    or_no: 'OR-RECLASS-2',
    or_date: '2026-05-01',
    amount_paid: 500,
  })
  assert.equal(unapprovedZc.status, 201, unapprovedZc.text)

  let report = await monitoring.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  assert.equal(
    report.body.summary.reclassifications.rows.filter((row) => row.lot_no === lot).length,
    0,
    'unapproved ZC must not trigger a reclassification in Monitoring reports',
  )

  // 3. Once ZA approves the ZC, Monitoring reports list the reclassification and its transition.
  const approveZc = await za.post(`/api/zc/${unapprovedZc.body.record.id}/approval`, {
    version: unapprovedZc.body.record.version,
  })
  assert.equal(approveZc.status, 200, approveZc.text)

  // 4. A denied LC later on the same lot with a third classification must NOT appear in Monitoring reports.
  const deniedLc = await za.post('/api/lc', {
    doc_no: '2026-LC-RECLASS-DENIED',
    doc_date: '2026-09-01',
    owner_name: 'Reclass Owner',
    barangay_id: barangayId,
    lot_no: lot,
    oct_tct_td_no: 'TCT-RECLASS-1',
    classification_id: third.id,
    project_type: 'Warehouse',
    land_area: 200,
    building_coverage: 100,
    total_building_area: 100,
    decision: 'Denied',
    or_no: 'OR-RECLASS-3',
    or_date: '2026-09-01',
    amount_paid: 500,
  })
  assert.equal(deniedLc.status, 201, deniedLc.text)

  report = await monitoring.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  const reclass = report.body.summary.reclassifications
  const matchingRows = reclass.rows.filter((row) => row.lot_no === lot)
  assert.equal(matchingRows.length, 1, 'only the approved reclassification should appear')
  assert.equal(matchingRows[0].from.classification, first.name)
  assert.equal(matchingRows[0].from.module, 'lc')
  assert.equal(matchingRows[0].from.recordId, firstLc.body.record.id)
  assert.equal(matchingRows[0].to.classification, second.name)
  assert.equal(matchingRows[0].to.module, 'zc')
  assert.equal(matchingRows[0].to.recordId, unapprovedZc.body.record.id)
  assert.equal(matchingRows[0].to.date, '2026-05-01')

  const transition = reclass.byTransition.find((row) => row.from === first.name && row.to === second.name)
  assert.ok(transition, 'transition summary should include from -> to classification')
  assert.ok(transition.count >= 1)
  assert.ok(transition.places >= 1)

  const brgy = reclass.byBarangay.find((row) => row.label === matchingRows[0].barangay)
  assert.ok(brgy, 'barangay summary should include the reclassified lot barangay')
  assert.ok(brgy.count >= 1)

  // Querying another year returns 0 rows for that year while preserving allCount.
  const otherYear = await monitoring.get('/api/reports?year=2025')
  assert.equal(otherYear.status, 200, otherYear.text)
  assert.equal(otherYear.body.summary.reclassifications.rows.filter((row) => row.lot_no === lot).length, 0)
  assert.ok(otherYear.body.summary.reclassifications.allCount >= 1)
})

test('Monitoring inspections endpoint pulls approved LC/OP/ZC records, overlays linked inspection decision/remarks, and omits removed columns', async () => {
  const lookups = await za.get('/api/lookups')
  assert.equal(lookups.status, 200, lookups.text)
  const classification = lookups.body.classifications[0]
  assert.ok(classification)

  // Approved LC without a linked monitoring inspection -> defaults to Approved / null remarks, never ZA remarks.
  const plainLc = await za.post('/api/lc', {
    doc_no: '2026-LC-INSP-PLAIN',
    doc_date: '2026-04-12',
    owner_name: 'Plain Approved Owner',
    corporation_name: 'Plain Approved Bakery',
    barangay_id: barangayId,
    lot_no: 'LOT-INSP-PLAIN',
    oct_tct_td_no: 'TCT-INSP-PLAIN',
    classification_id: classification.id,
    project_type: 'Bakery',
    land_area: 150,
    building_coverage: 80,
    total_building_area: 80,
    decision: 'Granted',
    remarks: 'Secret ZA remark must never leak',
    or_no: 'OR-INSP-1',
    or_date: '2026-04-12',
    amount_paid: 500,
  })
  assert.equal(plainLc.status, 201, plainLc.text)
  const approvePlain = await za.post(`/api/lc/${plainLc.body.record.id}/clearance-approval`, {
    version: plainLc.body.record.version,
  })
  assert.equal(approvePlain.status, 200, approvePlain.text)

  // Approved OP linked to that LC -> inherits location, lot, and title from the LC.
  const op = await encoder.post('/api/op', {
    doc_no: '2026-OP-INSP-1',
    date_issued: '2026-04-20',
    owner_name: 'Plain Approved Owner',
    lc_id: plainLc.body.record.id,
    or_no: 'OR-INSP-OP-1',
    or_date: '2026-04-20',
    amount_paid: 300,
  })
  assert.equal(op.status, 201, op.text)
  const approveOp = await za.post(`/api/op/${op.body.record.id}/approval`, {
    version: op.body.record.version,
  })
  assert.equal(approveOp.status, 200, approveOp.text)

  // Approved ZC with a linked completed monitoring inspection -> uses inspection Decision and Remarks.
  const linkedZc = await encoder.post('/api/zc', {
    doc_no: '2026-ZC-INSP-LINKED',
    date_issued: '2026-05-10',
    registered_owner: 'Linked ZC Owner',
    barangay_id: barangayId,
    lot_no: 'LOT-INSP-ZC',
    oct_tct_td_no: 'TCT-INSP-ZC',
    existing_classification_id: classification.id,
    total_area: 300,
    area_to_classify: 300,
    project_type: 'Hardware Depot',
    or_no: 'OR-INSP-ZC-1',
    or_date: '2026-05-10',
    amount_paid: 400,
  })
  assert.equal(linkedZc.status, 201, linkedZc.text)
  const approveLinkedZc = await za.post(`/api/zc/${linkedZc.body.record.id}/approval`, {
    version: linkedZc.body.record.version,
  })
  assert.equal(approveLinkedZc.status, 200, approveLinkedZc.text)

  const linkedMon = await za.post('/api/monitoring', {
    inspection_date: '2026-06-01',
    business_name: 'Laoag Hardware Depot',
    business_owner: 'Linked ZC Owner',
    barangay_id: barangayId,
    lot_no: 'LOT-INSP-ZC',
    decision: 'Non-compliant',
    remarks: 'Setback encroachment noted.',
    inspector_id: monitoringId,
    source_module: 'zc',
    source_record_id: linkedZc.body.record.id,
    follow_up_status: 'for_follow_up',
    follow_up_date: '2026-07-01',
  })
  assert.equal(linkedMon.status, 201, linkedMon.text)
  assert.equal(linkedMon.body.record.status, 'complete')

  const list = await monitoring.get('/api/registry/inspections?pageSize=100')
  assert.equal(list.status, 200, list.text)

  const plainRow = list.body.rows.find((row) => row.module === 'lc' && row.id === plainLc.body.record.id)
  assert.ok(plainRow, 'approved LC should appear')
  assert.equal(plainRow.business_name, 'Plain Approved Bakery')
  assert.equal(plainRow.owner_name, 'Plain Approved Owner')
  assert.equal(plainRow.lot_no, 'LOT-INSP-PLAIN')
  assert.equal(plainRow.oct_tct_td_no, 'TCT-INSP-PLAIN')
  assert.equal(plainRow.decision, 'Approved')
  assert.equal(plainRow.remarks, null, 'ZA private remarks must never leak')
  assert.equal(plainRow.inspector_name, undefined)
  assert.equal(plainRow.follow_up_status, undefined)
  assert.equal(plainRow.follow_up_date, undefined)
  assert.equal(plainRow.source_label, undefined)

  const opRow = list.body.rows.find((row) => row.module === 'op' && row.id === op.body.record.id)
  assert.ok(opRow, 'approved OP should appear')
  assert.equal(opRow.owner_name, 'Plain Approved Owner')
  assert.equal(opRow.lot_no, 'LOT-INSP-PLAIN')
  assert.equal(opRow.oct_tct_td_no, 'TCT-INSP-PLAIN')
  assert.equal(opRow.decision, 'Approved')

  const zcRow = list.body.rows.find((row) => row.module === 'zc' && row.id === linkedZc.body.record.id)
  assert.ok(zcRow, 'approved ZC should appear')
  assert.equal(zcRow.date, '2026-06-01')
  assert.equal(zcRow.business_name, 'Laoag Hardware Depot')
  assert.equal(zcRow.owner_name, 'Linked ZC Owner')
  assert.equal(zcRow.decision, 'Non-compliant')
  assert.equal(zcRow.remarks, 'Setback encroachment noted.')

  // Denied LC from earlier test must not appear.
  assert.equal(
    list.body.rows.find((row) => row.doc_no === '2026-LC-RECLASS-DENIED'),
    undefined,
    'denied LC must not appear in approved inspections',
  )

  // Grouped mode collapses multiple records for the same owner into one primary row + collapsible others.
  const grouped = await monitoring.get('/api/registry/inspections?grouped=1&pageSize=100')
  assert.equal(grouped.status, 200, grouped.text)
  const plainGroup = grouped.body.groups.find((group) => group.primary.owner_name === 'Plain Approved Owner')
  assert.ok(plainGroup, 'Plain Approved Owner should appear as a single group')
  assert.equal(plainGroup.count, 2, 'LC and OP for Plain Approved Owner should be grouped together')
  assert.equal(plainGroup.others.length, 1)
  const groupedModules = new Set([plainGroup.primary.module, ...plainGroup.others.map((item) => item.module)])
  assert.ok(groupedModules.has('lc') && groupedModules.has('op'))

  // CSV export includes only the requested columns.
  const csv = await monitoring.get('/api/registry/inspections/export?format=csv')
  assert.equal(csv.status, 200, csv.text)
  const header = csv.text.split(/\r?\n/)[0]
  assert.equal(
    header,
    'Date,Business,Business Owner,Location,Lot No.,OCT / TCT / TD No.,Decision,Remarks,Viewed By,Viewed On',
  )
  assert.doesNotMatch(csv.text, /Secret ZA remark/)

  // Monitoring view receipt tracking: ZA viewing the registry detail must NOT count as a Monitoring view.
  const zaPreview = await za.get(`/api/registry/lc/${plainLc.body.record.id}`)
  assert.equal(zaPreview.status, 200, zaPreview.text)
  assert.equal(zaPreview.body.monitoringViews.length, 0)

  // Once a Monitoring account opens the approved LC, the view is recorded with name and timestamp.
  const monViewed = await monitoring.get(`/api/registry/lc/${plainLc.body.record.id}`)
  assert.equal(monViewed.status, 200, monViewed.text)
  assert.equal(monViewed.body.monitoringViews.length, 1)
  assert.equal(monViewed.body.monitoringViews[0].viewer_name, 'Monitoring Staff')
  assert.match(monViewed.body.monitoringViews[0].viewed_at, /^\d{4}-\d{2}-\d{2}T/)

  // Inspections list reflects who viewed the row and when.
  const afterView = await monitoring.get('/api/registry/inspections?pageSize=100')
  assert.equal(afterView.status, 200, afterView.text)
  const viewedRow = afterView.body.rows.find((row) => row.module === 'lc' && row.id === plainLc.body.record.id)
  assert.equal(viewedRow.last_viewed_by_name, 'Monitoring Staff')
  assert.match(viewedRow.last_viewed_at, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(viewedRow.view_count, 1)

  // Other roles (Encoder and ZA) see the monitoring view on both detail and list endpoints.
  for (const client of [encoder, za]) {
    const detail = await client.get(`/api/lc/${plainLc.body.record.id}`)
    assert.equal(detail.status, 200, detail.text)
    assert.equal(detail.body.monitoringViews.length, 1)
    assert.equal(detail.body.monitoringViews[0].viewer_name, 'Monitoring Staff')

    const listed = await client.get('/api/lc?q=2026-LC-INSP-PLAIN')
    assert.equal(listed.status, 200, listed.text)
    const found = listed.body.rows.find((row) => row.id === plainLc.body.record.id)
    assert.ok(found)
    assert.equal(found.last_viewed_by_name, 'Monitoring Staff')
    assert.match(found.last_viewed_at, /^\d{4}-\d{2}-\d{2}T/)
  }
})

test('Monitoring reports include approved-only collection summaries, classification totals, and other years', async () => {
  const lookups = await za.get('/api/lookups')
  assert.equal(lookups.status, 200, lookups.text)
  const classification = lookups.body.classifications[0]
  assert.ok(classification)

  const before = await monitoring.get('/api/reports?year=2026')
  assert.equal(before.status, 200, before.text)
  const baseTotal = before.body.summary.collections.grandTotal
  const baseAllTime = before.body.summary.collections.reconciliation.allTimeTotal

  // Unapproved LC with payment must NOT change Monitoring's collection totals.
  const unapproved = await encoder.post('/api/lc', {
    doc_no: '2026-LC-MON-COLL-UNAPPROVED',
    doc_date: '2026-06-10',
    owner_name: 'Unapproved Payer',
    barangay_id: barangayId,
    lot_no: 'LOT-COLL-1',
    oct_tct_td_no: 'TCT-COLL-1',
    classification_id: classification.id,
    project_type: 'Shop',
    land_area: 100,
    building_coverage: 50,
    total_building_area: 50,
    or_no: 'OR-COLL-UNAPPROVED',
    or_date: '2026-06-10',
    amount_paid: 1234,
  })
  assert.equal(unapproved.status, 201, unapproved.text)

  let report = await monitoring.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  assert.equal(report.body.summary.collections.grandTotal, baseTotal)

  // Approve the 2026 LC -> Monitoring's 2026 collection and classification breakdown increase by 1234.
  const granted = await za.put(`/api/lc/${unapproved.body.record.id}`, {
    ...unapproved.body.record,
    decision: 'Granted',
  })
  assert.equal(granted.status, 200, granted.text)
  const approved = await za.post(`/api/lc/${unapproved.body.record.id}/clearance-approval`, {
    version: granted.body.record.version,
  })
  assert.equal(approved.status, 200, approved.text)

  // Add an approved 2025 ZC so "Years outside the selection" has a 2025 row.
  const zc2025 = await za.post('/api/zc', {
    doc_no: '2025-ZC-MON-COLL-1',
    date_issued: '2025-08-15',
    registered_owner: 'Prior Year Owner',
    barangay_id: barangayId,
    lot_no: 'LOT-COLL-2025',
    oct_tct_td_no: 'TCT-COLL-2025',
    existing_classification_id: classification.id,
    total_area: 120,
    area_to_classify: 120,
    project_type: 'House',
    or_no: 'OR-COLL-2025',
    or_date: '2025-08-15',
    amount_paid: 750,
  })
  assert.equal(zc2025.status, 201, zc2025.text)
  const approveZc2025 = await za.post(`/api/zc/${zc2025.body.record.id}/approval`, {
    version: zc2025.body.record.version,
  })
  assert.equal(approveZc2025.status, 200, approveZc2025.text)

  report = await monitoring.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  const coll = report.body.summary.collections
  assert.equal(coll.grandTotal, Math.round((baseTotal + 1234) * 100) / 100)
  const row2025 = coll.otherYears.find((row) => row.year === 2025)
  assert.ok(row2025, '2025 should appear in otherYears')
  assert.ok(row2025.total >= 750)
  assert.ok(row2025.zc >= 1)
  const classRow = coll.byClassification.rows.find((row) => row.label === classification.name)
  assert.ok(classRow && classRow.lc >= 1234, 'classification collection should include approved 2026 LC')
  assert.equal(
    coll.reconciliation.allTimeTotal,
    Math.round((coll.reconciliation.yearTotal + coll.reconciliation.undatedTotal + coll.reconciliation.otherYearsTotal) * 100) / 100,
  )
  assert.equal(coll.reconciliation.allTimeTotal, Math.round((baseAllTime + 1234 + 750) * 100) / 100)
})
