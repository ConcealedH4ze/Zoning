#!/usr/bin/env node
/**
 * Small HTTP load probe for a scratch server.
 *
 *   node scripts/loadtest.js http://127.0.0.1:8091 300 15
 *
 * Set LOAD_USERNAME and LOAD_PASSWORD to sign in first and hit /api/lookups
 * (a real database query); otherwise it only measures /api/health.
 * This is a smoke-level check, not a capacity certification.
 */
const base = (process.argv[2] || 'http://127.0.0.1:8080').replace(/\/+$/, '')
const total = Math.max(1, Number(process.argv[3]) || 200)
const concurrency = Math.max(1, Math.min(100, Number(process.argv[4]) || 10))
const username = process.env.LOAD_USERNAME || ''
const password = process.env.LOAD_PASSWORD || ''

let cookie = ''
let target = '/api/health'

async function prepare() {
  if (!username) return
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  if (!response.ok) throw new Error(`Login failed: ${response.status} ${await response.text()}`)
  const cookies = response.headers.getSetCookie?.() || []
  const session = cookies.find((line) => line.startsWith('laoag_session='))
  if (!session) throw new Error('Login did not return a session cookie.')
  cookie = session.split(';')[0]
  target = '/api/lookups'
}

const timings = []
let errors = 0

async function one() {
  const started = performance.now()
  try {
    const response = await fetch(`${base}${target}`, { headers: cookie ? { cookie } : {} })
    if (!response.ok) errors += 1
    await response.arrayBuffer()
  } catch {
    errors += 1
  }
  timings.push(performance.now() - started)
}

async function main() {
  await prepare()
  const started = performance.now()
  let next = 0
  const workers = Array.from({ length: concurrency }, async () => {
    while (next < total) {
      next += 1
      await one()
    }
  })
  await Promise.all(workers)
  const elapsed = performance.now() - started
  timings.sort((a, b) => a - b)
  const pick = (ratio) => timings[Math.min(timings.length - 1, Math.floor(timings.length * ratio))]
  console.log(`Target:      ${target} (${total} requests, ${concurrency} concurrent)`)
  console.log(`Elapsed:     ${(elapsed / 1000).toFixed(2)} s`)
  console.log(`Throughput:  ${(total / (elapsed / 1000)).toFixed(1)} requests/s`)
  console.log(`Latency p50: ${pick(0.5).toFixed(1)} ms`)
  console.log(`Latency p95: ${pick(0.95).toFixed(1)} ms`)
  console.log(`Latency max: ${timings[timings.length - 1].toFixed(1)} ms`)
  console.log(`Errors:      ${errors}`)
  if (errors) process.exitCode = 1
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
