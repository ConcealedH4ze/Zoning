/**
 * Monitoring Registry — approved records only.
 *
 * The Monitoring role observes issued documents; it never sees drafts, denied
 * clearances, soft-deleted rows, payment figures, QR tokens or ZA fields. The
 * approved predicate and the visible columns live here, in one place, so every
 * list, detail, export and summary shares them: a column added to a record
 * table later cannot leak to Monitoring by accident.
 */
import { db, barangayLabel } from './db.js'
import { MODULES } from './modules.js'
import { HttpError, likeTerm, nowIso, parseId } from './util.js'

export const REGISTRY_MODULES = ['lc', 'op', 'zc']

/**
 * A record is "approved" once the ZA stamps it. Legacy records imported as
 * already issued have no stamp, so they count as approved too. A denied LC is
 * never in the registry even if it was once approved.
 */
const APPROVED_SQL = {
  lc: `(r.clearance_approved_at IS NOT NULL OR r.legacy_issued = 1) AND COALESCE(r.decision, '') <> 'Denied'`,
  op: `(r.approved_at IS NOT NULL OR r.legacy_issued = 1)`,
  zc: `(r.approved_at IS NOT NULL OR r.legacy_issued = 1)`,
}

const APPROVAL_AT = { lc: 'r.clearance_approved_at', op: 'r.approved_at', zc: 'r.approved_at' }

/** Searchable columns; never payment, QR or ZA-only data. */
const SEARCH_COLUMNS = {
  lc: ['r.doc_no', 'r.owner_name', 'r.corporation_name', 'r.lot_no', 'r.project_type', 'b.name', 'b.number'],
  op: ['r.doc_no', 'r.owner_name', 'r.lc_no'],
  zc: ['r.doc_no', 'r.registered_owner', 'r.lot_no', 'r.project_type', 'b.name', 'b.number'],
}

const FILTER_COLUMNS = {
  lc: { barangay_id: 'r.barangay_id', classification_id: 'r.classification_id' },
  op: {},
  zc: { barangay_id: 'r.barangay_id', classification_id: 'r.existing_classification_id' },
}

const SORT_COLUMNS = {
  lc: {
    date: 'r.doc_date',
    doc_no: 'r.doc_no',
    owner: 'r.owner_name',
    location: 'b.number',
    classification: 'c.name',
    lot: 'r.lot_no',
    area: 'r.land_area',
  },
  op: { date: 'r.date_issued', doc_no: 'r.doc_no', owner: 'r.owner_name' },
  zc: {
    date: 'r.date_issued',
    doc_no: 'r.doc_no',
    owner: 'r.registered_owner',
    location: 'b.number',
    classification: 'c.name',
    lot: 'r.lot_no',
    area: 'r.total_area',
  },
}

const DEFAULT_SORT = { lc: 'doc_no', op: 'doc_no', zc: 'doc_no' }

/** The only fields Monitoring ever receives, per module. */
const FIELDS = {
  lc: [
    'id',
    'doc_no',
    'doc_date',
    'owner_name',
    'barangay_id',
    'location',
    'lot_no',
    'oct_tct_td_no',
    'classification_id',
    'classification_name',
    'land_area',
    'building_coverage',
    'total_building_area',
    'approved_at',
  ],
  op: ['id', 'doc_no', 'date_issued', 'owner_name', 'lc_no', 'lc_approval_date', 'lc_project_type', 'approved_at'],
  zc: [
    'id',
    'doc_no',
    'date_issued',
    'registered_owner',
    'barangay_id',
    'location',
    'lot_no',
    'oct_tct_td_no',
    'classification_id',
    'classification_name',
    'tax_declaration_classification',
    'total_area',
    'area_to_classify',
    'project_type',
    'lc_no',
    'lc_approval_date',
    'approved_at',
    'area_breakdown',
  ],
}

const EXPORT_COLUMNS = {
  lc: [
    ['doc_no', 'Locational Decision No.'],
    ['doc_date', 'Date'],
    ['owner_name', 'Name of Owner'],
    ['location', 'Location of Property'],
    ['lot_no', 'Lot No.'],
    ['oct_tct_td_no', 'OCT / TCT / TD No.'],
    ['classification_name', 'Zoning Classification'],
    ['land_area', 'Total Land Area (sq. m.)'],
    ['building_coverage', 'Bldg. Coverage (sq. m.)'],
    ['total_building_area', 'Total Building Area (sq. m.)'],
    ['approved_at', 'Date Approved'],
  ],
  op: [
    ['doc_no', 'Occupancy Permit Cert No.'],
    ['date_issued', 'Date Issued'],
    ['owner_name', 'Name of Owner'],
    ['lc_no', 'Locational Clearance No.'],
    ['lc_approval_date', 'Date of Approval of LC'],
    ['lc_project_type', 'Type of Project (in the LC)'],
    ['approved_at', 'Date Approved'],
  ],
  zc: [
    ['doc_no', 'Zoning Certificate No.'],
    ['date_issued', 'Date Issued'],
    ['registered_owner', 'Registered Owner'],
    ['location', 'Property Location'],
    ['lot_no', 'Lot No.'],
    ['oct_tct_td_no', 'OCT / TCT / TD No.'],
    ['tax_declaration_classification', 'Classification in the Tax Declaration'],
    ['classification_name', 'Existing Classification (per Zoning Ordinance)'],
    ['total_area', 'Total Area (sq. m.)'],
    ['area_to_classify', 'Area to be Classified (sq. m.)'],
    ['area_breakdown', 'Area per Classification'],
    ['project_type', 'Project Description'],
    ['lc_no', 'Locational Clearance No.'],
    ['lc_approval_date', 'LC Date of Issue'],
    ['approved_at', 'Date Approved'],
  ],
}

const PAGE_SIZES = [10, 25, 50, 100]

function assertModule(module) {
  if (!REGISTRY_MODULES.includes(module)) throw new HttpError(404, 'Unknown record type.')
  return module
}

function whereFor(key, params = {}, id = null) {
  const mod = MODULES[key]
  const clauses = ['r.deleted_at IS NULL', "r.status = 'complete'", `(${APPROVED_SQL[key]})`]
  const args = []
  if (id !== null) {
    clauses.push('r.id = ?')
    args.push(id)
  }
  const q = String(params.q || '').trim().slice(0, 120)
  if (q) {
    const term = likeTerm(q)
    clauses.push(`(${SEARCH_COLUMNS[key].map((column) => `${column} LIKE ? ESCAPE '\\'`).join(' OR ')})`)
    for (const _column of SEARCH_COLUMNS[key]) args.push(term)
  }
  for (const [param, column] of Object.entries(FILTER_COLUMNS[key])) {
    const value = params[param]
    if (value === undefined || value === null || value === '') continue
    if (!Number.isFinite(Number(value))) continue
    clauses.push(`${column} = ?`)
    args.push(Number(value))
  }
  if (params.from) {
    clauses.push(`${mod.dateColumn} >= ?`)
    args.push(String(params.from))
  }
  if (params.to) {
    clauses.push(`${mod.dateColumn} <= ?`)
    args.push(String(params.to))
  }
  const year = Number(params.year)
  if (Number.isInteger(year) && year > 1000) {
    clauses.push(`substr(${mod.dateColumn}, 1, 4) = ?`)
    args.push(String(year))
  }
  return { where: clauses.join(' AND '), args }
}

const numeric = (value) => (value === null || value === undefined ? null : Number(value))

function classicRecord(key, row) {
  if (!row) return null
  const base = {
    module: key,
    id: Number(row.id),
    doc_no: row.doc_no || null,
    location: barangayLabel(row) || null,
    approved_at: row[APPROVAL_AT[key].replace('r.', '')] || null,
  }
  if (key === 'lc') {
    return {
      ...base,
      doc_date: row.doc_date || null,
      owner_name: row.owner_name || null,
      barangay_id: row.barangay_id ? Number(row.barangay_id) : null,
      lot_no: row.lot_no || null,
      oct_tct_td_no: row.oct_tct_td_no || null,
      classification_id: row.classification_id ? Number(row.classification_id) : null,
      classification_name: row.classification_name || null,
      land_area: numeric(row.land_area),
      building_coverage: numeric(row.building_coverage),
      total_building_area: numeric(row.total_building_area),
    }
  }
  if (key === 'op') {
    return {
      ...base,
      date_issued: row.date_issued || null,
      owner_name: row.owner_name || null,
      lc_no: row.lc_no || null,
      lc_approval_date: row.lc_approval_date || null,
      lc_project_type: row.lc_project_type || null,
    }
  }
  return {
    ...base,
    date_issued: row.date_issued || null,
    registered_owner: row.registered_owner || null,
    barangay_id: row.barangay_id ? Number(row.barangay_id) : null,
    lot_no: row.lot_no || null,
    oct_tct_td_no: row.oct_tct_td_no || null,
    classification_id: row.existing_classification_id ? Number(row.existing_classification_id) : null,
    classification_name: row.classification_name || null,
    tax_declaration_classification: row.tax_declaration_classification || null,
    total_area: numeric(row.total_area),
    area_to_classify: numeric(row.area_to_classify),
    project_type: row.project_type || null,
    lc_no: row.lc_no || null,
    lc_approval_date: row.lc_approval_date || null,
    area_breakdown: null,
  }
}

/** Keep only allowlisted keys, in a stable order. */
function allowlisted(record) {
  if (!record) return null
  const fields = FIELDS[record.module]
  const next = {}
  for (const field of fields) next[field] = record[field] === undefined ? null : record[field]
  return next
}

function withAreas(records) {
  const zcIds = records.filter((record) => record.module === 'zc').map((record) => record.id)
  if (!zcIds.length) return records
  const rows = db
    .prepare(
      `SELECT a.zc_id, a.area, c.name AS classification_name
         FROM zc_area_classifications a
         LEFT JOIN classifications c ON c.id = a.classification_id
        WHERE a.zc_id IN (${zcIds.map(() => '?').join(', ')})
        ORDER BY a.sort_order, a.id`,
    )
    .all(...zcIds)
  const grouped = new Map()
  for (const row of rows) {
    const list = grouped.get(Number(row.zc_id)) || []
    list.push({ classification_name: row.classification_name || 'Unclassified', area: Number(row.area || 0) })
    grouped.set(Number(row.zc_id), list)
  }
  for (const record of records) {
    if (record.module !== 'zc') continue
    const areas = grouped.get(record.id) || []
    record.area_breakdown = areas.map((area) => `${area.classification_name}: ${area.area}`).join('; ') || null
  }
  return records
}

function selectSql(key) {
  const mod = MODULES[key]
  return `${mod.selectSql} ${mod.fromSql}`
}

export function registryList(key, params = {}) {
  assertModule(key)
  const { where, args } = whereFor(key, params)
  const total = Number(db.prepare(`SELECT COUNT(*) AS n ${MODULES[key].fromSql} WHERE ${where}`).get(...args).n)
  const pageSize = PAGE_SIZES.includes(Number(params.pageSize)) ? Number(params.pageSize) : 25
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(1, Number(params.page) || 1), pages)
  const sortKey = Object.hasOwn(SORT_COLUMNS[key], params.sort) ? params.sort : DEFAULT_SORT[key]
  const direction = params.dir
    ? String(params.dir).toLowerCase() === 'asc'
      ? 'ASC'
      : 'DESC'
    : sortKey === 'doc_no'
      ? 'ASC'
      : 'DESC'
  if (sortKey === 'doc_no') {
    // Document numbers sort year-first then numerically, like the registries.
    const rows = db
      .prepare(`${selectSql(key)} WHERE ${where} ORDER BY ${SORT_COLUMNS[key][sortKey]} ${direction}, r.id ${direction} LIMIT 20000`)
      .all(...args)
      .map((row) => classicRecord(key, row))
    const parsed = (value) => {
      const match = String(value || '').match(/(\d{4})\D+(\d+)/)
      return match ? { year: Number(match[1]), number: Number(match[2]) } : null
    }
    const sign = direction === 'ASC' ? 1 : -1
    rows.sort((left, right) => {
      const a = parsed(left.doc_no)
      const b = parsed(right.doc_no)
      if (!a && !b) return left.id - right.id
      if (!a) return 1
      if (!b) return -1
      return sign * (a.year - b.year || a.number - b.number) || left.id - right.id
    })
    const sliced = rows.slice((page - 1) * pageSize, page * pageSize)
    return { rows: withAreas(sliced.map(allowlisted)), total, page, pageSize, pages }
  }
  const rows = db
    .prepare(
      `${selectSql(key)} WHERE ${where} ORDER BY ${SORT_COLUMNS[key][sortKey]} ${direction}, r.id ${direction} LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize)
    .map((row) => classicRecord(key, row))
  return { rows: withAreas(rows.map(allowlisted)), total, page, pageSize, pages }
}

export function registryDetail(key, id) {
  assertModule(key)
  const numericId = parseId(id)
  const { where, args } = whereFor(key, {}, numericId)
  const row = db.prepare(`${selectSql(key)} WHERE ${where}`).get(...args)
  if (!row) return null
  return allowlisted(withAreas([classicRecord(key, row)])[0])
}

export function registryRows(key, params = {}) {
  assertModule(key)
  const { where, args } = whereFor(key, params)
  const rows = db
    .prepare(`${selectSql(key)} WHERE ${where} ORDER BY ${MODULES[key].dateColumn} DESC, r.id DESC LIMIT 20000`)
    .all(...args)
    .map((row) => classicRecord(key, row))
  return withAreas(rows.map(allowlisted))
}

export function registryExportColumns(key) {
  assertModule(key)
  return EXPORT_COLUMNS[key].map(([field, label]) => ({ field, label }))
}

export function registryExportCsv(key, params = {}) {
  const columns = registryExportColumns(key)
  const escape = (value) => {
    const text = value === null || value === undefined ? '' : String(value)
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = [columns.map((column) => escape(column.label)).join(',')]
  for (const row of registryRows(key, params)) {
    lines.push(columns.map((column) => escape(row[column.field])).join(','))
  }
  return `${lines.join('\r\n')}\r\n`
}

/**
 * Approved-only reclassification log for Monitoring.
 *
 * Compares chronological classification statements on the same lot within a
 * barangay across approved LC and ZC records only — never drafts, unapproved
 * records, denied clearances or soft-deleted rows.
 */
export function registryReclassifications(year) {
  const rows = db
    .prepare(
      `SELECT * FROM (
         SELECT 'lc' AS module, r.id AS id, r.doc_no AS doc_no, r.doc_date AS date,
                r.owner_name AS owner_name, r.lot_no AS lot_no,
                b.number AS brgy_no, b.name AS brgy_name, c.name AS classification
           FROM locational_clearances r
           LEFT JOIN barangays b ON b.id = r.barangay_id
           LEFT JOIN classifications c ON c.id = r.classification_id
          WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL.lc})
         UNION ALL
         SELECT 'zc', r.id, r.doc_no, r.date_issued,
                r.registered_owner, r.lot_no,
                b.number, b.name, c.name
           FROM zoning_certificates r
           LEFT JOIN barangays b ON b.id = r.barangay_id
           LEFT JOIN classifications c ON c.id = r.existing_classification_id
          WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL.zc})
       ) ORDER BY date, module, id`,
    )
    .all()

  const norm = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  const latest = new Map()
  const changes = []
  for (const row of rows) {
    const lot = norm(row.lot_no)
    const classification = row.classification ? String(row.classification).trim() : ''
    if (!lot || !classification || !row.date) continue
    const key = `${norm(row.brgy_no)}|${lot}`
    const previous = latest.get(key)
    if (previous && norm(previous.classification) !== norm(classification)) {
      changes.push({
        key,
        barangay: barangayLabel({ brgy_no: row.brgy_no, brgy_name: row.brgy_name }) || 'Unassigned',
        lot_no: String(row.lot_no).trim(),
        from: {
          classification: previous.classification,
          docNo: previous.doc_no,
          module: previous.module,
          recordId: Number(previous.id),
          date: previous.date,
        },
        to: {
          classification,
          docNo: row.doc_no,
          module: row.module,
          recordId: Number(row.id),
          date: row.date,
        },
        owner_name: row.owner_name || previous.owner_name || '',
      })
    }
    latest.set(key, { ...row, classification })
  }

  changes.sort((a, b) => b.to.date.localeCompare(a.to.date) || a.lot_no.localeCompare(b.lot_no))
  const inYear = changes.filter((change) => change.to.date.slice(0, 4) === String(year))

  const groupedByBarangay = new Map()
  const groupedByTransition = new Map()
  for (const change of inYear) {
    const brgyEntry = groupedByBarangay.get(change.barangay) || {
      label: change.barangay,
      count: 0,
      places: new Set(),
    }
    brgyEntry.count += 1
    brgyEntry.places.add(change.key)
    groupedByBarangay.set(change.barangay, brgyEntry)

    const transitionKey = `${norm(change.from.classification)}|${norm(change.to.classification)}`
    const transitionEntry = groupedByTransition.get(transitionKey) || {
      from: change.from.classification,
      to: change.to.classification,
      count: 0,
      places: new Set(),
    }
    transitionEntry.count += 1
    transitionEntry.places.add(change.key)
    groupedByTransition.set(transitionKey, transitionEntry)
  }

  const byBarangay = [...groupedByBarangay.values()]
    .map((entry) => ({ label: entry.label, count: entry.count, places: entry.places.size }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))

  const byTransition = [...groupedByTransition.values()]
    .map((entry) => ({
      from: entry.from,
      to: entry.to,
      count: entry.count,
      places: entry.places.size,
    }))
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to))

  return {
    count: inYear.length,
    allCount: changes.length,
    rows: inYear.slice(0, 100),
    byBarangay,
    byTransition,
    places: new Set(inYear.map((change) => change.key)).size,
  }
}

export const REGISTRY_INSPECTION_EXPORT_COLUMNS = [
  { field: 'date', label: 'Date' },
  { field: 'business_name', label: 'Business' },
  { field: 'owner_name', label: 'Business Owner' },
  { field: 'location', label: 'Location' },
  { field: 'lot_no', label: 'Lot No.' },
  { field: 'oct_tct_td_no', label: 'OCT / TCT / TD No.' },
  { field: 'decision', label: 'Decision' },
  { field: 'remarks', label: 'Remarks' },
  { field: 'last_viewed_by_name', label: 'Viewed By' },
  { field: 'last_viewed_at', label: 'Viewed On' },
]

/**
 * Record when a Monitoring account opens an approved LC, OP or ZC record.
 * Upserts one row per (module, record_id, user_id) so the latest timestamp is
 * always accurate without unbounded growth.
 */
export function recordMonitoringView(module, recordId, user) {
  if (!REGISTRY_MODULES.includes(module)) return null
  if (!user || user.role !== 'monitoring' || !user.id) return null
  const viewedAt = nowIso()
  db.prepare(
    `INSERT INTO registry_views (module, record_id, user_id, viewed_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(module, record_id, user_id) DO UPDATE SET viewed_at = excluded.viewed_at`,
  ).run(module, Number(recordId), Number(user.id), viewedAt)
  return viewedAt
}

/** Return every Monitoring account that has viewed a record, newest first. */
export function monitoringViewsFor(module, recordId) {
  if (!REGISTRY_MODULES.includes(module)) return []
  return db
    .prepare(
      `SELECT v.user_id, u.name AS viewer_name, v.viewed_at
         FROM registry_views v
         LEFT JOIN users u ON u.id = v.user_id
        WHERE v.module = ? AND v.record_id = ?
        ORDER BY v.viewed_at DESC, v.id DESC`,
    )
    .all(module, Number(recordId))
    .map((row) => ({
      user_id: Number(row.user_id),
      viewer_name: row.viewer_name || 'Monitoring user',
      viewed_at: row.viewed_at,
    }))
}

function latestMonitoringViewsMap() {
  const rows = db
    .prepare(
      `SELECT v.module, v.record_id, v.user_id, u.name AS viewer_name, v.viewed_at
         FROM registry_views v
         LEFT JOIN users u ON u.id = v.user_id
        ORDER BY v.viewed_at DESC, v.id DESC`,
    )
    .all()
  const map = new Map()
  for (const row of rows) {
    const key = `${row.module}:${Number(row.record_id)}`
    const existing = map.get(key)
    if (!existing) {
      map.set(key, {
        viewer_name: row.viewer_name || 'Monitoring user',
        viewed_at: row.viewed_at,
        view_count: 1,
      })
    } else {
      existing.view_count += 1
    }
  }
  return map
}

function loadApprovedInspectionRows() {
  const lcRows = db
    .prepare(
      `SELECT 'lc' AS module, r.id AS id, r.doc_no AS doc_no, r.doc_date AS record_date,
              r.owner_name AS owner_name, r.corporation_name AS corporation_name,
              r.project_type AS project_type, r.barangay_id AS barangay_id,
              b.number AS brgy_no, b.name AS brgy_name,
              r.lot_no AS lot_no, r.oct_tct_td_no AS oct_tct_td_no,
              r.clearance_approved_at AS approved_at
         FROM locational_clearances r
         LEFT JOIN barangays b ON b.id = r.barangay_id
        WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL.lc})`,
    )
    .all()

  const opRows = db
    .prepare(
      `SELECT 'op' AS module, r.id AS id, r.doc_no AS doc_no, r.date_issued AS record_date,
              r.owner_name AS owner_name, lc.corporation_name AS corporation_name,
              COALESCE(NULLIF(TRIM(r.lc_project_type), ''), lc.project_type) AS project_type,
              lc.barangay_id AS barangay_id,
              b.number AS brgy_no, b.name AS brgy_name,
              lc.lot_no AS lot_no, lc.oct_tct_td_no AS oct_tct_td_no,
              r.approved_at AS approved_at
         FROM occupancy_permits r
         LEFT JOIN locational_clearances lc ON lc.id = r.lc_id
         LEFT JOIN barangays b ON b.id = lc.barangay_id
        WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL.op})`,
    )
    .all()

  const zcRows = db
    .prepare(
      `SELECT 'zc' AS module, r.id AS id, r.doc_no AS doc_no, r.date_issued AS record_date,
              r.registered_owner AS owner_name, NULL AS corporation_name,
              r.project_type AS project_type, r.barangay_id AS barangay_id,
              b.number AS brgy_no, b.name AS brgy_name,
              r.lot_no AS lot_no, r.oct_tct_td_no AS oct_tct_td_no,
              r.approved_at AS approved_at
         FROM zoning_certificates r
         LEFT JOIN barangays b ON b.id = r.barangay_id
        WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL.zc})`,
    )
    .all()

  // Latest completed monitoring inspection per linked approved record, if any.
  const monitoringRows = db
    .prepare(
      `SELECT source_module, source_record_id, inspection_date, business_name, decision, remarks, id
         FROM monitoring_records
        WHERE deleted_at IS NULL AND status = 'complete'
          AND source_module IN ('lc', 'op', 'zc') AND source_record_id IS NOT NULL
        ORDER BY inspection_date DESC, id DESC`,
    )
    .all()

  const latestInspection = new Map()
  for (const row of monitoringRows) {
    const key = `${row.source_module}:${Number(row.source_record_id)}`
    if (!latestInspection.has(key)) latestInspection.set(key, row)
  }

  const viewsMap = latestMonitoringViewsMap()

  const meaningful = (value) => {
    const text = String(value ?? '').trim()
    if (!text || /^(n\/a|na|none|-|—)$/i.test(text)) return ''
    return text
  }

  return [...lcRows, ...opRows, ...zcRows].map((row) => {
    const id = Number(row.id)
    const inspection = latestInspection.get(`${row.module}:${id}`) || null
    const viewInfo = viewsMap.get(`${row.module}:${id}`) || null
    const business =
      meaningful(inspection?.business_name) ||
      meaningful(row.corporation_name) ||
      meaningful(row.project_type) ||
      meaningful(row.doc_no) ||
      null
    return {
      module: row.module,
      id,
      doc_no: row.doc_no || null,
      date: inspection?.inspection_date || row.record_date || null,
      record_date: row.record_date || null,
      business_name: business,
      owner_name: row.owner_name || null,
      barangay_id: row.barangay_id ? Number(row.barangay_id) : null,
      location: barangayLabel(row) || null,
      lot_no: row.lot_no || null,
      oct_tct_td_no: row.oct_tct_td_no || null,
      decision: inspection?.decision || 'Approved',
      remarks: inspection?.remarks || null,
      approved_at: row.approved_at || null,
      last_viewed_by_name: viewInfo?.viewer_name || null,
      last_viewed_at: viewInfo?.viewed_at || null,
      view_count: viewInfo?.view_count || 0,
    }
  })
}

function filterAndSortInspections(allRows, params = {}) {
  let rows = allRows

  const moduleFilter = String(params.module || '').trim().toLowerCase()
  if (REGISTRY_MODULES.includes(moduleFilter)) {
    rows = rows.filter((row) => row.module === moduleFilter)
  }

  const q = String(params.q || '').trim().toLowerCase().slice(0, 120)
  if (q) {
    rows = rows.filter((row) =>
      [row.doc_no, row.business_name, row.owner_name, row.location, row.lot_no, row.oct_tct_td_no, row.remarks]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q)),
    )
  }

  if (params.barangay_id !== undefined && params.barangay_id !== null && params.barangay_id !== '') {
    const brgyId = Number(params.barangay_id)
    if (Number.isFinite(brgyId)) {
      rows = rows.filter((row) => row.barangay_id === brgyId)
    }
  }

  if (params.decision) {
    const wanted = String(params.decision).trim()
    rows = rows.filter((row) => row.decision === wanted)
  }

  if (params.from) {
    const from = String(params.from)
    rows = rows.filter((row) => row.date && row.date >= from)
  }

  if (params.to) {
    const to = String(params.to)
    rows = rows.filter((row) => row.date && row.date <= to)
  }

  const sortKey = ['date', 'business', 'owner', 'location', 'decision'].includes(params.sort) ? params.sort : 'date'
  const direction = params.dir ? (String(params.dir).toLowerCase() === 'asc' ? 1 : -1) : -1
  const textOf = (row) => {
    if (sortKey === 'date') return row.date || ''
    if (sortKey === 'business') return row.business_name || ''
    if (sortKey === 'owner') return row.owner_name || ''
    if (sortKey === 'location') return row.location || ''
    if (sortKey === 'decision') return row.decision || ''
    return ''
  }

  return [...rows].sort((a, b) => {
    const cmp = textOf(a).localeCompare(textOf(b), undefined, { sensitivity: 'base', numeric: true })
    if (cmp !== 0) return cmp * direction
    return b.id - a.id
  })
}

export function registryInspections(params = {}) {
  const allRows = loadApprovedInspectionRows()
  const counts = {
    all: allRows.length,
    lc: allRows.filter((row) => row.module === 'lc').length,
    op: allRows.filter((row) => row.module === 'op').length,
    zc: allRows.filter((row) => row.module === 'zc').length,
  }
  const filtered = filterAndSortInspections(allRows, params)
  const total = filtered.length
  const pageSize = PAGE_SIZES.includes(Number(params.pageSize)) ? Number(params.pageSize) : 25

  if (String(params.grouped || '') === '1') {
    const normOwner = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
    const groupedMap = new Map()
    const groupedList = []
    for (const row of filtered) {
      const ownerKey = normOwner(row.owner_name)
      const key = ownerKey ? `owner:${ownerKey}` : `row:${row.module}:${row.id}`
      let group = groupedMap.get(key)
      if (!group) {
        group = { key, primary: row, others: [], count: 1 }
        groupedMap.set(key, group)
        groupedList.push(group)
      } else {
        group.others.push(row)
        group.count += 1
      }
    }
    const groupTotal = groupedList.length
    const pages = Math.max(1, Math.ceil(groupTotal / pageSize))
    const page = Math.min(Math.max(1, Number(params.page) || 1), pages)
    const groups = groupedList.slice((page - 1) * pageSize, page * pageSize)
    const rows = groups.flatMap((group) => [group.primary, ...group.others])
    return { rows, groups, total, groupTotal, page, pageSize, pages, counts }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(1, Number(params.page) || 1), pages)
  const rows = filtered.slice((page - 1) * pageSize, page * pageSize)
  return { rows, total, page, pageSize, pages, counts }
}

export function registryInspectionRows(params = {}) {
  return filterAndSortInspections(loadApprovedInspectionRows(), params).slice(0, 20000)
}

export function registryInspectionsExportCsv(params = {}) {
  const escape = (value) => {
    const text = value === null || value === undefined ? '' : String(value)
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = [REGISTRY_INSPECTION_EXPORT_COLUMNS.map((column) => escape(column.label)).join(',')]
  for (const row of registryInspectionRows(params)) {
    lines.push(REGISTRY_INSPECTION_EXPORT_COLUMNS.map((column) => escape(row[column.field])).join(','))
  }
  return `${lines.join('\r\n')}\r\n`
}

const roundMoney = (value) => Math.round(Number(value || 0) * 100) / 100

function approvedCollectionFor(key, year) {
  const mod = MODULES[key]
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS total
         FROM payments p
         JOIN ${mod.table} r ON r.id = p.record_id AND p.module = ?
        WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL[key]})
          AND substr(${mod.dateColumn}, 1, 4) = ?`,
    )
    .get(key, String(year))
  return roundMoney(row.total)
}

function approvedUndatedSummary() {
  const counts = {}
  const totals = {}
  for (const key of REGISTRY_MODULES) {
    const mod = MODULES[key]
    counts[key] = Number(
      db
        .prepare(
          `SELECT COUNT(*) AS n ${mod.fromSql}
            WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL[key]})
              AND (${mod.dateColumn} IS NULL OR TRIM(${mod.dateColumn}) = '')`,
        )
        .get().n,
    )
    totals[key] = roundMoney(
      db
        .prepare(
          `SELECT COALESCE(SUM(p.amount), 0) AS total
             FROM payments p
             JOIN ${mod.table} r ON r.id = p.record_id AND p.module = ?
            WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL[key]})
              AND (${mod.dateColumn} IS NULL OR TRIM(${mod.dateColumn}) = '')`,
        )
        .get(key).total,
    )
  }
  return { counts, totals, total: roundMoney(totals.lc + totals.zc + totals.op) }
}

function approvedOtherYears(year, allYears) {
  const rows = []
  for (const candidate of allYears) {
    if (candidate === Number(year)) continue
    const counts = {}
    const totals = {}
    for (const key of REGISTRY_MODULES) {
      const mod = MODULES[key]
      counts[key] = Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n ${mod.fromSql}
              WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL[key]})
                AND substr(${mod.dateColumn}, 1, 4) = ?`,
          )
          .get(String(candidate)).n,
      )
      totals[key] = approvedCollectionFor(key, candidate)
    }
    const total = roundMoney(totals.lc + totals.zc + totals.op)
    const count = counts.lc + counts.zc + counts.op
    if (total || count) {
      rows.push({ year: candidate, lc: counts.lc, zc: counts.zc, op: counts.op, count, total })
    }
  }
  return rows
}

function approvedCollectionByClassification(year) {
  const rows = new Map()
  const add = (label, key, amount) => {
    const name = label || 'Unclassified'
    const row = rows.get(name) || { label: name, lc: 0, zc: 0, total: 0 }
    row[key] = roundMoney(row[key] + Number(amount || 0))
    row.total = roundMoney(row.lc + row.zc)
    rows.set(name, row)
  }
  for (const [key, column] of [
    ['lc', 'classification_id'],
    ['zc', 'existing_classification_id'],
  ]) {
    const mod = MODULES[key]
    const list = db
      .prepare(
        `SELECT c.name AS label, COALESCE(SUM(p.amount), 0) AS total
           FROM payments p
           JOIN ${mod.table} r ON r.id = p.record_id AND p.module = ?
           LEFT JOIN classifications c ON c.id = r.${column}
          WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL[key]})
            AND substr(${mod.dateColumn}, 1, 4) = ?
          GROUP BY r.${column}`,
      )
      .all(key, String(year))
    for (const row of list) add(row.label, key, row.total)
  }
  return { rows: [...rows.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)) }
}

/**
 * Counts (and optional approved-only collection summaries) for the Monitoring
 * dashboard and reports: approved records only, no decisions, no drafts.
 */
export function registrySummary(params = {}) {
  const now = new Date()
  const year = Number(params.year) || now.getFullYear()
  const counts = {}
  const byMonth = {}
  const byBarangay = new Map()
  const byClassification = new Map()

  for (const key of REGISTRY_MODULES) {
    const mod = MODULES[key]
    const yearWhere = `${whereFor(key, { year }).where}`
    const yearArgs = whereFor(key, { year }).args
    counts[key] = Number(db.prepare(`SELECT COUNT(*) AS n ${mod.fromSql} WHERE ${yearWhere}`).get(...yearArgs).n)

    const monthRows = db
      .prepare(
        `SELECT substr(${mod.dateColumn}, 6, 2) AS month, COUNT(*) AS n ${mod.fromSql} WHERE ${yearWhere} GROUP BY month`,
      )
      .all(...yearArgs)
    byMonth[key] = monthRows.map((row) => ({ month: Number(row.month), count: Number(row.n) }))
  }

  const totals = { lc: 0, op: 0, zc: 0 }
  const years = new Set()
  for (const key of REGISTRY_MODULES) {
    const mod = MODULES[key]
    for (const row of db
      .prepare(
        `SELECT substr(${mod.dateColumn}, 1, 4) AS year, COUNT(*) AS n ${mod.fromSql} WHERE r.deleted_at IS NULL AND r.status = 'complete' AND (${APPROVED_SQL[key]}) GROUP BY year`,
      )
      .all()) {
      const value = Number(row.year)
      if (Number.isInteger(value) && value > 1000) years.add(value)
    }
  }

  // Barangay and classification counts for LC and ZC (OP has no location).
  for (const [key, column] of [
    ['lc', 'classification_id'],
    ['zc', 'existing_classification_id'],
  ]) {
    const mod = MODULES[key]
    const { where, args } = whereFor(key, { year })
    for (const row of db
      .prepare(`SELECT r.barangay_id, b.number AS brgy_no, b.name AS brgy_name, COUNT(*) AS n ${mod.fromSql} WHERE ${where} GROUP BY r.barangay_id`)
      .all(...args)) {
      const label = barangayLabel(row) || 'Unassigned'
      byBarangay.set(label, (byBarangay.get(label) || 0) + Number(row.n))
    }
    for (const row of db
      .prepare(`SELECT c.name AS label, COUNT(*) AS n ${mod.fromSql} WHERE ${where} GROUP BY r.${column}`)
      .all(...args)) {
      const label = row.label || 'Unclassified'
      byClassification.set(label, (byClassification.get(label) || 0) + Number(row.n))
    }
  }
  for (const key of REGISTRY_MODULES) totals[key] = counts[key]

  const sortedYears = [...years].sort((a, b) => b - a)
  const result = {
    year,
    years: sortedYears,
    totals,
    count: REGISTRY_MODULES.reduce((sum, key) => sum + counts[key], 0),
    byMonth,
    byBarangay: [...byBarangay.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    byClassification: [...byClassification.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    reclassifications: registryReclassifications(year),
  }

  if (params.includeCollections) {
    const yearCollections = {
      lc: approvedCollectionFor('lc', year),
      zc: approvedCollectionFor('zc', year),
      op: approvedCollectionFor('op', year),
    }
    const grandTotal = roundMoney(yearCollections.lc + yearCollections.zc + yearCollections.op)
    const undated = approvedUndatedSummary()
    const otherYears = approvedOtherYears(year, sortedYears)
    const otherCollectionTotal = roundMoney(otherYears.reduce((sum, row) => sum + row.total, 0))
    const allTimeTotal = roundMoney(grandTotal + undated.total + otherCollectionTotal)
    result.collections = {
      grandTotal,
      totals: yearCollections,
      undated,
      otherYears,
      otherCollectionTotal,
      reconciliation: {
        yearTotal: grandTotal,
        undatedTotal: undated.total,
        otherYearsTotal: otherCollectionTotal,
        allTimeTotal,
      },
      byClassification: approvedCollectionByClassification(year),
    }
  }

  return result
}
