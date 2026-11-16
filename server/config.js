import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
dotenv.config({ path: path.join(root, '.env') })

const resolveDir = (value, fallback) => {
  const target = value ? path.resolve(root, value) : fallback
  fs.mkdirSync(target, { recursive: true })
  return target
}

const dataDir = resolveDir(process.env.DATA_DIR, path.join(root, 'data'))
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

export const config = {
  version: packageJson.version || '0.0.0',
  root,
  dataDir,
  dbPath: process.env.DB_PATH ? path.resolve(root, process.env.DB_PATH) : path.join(dataDir, 'zoning.db'),
  backupDir: resolveDir(process.env.BACKUP_DIR, path.join(dataDir, 'backups')),
  backupRetention: Math.max(1, Number(process.env.BACKUP_RETENTION) || 30),
  baseUrl: (process.env.BASE_URL || '').trim().replace(/\/+$/, ''),
  port: Number(process.env.PORT) || 8080,
  host: process.env.HOST || '0.0.0.0',
  sessionIdleMinutes: Math.max(5, Number(process.env.SESSION_IDLE_MINUTES) || 30),
  trustProxy: process.env.TRUST_PROXY === '1',
  distDir: path.join(root, 'dist'),
  importDir: path.join(dataDir, 'imports'),
  assetDir: resolveDir(process.env.ASSET_DIR, path.join(dataDir, 'assets')),
  attachmentDir: resolveDir(process.env.ATTACHMENT_DIR, path.join(dataDir, 'attachments')),
  // Opaque `/v/<token>` verification is public (rate limited, noindex); the
  // legacy id-based `/verify/:module/:id` page stays LAN-only. Set
  // VERIFY_PUBLIC=0 to keep both on the office network.
  verifyPublic: process.env.VERIFY_PUBLIC !== '0',
}

fs.mkdirSync(config.importDir, { recursive: true })

export function baseUrlFor(req) {
  if (config.baseUrl) return config.baseUrl
  return `${req.protocol}://${req.get('host')}`
}

/** Loopback or RFC1918 address — the office LAN. */
export function isPrivateAddress(address = '') {
  const ip = String(address).replace(/^::ffff:/, '')
  if (!ip) return false
  if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true
  if (ip === '::ffff:127.0.0.1') return true
  const v4 = ip.split('.')
  if (v4.length === 4) {
    const [a, b] = v4.map(Number)
    if (a === 10) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 169 && b === 254) return true
    return false
  }
  if (/^f[cd][0-9a-f]{2}:/i.test(ip)) return true // IPv6 unique local
  return false
}
