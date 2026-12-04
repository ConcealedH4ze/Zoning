/**
 * The ARTA service clock's database side: the holiday list, the Citizen's
 * Charter durations, and the stored `due_date`.
 *
 * A due date is written when a receipt date or service type changes and is
 * frozen once the record is released. That way adding next year's holidays
 * cannot turn an on-time release into a late one; correcting the calendar is a
 * separate, audited action that only touches records still in process.
 */
import { db, getSetting, setSetting, tx } from './db.js'
import { recordAudit } from './audit.js'
import { HttpError, localDateIso, nowIso, parseId } from './util.js'
import {
  DEFAULT_SERVICE_TARGETS,
  MAX_SERVICE_DAYS,
  MIN_SERVICE_DAYS,
  SERVICE_TYPES,
  parseIsoDate,
  serviceDueDate,
  serviceClock,
} from '../shared/serviceClock.js'

export const SERVICE_TARGETS_KEY = 'service_targets'
export const SERVICE_TARGETS_FIELD = 'service_targets'

const TABLES = {
  lc: 'locational_clearances',
  op: 'occupancy_permits',
  zc: 'zoning_certificates',
}

const HOLIDAY_KINDS = ['regular', 'special', 'local']
const MAX_HOLIDAYS = 400

export function listHolidays() {
  return db
    .prepare(
      `SELECT id, holiday_date, recurs_annually, name, kind, created_at
         FROM service_holidays
        ORDER BY holiday_date, name COLLATE NOCASE`,
    )
    .all()
    .map((row) => ({
      id: Number(row.id),
      date: row.holiday_date,
      recurs: Boolean(row.recurs_annually),
      name: row.name,
      kind: row.kind,
      createdAt: row.created_at,
    }))
}

/** The compact shape the pure engine expects. */
export function holidaysForEngine() {
  return listHolidays().map((row) => ({ date: row.date, recurs: row.recurs }))
}

function clampDays(value, fallback) {
  const days = Math.round(Number(value))
  if (!Number.isFinite(days)) return fallback
  return Math.min(MAX_SERVICE_DAYS, Math.max(MIN_SERVICE_DAYS, days))
}

export function getServiceTargets() {
  const raw = getSetting(SERVICE_TARGETS_KEY)
  let parsed = {}
  if (raw) {
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = {}
    }
  }
  return {
    simple: clampDays(parsed.simple, DEFAULT_SERVICE_TARGETS.simple),
    complex: clampDays(parsed.complex, DEFAULT_SERVICE_TARGETS.complex),
    highly_technical: clampDays(parsed.highly_technical, DEFAULT_SERVICE_TARGETS.highly_technical),
  }
}

export function saveServiceTargets(input, user) {
  const next = {}
  for (const key of SERVICE_TYPES) {
    const value = Number(input?.[key])
    if (!Number.isInteger(value) || value < MIN_SERVICE_DAYS || value > MAX_SERVICE_DAYS) {
      throw new HttpError(422, 'Please check the service durations.', {
        code: 'validation',
        fieldErrors: {
          [key]: `Use a whole number of working days from ${MIN_SERVICE_DAYS} to ${MAX_SERVICE_DAYS}.`,
        },
      })
    }
    next[key] = value
  }
  const before = getServiceTargets()
  tx(() => {
    setSetting(SERVICE_TARGETS_KEY, JSON.stringify(next))
    recordAudit({
      entityType: 'system',
      entityId: 0,
      action: 'service_targets',
      field: SERVICE_TARGETS_FIELD,
      oldValue: `${before.simple}/${before.complex}/${before.highly_technical}`,
      newValue: `${next.simple}/${next.complex}/${next.highly_technical}`,
      userId: user.id,
    })
  })
  return next
}

const holidayKey = (date, recurs) => (recurs ? String(date).slice(5) : String(date))

export function createHoliday(input, user) {
  const date = String(input?.date ?? input?.holiday_date ?? '').trim()
  if (!parseIsoDate(date)) {
    throw new HttpError(422, 'Enter a real holiday date.', {
      code: 'validation',
      fieldErrors: { date: 'Use a valid date.' },
    })
  }
  const name = String(input?.name ?? '').trim().replace(/\s+/g, ' ')
  if (name.length < 2 || name.length > 80) {
    throw new HttpError(422, 'Enter the holiday name.', {
      code: 'validation',
      fieldErrors: { name: 'Use 2–80 characters.' },
    })
  }
  const kind = input?.kind === undefined || input?.kind === '' ? 'regular' : String(input.kind).trim()
  if (!HOLIDAY_KINDS.includes(kind)) {
    throw new HttpError(422, 'Choose a holiday type.', {
      code: 'validation',
      fieldErrors: { kind: 'Choose regular, special or local.' },
    })
  }
  const recurs = Boolean(input?.recurs)
  const existing = listHolidays()
  if (existing.length >= MAX_HOLIDAYS) {
    throw new HttpError(422, `The holiday list is full (${MAX_HOLIDAYS} rows). Remove old dates first.`)
  }
  const key = holidayKey(date, recurs)
  const duplicate = existing.find((row) => holidayKey(row.date, row.recurs) === key)
  if (duplicate) {
    throw new HttpError(409, 'That holiday is already listed.', {
      code: 'duplicate_holiday',
      existingId: duplicate.id,
    })
  }

  const id = tx(() => {
    const info = db
      .prepare(
        `INSERT INTO service_holidays (holiday_date, recurs_annually, name, kind, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(date, recurs ? 1 : 0, name, kind, user.id, nowIso())
    const holidayId = Number(info.lastInsertRowid)
    recordAudit({
      entityType: 'system',
      entityId: holidayId,
      action: 'service_holiday_add',
      field: 'service_holiday',
      newValue: `${date}${recurs ? ' (annual)' : ''} — ${name}`,
      userId: user.id,
    })
    return holidayId
  })
  return { holiday: listHolidays().find((row) => row.id === id) || null, holidays: listHolidays() }
}

export function deleteHoliday(id, user) {
  const holidayId = parseId(id)
  const row = db.prepare('SELECT * FROM service_holidays WHERE id = ?').get(holidayId)
  if (!row) throw new HttpError(404, 'Holiday not found.')
  tx(() => {
    db.prepare('DELETE FROM service_holidays WHERE id = ?').run(holidayId)
    recordAudit({
      entityType: 'system',
      entityId: holidayId,
      action: 'service_holiday_remove',
      field: 'service_holiday',
      oldValue: `${row.holiday_date}${row.recurs_annually ? ' (annual)' : ''} — ${row.name}`,
      userId: user.id,
    })
  })
  return { holidays: listHolidays() }
}

/**
 * Recompute one record's due date from its stored receipt date and service
 * type. Called inside the record's own save transaction. A released record is
 * frozen: its due date is history, not arithmetic.
 */
export function syncDueDate(key, id, user, { bumpVersion = false } = {}) {
  const table = TABLES[key]
  if (!table) return null
  const row = db
    .prepare(`SELECT id, date_received, service_type, due_date, released_date FROM ${table} WHERE id = ? AND deleted_at IS NULL`)
    .get(Number(id))
  if (!row) return null
  if (row.released_date) return row.due_date || null
  const next =
    row.service_type && row.date_received
      ? serviceDueDate(row.date_received, row.service_type, getServiceTargets(), holidaysForEngine())
      : null
  if ((row.due_date || null) === (next || null)) return next
  const assignments = bumpVersion ? ', version = version + 1' : ''
  db.prepare(`UPDATE ${table} SET due_date = ?${assignments} WHERE id = ?`).run(next, Number(id))
  recordAudit({
    entityType: key,
    entityId: Number(id),
    action: 'update',
    field: 'due_date',
    oldValue: row.due_date ?? null,
    newValue: next,
    userId: user.id,
  })
  return next
}

/**
 * Recompute every record still in process. Run deliberately after the holiday
 * list or a duration is corrected; released records are never touched.
 */
export function recalculateDueDates(user) {
  let checked = 0
  let changed = 0
  tx(() => {
    for (const [key, table] of Object.entries(TABLES)) {
      const rows = db
        .prepare(
          `SELECT id FROM ${table}
            WHERE deleted_at IS NULL AND released_date IS NULL
              AND service_type IS NOT NULL AND date_received IS NOT NULL`,
        )
        .all()
      for (const row of rows) {
        checked += 1
        const before = db.prepare(`SELECT due_date FROM ${table} WHERE id = ?`).get(row.id)?.due_date || null
        const after = syncDueDate(key, row.id, user, { bumpVersion: true })
        if ((before || null) !== (after || null)) changed += 1
      }
    }
    recordAudit({
      entityType: 'system',
      entityId: 0,
      action: 'service_recalculate',
      field: 'due_date',
      newValue: `${changed} of ${checked} record(s) changed`,
      userId: user.id,
    })
  })
  return { checked, changed }
}

/** The read-only summary the record views and the report use. */
export function serviceSummary(record) {
  if (!record) return null
  return serviceClock(record, localDateIso(), holidaysForEngine(), getServiceTargets())
}
