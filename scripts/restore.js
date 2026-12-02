#!/usr/bin/env node
/**
 * Restore a verified snapshot over the live database.
 *
 *   npm run restore -- <backup-file> [--yes]
 *
 * Refuses to run while the server holds the database, keeps a pre-restore copy,
 * verifies the file before and after the swap, and removes stale WAL files.
 */
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import readline from 'node:readline/promises'
import { config } from '../server/config.js'

const args = process.argv.slice(2)
const flags = new Set(args.filter((value) => value.startsWith('--')))
const sourceArg = args.find((value) => !value.startsWith('--'))

function verify(file) {
  let snapshot
  try {
    snapshot = new DatabaseSync(file, { readOnly: true })
    const row = snapshot.prepare('PRAGMA integrity_check').get()
    const value = row ? Object.values(row)[0] : null
    if (String(value).toLowerCase() !== 'ok') throw new Error(`integrity check reported “${value}”`)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message }
  } finally {
    try {
      snapshot?.close()
    } catch {
      /* already closed */
    }
  }
}

function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(
    date.getMinutes(),
  )}${pad(date.getSeconds())}`
}

function fail(message) {
  console.error(`\nRestore not done: ${message}\n`)
  process.exit(1)
}

if (!sourceArg) fail('usage: npm run restore -- <backup-file> [--yes]')
const source = path.resolve(sourceArg)
if (!fs.existsSync(source)) fail(`no file at ${source}`)

const sourceCheck = verify(source)
if (!sourceCheck.ok) fail(`${source} failed SQLite's integrity check (${sourceCheck.error}).`)

const dbPath = config.dbPath
const databaseExists = fs.existsSync(dbPath)

if (databaseExists) {
  let inUse = false
  try {
    const probe = new DatabaseSync(dbPath)
    probe.exec('PRAGMA busy_timeout = 500; BEGIN IMMEDIATE; ROLLBACK;')
    probe.close()
  } catch {
    inUse = true
  }
  if (inUse && !flags.has('--force')) {
    fail('the database is open. Stop the server first, then run this again (use --force only if you are certain nothing is writing).')
  }
}

if (!flags.has('--yes')) {
  if (!process.stdin.isTTY) fail('re-run with --yes to confirm replacing the live database.')
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout })
  const answer = await prompt.question(`Replace\n  ${dbPath}\nwith\n  ${source}\nType "restore" to continue: `)
  prompt.close()
  if (answer.trim().toLowerCase() !== 'restore') fail('cancelled')
}

let preRestore = null
if (databaseExists) {
  fs.mkdirSync(config.backupDir, { recursive: true })
  preRestore = path.join(config.backupDir, `zoning-laoag-pre-restore-${stamp()}.db`)
  fs.copyFileSync(dbPath, preRestore)
  const saved = verify(preRestore)
  if (!saved.ok) fail(`the pre-restore copy could not be verified (${saved.error}); the live database was not changed.`)
}

fs.copyFileSync(source, dbPath)
for (const suffix of ['-wal', '-shm']) {
  try {
    fs.unlinkSync(`${dbPath}${suffix}`)
  } catch {
    /* not present */
  }
}

const finalCheck = verify(dbPath)
if (!finalCheck.ok) {
  fail(
    `the restored database failed verification (${finalCheck.error}). ${
      preRestore ? `The pre-restore copy is at ${preRestore}.` : ''
    }`,
  )
}

console.log('\nRestore complete.')
console.log(`  Database: ${dbPath}`)
console.log(`  Source:   ${source}`)
if (preRestore) console.log(`  Previous: ${preRestore}`)
console.log('  Verification: ok')
console.log('  Start the server again with: npm start\n')
