const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const pad = (value) => String(value).padStart(2, '0')

export function formatDate(value) {
  if (!value) return '—'
  const raw = String(value)
  const [year, month, day] = raw.slice(0, 10).split('-').map(Number)
  if (!year || !month || !day) return raw
  return `${pad(day)} ${MONTHS[month - 1] || ''} ${year}`.trim()
}

export function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return `${formatDate(value)} · ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function formatMoney(value) {
  const number = Number(value || 0)
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(number) ? number : 0)
}

export function formatNumber(value, decimals = 2) {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return new Intl.NumberFormat('en-PH', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(number)
}

export function todayISO() {
  const date = new Date()
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function monthLabel(month) {
  if (!month) return ''
  const [year, index] = month.split('-').map(Number)
  return `${MONTHS_LONG[index - 1] || ''} ${year}`.trim()
}

export function initials(name = '') {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || '')
    .join('')
    .toUpperCase()
}

export function pluralize(count, singular, plural) {
  return count === 1 ? singular : plural || `${singular}s`
}

export function cx(...values) {
  return values.filter(Boolean).join(' ')
}

export function display(value) {
  if (value === null || value === undefined || value === '') return '—'
  return String(value)
}

// Audit rows and import notes store column names such as `floor_level`.
// The office reads plain words, so strip the underscores and capitalise.
export function humanFieldLabel(field) {
  const text = String(field || '')
    .trim()
    .replace(/_/g, ' ')
  if (!text) return ''
  return text.charAt(0).toUpperCase() + text.slice(1)
}
