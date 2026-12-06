import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { normalizeMdnsHost } from './mdns.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
dotenv.config({ path: path.join(root, '.env') })

const resolveDir = (value, fallback) => {
  const target = value ? path.resolve(root, value) : fallback
  fs.mkdirSync(target, { recursive: true })
  return target
}

const dataDir = resolveDir(process.env.DATA_DIR, path.join(root, 'data'))
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

export function normalizeBaseUrl(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '')
  if (!value) return ''
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (!parsed.hostname) return ''
    return value
  } catch {
    return ''
  }
}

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
  baseUrl: normalizeBaseUrl(process.env.BASE_URL),
  mdnsHost: normalizeMdnsHost(process.env.MDNS_HOST ?? 'ocpdczoning.local'),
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
  // Comma-separated IPv4/IPv6 CIDRs treated as the trusted office/VPN network.
  // Includes Tailscale's 100.64.0.0/10 by default; excludes 169.254.0.0/16.
  lanOnlyCidrs: (process.env.LAN_ONLY_CIDRS || '127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,::1/128,fc00::/7')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean),
  // Set REGISTRATION_OPEN=0 when exposed remotely so only Admin/ZA create accounts.
  registrationOpen: process.env.REGISTRATION_OPEN !== '0',
  // Fixed-window registration cap per IP per hour (default 10).
  registerRateLimit: Math.max(1, Number(process.env.REGISTER_RATE_LIMIT) || 10),
  // Days to retain qr_scans rows before hourly pruning removes older entries.
  qrScanRetentionDays: Math.max(1, Number(process.env.QR_SCAN_RETENTION_DAYS) || 365),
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

export function formatOrigin(protocol, host, port) {
  const defaultPort = (protocol === 'http' && Number(port) === 80) || (protocol === 'https' && Number(port) === 443)
  return defaultPort ? `${protocol}://${host}` : `${protocol}://${host}:${port}`
}

export function isLoopbackHost(host = '') {
  const value = String(host).trim().toLowerCase()
  if (!value) return false
  const name = value.startsWith('[') ? value.slice(1, value.indexOf(']')) : value.replace(/:\d+$/, '')
  return name === 'localhost' || name === '::1' || name === '0.0.0.0' || name.startsWith('127.')
}

/**
 * The address a phone must use to reach this server, and therefore what a QR
 * code contains. `BASE_URL` wins; otherwise the configured `.local` mDNS name
 * (when serving on the LAN), a request that already arrived on a real address,
 * or this computer's LAN address — `localhost` inside a scanned code only ever
 * points the phone at itself.
 */
export function qrBaseUrl(req = null) {
  if (config.baseUrl) return config.baseUrl
  const protocol = req?.protocol === 'https' ? 'https' : 'http'
  const hostIsLocalOnly = config.host === '127.0.0.1' || config.host === 'localhost' || config.host === '::1'
  if (config.mdnsHost && !hostIsLocalOnly) {
    return formatOrigin(protocol, config.mdnsHost, config.port)
  }
  if (req) {
    const host = req.get?.('host') || ''
    if (host && !isLoopbackHost(host)) return `${protocol}://${host}`
  }
  const ip = lanAddress()
  if (ip) return formatOrigin(protocol, ip, config.port)
  return req && req.get?.('host') ? `${protocol}://${req.get('host')}` : formatOrigin(protocol, 'localhost', config.port)
}

export function baseUrlFor(req) {
  return qrBaseUrl(req)
}

function parseIpv4(ip) {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet < 0 || octet > 255) return null
    value = ((value << 8) | octet) >>> 0
  }
  return value
}

function parseIpv6(ip) {
  const clean = ip.toLowerCase().split('%')[0]
  if (!clean.includes(':')) return null
  const halves = clean.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const missing = 8 - (left.length + right.length)
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null
  const groups = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left
  if (groups.length !== 8) return null
  let value = 0n
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null
    value = (value << 16n) | BigInt(parseInt(group, 16))
  }
  return value
}

export function ipInCidr(address, cidr) {
  const ip = String(address || '').trim().replace(/^::ffff:/i, '')
  const [rawNet, rawPrefix] = String(cidr || '').trim().split('/')
  if (!ip || !rawNet) return false
  const net = rawNet.replace(/^::ffff:/i, '')

  const ip4 = parseIpv4(ip)
  const net4 = parseIpv4(net)
  if (ip4 !== null && net4 !== null) {
    const bits = rawPrefix === undefined ? 32 : Number(rawPrefix)
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false
    if (bits === 0) return true
    const mask = (0xffffffff << (32 - bits)) >>> 0
    return (ip4 & mask) === (net4 & mask)
  }

  const ip6 = parseIpv6(ip)
  const net6 = parseIpv6(net)
  if (ip6 !== null && net6 !== null) {
    const bits = rawPrefix === undefined ? 128 : Number(rawPrefix)
    if (!Number.isInteger(bits) || bits < 0 || bits > 128) return false
    if (bits === 0) return true
    const shift = BigInt(128 - bits)
    return (ip6 >> shift) === (net6 >> shift)
  }

  return false
}

/** Loopback, RFC1918, Tailscale CGNAT (100.64/10), or configured LAN_ONLY_CIDRS. */
export function isPrivateAddress(address = '', cidrs = config.lanOnlyCidrs) {
  const ip = String(address || '').trim().replace(/^::ffff:/i, '')
  if (!ip) return false
  for (const cidr of cidrs) {
    if (ipInCidr(ip, cidr)) return true
  }
  return false
}
