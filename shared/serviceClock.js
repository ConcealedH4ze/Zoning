/**
 * ARTA service clock — pure working-day arithmetic.
 *
 * R.A. 11032 counts working days from receipt of complete requirements: 3 for a
 * simple transaction, 7 for a complex one and 20 for a highly technical one.
 * The day of receipt is day 0, so a Friday receipt on a 3-day service is due on
 * Wednesday. Saturdays, Sundays and listed holidays are not working days.
 *
 * Nothing here reads the database or the wall clock: the caller passes "today".
 * All arithmetic is UTC-based, so a date is never shifted by the machine's
 * timezone, and `new Date('YYYY-MM-DD')` is never used (it parses as UTC but
 * formats in local time, which is how off-by-one-day bugs start).
 */

export const SERVICE_TYPES = ['simple', 'complex', 'highly_technical']

export const SERVICE_TYPE_LABELS = {
  simple: 'Simple',
  complex: 'Complex',
  highly_technical: 'Highly technical',
}

/** The Citizen's Charter durations. Settings may override these. */
export const DEFAULT_SERVICE_TARGETS = { simple: 3, complex: 7, highly_technical: 20 }

export const MIN_SERVICE_DAYS = 1
export const MAX_SERVICE_DAYS = 60

const DAY_MS = 86_400_000
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

const pad = (value) => String(value).padStart(2, '0')

/** A real calendar date in YYYY-MM-DD, or null. Rejects 2026-02-30 and 0000. */
export function parseIsoDate(value) {
  const match = ISO_DATE.exec(String(value ?? '').trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const stamp = Date.UTC(year, month - 1, day)
  const date = new Date(stamp)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null
  }
  return { year, month, day }
}

export function todayIsoLocal(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const stampOf = (parts) => Date.UTC(parts.year, parts.month - 1, parts.day)
const isoFromStamp = (stamp) => new Date(stamp).toISOString().slice(0, 10)

/** 0 = Sunday … 6 = Saturday, or null for a bad date. */
export function weekday(iso) {
  const parts = parseIsoDate(iso)
  return parts ? new Date(stampOf(parts)).getUTCDay() : null
}

export function isWeekend(iso) {
  const day = weekday(iso)
  return day === 0 || day === 6
}

/**
 * Accepts either the engine shape `{ date, recurs }` or a database row
 * `{ holiday_date, recurs_annually }`. A recurring holiday matches its
 * month and day in every year, which is how fixed national holidays are kept
 * without re-entering them each January.
 */
function holidayShape(holiday) {
  if (!holiday) return null
  if (typeof holiday === 'string') return { date: holiday, recurs: false }
  const date = String(holiday.date ?? holiday.holiday_date ?? '').trim()
  if (!parseIsoDate(date)) return null
  const recurs = Boolean(holiday.recurs ?? holiday.recurs_annually)
  return { date, recurs }
}

export function isHoliday(iso, holidays = []) {
  const parts = parseIsoDate(iso)
  if (!parts) return false
  const monthDay = `${pad(parts.month)}-${pad(parts.day)}`
  for (const entry of Array.isArray(holidays) ? holidays : []) {
    const holiday = holidayShape(entry)
    if (!holiday) continue
    if (holiday.recurs ? holiday.date.slice(5) === monthDay : holiday.date === iso) return true
  }
  return false
}

export function isWorkingDay(iso, holidays = []) {
  const day = weekday(iso)
  if (day === null) return false
  if (day === 0 || day === 6) return false
  return !isHoliday(iso, holidays)
}

/** Day 0 is `startIso` itself; day 3 of a Monday receipt is Thursday. */
export function addWorkingDays(startIso, days, holidays = []) {
  const start = parseIsoDate(startIso)
  const count = Math.trunc(Number(days))
  if (!start || !Number.isFinite(count) || count < 0) return null
  let stamp = stampOf(start)
  let remaining = count
  // A guard against a holiday list that marks every day; 3660 days is ~14
  // years, far beyond the 60-day maximum target.
  let guard = 0
  while (remaining > 0 && guard < 3660) {
    stamp += DAY_MS
    guard += 1
    if (isWorkingDay(isoFromStamp(stamp), holidays)) remaining -= 1
  }
  if (remaining > 0) return null
  return isoFromStamp(stamp)
}

/**
 * Working days after `startIso`, up to and including `endIso`. Same day = 0.
 * Negative when `endIso` is earlier, so a late release reports how many working
 * days it slipped by.
 */
export function workingDaysBetween(startIso, endIso, holidays = []) {
  const start = parseIsoDate(startIso)
  const end = parseIsoDate(endIso)
  if (!start || !end) return null
  let cursor = stampOf(start)
  const target = stampOf(end)
  if (cursor === target) return 0
  if (target < cursor) {
    const reverse = workingDaysBetween(endIso, startIso, holidays)
    return reverse === null ? null : -reverse
  }
  let count = 0
  while (cursor < target) {
    cursor += DAY_MS
    if (isWorkingDay(isoFromStamp(cursor), holidays)) count += 1
  }
  return count
}

/** A target outside 1–60 working days is clamped, so a typo cannot create years. */
export function targetDaysFor(serviceType, targets = DEFAULT_SERVICE_TARGETS) {
  if (!SERVICE_TYPES.includes(serviceType)) return null
  const raw = Number(targets?.[serviceType] ?? DEFAULT_SERVICE_TARGETS[serviceType])
  if (!Number.isFinite(raw)) return DEFAULT_SERVICE_TARGETS[serviceType]
  return Math.min(MAX_SERVICE_DAYS, Math.max(MIN_SERVICE_DAYS, Math.round(raw)))
}

export function serviceDueDate(receivedIso, serviceType, targets = DEFAULT_SERVICE_TARGETS, holidays = []) {
  const days = targetDaysFor(serviceType, targets)
  if (!days) return null
  return addWorkingDays(receivedIso, days, holidays)
}

/**
 * The whole state of one record's clock. `record` may be an API record or a
 * database row; a stored `due_date` always wins, because holiday edits must not
 * rewrite a due date that was already served.
 */
export function serviceClock(record, todayIso, holidays = [], targets = DEFAULT_SERVICE_TARGETS) {
  const receivedDate = record?.date_received || null
  const serviceType = record?.service_type || null
  const dueDate =
    (record?.due_date || null) || serviceDueDate(receivedDate, serviceType, targets, holidays)
  const releasedDate = record?.released_date || null
  const targetDays = targetDaysFor(serviceType, targets)

  if (!dueDate && !releasedDate) {
    return {
      state: 'not_started',
      serviceType,
      receivedDate,
      dueDate: null,
      releasedDate: null,
      targetDays,
      workingDays: null,
      daysLeft: null,
      daysLate: null,
    }
  }

  if (releasedDate) {
    const workingDays = receivedDate ? workingDaysBetween(receivedDate, releasedDate, holidays) : null
    const daysLate = dueDate ? workingDaysBetween(dueDate, releasedDate, holidays) : null
    return {
      state: daysLate !== null && daysLate > 0 ? 'released_late' : 'released_on_time',
      serviceType,
      receivedDate,
      dueDate,
      releasedDate,
      targetDays,
      workingDays,
      daysLeft: 0,
      daysLate: daysLate !== null && daysLate > 0 ? daysLate : 0,
    }
  }

  const base = {
    serviceType,
    receivedDate,
    dueDate,
    releasedDate: null,
    targetDays,
    workingDays: null,
    daysLeft: null,
    daysLate: null,
  }
  const today = parseIsoDate(todayIso)
  if (!today || !dueDate) return { ...base, state: dueDate ? 'open' : 'not_started' }
  const lateDays = workingDaysBetween(dueDate, todayIso, holidays)
  if (lateDays !== null && lateDays > 0) {
    return { ...base, state: 'overdue', daysLate: lateDays }
  }
  if (todayIso === dueDate) return { ...base, state: 'due_today', daysLeft: 0 }
  return {
    ...base,
    state: 'open',
    daysLeft: workingDaysBetween(todayIso, dueDate, holidays),
  }
}

/** Human wording for a clock state, used by the badge and the report. */
export const SERVICE_STATE_LABELS = {
  not_started: 'Clock not started',
  open: 'In process',
  due_today: 'Due today',
  overdue: 'Overdue',
  released_on_time: 'Released on time',
  released_late: 'Released late',
}
