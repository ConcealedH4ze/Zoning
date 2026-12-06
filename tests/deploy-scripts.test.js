import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { auditHash } from '../server/auditHash.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scratch = path.join(root, '.test-data', `deploy-scripts-${process.pid}-${Date.now()}`)

function runScript(scriptRel, args = [], envOverrides = {}) {
  return spawnSync(process.execPath, ['--no-warnings', path.join(root, scriptRel), ...args], {
    cwd: root,
    env: { ...process.env, ...envOverrides },
    encoding: 'utf8',
  })
}

test.before(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
  fs.mkdirSync(scratch, { recursive: true })
})

test.after(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

test('scripts/backup.js refuses when no database exists or kind is invalid', () => {
  const dir = path.join(scratch, 'missing-db')
  const env = {
    DATA_DIR: dir,
    DB_PATH: path.join(dir, 'zoning.db'),
    BACKUP_DIR: path.join(dir, 'backups'),
    BACKUP_MIRROR_DIR: '',
  }

  const missing = runScript('scripts/backup.js', ['--json'], env)
  assert.equal(missing.status, 1)
  assert.equal(JSON.parse(missing.stdout).error, 'no_database')

  const badKind = runScript('scripts/backup.js', ['--kind', 'daily', '--json'], env)
  assert.equal(badKind.status, 1)
  assert.equal(JSON.parse(badKind.stdout).error, 'invalid_kind')
})

test('scripts/backup.js creates a verified, mirrored, audit-chained backup and server-status.js verifies it', () => {
  const dir = path.join(scratch, 'full-flow')
  const dbPath = path.join(dir, 'zoning.db')
  const backupDir = path.join(dir, 'backups')
  const mirrorDir = path.join(dir, 'mirror')
  const env = {
    DATA_DIR: dir,
    DB_PATH: dbPath,
    BACKUP_DIR: backupDir,
    BACKUP_MIRROR_DIR: mirrorDir,
    BACKUP_RETENTION: '5',
  }

  // Initialise a migrated scratch database via server/db.js in a child process.
  const init = spawnSync(
    process.execPath,
    [
      '--no-warnings',
      '-e',
      "import('./server/db.js').then(({ db }) => { db.prepare(\"INSERT INTO users (name, username, username_norm, password_hash, role, status, created_at, updated_at) VALUES ('Tester', 'tester', 'tester', 'x', 'admin', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')\").run(); })",
    ],
    { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' },
  )
  assert.equal(init.status, 0, init.stderr)

  // Take a verified pre-update backup.
  const res = runScript('scripts/backup.js', ['--kind', 'pre-update', '--json'], env)
  assert.equal(res.status, 0, res.stderr || res.stdout)
  const payload = JSON.parse(res.stdout)
  assert.equal(payload.ok, true)
  assert.equal(payload.backup.verified, true)
  assert.ok(fs.existsSync(payload.backup.path))
  assert.ok(payload.backup.mirroredTo && fs.existsSync(payload.backup.mirroredTo))

  // Verify the audit log row was written with a valid hash chain.
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const rows = db.prepare('SELECT * FROM audit_log ORDER BY id ASC').all()
    assert.ok(rows.length >= 1)
    let prev = ''
    for (const row of rows) {
      const expected = auditHash(
        {
          entityType: row.entity_type,
          entityId: row.entity_id ?? null,
          action: row.action,
          field: row.field ?? null,
          oldValue: row.old_value ?? null,
          newValue: row.new_value ?? null,
          userId: row.user_id ?? null,
          createdAt: row.created_at,
        },
        prev,
      )
      assert.equal(row.prev_hash, prev)
      assert.equal(row.entry_hash, expected)
      prev = row.entry_hash
    }
    assert.equal(rows[rows.length - 1].action, 'backup_create')
    assert.equal(rows[rows.length - 1].new_value, payload.backup.filename)
  } finally {
    db.close()
  }

  // server-status.js --verify --check passes on the healthy backup + mirror.
  const healthy = runScript('scripts/server-status.js', ['--json', '--verify', '--check'], env)
  assert.equal(healthy.status, 0, healthy.stderr || healthy.stdout)
  const statusJson = JSON.parse(healthy.stdout)
  assert.equal(statusJson.problems.length, 0)
  assert.equal(statusJson.backups.folder.newest.verified, true)
  assert.equal(statusJson.backups.mirror.newest.verified, true)

  // Corrupt the newest backup and verify --verify --check catches it and exits 1.
  fs.writeFileSync(payload.backup.path, 'corrupted-bytes')
  const unhealthy = runScript('scripts/server-status.js', ['--json', '--verify', '--check'], env)
  assert.equal(unhealthy.status, 1)
  const badJson = JSON.parse(unhealthy.stdout)
  assert.equal(badJson.backups.folder.newest.verified, false)
  assert.ok(badJson.problems.some((p) => p.includes('integrity check')))
})

test('scripts/serve.js writes child output to logs/server.log and stops cleanly', async () => {
  const dir = path.join(scratch, 'supervisor')
  fs.mkdirSync(dir, { recursive: true })
  const dummyEntry = path.join(dir, 'dummy-server.mjs')
  fs.writeFileSync(
    dummyEntry,
    "console.log('DUMMY_SERVER_READY'); if (process.send) process.on('disconnect', () => process.exit(0)); setInterval(() => {}, 1000);\n",
  )

  const child = spawn(process.execPath, ['--no-warnings', path.join(root, 'scripts/serve.js')], {
    cwd: root,
    env: {
      ...process.env,
      DATA_DIR: dir,
      ZONING_SERVER_ENTRY: dummyEntry,
    },
    stdio: 'ignore',
  })

  const logFile = path.join(dir, 'logs', 'server.log')
  const deadline = Date.now() + 8000
  let logText = ''
  while (Date.now() < deadline) {
    if (fs.existsSync(logFile)) {
      logText = fs.readFileSync(logFile, 'utf8')
      if (logText.includes('DUMMY_SERVER_READY')) break
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.ok(logText.includes('DUMMY_SERVER_READY'), `Expected log to contain DUMMY_SERVER_READY, got: ${logText}`)

  child.kill()
  const exitCode = await new Promise((resolve) => {
    child.once('exit', (code) => resolve(code))
    setTimeout(() => resolve('timeout'), 5000)
  })
  assert.notEqual(exitCode, 'timeout')
})

test('scripts/server-manager.js serves HTML GUI, enforces token auth, and reports status', async () => {
  const dir = path.join(scratch, 'manager')
  fs.mkdirSync(dir, { recursive: true })

  const child = spawn(process.execPath, ['--no-warnings', path.join(root, 'scripts/server-manager.js'), '--no-open', '--port', '0'], {
    cwd: root,
    env: {
      ...process.env,
      DATA_DIR: dir,
      DB_PATH: path.join(dir, 'zoning.db'),
      BACKUP_DIR: path.join(dir, 'backups'),
      BACKUP_MIRROR_DIR: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let out = ''
  child.stdout.on('data', (chunk) => {
    out += chunk.toString('utf8')
  })

  const deadline = Date.now() + 8000
  let match = null
  while (Date.now() < deadline) {
    match = out.match(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([a-f0-9]+)/)
    if (match) break
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.ok(match, `Expected manager URL in stdout, got: ${out}`)
  const [, port, token] = match
  const base = `http://127.0.0.1:${port}`

  try {
    const htmlRes = await fetch(`${base}/`)
    assert.equal(htmlRes.status, 200)
    const html = await htmlRes.text()
    assert.ok(html.includes('Make This PC the Server'))
    assert.ok(html.includes('Remove This PC as Server'))

    const unauth = await fetch(`${base}/api/status`)
    assert.equal(unauth.status, 401)

    const statusRes = await fetch(`${base}/api/status`, { headers: { 'X-Manager-Token': token } })
    assert.equal(statusRes.status, 200)
    const status = await statusRes.json()
    assert.equal(status.appRoot, root)
    assert.ok(Array.isArray(status.lanAddresses))
    assert.ok(status.windows && typeof status.windows.supported === 'boolean')

    const quitRes = await fetch(`${base}/api/quit`, { method: 'POST', headers: { 'X-Manager-Token': token } })
    assert.equal(quitRes.status, 200)
  } finally {
    const exited = await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve(true)
      child.once('exit', () => resolve(true))
      setTimeout(() => {
        child.kill()
        resolve(false)
      }, 3000)
    })
    assert.equal(exited, true)
  }
})

test('server/mdns.js encodes/decodes DNS queries and builds A-record + goodbye responses', async () => {
  const { normalizeMdnsHost, encodeDnsName, decodeDnsName, parseMdnsQuery, buildMdnsResponse } = await import(
    '../server/mdns.js'
  )

  assert.equal(normalizeMdnsHost('ocpdczoning.local'), 'ocpdczoning.local')
  assert.equal(normalizeMdnsHost('OCPDCZoning'), 'ocpdczoning.local')
  assert.equal(normalizeMdnsHost('off'), '')
  assert.equal(normalizeMdnsHost(''), '')
  assert.equal(normalizeMdnsHost('bad host!'), '')

  const encoded = encodeDnsName('ocpdczoning.local')
  const decoded = decodeDnsName(encoded, 0)
  assert.equal(decoded.name, 'ocpdczoning.local')
  assert.equal(decoded.nextOffset, encoded.length)

  // Build a minimal A-record query for ocpdczoning.local with QU bit set.
  const qHeader = Buffer.alloc(12)
  qHeader.writeUInt16BE(0x1234, 0)
  qHeader.writeUInt16BE(0x0000, 2)
  qHeader.writeUInt16BE(1, 4)
  const qTail = Buffer.alloc(4)
  qTail.writeUInt16BE(1, 0) // QTYPE = A
  qTail.writeUInt16BE(0x8001, 2) // QCLASS = IN + QU
  const parsed = parseMdnsQuery(Buffer.concat([qHeader, encoded, qTail]))
  assert.equal(parsed.id, 0x1234)
  assert.equal(parsed.questions.length, 1)
  assert.equal(parsed.questions[0].name, 'ocpdczoning.local')
  assert.equal(parsed.questions[0].qtype, 1)
  assert.equal(parsed.questions[0].qclass, 1)
  assert.equal(parsed.questions[0].unicastRequested, true)

  const resp = buildMdnsResponse('ocpdczoning.local', ['192.168.1.50'], { ttl: 120 })
  assert.ok(Buffer.isBuffer(resp))
  assert.equal(resp.readUInt16BE(2), 0x8400) // QR=1, AA=1
  assert.equal(resp.readUInt16BE(6), 1) // ANCOUNT=1
  // Last 4 bytes are the IPv4 octets
  assert.deepEqual([...resp.subarray(resp.length - 4)], [192, 168, 1, 50])

  const goodbye = buildMdnsResponse('ocpdczoning.local', ['192.168.1.50'], { ttl: 0 })
  assert.equal(goodbye.readUInt32BE(goodbye.length - 10), 0) // TTL=0
})
