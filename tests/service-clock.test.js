import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  addWorkingDays,
  isHoliday,
  serviceClock,
  serviceDueDate,
  workingDaysBetween,
} from '../shared/serviceClock.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `clock-${process.pid}-${Date.now()}`)
const port = 29000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`
const dbPath = path.join(testDir, 'clock.db')
const backupDir = path.join(testDir, 'backups')

let server
let serverLog = ''
let admin
let za
let encoder
let barangayId
let classificationId
let releasedLcId
let releasedLcDueDate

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

  del(endpoint, body) {
    return this.request(endpoint, { method: 'DELETE', body })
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
  throw new Error(`The clock-test server did not start.\n${serverLog}`)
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
  owner_name: 'Clock Owner',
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
    name: 'Clock Administrator',
    username: 'clock_admin',
    password: 'AdminPass123!',
    role: 'admin',
  })
  assert.equal(setup.status, 201, setup.text)

  za = await createStaff('clock_za', 'Clock ZA', 'za')
  encoder = await createStaff('clock_encoder', 'Clock Encoder', 'encoder')

  const barangay = await encoder.post('/api/barangays', { number: '88', name: 'Clock Barangay' })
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

test('the engine counts working days from receipt, day 0', () => {
  // 2026-01-09 is a Friday.
  assert.equal(addWorkingDays('2026-01-09', 1), '2026-01-12')
  assert.equal(addWorkingDays('2026-01-09', 3), '2026-01-14')
  assert.equal(serviceDueDate('2026-01-09', 'simple'), '2026-01-14')
  assert.equal(serviceDueDate('2026-01-09', 'complex'), '2026-01-20')
  assert.equal(serviceDueDate('2026-01-09', 'highly_technical'), '2026-02-06')
  assert.equal(serviceDueDate('2026-01-09', 'not_a_type'), null)
  assert.equal(workingDaysBetween('2026-01-09', '2026-01-14'), 3)
  assert.equal(workingDaysBetween('2026-01-14', '2026-01-14'), 0)
  assert.equal(workingDaysBetween('2026-01-16', '2026-01-14'), -2)
})

test('one-off and yearly holidays are skipped', () => {
  const oneOff = [{ date: '2026-01-12', recurs: false }]
  assert.equal(addWorkingDays('2026-01-09', 1, oneOff), '2026-01-13')
  assert.equal(isHoliday('2027-01-12', oneOff), false)
  const yearly = [{ date: '2026-01-12', recurs: true }]
  assert.equal(isHoliday('2027-01-12', yearly), true)
  assert.equal(isHoliday('2027-01-13', yearly), false)
  assert.equal(workingDaysBetween('2026-01-09', '2026-01-14', oneOff), 2)
})

test('a due date already served is not recomputed', () => {
  const record = { date_received: '2026-01-09', service_type: 'simple', due_date: '2026-01-14' }
  assert.equal(serviceClock(record, '2026-01-14').state, 'due_today')
  assert.equal(serviceClock({ ...record, released_date: '2026-01-16' }, '2026-01-20').state, 'released_late')
})

test('migration v32 adds the clock columns and the holiday table', () => {
  const applied = withDb((db) =>
    db.prepare('SELECT version FROM schema_version').all().map((row) => Number(row.version)),
  )
  assert.ok(applied.includes(32), JSON.stringify(applied))
  assert.ok(applied.includes(33), JSON.stringify(applied))

  for (const table of ['locational_clearances', 'occupancy_permits', 'zoning_certificates']) {
    const columns = withDb((db) => db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name))
    for (const column of ['date_received', 'service_type', 'due_date', 'released_date', 'released_by']) {
      assert.ok(columns.includes(column), `${table} is missing ${column}`)
    }
  }
  const holidays = withDb((db) =>
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'service_holidays'").get(),
  )
  assert.ok(holidays, 'service_holidays was not created')
})

test('a record is released once, its due date freezes, and the ZA can undo it', async () => {
  const created = await encoder.post(
    '/api/lc',
    lcBody('LC-CLOCK-0001', { date_received: '2026-01-09', service_type: 'simple' }),
  )
  assert.equal(created.status, 201, created.text)
  const record = created.body.record
  assert.equal(record.status, 'complete', created.text)
  assert.equal(record.due_date, '2026-01-14')
  assert.equal(record.service.state, 'overdue')
  releasedLcId = record.id
  releasedLcDueDate = record.due_date

  const released = await encoder.post(`/api/lc/${record.id}/release`, {})
  assert.equal(released.status, 200, released.text)
  assert.ok(released.body.record.released_date, released.text)
  assert.equal(released.body.record.released_by_name, 'Clock Encoder')
  assert.equal(released.body.record.service.state, 'released_late')
  assert.equal(released.body.record.due_date, '2026-01-14')

  const again = await encoder.post(`/api/lc/${record.id}/release`, {})
  assert.equal(again.status, 409, again.text)
  assert.equal(again.body.code, 'already_released')

  const draft = await encoder.post('/api/lc', { doc_no: 'LC-CLOCK-DRAFT', owner_name: 'Draft Owner' })
  assert.equal(draft.status, 201, draft.text)
  assert.equal(draft.body.record.status, 'draft', draft.text)
  const draftRelease = await encoder.post(`/api/lc/${draft.body.record.id}/release`, {})
  assert.equal(draftRelease.status, 422, draftRelease.text)
  assert.equal(draftRelease.body.code, 'record_incomplete')

  const second = await encoder.post(
    '/api/lc',
    lcBody('LC-CLOCK-0002', { date_received: '2026-01-09', service_type: 'simple' }),
  )
  assert.equal(second.status, 201, second.text)
  const backdated = await encoder.post(`/api/lc/${second.body.record.id}/release`, {
    released_date: '2026-01-13',
  })
  assert.equal(backdated.status, 403, backdated.text)

  const noReason = await za.del(`/api/lc/${record.id}/release`, {})
  assert.equal(noReason.status, 422, noReason.text)
  const undone = await za.del(`/api/lc/${record.id}/release`, { reason: 'Released to the wrong applicant' })
  assert.equal(undone.status, 200, undone.text)
  assert.equal(undone.body.record.released_date, null)
  assert.equal(undone.body.record.service.state, 'overdue')

  const history = await za.get(`/api/lc/${record.id}/activity`)
  assert.ok(
    history.body.activity.some((entry) => entry.action === 'release'),
    history.text,
  )
  assert.ok(
    history.body.activity.some((entry) => entry.action === 'unrelease'),
    history.text,
  )
})

test('editing the holiday list does not rewrite a released due date', async () => {
  // The record released in the previous test is undone there; release again so
  // the freeze is measured against a served due date.
  const released = await za.post(`/api/lc/${releasedLcId}/release`, { released_date: '2026-01-14' })
  assert.equal(released.status, 200, released.text)

  const holiday = await za.post('/api/service/holidays', {
    date: '2026-01-12',
    name: 'Clock Test Holiday',
    kind: 'special',
    recurs: false,
  })
  assert.equal(holiday.status, 201, holiday.text)

  const recalculated = await za.post('/api/service/recalculate', {})
  assert.equal(recalculated.status, 200, recalculated.text)

  const frozen = await za.get(`/api/lc/${releasedLcId}`)
  assert.equal(frozen.body.record.due_date, releasedLcDueDate)

  const open = await encoder.post(
    '/api/lc',
    lcBody('LC-CLOCK-0003', { date_received: '2026-01-09', service_type: 'simple' }),
  )
  assert.equal(open.status, 201, open.text)
  assert.equal(open.body.record.due_date, '2026-01-15')

  const calendar = await encoder.get('/api/service/calendar')
  assert.equal(calendar.status, 200, calendar.text)
  assert.ok(
    calendar.body.holidays.some((entry) => entry.name === 'Clock Test Holiday'),
    calendar.text,
  )
  assert.deepEqual(calendar.body.targets, { simple: 3, complex: 7, highly_technical: 20 })

  const forbidden = await encoder.put('/api/service/targets', {
    simple: 3,
    complex: 7,
    highly_technical: 20,
  })
  assert.equal(forbidden.status, 403, forbidden.text)

  const invalid = await za.put('/api/service/targets', { simple: 0, complex: 7, highly_technical: 20 })
  assert.equal(invalid.status, 422, invalid.text)

  const removed = await za.del(`/api/service/holidays/${holiday.body.holiday.id}`)
  assert.equal(removed.status, 200, removed.text)
})
