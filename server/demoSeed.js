/**
 * Optional demo/testing seeder for ephemeral cloud hosts (e.g. Render Free).
 *
 * Disabled by default. Only runs when DEMO_SEED=1 is explicitly set AND the
 * users table is completely empty, so it never touches an existing database
 * or LGU production deployment.
 */
import bcrypt from 'bcryptjs'
import { db } from './db.js'
import { rememberPassword } from './passwordHistory.js'
import { nowIso } from './util.js'

const DEFAULT_PASSWORD = process.env.DEMO_SEED_PASSWORD || 'LaoagZoning!2026'

const DEMO_ACCOUNTS = [
  { role: 'za', username: 'za_demo', name: 'Demo Zoning Administrator' },
  { role: 'encoder', username: 'encoder_demo', name: 'Demo Encoder' },
  { role: 'monitoring', username: 'monitoring_demo', name: 'Demo Monitoring' },
  { role: 'admin', username: 'admin_demo', name: 'Demo Administrator' },
]

export function runDemoSeed(logger = console) {
  if (process.env.DEMO_SEED !== '1') return false
  const existing = Number(db.prepare('SELECT COUNT(*) AS n FROM users').get()?.n || 0)
  if (existing > 0) return false

  const now = nowIso()
  const passwordHash = bcrypt.hashSync(DEFAULT_PASSWORD, 10)
  const insert = db.prepare(
    `INSERT INTO users (name, username, username_norm, password_hash, role, status, must_change_password, created_at, updated_at, approved_at, approved_by)
     VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?, ?, ?)`,
  )

  let approverId = null
  for (const account of DEMO_ACCOUNTS) {
    const info = insert.run(
      account.name,
      account.username,
      account.username.toLowerCase(),
      passwordHash,
      account.role,
      now,
      now,
      now,
      approverId,
    )
    const id = Number(info.lastInsertRowid)
    if (!approverId) approverId = id
    rememberPassword(id, passwordHash)
  }

  // Activate seeded draft signatories so certificate PDF printing works right away in demo mode.
  try {
    db.prepare(`UPDATE signatory_terms SET status = 'active', updated_at = ? WHERE status = 'draft'`).run(now)
  } catch {
    /* signatory_terms may not exist in minimal test schemas */
  }

  logger.log(
    `[demo-seed] Seeded ${DEMO_ACCOUNTS.length} demo accounts (${DEMO_ACCOUNTS.map((a) => a.username).join(', ')}).`,
  )
  return true
}
