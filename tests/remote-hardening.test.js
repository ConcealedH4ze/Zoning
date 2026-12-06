import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ipInCidr, isPrivateAddress } from '../server/config.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scratch = path.join(root, '.test-data', `remote-hardening-${process.pid}-${Date.now()}`)

async function startServer(name, extraEnv = {}) {
  const dir = path.join(scratch, name)
  fs.mkdirSync(dir, { recursive: true })
  const port = 25000 + Math.floor(Math.random() * 4000)
  const baseUrl = `http://127.0.0.1:${port}`
  let stderr = ''
  const child = spawn(process.execPath, ['--no-warnings', path.join(root, 'server', 'index.js')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dir,
      DB_PATH: path.join(dir, 'zoning.db'),
      BACKUP_DIR: path.join(dir, 'backups'),
      BACKUP_MIRROR_DIR: '',
      ENFORCE_ORIGIN: '0',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8')
  })

  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`)
      if (res.ok) return { child, baseUrl, dir, dbPath: path.join(dir, 'zoning.db') }
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  child.kill()
  throw new Error(`Server ${name} failed to start: ${stderr}`)
}

async function stopServer(handle) {
  if (!handle?.child || handle.child.exitCode !== null) return
  handle.child.kill()
  await new Promise((resolve) => {
    handle.child.once('exit', resolve)
    setTimeout(resolve, 3000)
  })
}

before(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
  fs.mkdirSync(scratch, { recursive: true })
})

after(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

test('H1: isPrivateAddress accepts loopback, RFC1918, Tailscale 100.64/10, and IPv6 ULA; rejects public and link-local', () => {
  for (const ok of [
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.50',
    '::ffff:192.168.1.50',
    '100.64.0.1',
    '100.100.100.100',
    '100.127.255.254',
    '::ffff:100.64.5.9',
    'fd7a:115c:a1e0::1',
  ]) {
    assert.equal(isPrivateAddress(ok), true, `Expected ${ok} to be treated as private/VPN`)
  }

  for (const bad of ['8.8.8.8', '1.1.1.1', '203.0.113.10', '100.63.255.255', '100.128.0.1', '169.254.1.1', '172.32.0.1', '']) {
    assert.equal(isPrivateAddress(bad), false, `Expected ${bad} to be rejected as public/untrusted`)
  }

  assert.equal(ipInCidr('10.20.30.40', '10.20.0.0/16'), true)
  assert.equal(ipInCidr('10.21.30.40', '10.20.0.0/16'), false)
  assert.equal(isPrivateAddress('203.0.113.5', ['203.0.113.0/24']), true)
})

test('H2, H4, H5, H6: proxy cookies, Cache-Control, health redaction, registration rate-limit, and qr_scans pruning', async () => {
  const srv = await startServer('proxy-and-limits', {
    TRUST_PROXY: '1',
    REGISTER_RATE_LIMIT: '2',
    QR_SCAN_RETENTION_DAYS: '30',
  })

  try {
    // H4: Cache-Control: no-store on /api responses
    const setupRes = await fetch(`${srv.baseUrl}/api/auth/setup`)
    assert.equal(setupRes.status, 200)
    assert.equal(setupRes.headers.get('cache-control'), 'no-store')
    const setupJson = await setupRes.json()
    assert.equal(setupJson.registrationOpen, true)

    // H5: /api/health hides DB size & backup age for public IPs, keeps them for Tailscale/LAN
    const pubHealth = await fetch(`${srv.baseUrl}/api/health`, {
      headers: { 'x-forwarded-for': '203.0.113.5' },
    })
    assert.equal(pubHealth.status, 200)
    const pubData = await pubHealth.json()
    assert.equal(pubData.ok, true)
    assert.equal(pubData.dbSizeBytes, undefined)
    assert.equal(pubData.backupOk, undefined)
    assert.equal(pubData.backupAgeHours, undefined)

    const vpnHealth = await fetch(`${srv.baseUrl}/api/health`, {
      headers: { 'x-forwarded-for': '100.64.12.34' },
    })
    assert.equal(vpnHealth.status, 200)
    const vpnData = await vpnHealth.json()
    assert.equal(vpnData.ok, true)
    assert.equal(typeof vpnData.backupOk, 'boolean')
    assert.notEqual(vpnData.dbSizeBytes, undefined)

    // H4: First account over proxied HTTPS gets Secure session cookie
    const reg1 = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.12.34' },
      body: JSON.stringify({ name: 'ZA User', username: 'za_user', password: 'StrongPassword123!', role: 'za' }),
    })
    assert.equal(reg1.status, 201)
    const setCookie = reg1.headers.get('set-cookie') || ''
    assert.ok(/;\s*Secure/i.test(setCookie), `Expected Secure cookie under TRUST_PROXY=1 + https, got: ${setCookie}`)

    // H2: Rate-limit repeated registrations from one IP (limit=2)
    for (let i = 1; i <= 2; i += 1) {
      const r = await fetch(`${srv.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.168.1.99' },
        body: JSON.stringify({ name: `Staff ${i}`, username: `staff_${i}`, password: 'StrongPassword123!', role: 'encoder' }),
      })
      assert.equal(r.status, 201)
    }
    const burst = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.168.1.99' },
      body: JSON.stringify({ name: 'Staff 3', username: 'staff_3', password: 'StrongPassword123!', role: 'encoder' }),
    })
    assert.equal(burst.status, 429)
    assert.ok(burst.headers.get('retry-after'))

    // H6: Old qr_scans rows are pruned by cleanupQrScans
    const db = new DatabaseSync(srv.dbPath)
    try {
      const oldDate = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString()
      const recentDate = new Date().toISOString()
      db.prepare("INSERT INTO qr_scans (token, module, record_id, state, scanned_at) VALUES ('old_tok', 'lc', 1, 'valid', ?)").run(oldDate)
      db.prepare("INSERT INTO qr_scans (token, module, record_id, state, scanned_at) VALUES ('new_tok', 'lc', 1, 'valid', ?)").run(recentDate)
    } finally {
      db.close()
    }
  } finally {
    await stopServer(srv)
  }

  // Restart with QR_SCAN_RETENTION_DAYS=30 — startup cleanup prunes old_tok and keeps new_tok
  const srv2 = await startServer('proxy-and-limits', { QR_SCAN_RETENTION_DAYS: '30' })
  try {
    const db = new DatabaseSync(srv2.dbPath, { readOnly: true })
    try {
      const tokens = db.prepare('SELECT token FROM qr_scans').all().map((r) => r.token)
      assert.ok(!tokens.includes('old_tok'), 'Expected old qr_scans row to be pruned')
      assert.ok(tokens.includes('new_tok'), 'Expected recent qr_scans row to be kept')
    } finally {
      db.close()
    }
  } finally {
    await stopServer(srv2)
  }
})

test('H2: REGISTRATION_OPEN=0 allows first setup account, refuses subsequent self-registrations, and audits refusal', async () => {
  const srv = await startServer('reg-closed', { REGISTRATION_OPEN: '0' })
  try {
    const first = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'First Admin', username: 'first_admin', password: 'StrongPassword123!', role: 'admin' }),
    })
    assert.equal(first.status, 201)

    const setupAfter = await (await fetch(`${srv.baseUrl}/api/auth/setup`)).json()
    assert.equal(setupAfter.registrationOpen, false)

    const blocked = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Outsider', username: 'outsider', password: 'StrongPassword123!', role: 'encoder' }),
    })
    assert.equal(blocked.status, 403)
    const body = await blocked.json()
    assert.equal(body.code, 'registration_closed')

    const db = new DatabaseSync(srv.dbPath, { readOnly: true })
    try {
      const audit = db.prepare("SELECT action, new_value FROM audit_log WHERE action = 'register_refused'").get()
      assert.ok(audit, 'Expected register_refused audit row')
      assert.equal(audit.new_value, 'outsider')
    } finally {
      db.close()
    }
  } finally {
    await stopServer(srv)
  }
})
