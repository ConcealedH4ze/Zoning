export const MIN_PASSWORD_LENGTH = 12

// Short, common shapes that pass a length check but are guessed first.
const OBVIOUS = new Set([
  'password1234',
  'password12345',
  '123456789012',
  'qwertyuiopas',
  'administrator',
  'letmein12345',
  'iloveyou1234',
  'zoning123456',
])

/**
 * Returns a human-readable problem, or null when the password is acceptable.
 * The username and each name part are rejected so "encoder1 / Encoder12345"
 * cannot be used.
 */
export function passwordProblem(password, { username = '', name = '' } = {}) {
  const value = String(password || '')
  if (value.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`
  if (value.length > 128) return 'Password is too long.'
  const lower = value.toLowerCase()
  const account = String(username || '').trim().toLowerCase()
  if (account.length >= 3 && lower.includes(account)) return 'Do not include your username in the password.'
  for (const part of String(name || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)) {
    if (part.length >= 4 && lower.includes(part)) return 'Do not include your name in the password.'
  }
  if (OBVIOUS.has(lower)) return 'That password is too easy to guess.'
  return null
}
