import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { verifySnapshot } from '../server/snapshot.js'

const dir = path.join(process.cwd(), '.test-data', `snapshot-${process.pid}-${Date.now()}`)

test.before(() => {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
})

test.after(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

test('a real snapshot passes the integrity check', () => {
  const source = path.join(dir, 'good.db')
  const db = new DatabaseSync(source)
  db.exec('CREATE TABLE things (id INTEGER PRIMARY KEY, name TEXT)')
  db.prepare('INSERT INTO things (name) VALUES (?)').run('kept')
  db.exec(`VACUUM INTO '${path.join(dir, 'snapshot.db').replace(/'/g, "''")}'`)
  db.close()

  const result = verifySnapshot(path.join(dir, 'snapshot.db'))
  assert.equal(result.ok, true, result.error)
  assert.ok(result.tables >= 1)
})

test('a corrupt file is rejected instead of counted as a backup', () => {
  const corrupt = path.join(dir, 'corrupt.db')
  fs.writeFileSync(corrupt, 'this is not a SQLite database')
  const result = verifySnapshot(corrupt)
  assert.equal(result.ok, false)
  assert.ok(result.error)
})

test('a missing file is rejected', () => {
  const result = verifySnapshot(path.join(dir, 'missing.db'))
  assert.equal(result.ok, false)
})
