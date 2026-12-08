import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, '.test-data', `realtime-${process.pid}-${Date.now()}`)
const port = 23000 + Math.floor(Math.random() * 2000)
const baseUrl = `http://127.0.0.1:${port}`

let server

async function request(endpoint, { method = 'GET', body, cookie = '' } = {}) {
  const headers = {}
  if (cookie) headers.cookie = cookie
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const setCookie = res.headers.get('set-cookie')
  const nextCookie = setCookie ? setCookie.split(';')[0] : cookie
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data, cookie: nextCookie }
}

async function openSse(cookie) {
  const controller = new AbortController()
  const res = await fetch(`${baseUrl}/api/events`, {
    headers: { cookie, accept: 'text/event-stream' },
    signal: controller.signal,
  })
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const events = []

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n\n')
        buffer = parts.pop() || ''
        for (const frame of parts) {
          const evMatch = frame.match(/^event:\s*(.+)$/m)
          const dataMatch = frame.match(/^data:\s*(.+)$/m)
          if (evMatch && dataMatch) {
            events.push({ event: evMatch[1].trim(), data: JSON.parse(dataMatch[1]) })
          }
        }
      }
    } catch {
      /* aborted on close */
    }
  })()

  return {
    status: res.status,
    events,
    async waitFor(predicate, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const hit = events.find(predicate)
        if (hit) return hit
        await new Promise((r) => setTimeout(r, 40))
      }
      return null
    },
    close() {
      controller.abort()
      return pump
    },
  }
}

before(async () => {
  fs.rmSync(testDir, { recursive: true, force: true })
  fs.mkdirSync(testDir, { recursive: true })
  let stderr = ''
  server = spawn(process.execPath, ['--no-warnings', path.join(root, 'server', 'index.js')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: testDir,
      DB_PATH: path.join(testDir, 'zoning.db'),
      BACKUP_DIR: path.join(testDir, 'backups'),
      BACKUP_MIRROR_DIR: '',
      ENFORCE_ORIGIN: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8')
  })
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`)
      if (res.ok) return
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Test server did not start in time: ${stderr}`)
})

after(async () => {
  if (server && server.exitCode === null) {
    server.kill()
    await new Promise((resolve) => {
      server.once('exit', resolve)
      setTimeout(resolve, 3000)
    })
  }
  fs.rmSync(testDir, { recursive: true, force: true })
})

test('SSE /api/events requires auth, streams record updates to record roles, and hides records from admin', async () => {
  // 1. Unauthenticated request is rejected
  const unauth = await fetch(`${baseUrl}/api/events`)
  assert.equal(unauth.status, 401)

  // 2. Register first user (admin), plus an encoder approved by admin
  const adminReg = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Admin User', username: 'admin1', password: 'StrongPassword123!', role: 'admin' },
  })
  assert.equal(adminReg.status, 201)
  const adminCookie = adminReg.cookie

  const encReg = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Encoder User', username: 'encoder1', password: 'StrongPassword123!', role: 'encoder' },
  })
  assert.equal(encReg.status, 201)

  const list = await request('/api/users', { cookie: adminCookie })
  assert.equal(list.status, 200)
  const encUser = list.data.users.find((u) => u.username === 'encoder1')
  assert.ok(encUser, 'Expected encoder1 in /api/users')

  const approve = await request(`/api/users/${encUser.id}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { status: 'active', role: 'encoder' },
  })
  assert.equal(approve.status, 200)

  const encLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { username: 'encoder1', password: 'StrongPassword123!' },
  })
  assert.equal(encLogin.status, 200)
  const encCookie = encLogin.cookie

  // 3. Connect both admin and encoder to /api/events
  const adminStream = await openSse(adminCookie)
  const encStream = await openSse(encCookie)
  try {
    assert.equal(adminStream.status, 200)
    assert.equal(encStream.status, 200)
    assert.ok(await adminStream.waitFor((e) => e.event === 'ready'))
    assert.ok(await encStream.waitFor((e) => e.event === 'ready'))

    // 4. Encoder creates a draft LC record
    const created = await request('/api/lc', {
      method: 'POST',
      cookie: encCookie,
      body: { owner_name: 'Juan Dela Cruz' },
    })
    assert.equal(created.status, 201)

    // Encoder receives the records update event
    const encUpdate = await encStream.waitFor((e) => e.event === 'update' && e.data.topic === 'records' && e.data.module === 'lc')
    assert.ok(encUpdate, 'Expected encoder to receive records/lc update event')

    // Admin receives the audit event (canViewAdminAudit) but NEVER the records event
    const adminAudit = await adminStream.waitFor((e) => e.event === 'update' && e.data.topic === 'audit')
    assert.ok(adminAudit, 'Expected admin to receive audit update event')
    const adminRecords = adminStream.events.find((e) => e.event === 'update' && e.data.topic === 'records')
    assert.equal(adminRecords, undefined, 'Admin must not receive records topic events')

    // 5. Verification setting change emits settings + audit events to connected clients
    const prevSettingsCount = encStream.events.filter((e) => e.event === 'update' && e.data.topic === 'settings').length
    const verifyPatch = await request('/api/verification', {
      method: 'PATCH',
      cookie: adminCookie,
      body: { public: false },
    })
    assert.equal(verifyPatch.status, 200)
    const settingsEv = await encStream.waitFor(
      () => encStream.events.filter((e) => e.event === 'update' && e.data.topic === 'settings').length > prevSettingsCount,
    )
    assert.ok(settingsEv, 'Expected encoder to receive settings event on /api/verification change')

    // 6. Revoking a user's sessions sends a session event and disconnects their SSE stream
    const revokeRes = await request(`/api/audit/sessions/${encUser.id}/revoke`, {
      method: 'POST',
      cookie: adminCookie,
      body: {},
    })
    assert.equal(revokeRes.status, 200)
    const sessionEv = await encStream.waitFor((e) => e.event === 'session' && e.data.reason === 'revoked')
    assert.ok(sessionEv, 'Expected revoked user SSE stream to receive session/revoked event before closing')
  } finally {
    await adminStream.close()
    await encStream.close()
  }
})
