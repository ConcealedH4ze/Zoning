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
import { duplicateOrWarnings, paymentsFor, reconcilePayments } from './payments.js'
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

/* ------------------------------------------------------------ ZA-only fields */

/**
 * Fields that exist only for the Zoning Administrator. For every other role
 * they are removed from responses, searches, sorts, filters and exports; the
 * values stay in the database so nothing is lost when ZA edits the record.
 */
export const ZA_ONLY_FIELDS = {
  lc: ['decision', 'remarks', 'legacy_issued', 'legacy_issued_by', 'legacy_issued_at'],
  op: ['za_comment', 'legacy_issued', 'legacy_issued_by', 'legacy_issued_at'],
  zc: ['remarks', 'legacy_issued', 'legacy_issued_by', 'legacy_issued_at'],
}

const APPROVAL_COLUMNS = {
  lc: { at: 'clearance_approved_at', by: 'clearance_approved_by', name: 'clearance_approved_by_name' },
  op: { at: 'approved_at', by: 'approved_by', name: 'approval_by_name' },
  zc: { at: 'approved_at', by: 'approved_by', name: 'approval_by_name' },
}

const ZA_FIELD_LABELS = {
  decision: 'Decision',
  remarks: 'Remarks',
  za_comment: 'ZA Comment',
}

export const zaOnlyFieldsFor = (key) => ZA_ONLY_FIELDS[key] || []
const isZa = (user) => user?.role === 'za'
const zaText = (value) => (value === null || value === undefined ? '' : String(value))
const zaDefault = () => null

/** Remove ZA-only fields from one serialized record. */
export function redactRecord(key, record, user) {
  if (!record || isZa(user)) return record
  const hidden = zaOnlyFieldsFor(key)
  const next = { ...record }
  for (const field of hidden) delete next[field]
  if (Array.isArray(next.missing_fields)) {
    next.missing_fields = next.missing_fields.filter((field) => !hidden.includes(field))
  }
  return next
}

function redactResult(key, result, user) {
  if (!result || isZa(user)) return result
  const hidden = zaOnlyFieldsFor(key)
  return {
    ...result,
    record: redactRecord(key, result.record, user),
    missing_fields: (result.missing_fields || []).filter((field) => !hidden.includes(field)),
  }
}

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
    ],
    fromSql: `FROM locational_clearances r
      LEFT JOIN barangays b ON b.id = r.barangay_id
      LEFT JOIN classifications c ON c.id = r.classification_id
      LEFT JOIN users clearance_au ON clearance_au.id = r.clearance_approved_by
      ${auditJoins}`,
    selectSql: `SELECT r.*, b.number AS brgy_no, b.name AS brgy_name, c.name AS classification_name,
      clearance_au.name AS clearance_approved_by_name, ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.owner_name', 'r.lot_no', 'r.project_type', 'r.or_no', 'b.name', 'b.number'],
    filterColumns: {
      classification_id: 'r.classification_id',
      decision: 'r.decision',
      barangay_id: 'r.barangay_id',
      import_batch_id: 'r.import_batch_id',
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
    // Option A: the decision is recorded by ZA after submission, so it is not
    // a completion requirement for any role.
    requiredFields: {
      doc_date: 'Date',
      doc_no: 'Locational Decision No.',
      owner_name: 'Name of Owner',
      barangay_id: 'Location of Property',
      classification_id: 'Zoning Classification',
      land_area: 'Total Land Area',
    },
    warn(record) {
      if (
        record.building_coverage !== null &&
        record.land_area !== null &&
        Number(record.building_coverage) > Number(record.land_area)
      ) {
        return [
          'The building coverage is bigger than the land area. Please check both numbers (saving is still allowed).',
        ]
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
    ],
    fromSql: `FROM occupancy_permits r
      LEFT JOIN locational_clearances lc ON lc.id = r.lc_id
      LEFT JOIN users approval_au ON approval_au.id = r.approved_by
      ${auditJoins}`,
    selectSql: `SELECT r.*, lc.doc_no AS linked_lc_doc_no, approval_au.name AS approval_by_name, ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.owner_name', 'r.lc_no', 'r.or_no'],
    filterColumns: {
      import_batch_id: 'r.import_batch_id',
    },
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
      {
        key: 'doc_no',
        label: 'Occupancy Permit Cert No.',
        type: 'text',
        required: true,
        aliases: [
          'occupancy permit certificate no',
          'occupancy permit no',
          'certificate no',
          'op no',
          'occupancy permit cert no',
        ],
      },
      { key: 'date_issued', label: 'Date Issued', type: 'date', required: true },
      { key: 'owner_name', label: 'Name of Owner', type: 'text', required: true, aliases: ['owner'] },
      { key: 'lc_no', label: 'Locational Clearance No.', type: 'lc', aliases: ['lc no', 'locational clearance'] },
      { key: 'lc_approval_date', label: 'Date of Approval of LC', type: 'date' },
      { key: 'lc_project_type', label: 'Type of Project (in the LC)', type: 'text' },
      {
        key: 'lc_special_conditions',
        label: 'Special Condition (in the LC)',
        type: 'text',
        aliases: [
          'special condition stated in the lc if any',
          'special condition stated in the lc',
          'special conditions stated in the lc',
          'special condition in the lc',
          'special condition',
          'special conditions',
        ],
      },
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
    ],
    areas: true,
    fromSql: `FROM zoning_certificates r
      LEFT JOIN barangays b ON b.id = r.barangay_id
      LEFT JOIN classifications c ON c.id = r.existing_classification_id
      LEFT JOIN users approval_au ON approval_au.id = r.approved_by
      ${auditJoins}`,
    selectSql: `SELECT r.*, b.number AS brgy_no, b.name AS brgy_name, c.name AS classification_name,
      approval_au.name AS approval_by_name, ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.registered_owner', 'r.lot_no', 'r.oct_tct_td_no', 'r.or_no', 'b.name', 'b.number'],
    filterColumns: {
      classification_id: 'r.existing_classification_id',
      barangay_id: 'r.barangay_id',
      import_batch_id: 'r.import_batch_id',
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
          `The area per classification adds up to ${sum.toFixed(2)} sq. m., but the total area is ${Number(
            record.total_area || 0,
          ).toFixed(2)} sq. m. Please check both (saving is still allowed).`,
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
      {
        key: 'total_area',
        label: 'Total Area (sq. m.)',
        type: 'number',
        required: true,
        aliases: ['total area per sq m', 'total area per sq. m.', 'total area sq m', 'total area'],
      },
      { key: 'location', label: 'Property Location', type: 'barangay', required: true, aliases: ['barangay', 'brgy'] },
      { key: 'tax_declaration_classification', label: 'Classification in the Tax Declaration', type: 'text' },
      {
        key: 'classification_name',
        label: 'Existing Classification (per Zoning Ordinance)',
        type: 'classification',
        aliases: ['existing classification as per zoning ordinance', 'existing classification', 'classification'],
      },
      {
        key: 'area_breakdown',
        label: 'Area per Classification',
        type: 'area_breakdown',
        aliases: ['area per classification per sq m', 'area per classification', 'areas'],
      },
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

const comparablePayments = (rows) =>
  (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      or_no: String(row?.or_no ?? '').trim(),
      or_date: String(row?.or_date ?? '').trim(),
      amount:
        row?.amount === null || row?.amount === undefined || row?.amount === '' ? null : Number(row.amount),
    }))
    .filter((row) => row.or_no || row.or_date || row.amount !== null)

const samePayments = (a, b) => JSON.stringify(comparablePayments(a)) === JSON.stringify(comparablePayments(b))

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

/**
 * The single source of truth for draft vs complete. A record is complete only
 * when every required field is present and the full validation schema accepts
 * it; the user never chooses the status.
 */
export function deriveStatus(key, record) {
  const mod = MODULES[key]
  if (missingFieldsFor(key, record).length) return 'draft'
  return mod.schema.safeParse(record).success ? 'complete' : 'draft'
}

function requiredEmptyError(key, record) {
  const missing = missingFieldsFor(key, record)
  return new HttpError(422, 'A required field cannot be left empty on a completed record.', {
    code: 'required_field_empty',
    missing_fields: missing,
    fieldErrors: Object.fromEntries(missing.map((field) => [field, 'Required'])),
  })
}

/**
 * Parse a save against the record's stored (sticky) status. A completed record
 * must still satisfy the complete schema: blanking a required field is a 422,
 * not a silent revert to draft.
 */
function parseStoredRecord(key, existing, prepared) {
  const mod = MODULES[key]
  const parsed = (existing.status === 'complete' ? mod.schema : mod.draftSchema).safeParse(prepared)
  if (!parsed.success) {
    const missing = missingFieldsFor(key, prepared)
    if (existing.status === 'complete' && missing.length) throw requiredEmptyError(key, prepared)
    throw validationError(parsed.error, existing.status === 'draft' ? missing : [])
  }
  return parsed.data
}

function serialize(mod, row) {
  const approval = APPROVAL_COLUMNS[mod.key]
  const record = {
    ...row,
    version: Number(row.version),
    status: rowStatus(row),
    location: barangayLabel(row),
    approved_at: row[approval.at] || null,
    approved_by: row[approval.by] ?? null,
    approved_by_name: row[approval.name] || null,
  }
  // The old QR preference is retired: the column stays in the database but is
  // no longer part of the API for any role.
  delete record.qr_generation_mode
  if (mod.key === 'op') record.manual_override = Boolean(row.manual_override)
  if (record.status === 'draft') record.missing_fields = missingFieldsFor(mod.key, record)
  return record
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

function assertClearanceEditable(key, existing, user) {
  const approval = APPROVAL_COLUMNS[key]
  if (approval && existing[approval.at] && !isZa(user)) {
    throw new HttpError(423, `This ${MODULES[key].label.toLowerCase()} is approved. Only the Zoning Administrator can edit it.`, {
      code: key === 'lc' ? 'clearance_approved' : 'record_approved',
    })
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
  record.payments = paymentsFor(key, id)
  record.payment_warnings = duplicateOrWarnings(key, id, record.payments)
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
    // ZA-only filters do not exist for other roles.
    if (!isZa(user) && zaOnlyFieldsFor(mod.key).includes(param)) continue
    clauses.push(`${column} = ?`)
    args.push(param.endsWith('_id') ? Number(value) : String(value))
  }
  const awaiting = params.awaitingDecision
  if (awaiting === '1' || awaiting === 1 || awaiting === true) {
    if (!mod.decisionColumn) throw new HttpError(422, 'This module has no decision field.')
    if (!isZa(user)) {
      throw new HttpError(403, 'Only the Zoning Administrator can use this filter.', { code: 'forbidden' })
    }
    clauses.push(`r.status = 'complete' AND (r.decision IS NULL OR TRIM(r.decision) = '')`)
  }
  if (params.imported === '1' || params.imported === 1 || params.imported === true) {
    clauses.push('r.import_batch_id IS NOT NULL')
  }
  if (params.import_batch_id) {
    clauses.push('r.import_batch_id = ?')
    args.push(Number(params.import_batch_id))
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
  const sortKey = Object.hasOwn(mod.sortColumns, params.sort) ? params.sort : mod.defaultSort
  // Sorting by a ZA-only value would let another role infer it.
  if (!isZa(user) && zaOnlyFieldsFor(key).includes(sortKey)) {
    throw new HttpError(403, 'Only the Zoning Administrator can sort by this field.', { code: 'forbidden' })
  }
  const pageSize = [10, 25, 50, 100].includes(Number(params.pageSize)) ? Number(params.pageSize) : 25
  const completeOnly = `r.status = 'complete'`
  const decisionTotals = mod.decisionColumn
    ? `COALESCE(SUM(CASE WHEN ${completeOnly} AND r.decision = 'Granted' THEN 1 ELSE 0 END), 0) AS granted,
       COALESCE(SUM(CASE WHEN ${completeOnly} AND r.decision = 'Denied' THEN 1 ELSE 0 END), 0) AS denied,
       COALESCE(SUM(CASE WHEN ${completeOnly} AND (r.decision IS NULL OR TRIM(r.decision) = '') THEN 1 ELSE 0 END), 0) AS awaiting_decision`
    : '0 AS granted, 0 AS denied, 0 AS awaiting_decision'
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
  const direction = String(params.dir).toLowerCase() === 'asc' ? 'ASC' : 'DESC'
  const rows = db
    .prepare(
      `${mod.selectSql} ${mod.fromSql} WHERE ${where} ORDER BY ${mod.sortColumns[sortKey]} ${direction}, r.id ${direction} LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize)
    .map((row) => redactRecord(key, serialize(mod, row), user))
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
      // Decision figures and the awaiting-decision tab belong to ZA only.
      ...(isZa(user)
        ? {
            granted: Number(totals.granted || 0),
            denied: Number(totals.denied || 0),
            awaitingDecision: Number(totals.awaiting_decision || 0),
          }
        : {}),
    },
    lastDocNo: last?.doc_no ?? null,
  }
}

export function allRecords(key, params = {}, user = null) {
  const mod = MODULES[key]
  const includeDrafts = params.includeDrafts === true || params.includeDrafts === 1 || params.includeDrafts === '1'
  const query = { ...params }
  if (!includeDrafts && !query.status) query.status = 'complete'
  const { where, args } = buildWhere(mod, query, user)
  const records = db
    .prepare(`${mod.selectSql} ${mod.fromSql} WHERE ${where} ORDER BY ${mod.sortColumns.date} DESC, r.id DESC LIMIT 20000`)
    .all(...args)
    .map((row) => redactRecord(key, serialize(mod, row), user))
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

function assertZaFields(mod, user, input, existing) {
  if (isZa(user)) return
  for (const field of zaOnlyFieldsFor(mod.key)) {
    if (!input || !Object.hasOwn(input, field)) continue
    const next = input[field]
    // A blank value on a new record is the same as not sending the field.
    if (!existing && zaText(next) === '') continue
    const previous = existing ? existing[field] : zaDefault(field)
    if (zaText(next) === zaText(previous)) continue
    throw new HttpError(403, `${ZA_FIELD_LABELS[field]} can only be edited by the Zoning Administrator.`, {
      code: 'za_field_forbidden',
      field,
    })
  }
}

/**
 * Keep stored ZA-only values when a non-ZA request omits the keys. This is the
 * most important guard in the module: a full PUT must never wipe them.
 */
function withStoredZaFields(mod, user, input, existing) {
  const next = { ...input }
  if (isZa(user) || !existing) return next
  for (const field of zaOnlyFieldsFor(mod.key)) {
    if (next[field] === undefined) next[field] = existing[field]
  }
  return next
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
  assertZaFields(mod, user, input, null)
  const prepared = mod.prepare ? mod.prepare(input, { user }) : input
  // A new record only needs the minimum identity to exist. The derived status
  // decides whether it is a draft or already complete.
  const parsed = mod.draftSchema.safeParse(prepared)
  if (!parsed.success) throw validationError(parsed.error, missingFieldsFor(key, prepared))
  const data = parsed.data
  const status = deriveStatus(key, data)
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
    if (options.importBatchId || input.import_batch_id) {
      columns.push('import_batch_id')
      values.push(Number(options.importBatchId || input.import_batch_id))
    }
    const info = db
      .prepare(`INSERT INTO ${mod.table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...values)
    const recordId = Number(info.lastInsertRowid)
    if (mod.areas) saveAreas(recordId, data.areas)
    const action = options.action || 'create'
    recordAudit({
      entityType: key,
      entityId: recordId,
      action,
      field: options.filledCount ? 'details_added' : (options.importBatchId ? 'import_batch' : undefined),
      oldValue: options.filledCount ? String(options.filledCount) : undefined,
      newValue: options.importBatchId ? String(options.importBatchId) : undefined,
      userId: user.id,
    })
    if (data.decision && (options.importBatchId || options.action === 'import')) {
      recordAudit({
        entityType: key,
        entityId: recordId,
        action: 'import',
        field: 'decision',
        newValue: data.decision,
        userId: user.id,
      })
    }
    return recordId
  })

  const payments = reconcilePayments(key, id, input)
  if (Array.isArray(input.payments)) {
    recordAudit({
      entityType: key,
      entityId: id,
      action: 'update',
      field: 'payments',
      newValue: String(payments.length),
      userId: user.id,
    })
  }

  const record = getRecord(key, id)
  return redactResult(
    key,
    { record, warnings: [...mod.warn(record), ...(record.payment_warnings || [])], missing_fields: record.missing_fields || [] },
    user,
  )
}

export function updateRecord(key, id, input, user) {
  const mod = MODULES[key]
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  assertClearanceEditable(key, existing, user)
  requireVersion(input)
  // A non-ZA full PUT never receives the ZA-only keys. Absent keys keep the
  // stored values instead of clearing them.
  assertZaFields(mod, user, input, existing)
  const inputWithZa = withStoredZaFields(mod, user, input, existing)
  const prepared = mod.prepare
    ? mod.prepare({ ...inputWithZa, lc_id: input.lc_id ?? existing.lc_id }, { user, existing })
    : inputWithZa
  const data = parseStoredRecord(key, existing, prepared)
  const nextStatus = existing.status === 'complete' ? 'complete' : deriveStatus(key, data)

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
      status: nextStatus,
      completedAt: nextStatus === 'complete' ? existing.completed_at || nowIso() : null,
      completedBy: nextStatus === 'complete' ? existing.completed_by || user.id : null,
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
    // One automatic event for the draft-to-complete transition.
    if (nextStatus === 'complete' && existing.status !== 'complete') {
      recordAudit({ entityType: key, entityId: id, action: 'complete', userId: user.id })
    }
  })

  const payments = reconcilePayments(key, id, input)
  if (Array.isArray(input.payments)) {
    recordAudit({
      entityType: key,
      entityId: id,
      action: 'update',
      field: 'payments',
      newValue: String(payments.length),
      userId: user.id,
    })
  }

  const record = getRecord(key, id)
  return redactResult(
    key,
    { record, warnings: [...mod.warn(record), ...(record.payment_warnings || [])], missing_fields: record.missing_fields || [] },
    user,
  )
}

export function mergeRecord(key, id, input, user) {
  const mod = MODULES[key]
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  assertClearanceEditable(key, existing, user)
  requireVersion(input)
  const changes = input.changes && typeof input.changes === 'object' ? input.changes : {}
  // Check before the conflict loop so another role can never see a current
  // ZA-only value through a conflict payload.
  assertZaFields(mod, user, input, existing)
  for (const field of zaOnlyFieldsFor(key)) {
    if (Object.hasOwn(changes, field)) assertZaFields(mod, user, { [field]: changes[field]?.to }, existing)
  }
  const allowed = new Set([...mod.columns, ...(mod.areas ? ['areas'] : [])])
  const candidate = { ...existing }
  const applied = {}
  const conflicts = []

  // Receipt rows are a list, not a column; compare them as one unit.
  if (changes.payments && typeof changes.payments === 'object') {
    const current = paymentsFor(key, id)
    const from = Array.isArray(changes.payments.from) ? changes.payments.from : current
    const to = Array.isArray(changes.payments.to) ? changes.payments.to : []
    if (!samePayments(current, to)) {
      if (!samePayments(current, from)) {
        conflicts.push({ field: 'payments', current, attempted: to })
      } else {
        candidate.payments = to
        applied.payments = { from: current, to }
      }
    }
  }

  for (const [field, change] of Object.entries(changes)) {
    if (field === 'payments') continue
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
  const data = parseStoredRecord(key, existing, prepared)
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
    // Re-evaluate against the live row so a concurrent completion can never
    // be reverted, and a live complete record can never lose a required field.
    const derived = deriveStatus(key, data)
    if (current.status === 'complete' && derived !== 'complete') throw requiredEmptyError(key, data)
    const nextStatus = current.status === 'complete' ? 'complete' : derived
    writeRecord(mod, id, data, {
      user,
      version: Number(current.version) + 1,
      status: nextStatus,
      completedAt: nextStatus === 'complete' ? current.completed_at || nowIso() : null,
      completedBy: nextStatus === 'complete' ? current.completed_by || user.id : null,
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
    if (nextStatus === 'complete' && current.status !== 'complete') {
      recordAudit({ entityType: key, entityId: id, action: 'complete', userId: user.id })
    }
  })

  if (applied.payments) {
    reconcilePayments(key, id, { payments: applied.payments.to })
  }

  const record = getRecord(key, id)
  return redactResult(
    key,
    {
      record,
      warnings: [...mod.warn(record), ...(record.payment_warnings || [])],
      missing_fields: record.missing_fields || [],
      merged_fields: Object.keys(applied),
    },
    user,
  )
}

export function approveRecord(key, id, input, user) {
  if (!isZa(user)) throw new HttpError(403, 'Only the Zoning Administrator can approve records.')
  const mod = MODULES[key]
  const approval = APPROVAL_COLUMNS[key]
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  if (existing[approval.at]) return { record: existing }
  if (existing.status !== 'complete') {
    throw new HttpError(422, `Complete the ${mod.label} before approving it.`, {
      code: key === 'lc' ? 'clearance_incomplete' : 'record_incomplete',
    })
  }
  requireVersion(input)

  tx(() => {
    const current = db
      .prepare(`SELECT version, ${approval.at} AS approved_at FROM ${mod.table} WHERE id = ? AND deleted_at IS NULL`)
      .get(id)
    if (!current) throw new HttpError(404, `${mod.label} not found.`)
    assertVersion(input, current, existing)
    if (current.approved_at) return

    const now = nowIso()
    db.prepare(
      `UPDATE ${mod.table}
          SET ${approval.at} = ?, ${approval.by} = ?, version = version + 1,
              updated_by = ?, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL`,
    ).run(now, user.id, user.id, now, id)
    recordAudit({
      entityType: key,
      entityId: id,
      action: key === 'lc' ? 'approve_clearance' : 'approve_record',
      field: 'approval',
      newValue: now,
      userId: user.id,
    })
  })

  return { record: getRecord(key, id) }
}

export const approveClearance = (id, input, user) => approveRecord('lc', id, input, user)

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

export function activityFor(key, id, user = null) {
  const rows = db
    .prepare(
      `SELECT a.id, a.action, a.field, a.old_value, a.new_value, a.created_at, u.name AS user_name
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id
        WHERE a.entity_type = ? AND a.entity_id = ?
        ORDER BY a.id DESC
        LIMIT 100`,
    )
    .all(key, id)
  if (isZa(user)) return rows
  const hidden = zaOnlyFieldsFor(key)
  return rows.filter((row) => !(row.field && hidden.includes(row.field)))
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
