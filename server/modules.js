import {
  lcSchema,
  lcDraftSchema,
  opSchema,
  opDraftSchema,
  zcSchema,
  zcDraftSchema,
} from '../shared/schemas.js'
import { db, tx, barangayLabel } from './db.js'
import { recordAudit } from './audit.js'
import { HttpError, likeTerm, normalizeDocNo, nowIso } from './util.js'

/* Validation schemas are shared with the browser (shared/schemas.js). */

/* ------------------------------------------------------------------- modules */

const auditJoins = `
  LEFT JOIN users cu ON cu.id = r.created_by
  LEFT JOIN users uu ON uu.id = r.updated_by
  LEFT JOIN users du ON du.id = r.deleted_by
  LEFT JOIN users cbu ON cbu.id = r.completed_by
  LEFT JOIN users ebu ON ebu.id = r.editing_by`

const auditSelect = `
  cu.name AS created_by_name, uu.name AS updated_by_name, du.name AS deleted_by_name,
  cbu.name AS completed_by_name, ebu.name AS editing_by_name`

const auditExportColumns = [
  { key: 'created_by_name', label: 'Encoded by', type: 'text', importable: false },
  { key: 'created_at', label: 'Date Encoded', type: 'datetime', importable: false },
  { key: 'updated_by_name', label: 'Last edited by', type: 'text', importable: false },
  { key: 'updated_at', label: 'Last Updated', type: 'datetime', importable: false },
]

export const MODULES = {
  lc: {
    key: 'lc',
    table: 'locational_clearances',
    label: 'Locational Clearance',
    plural: 'Locational Clearances',
    docLabel: 'Locational Decision No.',
    decisionColumn: 'r.decision',
    dateColumn: 'r.doc_date',
    zaField: 'remarks',
    zaFieldLabel: 'Remarks (Zoning Admin / OR use only)',
    columns: [
      'doc_date',
      'doc_no',
      'owner_name',
      'barangay_id',
      'classification_id',
      'land_area',
      'lot_no',
      'building_coverage',
      'project_type',
      'decision',
      'special_conditions',
      'or_no',
      'or_date',
      'amount_paid',
      'remarks',
      'inspection_remarks',
      'qr_generation_mode',
    ],
    fromSql: `FROM locational_clearances r
      LEFT JOIN barangays b ON b.id = r.barangay_id
      LEFT JOIN classifications c ON c.id = r.classification_id
      ${auditJoins}`,
    selectSql: `SELECT r.*, b.number AS brgy_no, b.name AS brgy_name, c.name AS classification_name,
      ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.owner_name', 'r.lot_no', 'r.project_type', 'r.or_no', 'b.name', 'b.number'],
    filterColumns: {
      classification_id: 'r.classification_id',
      decision: 'r.decision',
      barangay_id: 'r.barangay_id',
    },
    sortColumns: {
      date: 'r.doc_date',
      doc_no: 'r.doc_no',
      owner: 'r.owner_name',
      location: 'b.number',
      classification: 'c.name',
      area: 'r.land_area',
      amount: 'r.amount_paid',
      decision: 'r.decision',
      updated: 'r.updated_at',
    },
    defaultSort: 'date',
    schema: lcSchema,
    draftSchema: lcDraftSchema,
    requiredFields: {
      doc_date: 'Date',
      doc_no: 'Locational Decision No.',
      owner_name: 'Name of Owner',
      barangay_id: 'Location of Property',
      classification_id: 'Zoning Classification',
      land_area: 'Total Land Area',
      decision: 'Decision',
    },
    warn(record) {
      if (
        record.building_coverage !== null &&
        record.land_area !== null &&
        Number(record.building_coverage) > Number(record.land_area)
      ) {
        return ['Building coverage is larger than the total land area. Please confirm the figures are correct.']
      }
      return []
    },
    exportColumns: [
      { key: 'doc_date', label: 'Date', type: 'date' },
      { key: 'doc_no', label: 'Locational Decision No.', type: 'text' },
      { key: 'owner_name', label: 'Name of Owner', type: 'text' },
      { key: 'location', label: 'Location of Property', type: 'text' },
      { key: 'classification_name', label: 'Zoning Classification', type: 'text' },
      { key: 'land_area', label: 'Total Land Area (sq. m.)', type: 'number' },
      { key: 'lot_no', label: 'Lot No.', type: 'text' },
      { key: 'building_coverage', label: 'Bldg. Coverage (sq. m.)', type: 'number' },
      { key: 'project_type', label: 'Type of Project', type: 'text' },
      { key: 'decision', label: 'Decision', type: 'text' },
      { key: 'special_conditions', label: 'Special Condition/s (if any)', type: 'text' },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'or_date', label: 'OR Date', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'remarks', label: 'Remarks (Zoning Admin / OR use only)', type: 'text' },
      { key: 'inspection_remarks', label: 'Inspection Remarks', type: 'text' },
      ...auditExportColumns,
    ],
    importFields: [
      { key: 'doc_no', label: 'Locational Decision No.', type: 'text', required: true },
      { key: 'doc_date', label: 'Date', type: 'date', required: true, aliases: ['date encoded'] },
      { key: 'owner_name', label: 'Name of Owner', type: 'text', required: true, aliases: ['owner'] },
      { key: 'location', label: 'Location of Property', type: 'barangay', required: true, aliases: ['barangay', 'brgy'] },
      { key: 'classification_name', label: 'Zoning Classification', type: 'classification', required: true, aliases: ['classification'] },
      { key: 'land_area', label: 'Total Land Area (sq. m.)', type: 'number', required: true, aliases: ['total land area', 'land area'] },
      { key: 'lot_no', label: 'Lot No.', type: 'text' },
      { key: 'building_coverage', label: 'Bldg. Coverage (sq. m.)', type: 'number', aliases: ['building coverage'] },
      { key: 'project_type', label: 'Type of Project', type: 'text' },
      { key: 'decision', label: 'Decision', type: 'select', options: ['Granted', 'Denied'] },
      { key: 'special_conditions', label: 'Special Condition/s (if any)', type: 'text', aliases: ['special conditions', 'special condition'] },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'or_date', label: 'OR Date', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'remarks', label: 'Remarks (Zoning Admin / OR use only)', type: 'text', aliases: ['remarks', 'za remarks'] },
      { key: 'inspection_remarks', label: 'Inspection Remarks', type: 'text' },
    ],
  },

  op: {
    key: 'op',
    table: 'occupancy_permits',
    label: 'Occupancy Permit',
    plural: 'Occupancy Permits',
    docLabel: 'Occupancy Permit Cert No.',
    dateColumn: 'r.date_issued',
    zaField: 'za_comment',
    zaFieldLabel: 'ZA Comment',
    columns: [
      'doc_no',
      'date_issued',
      'owner_name',
      'lc_id',
      'manual_override',
      'lc_no',
      'lc_approval_date',
      'lc_project_type',
      'lc_special_conditions',
      'or_no',
      'or_date',
      'amount_paid',
      'za_comment',
      'qr_generation_mode',
    ],
    fromSql: `FROM occupancy_permits r
      LEFT JOIN locational_clearances lc ON lc.id = r.lc_id
      ${auditJoins}`,
    selectSql: `SELECT r.*, lc.doc_no AS linked_lc_doc_no, ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.owner_name', 'r.lc_no', 'r.or_no'],
    filterColumns: {},
    sortColumns: {
      date: 'r.date_issued',
      doc_no: 'r.doc_no',
      owner: 'r.owner_name',
      amount: 'r.amount_paid',
      updated: 'r.updated_at',
    },
    defaultSort: 'date',
    schema: opSchema,
    draftSchema: opDraftSchema,
    requiredFields: {
      doc_no: 'Occupancy Permit Cert No.',
      date_issued: 'Date Issued',
      owner_name: 'Name of Owner',
    },
    prepare(input, context = {}) {
      const data = { ...input }
      const rawManual = input.manual_override === undefined ? context.existing?.manual_override : input.manual_override
      data.manual_override = rawManual === true || rawManual === 1 || rawManual === '1'
      if (data.manual_override) {
        data.lc_id = null
      } else if (data.lc_id) {
        const lc = db
          .prepare(
            `SELECT doc_no, doc_date, owner_name, project_type, special_conditions
               FROM locational_clearances WHERE id = ? AND deleted_at IS NULL`,
          )
          .get(Number(data.lc_id))
        if (!lc) {
          throw new HttpError(422, 'Please check the highlighted fields.', {
            code: 'validation',
            fieldErrors: { lc_id: 'That Locational Clearance was not found.' },
          })
        }
        data.lc_no = lc.doc_no
        data.lc_approval_date = lc.doc_date
        data.lc_project_type = lc.project_type
        data.lc_special_conditions = lc.special_conditions
        if (!data.owner_name || !String(data.owner_name).trim()) data.owner_name = lc.owner_name
      } else {
        data.lc_no = null
        data.lc_approval_date = null
        data.lc_project_type = null
        data.lc_special_conditions = null
      }
      return data
    },
    warn() {
      return []
    },
    exportColumns: [
      { key: 'doc_no', label: 'Occupancy Permit Cert No.', type: 'text' },
      { key: 'date_issued', label: 'Date Issued', type: 'date' },
      { key: 'owner_name', label: 'Name of Owner', type: 'text' },
      { key: 'lc_no', label: 'Locational Clearance No.', type: 'text' },
      { key: 'lc_approval_date', label: 'Date of Approval of LC', type: 'date' },
      { key: 'lc_project_type', label: 'Type of Project (in the LC)', type: 'text' },
      { key: 'lc_special_conditions', label: 'Special Condition (in the LC)', type: 'text' },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'or_date', label: 'Date', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'za_comment', label: 'ZA Comment', type: 'text' },
      ...auditExportColumns,
    ],
    importFields: [
      { key: 'doc_no', label: 'Occupancy Permit Cert No.', type: 'text', required: true },
      { key: 'date_issued', label: 'Date Issued', type: 'date', required: true },
      { key: 'owner_name', label: 'Name of Owner', type: 'text', required: true, aliases: ['owner'] },
      { key: 'lc_no', label: 'Locational Clearance No.', type: 'lc', aliases: ['lc no', 'locational clearance'] },
      { key: 'lc_approval_date', label: 'Date of Approval of LC', type: 'date' },
      { key: 'lc_project_type', label: 'Type of Project (in the LC)', type: 'text' },
      { key: 'lc_special_conditions', label: 'Special Condition (in the LC)', type: 'text' },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'or_date', label: 'Date', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'za_comment', label: 'ZA Comment', type: 'text', aliases: ['za remarks'] },
    ],
  },

  zc: {
    key: 'zc',
    table: 'zoning_certificates',
    label: 'Zoning Certificate',
    plural: 'Zoning Certificates',
    docLabel: 'Zoning Certificate No.',
    dateColumn: 'r.date_issued',
    zaField: 'remarks',
    zaFieldLabel: 'Remarks (Zoning Administrator use only)',
    columns: [
      'doc_no',
      'registered_owner',
      'lot_no',
      'oct_tct_td_no',
      'total_area',
      'barangay_id',
      'tax_declaration_classification',
      'existing_classification_id',
      'or_no',
      'date_issued',
      'amount_paid',
      'remarks',
      'qr_generation_mode',
    ],
    areas: true,
    fromSql: `FROM zoning_certificates r
      LEFT JOIN barangays b ON b.id = r.barangay_id
      LEFT JOIN classifications c ON c.id = r.existing_classification_id
      ${auditJoins}`,
    selectSql: `SELECT r.*, b.number AS brgy_no, b.name AS brgy_name, c.name AS classification_name,
      ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.registered_owner', 'r.lot_no', 'r.oct_tct_td_no', 'r.or_no', 'b.name', 'b.number'],
    filterColumns: {
      classification_id: 'r.existing_classification_id',
      barangay_id: 'r.barangay_id',
    },
    sortColumns: {
      date: 'r.date_issued',
      doc_no: 'r.doc_no',
      owner: 'r.registered_owner',
      location: 'b.number',
      classification: 'c.name',
      area: 'r.total_area',
      amount: 'r.amount_paid',
      updated: 'r.updated_at',
    },
    defaultSort: 'date',
    schema: zcSchema,
    draftSchema: zcDraftSchema,
    requiredFields: {
      doc_no: 'Zoning Certificate No.',
      registered_owner: 'Registered Owner',
      total_area: 'Total Area',
      barangay_id: 'Property Location',
      date_issued: 'Date Issued',
    },
    warn(record) {
      const sum = (record.areas || []).reduce((total, area) => total + Number(area.area || 0), 0)
      if ((record.areas || []).length && Math.abs(sum - Number(record.total_area || 0)) > 0.009) {
        return [
          `Area per classification totals ${sum.toFixed(2)} sq. m., which differs from the total area of ${Number(
            record.total_area || 0,
          ).toFixed(2)} sq. m.`,
        ]
      }
      return []
    },
    exportColumns: [
      { key: 'doc_no', label: 'Zoning Certificate No.', type: 'text' },
      { key: 'registered_owner', label: 'Registered Owner', type: 'text' },
      { key: 'lot_no', label: 'Lot No.', type: 'text' },
      { key: 'oct_tct_td_no', label: 'OCT/TCT/TD No.', type: 'text' },
      { key: 'total_area', label: 'Total Area (sq. m.)', type: 'number' },
      { key: 'location', label: 'Property Location', type: 'text' },
      { key: 'tax_declaration_classification', label: 'Classification in the Tax Declaration', type: 'text' },
      { key: 'classification_name', label: 'Existing Classification (per Zoning Ordinance)', type: 'text' },
      { key: 'area_breakdown', label: 'Area per Classification', type: 'text' },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'date_issued', label: 'Date Issued', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'remarks', label: 'Remarks (Zoning Administrator use only)', type: 'text' },
      ...auditExportColumns,
    ],
    importFields: [
      { key: 'doc_no', label: 'Zoning Certificate No.', type: 'text', required: true },
      { key: 'registered_owner', label: 'Registered Owner', type: 'text', required: true, aliases: ['owner'] },
      { key: 'lot_no', label: 'Lot No.', type: 'text' },
      { key: 'oct_tct_td_no', label: 'OCT/TCT/TD No.', type: 'text' },
      { key: 'total_area', label: 'Total Area (sq. m.)', type: 'number', required: true },
      { key: 'location', label: 'Property Location', type: 'barangay', required: true, aliases: ['barangay', 'brgy'] },
      { key: 'tax_declaration_classification', label: 'Classification in the Tax Declaration', type: 'text' },
      { key: 'classification_name', label: 'Existing Classification (per Zoning Ordinance)', type: 'classification', aliases: ['classification'] },
      { key: 'area_breakdown', label: 'Area per Classification', type: 'area_breakdown', aliases: ['areas'] },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'date_issued', label: 'Date Issued', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'remarks', label: 'Remarks (Zoning Administrator use only)', type: 'text', aliases: ['remarks'] },
    ],
  },
}

/* ------------------------------------------------------------------- reading */

const toDb = (value) => {
  if (value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  return value
}

const isBlank = (value) => value === null || value === undefined || String(value).trim() === ''
const rowStatus = (row) => (row?.status === 'draft' ? 'draft' : 'complete')
const comparableAreas = (value) =>
  (Array.isArray(value) ? value : [])
    .map((area) => ({
      classification_id:
        area.classification_id === null || area.classification_id === undefined || area.classification_id === ''
          ? null
          : Number(area.classification_id),
      area: area.area === null || area.area === undefined || area.area === '' ? null : Number(area.area),
    }))
    .filter((area) => area.classification_id !== null && area.area !== null)
    .sort((a, b) => a.classification_id - b.classification_id)

const sameValue = (a, b) =>
  Array.isArray(a) || Array.isArray(b)
    ? JSON.stringify(comparableAreas(a)) === JSON.stringify(comparableAreas(b))
    : String(a ?? '') === String(b ?? '')

function missingFieldsFor(key, record) {
  const mod = MODULES[key]
  const missing = Object.entries(mod.requiredFields)
    .filter(([field]) => isBlank(record[field]))
    .map(([field]) => field)
  if (key === 'op' && isBlank(record.lc_id) && isBlank(record.lc_no)) {
    if (!missing.includes('lc_no')) missing.push('lc_no')
  }
  return missing
}

function serialize(mod, row) {
  const record = {
    ...row,
    version: Number(row.version),
    status: rowStatus(row),
    location: barangayLabel(row),
  }
  if (mod.key === 'op') record.manual_override = Boolean(row.manual_override)
  if (record.status === 'draft') record.missing_fields = missingFieldsFor(mod.key, record)
  return record
}

function schemaFor(mod, status) {
  return status === 'draft' ? mod.draftSchema : mod.schema
}

function requireVersion(input) {
  if (input?.version === undefined || input?.version === null || input?.version === '') {
    throw new HttpError(422, 'Reload the record before saving. The version is missing.', {
      code: 'version_required',
    })
  }
}

function assertVersion(input, current, existing) {
  if (Number(input.version) !== Number(current.version)) {
    throw new HttpError(
      409,
      `This record was changed by ${existing.updated_by_name || 'another user'}. Reload to see the latest version.`,
      {
        code: 'version_conflict',
        changedBy: existing.updated_by_name || 'another user',
        currentVersion: Number(current.version),
        updatedAt: existing.updated_at,
      },
    )
  }
}

function validationError(error, missing = []) {
  const fieldErrors = {}
  for (const issue of error.issues) {
    const field = issue.path.length ? issue.path.join('.') : '_'
    if (!fieldErrors[field]) fieldErrors[field] = issue.message
  }
  return new HttpError(422, 'Please check the highlighted fields.', {
    code: 'validation',
    fieldErrors,
    missing_fields: missing,
  })
}

export function getRecord(key, id) {
  const mod = MODULES[key]
  const row = db.prepare(`${mod.selectSql} ${mod.fromSql} WHERE r.id = ? AND r.deleted_at IS NULL`).get(id)
  if (!row) return null
  const record = serialize(mod, row)
  if (mod.areas) {
    record.areas = db
      .prepare(
        `SELECT a.id, a.classification_id, a.area, c.name AS classification_name
           FROM zc_area_classifications a
           LEFT JOIN classifications c ON c.id = a.classification_id
          WHERE a.zc_id = ?
          ORDER BY a.sort_order, a.id`,
      )
      .all(id)
      .map((area) => ({ ...area, area: Number(area.area || 0) }))
    if (record.status === 'draft') record.missing_fields = missingFieldsFor(key, record)
  }
  return record
}

function buildWhere(mod, params, user) {
  const clauses = ['r.deleted_at IS NULL']
  const args = []
  const q = String(params.q || '').trim().slice(0, 120)
  if (q) {
    const term = likeTerm(q)
    clauses.push(`(${mod.searchColumns.map((column) => `${column} LIKE ? ESCAPE '\\'`).join(' OR ')})`)
    for (const _column of mod.searchColumns) args.push(term)
  }
  for (const [param, column] of Object.entries(mod.filterColumns)) {
    const value = params[param]
    if (value === undefined || value === null || value === '') continue
    clauses.push(`${column} = ?`)
    args.push(param.endsWith('_id') ? Number(value) : String(value))
  }
  if (params.status === 'draft' || params.status === 'complete') {
    clauses.push('r.status = ?')
    args.push(params.status)
  }
  if (String(params.mine) === '1' && user) {
    clauses.push('r.created_by = ?')
    args.push(user.id)
  }
  if (params.from) {
    clauses.push(`${mod.dateColumn} >= ?`)
    args.push(String(params.from))
  }
  if (params.to) {
    clauses.push(`${mod.dateColumn} <= ?`)
    args.push(String(params.to))
  }
  return { where: clauses.join(' AND '), args }
}

export function listRecords(key, params = {}, user = null) {
  const mod = MODULES[key]
  const { where, args } = buildWhere(mod, params, user)
  // Tab counters show the whole filtered set, not just the selected status tab.
  const summaryParams = { ...params }
  delete summaryParams.status
  delete summaryParams.mine
  const { where: summaryWhere, args: summaryArgs } = buildWhere(mod, summaryParams, user)
  const requestedPage = Number(params.page) || 1
  const pageSize = [10, 25, 50, 100].includes(Number(params.pageSize)) ? Number(params.pageSize) : 25
  const completeOnly = `r.status = 'complete'`
  const decisionTotals = mod.decisionColumn
    ? `COALESCE(SUM(CASE WHEN ${completeOnly} AND r.decision = 'Granted' THEN 1 ELSE 0 END), 0) AS granted,
       COALESCE(SUM(CASE WHEN ${completeOnly} AND r.decision = 'Denied' THEN 1 ELSE 0 END), 0) AS denied`
    : '0 AS granted, 0 AS denied'
  const filtered = db
    .prepare(`SELECT COUNT(*) AS count ${mod.fromSql} WHERE ${where}`)
    .get(...args)
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(CASE WHEN ${completeOnly} THEN 1 ELSE 0 END), 0) AS complete_count,
              COALESCE(SUM(CASE WHEN r.status = 'draft' THEN 1 ELSE 0 END), 0) AS draft_count,
              COALESCE(SUM(CASE WHEN ${completeOnly} THEN r.amount_paid ELSE 0 END), 0) AS total_collection,
              ${decisionTotals}
         ${mod.fromSql} WHERE ${summaryWhere}`,
    )
    .get(...summaryArgs)
  const total = Number(filtered.count)
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(1, requestedPage), pages)
  const sortKey = Object.hasOwn(mod.sortColumns, params.sort) ? params.sort : mod.defaultSort
  const direction = String(params.dir).toLowerCase() === 'asc' ? 'ASC' : 'DESC'
  const rows = db
    .prepare(
      `${mod.selectSql} ${mod.fromSql} WHERE ${where} ORDER BY ${mod.sortColumns[sortKey]} ${direction}, r.id ${direction} LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize)
    .map((row) => serialize(mod, row))
  const last = db
    .prepare(`SELECT doc_no FROM ${mod.table} WHERE deleted_at IS NULL AND doc_no IS NOT NULL AND TRIM(doc_no) <> '' ORDER BY id DESC LIMIT 1`)
    .get()
  return {
    rows,
    total,
    page,
    pageSize,
    pages,
    summary: {
      count: Number(totals.count || 0),
      completeCount: Number(totals.complete_count || 0),
      draftCount: Number(totals.draft_count || 0),
      totalCollection: Number(totals.total_collection || 0),
      granted: Number(totals.granted || 0),
      denied: Number(totals.denied || 0),
    },
    lastDocNo: last?.doc_no ?? null,
  }
}

export function allRecords(key, params = {}) {
  const mod = MODULES[key]
  const includeDrafts = params.includeDrafts === true || params.includeDrafts === 1 || params.includeDrafts === '1'
  const query = { ...params }
  if (!includeDrafts && !query.status) query.status = 'complete'
  const { where, args } = buildWhere(mod, query)
  const records = db
    .prepare(`${mod.selectSql} ${mod.fromSql} WHERE ${where} ORDER BY ${mod.sortColumns.date} DESC, r.id DESC LIMIT 20000`)
    .all(...args)
    .map((row) => serialize(mod, row))
  if (mod.areas && records.length) {
    const placeholders = records.map(() => '?').join(', ')
    const areaRows = db
      .prepare(
        `SELECT a.zc_id, a.classification_id, a.area, c.name AS classification_name
           FROM zc_area_classifications a
           LEFT JOIN classifications c ON c.id = a.classification_id
          WHERE a.zc_id IN (${placeholders})
          ORDER BY a.sort_order, a.id`,
      )
      .all(...records.map((record) => record.id))
    const grouped = new Map()
    for (const area of areaRows) {
      const list = grouped.get(area.zc_id) || []
      list.push({ ...area, area: Number(area.area || 0) })
      grouped.set(area.zc_id, list)
    }
    for (const record of records) record.areas = grouped.get(record.id) || []
  }
  return records
}

function findDuplicate(mod, normalized, excludeId = 0) {
  if (!normalized) return null
  return db
    .prepare(
      `SELECT id, doc_no FROM ${mod.table} WHERE doc_no_norm = ? AND deleted_at IS NULL AND id <> ? LIMIT 1`,
    )
    .get(normalized, excludeId)
}

function duplicateError(row) {
  return new HttpError(409, 'This number already exists.', {
    code: 'duplicate_doc_no',
    existingId: Number(row.id),
    existingDocNo: row.doc_no,
  })
}

function assertZaFields(mod, user, data, existing) {
  if (!mod.zaField || user.role === 'za') return
  const next = data[mod.zaField] ?? null
  const previous = existing ? existing[mod.zaField] ?? null : null
  if ((next ?? '') !== (previous ?? '')) {
    throw new HttpError(403, `${mod.zaFieldLabel} can only be edited by the Zoning Administrator.`, {
      code: 'za_field_forbidden',
      field: mod.zaField,
    })
  }
}

function saveAreas(zcId, areas) {
  db.prepare('DELETE FROM zc_area_classifications WHERE zc_id = ?').run(zcId)
  const merged = new Map()
  for (const area of areas || []) {
    if (isBlank(area.classification_id) || isBlank(area.area)) continue
    const key = Number(area.classification_id)
    if (!Number.isInteger(key)) continue
    merged.set(key, (merged.get(key) || 0) + Number(area.area))
  }
  const insert = db.prepare(
    'INSERT INTO zc_area_classifications (zc_id, classification_id, area, sort_order) VALUES (?, ?, ?, ?)',
  )
  let index = 0
  for (const [classificationId, area] of merged) {
    insert.run(zcId, classificationId, area, index++)
  }
}

function changedFields(mod, existing, data) {
  const changes = []
  for (const column of mod.columns) {
    const before = existing[column] ?? null
    const after = data[column] === undefined ? null : data[column]
    if (String(before ?? '') !== String(after ?? '')) {
      changes.push({ field: column, oldValue: before, newValue: after })
    }
  }
  if (mod.areas && JSON.stringify(existing.areas || []) !== JSON.stringify(data.areas || [])) {
    changes.push({
      field: 'areas',
      oldValue: (existing.areas || []).map((area) => `${area.classification_name || area.classification_id}: ${area.area}`).join('; '),
      newValue: (data.areas || []).map((area) => `${area.classification_id}: ${area.area}`).join('; '),
    })
  }
  return changes
}

function writeRecord(mod, id, data, { user, version, status, completedAt, completedBy, clearPresence = true }) {
  const now = nowIso()
  const assignments = mod.columns.map((column) => `${column} = ?`).join(', ')
  db.prepare(
    `UPDATE ${mod.table}
        SET ${assignments}, doc_no_norm = ?, status = ?, completed_at = ?, completed_by = ?,
            version = ?, updated_by = ?, updated_at = ?${clearPresence ? ', editing_by = NULL, editing_at = NULL' : ''}
      WHERE id = ? AND deleted_at IS NULL`,
  ).run(
    ...mod.columns.map((column) => toDb(data[column])),
    normalizeDocNo(data.doc_no) || null,
    status,
    completedAt,
    completedBy,
    version,
    user.id,
    now,
    id,
  )
  if (mod.areas) saveAreas(id, data.areas)
}

export function createRecord(key, input, user, options = {}) {
  const mod = MODULES[key]
  const status = options.status || (input.status === 'complete' ? 'complete' : 'draft')
  const prepared = mod.prepare ? mod.prepare(input, { user }) : input
  const parsed = schemaFor(mod, status).safeParse(prepared)
  if (!parsed.success) throw validationError(parsed.error, status === 'draft' ? missingFieldsFor(key, prepared) : [])
  const data = parsed.data
  assertZaFields(mod, user, data, null)
  const normalized = normalizeDocNo(data.doc_no)
  const duplicate = findDuplicate(mod, normalized)
  if (duplicate) throw duplicateError(duplicate)

  const id = tx(() => {
    const now = nowIso()
    const columns = [
      ...mod.columns,
      'doc_no_norm',
      'status',
      'completed_at',
      'completed_by',
      'version',
      'created_by',
      'updated_by',
      'created_at',
      'updated_at',
    ]
    const values = [
      ...mod.columns.map((column) => toDb(data[column])),
      normalized || null,
      status,
      status === 'complete' ? now : null,
      status === 'complete' ? user.id : null,
      1,
      user.id,
      user.id,
      now,
      now,
    ]
    const info = db
      .prepare(`INSERT INTO ${mod.table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...values)
    const recordId = Number(info.lastInsertRowid)
    if (mod.areas) saveAreas(recordId, data.areas)
    recordAudit({ entityType: key, entityId: recordId, action: 'create', userId: user.id })
    return recordId
  })

  const record = getRecord(key, id)
  return { record, warnings: mod.warn(record), missing_fields: record.missing_fields || [] }
}

export function updateRecord(key, id, input, user) {
  const mod = MODULES[key]
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  requireVersion(input)

  // A client that does not manage the QR preference (an older form or an API
  // caller) must not silently reset the persisted choice.
  const inputWithPreference = {
    ...input,
    qr_generation_mode: input.qr_generation_mode ?? existing.qr_generation_mode,
  }
  const prepared = mod.prepare
    ? mod.prepare({ ...inputWithPreference, lc_id: input.lc_id ?? existing.lc_id }, { user, existing })
    : inputWithPreference
  const parsed = schemaFor(mod, existing.status).safeParse(prepared)
  if (!parsed.success) throw validationError(parsed.error, existing.status === 'draft' ? missingFieldsFor(key, prepared) : [])
  const data = parsed.data

  const normalized = normalizeDocNo(data.doc_no)
  const duplicate = findDuplicate(mod, normalized, id)
  if (duplicate) throw duplicateError(duplicate)

  tx(() => {
    const current = db.prepare(`SELECT version FROM ${mod.table} WHERE id = ? AND deleted_at IS NULL`).get(id)
    if (!current) throw new HttpError(404, `${mod.label} not found.`)
    assertVersion(input, current, existing)
    assertZaFields(mod, user, data, existing)

    const changes = changedFields(mod, existing, data)
    writeRecord(mod, id, data, {
      user,
      version: Number(current.version) + 1,
      status: existing.status,
      completedAt: existing.completed_at,
      completedBy: existing.completed_by,
    })

    for (const change of changes) {
      recordAudit({
        entityType: key,
        entityId: id,
        action: 'update',
        field: change.field,
        oldValue: change.oldValue,
        newValue: change.newValue,
        userId: user.id,
      })
    }
  })

  const record = getRecord(key, id)
  return { record, warnings: mod.warn(record), missing_fields: record.missing_fields || [] }
}

export function completeRecord(key, id, input, user) {
  const mod = MODULES[key]
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  requireVersion(input)
  if (existing.status === 'complete') {
    throw new HttpError(409, 'This record is already complete.', { code: 'already_complete' })
  }

  const inputWithPreference = {
    ...input,
    qr_generation_mode: input.qr_generation_mode ?? existing.qr_generation_mode,
  }
  const prepared = mod.prepare
    ? mod.prepare({ ...inputWithPreference, lc_id: input.lc_id ?? existing.lc_id }, { user, existing })
    : inputWithPreference
  const parsed = mod.schema.safeParse(prepared)
  if (!parsed.success) {
    const missing = missingFieldsFor(key, { ...existing, ...prepared })
    throw validationError(parsed.error, missing)
  }
  const data = parsed.data
  assertZaFields(mod, user, data, existing)
  const normalized = normalizeDocNo(data.doc_no)
  const duplicate = findDuplicate(mod, normalized, id)
  if (duplicate) throw duplicateError(duplicate)

  tx(() => {
    const current = db.prepare(`SELECT version FROM ${mod.table} WHERE id = ? AND deleted_at IS NULL`).get(id)
    if (!current) throw new HttpError(404, `${mod.label} not found.`)
    assertVersion(input, current, existing)
    const changes = changedFields(mod, existing, data)
    writeRecord(mod, id, data, {
      user,
      version: Number(current.version) + 1,
      status: 'complete',
      completedAt: nowIso(),
      completedBy: user.id,
    })
    for (const change of changes) {
      recordAudit({
        entityType: key,
        entityId: id,
        action: 'update',
        field: change.field,
        oldValue: change.oldValue,
        newValue: change.newValue,
        userId: user.id,
      })
    }
    recordAudit({ entityType: key, entityId: id, action: 'complete', userId: user.id })
  })

  const record = getRecord(key, id)
  return { record, warnings: mod.warn(record), missing_fields: [] }
}

export function reopenRecord(key, id, input, user) {
  const mod = MODULES[key]
  if (user.role !== 'za') {
    throw new HttpError(403, 'Only the Zoning Administrator can reopen a completed record.', {
      code: 'forbidden',
    })
  }
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  if (existing.status !== 'complete') {
    throw new HttpError(409, 'Only a completed record can be reopened.', { code: 'not_complete' })
  }
  requireVersion(input)
  tx(() => {
    const current = db.prepare(`SELECT version FROM ${mod.table} WHERE id = ? AND deleted_at IS NULL`).get(id)
    if (!current) throw new HttpError(404, `${mod.label} not found.`)
    assertVersion(input, current, existing)
    db.prepare(
      `UPDATE ${mod.table}
          SET status = 'draft', completed_at = NULL, completed_by = NULL, version = ?,
              updated_by = ?, updated_at = ?, editing_by = NULL, editing_at = NULL
        WHERE id = ?`,
    ).run(Number(current.version) + 1, user.id, nowIso(), id)
    recordAudit({
      entityType: key,
      entityId: id,
      action: 'reopen',
      field: 'status',
      oldValue: 'complete',
      newValue: 'draft',
      userId: user.id,
    })
  })
  const record = getRecord(key, id)
  return { record, warnings: mod.warn(record), missing_fields: record.missing_fields || [] }
}

export function mergeRecord(key, id, input, user) {
  const mod = MODULES[key]
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  requireVersion(input)
  const changes = input.changes && typeof input.changes === 'object' ? input.changes : {}
  const allowed = new Set([...mod.columns, ...(mod.areas ? ['areas'] : [])])
  const candidate = { ...existing }
  const applied = {}
  const conflicts = []

  for (const [field, change] of Object.entries(changes)) {
    if (!allowed.has(field) || !change || typeof change !== 'object') continue
    const current = field === 'areas' ? comparableAreas(existing.areas) : existing[field]
    const from = field === 'areas' ? comparableAreas(change.from) : change.from
    const to = field === 'areas' ? comparableAreas(change.to) : change.to
    if (sameValue(current, to)) continue
    if (!sameValue(current, from)) {
      conflicts.push({ field, current, attempted: to })
      continue
    }
    candidate[field] = to
    applied[field] = { from: current, to }
  }

  if (conflicts.length) {
    throw new HttpError(409, 'Someone else changed fields in this record.', {
      code: 'field_conflicts',
      conflicts,
      changedBy: existing.updated_by_name || 'another user',
      currentVersion: existing.version,
      updatedAt: existing.updated_at,
    })
  }
  if (!Object.keys(applied).length) {
    return { record: existing, warnings: mod.warn(existing), missing_fields: existing.missing_fields || [], merged_fields: [] }
  }

  const prepared = mod.prepare ? mod.prepare(candidate, { user, existing }) : candidate
  const parsed = schemaFor(mod, existing.status).safeParse(prepared)
  if (!parsed.success) throw validationError(parsed.error, existing.status === 'draft' ? missingFieldsFor(key, prepared) : [])
  const data = parsed.data
  assertZaFields(mod, user, data, existing)
  const duplicate = findDuplicate(mod, normalizeDocNo(data.doc_no), id)
  if (duplicate) throw duplicateError(duplicate)

  tx(() => {
    const current = getRecord(key, id)
    if (!current) throw new HttpError(404, `${mod.label} not found.`)
    for (const [field, change] of Object.entries(applied)) {
      const live = field === 'areas' ? comparableAreas(current.areas) : current[field]
      if (!sameValue(live, change.from) && !sameValue(live, change.to)) {
        throw new HttpError(409, 'Someone else changed a field while you were saving.', {
          code: 'field_conflicts',
          conflicts: [{ field, current: live, attempted: change.to }],
          changedBy: current.updated_by_name || 'another user',
          currentVersion: current.version,
          updatedAt: current.updated_at,
        })
      }
    }
    writeRecord(mod, id, data, {
      user,
      version: Number(current.version) + 1,
      status: current.status,
      completedAt: current.completed_at,
      completedBy: current.completed_by,
    })
    for (const [field, change] of Object.entries(applied)) {
      recordAudit({
        entityType: key,
        entityId: id,
        action: 'update',
        field,
        oldValue: change.from,
        newValue: change.to,
        userId: user.id,
      })
    }
  })

  const record = getRecord(key, id)
  return {
    record,
    warnings: mod.warn(record),
    missing_fields: record.missing_fields || [],
    merged_fields: Object.keys(applied),
  }
}

export function deleteRecord(key, id, user) {
  const mod = MODULES[key]
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  const ownDraft = existing.status === 'draft' && Number(existing.created_by) === Number(user.id)
  if (user.role !== 'za' && !ownDraft) {
    throw new HttpError(403, 'You can only discard your own draft.', { code: 'forbidden' })
  }
  tx(() => {
    db.prepare(
      `UPDATE ${mod.table} SET deleted_at = ?, deleted_by = ?, version = version + 1, editing_by = NULL, editing_at = NULL WHERE id = ?`,
    ).run(nowIso(), user.id, id)
    recordAudit({ entityType: key, entityId: id, action: 'delete', userId: user.id })
  })
  return { id }
}

export function zaHistory(key, id) {
  const mod = MODULES[key]
  return db
    .prepare(
      `SELECT a.id, a.action, a.old_value, a.new_value, a.created_at, u.name AS user_name
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id
        WHERE a.entity_type = ? AND a.entity_id = ? AND a.field = ?
        ORDER BY a.id DESC`,
    )
    .all(key, id, mod.zaField)
}

export function activityFor(key, id) {
  return db
    .prepare(
      `SELECT a.id, a.action, a.field, a.old_value, a.new_value, a.created_at, u.name AS user_name
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id
        WHERE a.entity_type = ? AND a.entity_id = ?
        ORDER BY a.id DESC
        LIMIT 100`,
    )
    .all(key, id)
}

export function heartbeatRecord(key, id, user) {
  const mod = MODULES[key]
  const before = getRecord(key, id)
  if (!before) throw new HttpError(404, `${mod.label} not found.`)
  const now = nowIso()
  db.prepare(`UPDATE ${mod.table} SET editing_by = ?, editing_at = ? WHERE id = ? AND deleted_at IS NULL`).run(
    user.id,
    now,
    id,
  )
  const recent = before.editing_at && Date.now() - new Date(before.editing_at).getTime() < 60_000
  return {
    editors:
      recent && Number(before.editing_by) !== Number(user.id) && before.editing_by_name
        ? [{ id: Number(before.editing_by), name: before.editing_by_name, at: before.editing_at }]
        : [],
  }
}
