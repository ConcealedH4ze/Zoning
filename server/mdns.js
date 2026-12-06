/**
 * Zero-dependency RFC 6762 mDNS responder for advertising a friendly `.local`
 * office hostname (e.g. `ocpdczoning.local`) on the LAN without router or DNS
 * access. Coexists with Windows Dnscache / Bonjour via `reuseAddr: true`.
 */
import dgram from 'node:dgram'
import os from 'node:os'

export const MDNS_ADDR = '224.0.0.251'
export const MDNS_PORT = 5353
const DEFAULT_TTL = 120

export function normalizeMdnsHost(raw) {
  const value = String(raw || '').trim().toLowerCase().replace(/\.+$/, '')
  if (!value || value === '0' || value === 'off' || value === 'none' || value === 'false') return ''
  const withSuffix = value.endsWith('.local') ? value : `${value}.local`
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.local$/.test(withSuffix)) {
    return ''
  }
  return withSuffix
}

/** Encode a domain name into DNS wire-format labels terminated by 0x00. */
export function encodeDnsName(name) {
  const labels = String(name || '')
    .replace(/\.+$/, '')
    .split('.')
    .filter(Boolean)
  const parts = []
  for (const label of labels) {
    const buf = Buffer.from(label, 'ascii')
    if (buf.length === 0 || buf.length > 63) throw new Error(`Invalid DNS label: ${label}`)
    parts.push(Buffer.from([buf.length]), buf)
  }
  parts.push(Buffer.from([0]))
  return Buffer.concat(parts)
}

/** Decode a DNS name at `offset` (handles RFC 1035 compression pointers). */
export function decodeDnsName(buf, offset) {
  const labels = []
  let pos = offset
  let jumped = false
  let endOffset = offset
  let steps = 0

  while (pos < buf.length && steps < 64) {
    steps += 1
    const len = buf[pos]
    if (len === 0) {
      if (!jumped) endOffset = pos + 1
      return { name: labels.join('.'), nextOffset: endOffset }
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) return null
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1]
      if (!jumped) endOffset = pos + 2
      pos = ptr
      jumped = true
      continue
    }
    if (len > 63 || pos + 1 + len > buf.length) return null
    labels.push(buf.subarray(pos + 1, pos + 1 + len).toString('ascii'))
    pos += 1 + len
  }
  return null
}

/** Parse questions from an incoming DNS/mDNS query packet. */
export function parseMdnsQuery(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null
  const id = buf.readUInt16BE(0)
  const flags = buf.readUInt16BE(2)
  // Ignore responses (QR bit = 1)
  if ((flags & 0x8000) !== 0) return null
  const qdcount = buf.readUInt16BE(4)
  if (qdcount === 0) return null

  const questions = []
  let offset = 12
  for (let i = 0; i < qdcount; i += 1) {
    const decoded = decodeDnsName(buf, offset)
    if (!decoded || decoded.nextOffset + 4 > buf.length) break
    const qtype = buf.readUInt16BE(decoded.nextOffset)
    const rawClass = buf.readUInt16BE(decoded.nextOffset + 2)
    questions.push({
      name: decoded.name,
      qtype,
      qclass: rawClass & 0x7fff,
      unicastRequested: (rawClass & 0x8000) !== 0,
    })
    offset = decoded.nextOffset + 4
  }
  return { id, questions }
}

/** Build an mDNS A-record response packet for `hostname` -> `ipv4Addresses`. */
export function buildMdnsResponse(hostname, ipv4Addresses, { id = 0, ttl = DEFAULT_TTL, cacheFlush = true } = {}) {
  const validIps = (ipv4Addresses || [])
    .map((ip) => String(ip || '').trim().split('.').map(Number))
    .filter((parts) => parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255))
  if (validIps.length === 0) return null

  const nameBuf = encodeDnsName(hostname)
  const header = Buffer.alloc(12)
  header.writeUInt16BE(id & 0xffff, 0)
  header.writeUInt16BE(0x8400, 2) // QR=1, AA=1
  header.writeUInt16BE(0, 4) // QDCOUNT
  header.writeUInt16BE(validIps.length, 6) // ANCOUNT
  header.writeUInt16BE(0, 8) // NSCOUNT
  header.writeUInt16BE(0, 10) // ARCOUNT

  const rrClass = cacheFlush ? 0x8001 : 0x0001
  const answers = validIps.map((octets) => {
    const meta = Buffer.alloc(10)
    meta.writeUInt16BE(1, 0) // TYPE = A
    meta.writeUInt16BE(rrClass, 2) // CLASS = IN (+ cache-flush)
    meta.writeUInt32BE(ttl >>> 0, 4)
    meta.writeUInt16BE(4, 8) // RDLENGTH = 4
    return Buffer.concat([nameBuf, meta, Buffer.from(octets)])
  })
  return Buffer.concat([header, ...answers])
}

function activeLanIpv4s() {
  const ips = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      if (entry.address.startsWith('169.254.')) continue
      ips.push(entry.address)
    }
  }
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3)
  ips.sort((a, b) => rank(a) - rank(b))
  return ips
}

/**
 * Start advertising `hostname` (e.g. `ocpdczoning.local`) on the local network.
 * Returns a controller `{ hostname, stop }` or `null` if disabled/invalid.
 */
export function startMdnsResponder(rawHostname, { getAddresses = activeLanIpv4s, log = console } = {}) {
  const hostname = normalizeMdnsHost(rawHostname)
  if (!hostname) return null

  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
  let closed = false
  let reannounceTimer = null

  const sendMulticast = (packet) => {
    if (!packet || closed) return
    const ips = getAddresses()
    if (ips.length === 0) return
    // Send on the default route; also attempt per-interface multicast on multi-NIC PCs.
    try {
      socket.send(packet, 0, packet.length, MDNS_PORT, MDNS_ADDR, () => {})
    } catch {
      /* ignore transient network errors */
    }
  }

  const announce = (ttl = DEFAULT_TTL) => {
    const ips = getAddresses()
    const packet = buildMdnsResponse(hostname, ips, { id: 0, ttl, cacheFlush: true })
    sendMulticast(packet)
  }

  socket.on('error', (err) => {
    if (!closed) {
      log.warn?.(`[mdns] Could not advertise ${hostname}: ${err.message}`)
    }
  })

  socket.on('message', (msg, rinfo) => {
    if (closed) return
    const query = parseMdnsQuery(msg)
    if (!query) return
    const matched = query.questions.find(
      (q) =>
        q.name.toLowerCase() === hostname &&
        (q.qclass === 1 || q.qclass === 255) &&
        (q.qtype === 1 || q.qtype === 255),
    )
    if (!matched) return

    const ips = getAddresses()
    if (ips.length === 0) return

    // Legacy unicast query (source port != 5353) or explicit QU bit: reply directly.
    if (rinfo.port !== MDNS_PORT || matched.unicastRequested) {
      const legacy = rinfo.port !== MDNS_PORT
      const packet = buildMdnsResponse(hostname, ips, {
        id: legacy ? query.id : 0,
        ttl: legacy ? 10 : DEFAULT_TTL,
        cacheFlush: !legacy,
      })
      if (packet) {
        try {
          socket.send(packet, 0, packet.length, rinfo.port, rinfo.address, () => {})
        } catch {
          /* ignore */
        }
      }
    }
    // Always also reply via multicast for standard mDNS queries so peers update caches.
    if (rinfo.port === MDNS_PORT && !matched.unicastRequested) {
      const packet = buildMdnsResponse(hostname, ips, { id: 0, ttl: DEFAULT_TTL, cacheFlush: true })
      sendMulticast(packet)
    }
  })

  socket.on('listening', () => {
    try {
      socket.setMulticastTTL(255)
      socket.setMulticastLoopback(true)
    } catch {
      /* ignore */
    }
    const ips = getAddresses()
    let joinedAny = false
    for (const ip of ips) {
      try {
        socket.addMembership(MDNS_ADDR, ip)
        joinedAny = true
      } catch {
        /* ignore adapter that rejects membership */
      }
    }
    if (!joinedAny) {
      try {
        socket.addMembership(MDNS_ADDR)
      } catch {
        /* ignore */
      }
    }
    announce(DEFAULT_TTL)
    reannounceTimer = setTimeout(() => announce(DEFAULT_TTL), 1000)
    reannounceTimer.unref?.()
  })

  try {
    socket.bind(MDNS_PORT)
  } catch (err) {
    log.warn?.(`[mdns] Could not bind UDP ${MDNS_PORT} for ${hostname}: ${err.message}`)
    try {
      socket.close()
    } catch {
      /* ignore */
    }
    return null
  }

  return {
    hostname,
    stop() {
      if (closed) return
      clearTimeout(reannounceTimer)
      // Send a goodbye packet (TTL=0) so LAN devices immediately flush stale IPs.
      try {
        announce(0)
      } catch {
        /* ignore */
      }
      closed = true
      try {
        socket.close()
      } catch {
        /* ignore */
      }
    },
  }
}
