import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `arta-${process.pid}-${Date.now()}`)
const port = 31000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'arta.db')
const backupDir = path.join(testDir, 'backups')

let server
let serverLog = ''
let admin
let za
let encoder
let barangayId
let classificationId

class Client {
  constructor() {
    this.cookie = ''
  }

  async request(endpoint, { method = 'GET', body, binary = false } = {}) {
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
    if (binary) return { status: response.status, buffer, headers: response.headers }
    let json = null
    try {
      json = JSON.parse(buffer.toString('utf8'))
    } catch {
      /* not JSON */
    }
    return { status: response.status, body: json, text: buffer.toString('utf8') }
  }

  get(endpoint, options) {
    return this.request(endpoint, options)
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
  throw new Error(`The ARTA-test server did not start.\n${serverLog}`)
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

const lcBody = (docNo, overrides = {}) => ({
  doc_no: docNo,
  doc_date: '2026-01-09',
  owner_name: 'ARTA Owner',
  barangay_id: barangayId,
  classification_id: classificationId,
  land_area: '100',
  lot_no: `LOT-${docNo}`,
  project_type: 'Residential',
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
    name: 'ARTA Administrator',
    username: 'arta_admin',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)

  za = await createStaff('arta_za', 'ARTA ZA', 'za')
  encoder = await createStaff('arta_encoder', 'ARTA Encoder', 'encoder')

  const barangay = await encoder.post('/api/barangays', { number: '99', name: 'ARTA Barangay' })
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

test('the report and the ZA inbox count releases, lateness and overdue work', async () => {
  const onTime = await encoder.post(
    '/api/lc',
    lcBody('LC-ARTA-0001', { date_received: '2026-01-09', service_type: 'simple' }),
  )
  assert.equal(onTime.status, 201, onTime.text)
  assert.equal(onTime.body.record.due_date, '2026-01-14')

  const late = await encoder.post(
    '/api/lc',
    lcBody('LC-ARTA-0002', { date_received: '2026-01-09', service_type: 'complex' }),
  )
  assert.equal(late.status, 201, late.text)
  assert.equal(late.body.record.due_date, '2026-01-20')

  const inProcess = await encoder.post(
    '/api/lc',
    lcBody('LC-ARTA-0003', { date_received: '2026-01-05', service_type: 'simple' }),
  )
  assert.equal(inProcess.status, 201, inProcess.text)
  assert.equal(inProcess.body.record.due_date, '2026-01-08')

  const releaseOnTime = await za.post(`/api/lc/${onTime.body.record.id}/release`, {
    released_date: '2026-01-14',
  })
  assert.equal(releaseOnTime.status, 200, releaseOnTime.text)

  const releaseLate = await za.post(`/api/lc/${late.body.record.id}/release`, {
    released_date: '2026-01-22',
  })
  assert.equal(releaseLate.status, 200, releaseLate.text)

  const report = await za.get('/api/reports?year=2026')
  assert.equal(report.status, 200, report.text)
  const arta = report.body.arta
  assert.equal(arta.year, 2026)
  assert.equal(arta.received, 3)
  assert.equal(arta.released, 2)
  assert.equal(arta.onTime, 1)
  assert.equal(arta.late, 1)
  assert.equal(arta.open, 1)
  assert.equal(arta.overdueNow, 1)
  assert.equal(arta.onTimeRate, 50)
  const lcRow = arta.byModule.find((row) => row.key === 'lc')
  assert.equal(lcRow.received, 3)
  assert.equal(lcRow.released, 2)
  assert.equal(lcRow.late, 1)
  assert.equal(lcRow.overdueNow, 1)
  assert.ok(
    arta.lateRows.some((row) => row.doc_no === 'LC-ARTA-0002' && row.lateDays === 2),
    JSON.stringify(arta.lateRows),
  )
  assert.ok(
    arta.lateRows.some((row) => row.doc_no === 'LC-ARTA-0003' && row.state === 'overdue'),
    JSON.stringify(arta.lateRows),
  )

  const inbox = await za.get('/api/za/inbox')
  assert.equal(inbox.status, 200, inbox.text)
  assert.equal(inbox.body.counts.overdueServices, 1)
  const overdue = inbox.body.overdueServices.find((row) => row.doc_no === 'LC-ARTA-0003')
  assert.ok(overdue, inbox.text)
  assert.equal(overdue.module, 'lc')
  assert.ok(overdue.daysLate > 0)
})

test('the ARTA workbook downloads for the ZA only', async () => {
  const exportResult = await za.get('/api/reports/arta/export?year=2026', { binary: true })
  assert.equal(exportResult.status, 200)
  assert.ok(exportResult.buffer.length > 1000, 'the workbook is empty')
  assert.equal(exportResult.buffer.subarray(0, 2).toString('utf8'), 'PK')
  assert.match(
    exportResult.headers.get('content-disposition') || '',
    /Laoag_ARTA_Compliance_2026\.xlsx/,
  )

  const denied = await encoder.get('/api/reports/arta/export?year=2026')
  assert.equal(denied.status, 403, denied.text)
})
