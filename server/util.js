export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

/** Wrap async Express handlers so rejections reach the error middleware. */
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

export const nowIso = () => new Date().toISOString()

export function localDateIso(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Document numbers: trimmed, internal whitespace collapsed, case-insensitive. */
export function normalizeDocNo(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

export function cleanText(value, max = 4000) {
  if (value === null || value === undefined) return null
  const text = String(value).replace(/\r\n/g, '\n').trim()
  if (!text) return null
  if (text.length > max) throw new HttpError(422, `Text is too long (maximum ${max} characters).`)
  return text
}

export function parseId(value) {
  const id = Number(value)
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid record id.')
  return id
}

export function likeTerm(value) {
  return `%${String(value).replace(/[\\%_]/g, (m) => `\\${m}`)}%`
}

export const isBlank = (value) => value === null || value === undefined || String(value).trim() === ''
