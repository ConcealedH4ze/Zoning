/**
 * Real-time office-LAN updates via Server-Sent Events (SSE).
 *
 * Events carry ONLY lightweight invalidation metadata (topic, module, recordId,
 * action, timestamp) — never record values, PII, or ZA-only fields. Each
 * browser re-fetches through its own authenticated, role-enforced API endpoint.
 */

const clients = new Set()

const keepalive = setInterval(() => {
  for (const client of clients) {
    try {
      client.res.write(': ping\n\n')
    } catch {
      clients.delete(client)
    }
  }
}, 25_000)
keepalive.unref()

function canReceive(user, topic) {
  const p = user?.permissions || {}
  switch (topic) {
    case 'records':
    case 'review':
      return Boolean(p.canViewRecords)
    case 'za':
      return user?.role === 'za'
    case 'users':
      return Boolean(p.canManageUsers)
    case 'audit':
      return Boolean(p.canViewAdminAudit)
    case 'backups':
      return Boolean(p.canManageBackups)
    case 'settings':
      return Boolean(user)
    default:
      return Boolean(user)
  }
}

export function emitLiveEvent(event) {
  if (!clients.size) return
  const payload = {
    topic: event.topic,
    module: event.module || null,
    recordId: event.recordId ?? null,
    action: event.action || 'change',
    by: event.by ?? null,
    at: new Date().toISOString(),
  }
  const frame = `event: update\ndata: ${JSON.stringify(payload)}\n\n`
  for (const client of clients) {
    if (!canReceive(client.user, payload.topic)) continue
    try {
      client.res.write(frame)
    } catch {
      clients.delete(client)
    }
  }
}

export function liveEventsHandler(req, res) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders?.()
  res.write(`event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`)

  const client = { res, user: req.user }
  clients.add(client)
  req.on('close', () => {
    clients.delete(client)
  })
}

export function disconnectUserLiveClients(userId, { reason = 'session' } = {}) {
  const id = Number(userId)
  if (!Number.isFinite(id)) return
  for (const client of [...clients]) {
    if (Number(client.user?.id) !== id) continue
    try {
      client.res.write(`event: session\ndata: ${JSON.stringify({ reason, at: new Date().toISOString() })}\n\n`)
      client.res.end()
    } catch {
      /* already closed */
    }
    clients.delete(client)
  }
}

export function closeAllLiveClients() {
  for (const client of clients) {
    try {
      client.res.end()
    } catch {
      /* already closed */
    }
  }
  clients.clear()
}

export function connectedLiveClients() {
  return clients.size
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Observe successful mutating API calls and broadcast lightweight invalidation
 * events so other office PCs refresh automatically. Never blocks or rejects.
 */
export function liveEventsMiddleware(req, res, next) {
  if (!MUTATING_METHODS.has(req.method)) return next()

  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return
    const pathname = (req.originalUrl || req.url || '').split('?')[0]

    // Ignore presence pings and read-only previews/downloads/scans.
    if (
      /\/heartbeat$/.test(pathname) ||
      /\/preview($|\/)/.test(pathname) ||
      /\/(download|export|pdf)$/.test(pathname) ||
      pathname === '/api/qr/scan'
    ) {
      return
    }

    const by = req.user?.id ?? null
    const action = req.method.toLowerCase()

    // Session & account lifecycle changes keep the Audit Log & active sessions live.
    if (
      pathname === '/api/auth/login' ||
      pathname === '/api/auth/logout' ||
      pathname === '/api/auth/logout-all' ||
      pathname === '/api/auth/change-password'
    ) {
      emitLiveEvent({ topic: 'audit', action, by })
      return
    }

    if (pathname.startsWith('/api/audit/sessions/')) {
      emitLiveEvent({ topic: 'audit', action, by })
      emitLiveEvent({ topic: 'users', action, by })
      return
    }

    // Record modules: /api/{lc|op|zc|monitoring}[/:id[/...]]
    const recMatch = pathname.match(/^\/api\/(lc|op|zc|monitoring)(?:\/(\d+))?(?:\/|$)/)
    if (recMatch) {
      const module = recMatch[1]
      const recordId = recMatch[2] ? Number(recMatch[2]) : null
      emitLiveEvent({ topic: 'records', module, recordId, action, by })
      emitLiveEvent({ topic: 'za', module, recordId, action, by })
      emitLiveEvent({ topic: 'audit', module, recordId, action, by })
      return
    }

    if (pathname.startsWith('/api/za')) {
      emitLiveEvent({ topic: 'za', action, by })
      emitLiveEvent({ topic: 'records', action, by })
      emitLiveEvent({ topic: 'audit', action, by })
      return
    }

    if (pathname.startsWith('/api/review')) {
      emitLiveEvent({ topic: 'review', action, by })
      emitLiveEvent({ topic: 'za', action, by })
      emitLiveEvent({ topic: 'records', action, by })
      emitLiveEvent({ topic: 'audit', action, by })
      return
    }

    if (pathname.startsWith('/api/checks')) {
      emitLiveEvent({ topic: 'za', action, by })
      emitLiveEvent({ topic: 'records', action, by })
      emitLiveEvent({ topic: 'audit', action, by })
      return
    }

    const qrMatch = pathname.match(/^\/api\/qr\/(lc|op|zc|monitoring)\/(\d+)(?:\/|$)/)
    if (qrMatch) {
      const module = qrMatch[1]
      const recordId = Number(qrMatch[2])
      emitLiveEvent({ topic: 'records', module, recordId, action, by })
      emitLiveEvent({ topic: 'audit', module, recordId, action, by })
      return
    }

    if (pathname.startsWith('/api/qr') || pathname.startsWith('/api/printing')) {
      emitLiveEvent({ topic: 'records', action, by })
      emitLiveEvent({ topic: 'settings', action, by })
      emitLiveEvent({ topic: 'audit', action, by })
      return
    }

    if (pathname.startsWith('/api/users') || pathname === '/api/auth/register') {
      emitLiveEvent({ topic: 'users', action, by })
      emitLiveEvent({ topic: 'audit', action, by })
      return
    }

    if (pathname.startsWith('/api/admin/backups')) {
      emitLiveEvent({ topic: 'backups', action, by })
      emitLiveEvent({ topic: 'audit', action, by })
      return
    }

    if (pathname === '/api/service/recalculate' || /^\/api\/barangays\/\d+\/merge$/.test(pathname)) {
      emitLiveEvent({ topic: 'settings', action, by })
      emitLiveEvent({ topic: 'records', action, by })
      emitLiveEvent({ topic: 'za', action, by })
      emitLiveEvent({ topic: 'audit', action, by })
      return
    }

    if (
      pathname.startsWith('/api/settings') ||
      pathname.startsWith('/api/barangays') ||
      pathname.startsWith('/api/classifications') ||
      pathname.startsWith('/api/signatories') ||
      pathname.startsWith('/api/service') ||
      pathname.startsWith('/api/verification') ||
      pathname.startsWith('/api/assets') ||
      pathname.startsWith('/api/admin')
    ) {
      emitLiveEvent({ topic: 'settings', action, by })
      emitLiveEvent({ topic: 'audit', action, by })
    }
  })

  next()
}
