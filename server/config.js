import fs from 'node:fs'
import os from 'node:os'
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
  // Optional second location (another drive or a network share). Backups are
  // copied there only after they pass the integrity check.
  backupMirrorDir: process.env.BACKUP_MIRROR_DIR ? resolveDir(process.env.BACKUP_MIRROR_DIR) : '',
  backupRetention: Math.max(1, Number(process.env.BACKUP_RETENTION) || 30),
  backupMaxAgeHours: Math.max(1, Number(process.env.BACKUP_MAX_AGE_HOURS) || 36),
  backupMinFreeMb: Math.max(0, Number(process.env.BACKUP_MIN_FREE_MB) || 1024),
  baseUrl: (process.env.BASE_URL || '').trim().replace(/\/+$/, ''),
  port: Number(process.env.PORT) || 8080,
  host: process.env.HOST || '0.0.0.0',
  sessionIdleMinutes: Math.max(5, Number(process.env.SESSION_IDLE_MINUTES) || 30),
  trustProxy: process.env.TRUST_PROXY === '1',
  distDir: path.join(root, 'dist'),
  importDir: path.join(dataDir, 'imports'),
  assetDir: resolveDir(process.env.ASSET_DIR, path.join(dataDir, 'assets')),
  // Opaque `/v/<token>` verification is public (rate limited, noindex); the
  // legacy id-based `/verify/:module/:id` page stays LAN-only. Set
  // VERIFY_PUBLIC=0 to keep both on the office network.
  verifyPublic: process.env.VERIFY_PUBLIC !== '0',
}

fs.mkdirSync(config.importDir, { recursive: true })

/** Best private IPv4 address of this computer, preferring the usual LAN ranges. */
export function lanAddress() {
  const found = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      if (entry.address.startsWith('169.254.')) continue // link-local, never routable here
      found.push(entry.address)
    }
  }
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3)
  found.sort((a, b) => rank(a) - rank(b))
  return found[0] || ''
}

function isLoopbackHost(host = '') {
  const value = String(host).trim().toLowerCase()
  if (!value) return false
  const name = value.startsWith('[') ? value.slice(1, value.indexOf(']')) : value.replace(/:\d+$/, '')
  return name === 'localhost' || name === '::1' || name === '0.0.0.0' || name.startsWith('127.')
}

/**
 * The address a phone must use to reach this server, and therefore what a QR
 * code contains. `BASE_URL` wins; otherwise a request that already arrived on
 * a real address is reused, and a request that arrived on localhost is
 * rewritten to this computer's LAN address — `localhost` inside a scanned
 * code only ever points the phone at itself.
 */
export function qrBaseUrl(req = null) {
  if (config.baseUrl) return config.baseUrl
  const protocol = req?.protocol === 'https' ? 'https' : 'http'
  if (req) {
    const host = req.get?.('host') || ''
    if (host && !isLoopbackHost(host)) return `${protocol}://${host}`
  }
  const ip = lanAddress()
  if (ip) return `${protocol}://${ip}:${config.port}`
  return req && req.get?.('host') ? `${protocol}://${req.get('host')}` : `${protocol}://localhost:${config.port}`
}

export function baseUrlFor(req) {
  return qrBaseUrl(req)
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
