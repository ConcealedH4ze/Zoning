import {
  lcSchema,
  lcDraftSchema,
  opSchema,
  opDraftSchema,
  zcSchema,
  zcDraftSchema,
  monitoringSchema,
  monitoringDraftSchema,
} from '../shared/schemas.js'
import { db, tx, barangayLabel } from './db.js'
import { recordAudit } from './audit.js'
import { duplicateOrWarnings, paymentsFor, reconcilePayments } from './payments.js'
import { HttpError, likeTerm, localDateIso, normalizeDocNo, nowIso } from './util.js'
import { parseDocNumber } from './numbering.js'
import { parseIsoDate } from '../shared/serviceClock.js'
import { getServiceTargets, holidaysForEngine, serviceSummary, syncDueDate } from './serviceCalendar.js'
import { serializeLcConditions } from '../shared/lcConditions.js'
import {
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_STATUS_LABELS,
  MONITORING_SOURCE_MODULES,
  formatMonitoringConditionsText,
  serializeMonitoringConditions,
} from '../shared/monitoringConditions.js'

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

/** One calendar year after a `YYYY-MM-DD` date, for the LC condition 8 window. */
export function addOneYear(dateIso) {
  const [year, month, day] = String(dateIso || '').split('-').map(Number)
  if (!year || !month || !day) return ''
  return `${year + 1}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Why an Occupancy Permit may not use this Locational Clearance, or null when
 * the link is valid. Condition 8 of the LC treats a clearance as revoked when
 * the project has not commenced within one year, so the permit's own date is
 * checked against that window.
 */
export function lcLinkProblem(lc, opDate) {
  if (!lc) return 'That Locational Clearance was not found.'
  if (lc.status !== 'complete') return 'This Locational Clearance is still a draft. Finish it before issuing a permit against it.'
  if (lc.decision === 'Denied') return 'This Locational Clearance was Denied. An Occupancy Permit cannot be issued against it.'
  if (!lc.decision) return 'This Locational Clearance has no decision yet. Record the Granted decision first.'
  const expiry = addOneYear(lc.doc_date)
  if (opDate && expiry && opDate > expiry) {
    return `This Locational Clearance (dated ${lc.doc_date}) is more than one year old. Condition 8 treats it as revoked; use the legacy LC override for an old clearance.`
  }
  return null
}

function lcById(id) {
  return db
    .prepare('SELECT doc_no, doc_date, owner_name, project_type, special_conditions, decision, status FROM locational_clearances WHERE id = ? AND deleted_at IS NULL')
    .get(Number(id))
}

/** A new or newly completed permit must have a usable clearance behind it. */
function assertOpLinkForCompletion(data) {
  if (!data.lc_id) return
  const problem = lcLinkProblem(lcById(data.lc_id), data.date_issued)
  if (problem) {
    throw new HttpError(422, problem, { code: 'lc_not_usable', fieldErrors: { lc_id: problem } })
  }
}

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
  // The monitoring result belongs to the inspector, so nothing is ZA-only.
  monitoring: [],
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

/** Non-blocking reminders while the ARTA clock is only half set up. */
function serviceClockWarnings(record) {
  const warnings = []
  if (record.service_type && !record.date_received) {
    warnings.push('The service clock needs the date of receipt before it can count working days.')
  }
  if (!record.service_type && record.date_received) {
    warnings.push(
      'Choose the type of transaction (simple, complex or highly technical) so the ARTA clock can start.',
    )
  }
  return warnings
}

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
      'date_received',
      'service_type',
      'doc_no',
      'owner_name',
      'applicant_address',
      'corporation_name',
      'corporation_address',
      'right_over_land',
      'barangay_id',
      'classification_id',
      'land_area',
      'lot_no',
      'oct_tct_td_no',
      'building_coverage',
      'total_building_area',
      'gross_area',
      'project_type',
      'decision',
      'special_conditions',
      'conditions_json',
      'or_no',
      'or_date',
      'amount_paid',
      'remarks',
      'inspection_remarks',
    ],
    fromSql: `FROM locational_clearances r
      LEFT JOIN barangays b ON b.id = r.barangay_id
      LEFT JOIN classifications c ON c.id = r.classification_id
      LEFT JOIN classification_barangay_citations cbc
        ON cbc.classification_id = r.classification_id AND cbc.barangay_id = r.barangay_id
      LEFT JOIN users clearance_au ON clearance_au.id = r.clearance_approved_by
      LEFT JOIN users released_au ON released_au.id = r.released_by
      ${auditJoins}`,
    selectSql: `SELECT r.*, b.number AS brgy_no, b.name AS brgy_name, c.name AS classification_name, c.citation AS classification_citation,
      cbc.citation AS barangay_citation,
      clearance_au.name AS clearance_approved_by_name, released_au.name AS released_by_name,
      (SELECT COUNT(*) FROM occupancy_permits o
        WHERE o.lc_id = r.id AND o.deleted_at IS NULL AND o.status = 'complete') AS op_count,
      ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.owner_name', 'r.corporation_name', 'r.lot_no', 'r.project_type', 'r.or_no', 'b.name', 'b.number'],
    filterColumns: {
      classification_id: 'r.classification_id',
      decision: 'r.decision',
      barangay_id: 'r.barangay_id',
      service_type: 'r.service_type',
      import_batch_id: 'r.import_batch_id',
    },
    sortColumns: {
      date: 'r.doc_date',
      doc_no: 'r.doc_no',
      owner: 'r.owner_name',
      location: 'b.number',
      classification: 'c.name',
      lot: 'r.lot_no',
      title: 'r.oct_tct_td_no',
      area: 'r.land_area',
      building_coverage: 'r.building_coverage',
      building_area: 'r.total_building_area',
      gross_area: 'r.gross_area',
      amount: 'r.amount_paid',
      decision: 'r.decision',
      received: 'r.date_received',
      due: 'r.due_date',
      released: 'r.released_date',
      updated: 'r.updated_at',
    },
    defaultSort: 'doc_no',
    schema: lcSchema,
    draftSchema: lcDraftSchema,
    floors: true,
    prepare(input) {
      if (!Array.isArray(input.building_floors) || input.building_floors.length === 0) return input
      const cleaned = input.building_floors
        .filter((row) => row && (String(row.floor_level ?? '').trim() !== '' || (row.area !== '' && row.area !== null && row.area !== undefined)))
        .map((row) => ({
          floor_level: String(row.floor_level ?? '').trim(),
          area: row.area === '' || row.area === null || row.area === undefined ? '' : Number(String(row.area).replace(/[,\s]/g, '')),
        }))
      if (!cleaned.length) return input
      const total =
        Math.round(cleaned.reduce((sum, row) => sum + (Number.isFinite(Number(row.area)) ? Number(row.area) : 0), 0) * 100) /
        100
      return {
        ...input,
        building_floors: cleaned,
        total_building_area: total,
      }
    },
    // Option A: the decision is recorded by ZA after submission, so it is not
    // a completion requirement for any role.
    requiredFields: {
      doc_date: 'Date',
      doc_no: 'Locational Decision No.',
      owner_name: 'Name of Owner',
      barangay_id: 'Location of Property',
      classification_id: 'Zoning Classification',
      land_area: 'Total Land Area',
      project_type: 'Type of Project',
      lot_no: 'Lot No.',
    },
    warn(record) {
      const warnings = []
      warnings.push(...serviceClockWarnings(record))
      const landArea = Number(record.land_area)
      const hasLandArea = record.land_area !== null && record.land_area !== undefined && landArea > 0
      if (record.building_coverage !== null && hasLandArea && Number(record.building_coverage) > landArea) {
        warnings.push('The building coverage is bigger than the land area. Please check both numbers.')
      }
      if (
        record.total_building_area !== null &&
        record.total_building_area !== undefined &&
        hasLandArea &&
        Number(record.total_building_area) > landArea
      ) {
        warnings.push(
          'The total building area is bigger than the land area. That is normal for a multi-storey building; check the floor areas if it is not.',
        )
      }
      return warnings
    },
    exportColumns: [
      { key: 'doc_date', label: 'Date', type: 'date' },
      { key: 'doc_no', label: 'Locational Decision No.', type: 'text' },
      { key: 'owner_name', label: 'Name of Owner', type: 'text' },
      { key: 'applicant_address', label: 'Address / Telephone of Applicant', type: 'text' },
      { key: 'corporation_name', label: 'Name of Corporation', type: 'text' },
      { key: 'corporation_address', label: 'Address / Telephone of Corporation', type: 'text' },
      { key: 'right_over_land', label: 'Right Over Land', type: 'text' },
      { key: 'location', label: 'Location of Property', type: 'text' },
      { key: 'classification_name', label: 'Zoning Classification', type: 'text' },
      { key: 'land_area', label: 'Total Land Area (sq. m.)', type: 'number' },
      { key: 'lot_no', label: 'Lot No.', type: 'text' },
      { key: 'oct_tct_td_no', label: 'OCT/TCT/TD No.', type: 'text' },
      { key: 'building_coverage', label: 'Bldg. Coverage (sq. m.)', type: 'number' },
      { key: 'total_building_area', label: 'Total Building Area (sq. m.)', type: 'number' },
      { key: 'gross_area', label: 'Gross Area (sq. m.)', type: 'number' },
      { key: 'project_type', label: 'Type of Project', type: 'text' },
      { key: 'decision', label: 'Decision', type: 'text' },
      { key: 'special_conditions', label: 'Special Condition/s (if any)', type: 'text' },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'or_date', label: 'OR Date', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'remarks', label: 'Remarks (Zoning Admin / OR use only)', type: 'text' },
      { key: 'inspection_remarks', label: 'Inspection Remarks', type: 'text' },
      { key: 'date_received', label: 'Date of Receipt', type: 'date' },
      { key: 'service_type', label: 'Service type', type: 'text' },
      { key: 'due_date', label: 'Due date', type: 'date' },
      { key: 'released_date', label: 'Date released', type: 'date' },
      { key: 'released_by_name', label: 'Released by', type: 'text' },
      ...auditExportColumns,
    ],
    importFields: [
      { key: 'doc_no', label: 'Locational Decision No.', type: 'text', required: true },
      { key: 'doc_date', label: 'Date', type: 'date', required: true, aliases: ['date encoded'] },
      { key: 'owner_name', label: 'Name of Owner', type: 'text', required: true, aliases: ['owner'] },
      { key: 'applicant_address', label: 'Address / Telephone of Applicant', type: 'text' },
      { key: 'corporation_name', label: 'Name of Corporation', type: 'text', aliases: ['corporation'] },
      { key: 'corporation_address', label: 'Address / Telephone of Corporation', type: 'text' },
      { key: 'right_over_land', label: 'Right Over Land', type: 'text' },
      { key: 'location', label: 'Location of Property', type: 'barangay', required: true, aliases: ['barangay', 'brgy'] },
      { key: 'classification_name', label: 'Zoning Classification', type: 'classification', required: true, aliases: ['classification'] },
      { key: 'land_area', label: 'Total Land Area (sq. m.)', type: 'number', required: true, aliases: ['total land area', 'land area'] },
      { key: 'lot_no', label: 'Lot No.', type: 'text' },
      { key: 'oct_tct_td_no', label: 'OCT/TCT/TD No.', type: 'text', aliases: ['tct no', 'oct/tct/td no', 'title no'] },
      {
        key: 'building_coverage',
        label: 'Bldg. Coverage (sq. m.)',
        type: 'number',
        aliases: ['building coverage'],
      },
      {
        key: 'total_building_area',
        label: 'Total Building Area (sq. m.)',
        type: 'number',
        aliases: ['building area', 'floor area', 'total floor area'],
      },
      {
        key: 'gross_area',
        label: 'Gross Area (sq. m.)',
        type: 'number',
        aliases: ['gross area', 'gross floor area', 'gfa'],
      },
      { key: 'project_type', label: 'Type of Project', type: 'text' },
      { key: 'decision', label: 'Decision', type: 'select', options: ['Granted', 'Denied'] },
      { key: 'special_conditions', label: 'Special Condition/s (if any)', type: 'text', aliases: ['special conditions', 'special condition'] },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'or_date', label: 'OR Date', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'remarks', label: 'Remarks (Zoning Admin / OR use only)', type: 'text', aliases: ['remarks', 'za remarks'] },
      { key: 'inspection_remarks', label: 'Inspection Remarks', type: 'text' },
      { key: 'date_received', label: 'Date of Receipt', type: 'date', aliases: ['date received', 'date of receipt', 'received'] },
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
      'date_received',
      'service_type',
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
      LEFT JOIN users released_au ON released_au.id = r.released_by
      ${auditJoins}`,
    selectSql: `SELECT r.*, lc.doc_no AS linked_lc_doc_no, approval_au.name AS approval_by_name,
      released_au.name AS released_by_name, ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.owner_name', 'r.lc_no', 'r.or_no'],
    filterColumns: {
      service_type: 'r.service_type',
      import_batch_id: 'r.import_batch_id',
    },
    sortColumns: {
      date: 'r.date_issued',
      doc_no: 'r.doc_no',
      owner: 'r.owner_name',
      amount: 'r.amount_paid',
      received: 'r.date_received',
      due: 'r.due_date',
      released: 'r.released_date',
      updated: 'r.updated_at',
    },
    defaultSort: 'doc_no',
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
        const lc = lcById(data.lc_id)
        if (!lc) {
          throw new HttpError(422, 'Please check the highlighted fields.', {
            code: 'validation',
            fieldErrors: { lc_id: 'That Locational Clearance was not found.' },
          })
        }
        if (!context.existing || Number(context.existing.lc_id) !== Number(data.lc_id)) {
          const problem = lcLinkProblem(lc, data.date_issued)
          if (problem) {
            throw new HttpError(422, problem, {
              code: 'lc_not_usable',
              fieldErrors: { lc_id: problem },
            })
          }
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
    warn(record) {
      const warnings = []
      warnings.push(...serviceClockWarnings(record))
      if (record.lc_id) {
        const problem = lcLinkProblem(lcById(record.lc_id), record.date_issued)
        if (problem) warnings.push(problem)
      }
      return warnings
    },
    exportColumns: [
      { key: 'doc_no', label: 'Occupancy Permit Cert No.', type: 'text' },
      { key: 'date_issued', label: 'Date Issued', type: 'date' },
      { key: 'owner_name', label: 'Name of Owner', type: 'text' },
      { key: 'applicant_address', label: 'Address / Telephone of Applicant', type: 'text' },
      { key: 'corporation_name', label: 'Name of Corporation', type: 'text' },
      { key: 'corporation_address', label: 'Address / Telephone of Corporation', type: 'text' },
      { key: 'right_over_land', label: 'Right Over Land', type: 'text' },
      { key: 'lc_no', label: 'Locational Clearance No.', type: 'text' },
      { key: 'lc_approval_date', label: 'Date of Approval of LC', type: 'date' },
      { key: 'lc_project_type', label: 'Type of Project (in the LC)', type: 'text' },
      { key: 'lc_special_conditions', label: 'Special Condition (in the LC)', type: 'text' },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'or_date', label: 'Date', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'za_comment', label: 'ZA Comment', type: 'text' },
      { key: 'date_received', label: 'Date of Receipt', type: 'date' },
      { key: 'service_type', label: 'Service type', type: 'text' },
      { key: 'due_date', label: 'Due date', type: 'date' },
      { key: 'released_date', label: 'Date released', type: 'date' },
      { key: 'released_by_name', label: 'Released by', type: 'text' },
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
      { key: 'applicant_address', label: 'Address / Telephone of Applicant', type: 'text' },
      { key: 'corporation_name', label: 'Name of Corporation', type: 'text', aliases: ['corporation'] },
      { key: 'corporation_address', label: 'Address / Telephone of Corporation', type: 'text' },
      { key: 'right_over_land', label: 'Right Over Land', type: 'text' },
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
      'date_received',
      'service_type',
      'lot_no',
      'oct_tct_td_no',
      'total_area',
      'area_to_classify',
      'barangay_id',
      'tax_declaration_classification',
      'existing_classification_id',
      'or_no',
      'date_issued',
      'amount_paid',
      'remarks',
      'project_type',
      'lc_no',
      'lc_approval_date',
    ],
    areas: true,
    // Repeatable free-text rows for the classification written in the tax declaration.
    taxClassifications: true,
    taxDeclarations: true,
    prepare(input) {
      const data = { ...input }
      if (Array.isArray(data.tax_declaration_classifications)) {
        const names = data.tax_declaration_classifications
          .map((name) => (name === null || name === undefined ? '' : String(name).trim()))
          .filter(Boolean)
          .slice(0, 40)
        data.tax_declaration_classifications = names
        data.tax_declaration_classification = names.length ? names.join('; ') : null
      } else if (data.tax_declaration_classification) {
        // Excel imports and older clients send only the single text value.
        const legacy = String(data.tax_declaration_classification).trim()
        if (legacy) data.tax_declaration_classifications = [legacy]
      }
      if (Array.isArray(data.tax_declarations)) {
        const seen = new Set()
        const cleaned = []
        for (const row of data.tax_declarations) {
          if (!row || typeof row !== 'object') continue
          const tdNo = String(row.td_no ?? '').trim()
          const classification = row.classification === null || row.classification === undefined ? '' : String(row.classification).trim()
          const areaEmpty = row.area === null || row.area === undefined || String(row.area).trim() === ''
          if (!tdNo && !classification && areaEmpty) continue
          if (tdNo) {
            if (seen.has(tdNo)) continue
            seen.add(tdNo)
          }
          cleaned.push({
            td_no: tdNo,
            classification: classification || null,
            area: areaEmpty ? null : row.area,
          })
        }
        data.tax_declarations = cleaned
        data.oct_tct_td_no = cleaned.map((row) => row.td_no).filter(Boolean).join('; ') || null
      }
      return data
    },
    fromSql: `FROM zoning_certificates r
      LEFT JOIN barangays b ON b.id = r.barangay_id
      LEFT JOIN classifications c ON c.id = r.existing_classification_id
      LEFT JOIN users approval_au ON approval_au.id = r.approved_by
      LEFT JOIN users released_au ON released_au.id = r.released_by
      ${auditJoins}`,
    selectSql: `SELECT r.*, b.number AS brgy_no, b.name AS brgy_name, c.name AS classification_name, c.citation AS classification_citation,
      approval_au.name AS approval_by_name, released_au.name AS released_by_name, ${auditSelect}`,
    searchColumns: ['r.doc_no', 'r.registered_owner', 'r.lot_no', 'r.oct_tct_td_no', 'r.or_no', 'r.project_type', 'r.lc_no', 'b.name', 'b.number'],
    filterColumns: {
      classification_id: 'r.existing_classification_id',
      barangay_id: 'r.barangay_id',
      service_type: 'r.service_type',
      import_batch_id: 'r.import_batch_id',
    },
    sortColumns: {
      date: 'r.date_issued',
      doc_no: 'r.doc_no',
      owner: 'r.registered_owner',
      location: 'b.number',
      classification: 'c.name',
      lot: 'r.lot_no',
      title: 'r.oct_tct_td_no',
      area: 'r.total_area',
      classify_area: 'r.area_to_classify',
      amount: 'r.amount_paid',
      received: 'r.date_received',
      due: 'r.due_date',
      released: 'r.released_date',
      updated: 'r.updated_at',
    },
    defaultSort: 'doc_no',
    schema: zcSchema,
    draftSchema: zcDraftSchema,
    requiredFields: {
      doc_no: 'Zoning Certificate No.',
      registered_owner: 'Registered Owner',
      total_area: 'Total Area',
      barangay_id: 'Property Location',
      date_issued: 'Date Issued',
      lot_no: 'Lot No.',
    },
    warn(record) {
      const warnings = []
      warnings.push(...serviceClockWarnings(record))
      const sum = (record.areas || []).reduce((total, area) => total + Number(area.area || 0), 0)
      const totalArea = Number(record.total_area || 0)
      const hasTarget = record.area_to_classify !== null && record.area_to_classify !== undefined
      const target = hasTarget ? Number(record.area_to_classify) : totalArea
      if (hasTarget && totalArea > 0 && target > totalArea + 0.009) {
        warnings.push(
          `Area to be classified (${target.toFixed(2)} sq. m.) exceeds Total Area (${totalArea.toFixed(
            2,
          )} sq. m.). Please check both (saving is still allowed).`,
        )
      }
      if ((record.areas || []).length && Math.abs(sum - target) > 0.009) {
        const label = hasTarget ? 'area to be classified' : 'total area'
        warnings.push(
          `The area per classification adds up to ${sum.toFixed(2)} sq. m., but the ${label} is ${target.toFixed(
            2,
          )} sq. m. Please check both (saving is still allowed).`,
        )
      }
      return warnings
    },
    exportColumns: [
      { key: 'doc_no', label: 'Zoning Certificate No.', type: 'text' },
      { key: 'registered_owner', label: 'Registered Owner', type: 'text' },
      { key: 'lot_no', label: 'Lot No.', type: 'text' },
      { key: 'oct_tct_td_no', label: 'OCT/TCT/TD No.', type: 'text' },
      { key: 'total_area', label: 'Total Area (sq. m.)', type: 'number' },
      { key: 'area_to_classify', label: 'Area to be Classified (sq. m.)', type: 'number' },
      { key: 'location', label: 'Property Location', type: 'text' },
      { key: 'tax_declaration_classification', label: 'Classification in the Tax Declaration', type: 'text' },
      { key: 'classification_name', label: 'Existing Classification (per Zoning Ordinance)', type: 'text' },
      { key: 'area_breakdown', label: 'Area per Classification', type: 'text' },
      { key: 'tax_declarations_detail', label: 'Tax Declarations (Detail)', type: 'text' },
      { key: 'or_no', label: 'OR No.', type: 'text' },
      { key: 'date_issued', label: 'Date Issued', type: 'date' },
      { key: 'amount_paid', label: 'Amount Paid', type: 'number' },
      { key: 'remarks', label: 'Remarks (Zoning Administrator use only)', type: 'text' },
      { key: 'project_type', label: 'Project Description (certificate)', type: 'text' },
      { key: 'lc_no', label: 'Locational Clearance No. (certificate)', type: 'text' },
      { key: 'lc_approval_date', label: 'LC Date of Issue (certificate)', type: 'date' },
      { key: 'date_received', label: 'Date of Receipt', type: 'date' },
      { key: 'service_type', label: 'Service type', type: 'text' },
      { key: 'due_date', label: 'Due date', type: 'date' },
      { key: 'released_date', label: 'Date released', type: 'date' },
      { key: 'released_by_name', label: 'Released by', type: 'text' },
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
      {
        key: 'area_to_classify',
        label: 'Area to be Classified (sq. m.)',
        type: 'number',
        aliases: ['area to be classified', 'classified area'],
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
      { key: 'project_type', label: 'Project Description (certificate)', type: 'text', aliases: ['project description', 'type of project'] },
      { key: 'lc_no', label: 'Locational Clearance No. (certificate)', type: 'text', aliases: ['locational clearance no', 'lc no'] },
      { key: 'lc_approval_date', label: 'LC Date of Issue (certificate)', type: 'date', aliases: ['date of approval of lc', 'lc date'] },
    ],
  },

  monitoring: {
    key: 'monitoring',
    table: 'monitoring_records',
    label: 'Monitoring',
    plural: 'Monitoring Records',
    docLabel: 'Business Name',
    dateColumn: 'r.inspection_date',
    decisionColumn: null,
    zaField: null,
    // No Excel import, document number or collection for this registry.
    importable: false,
    docNumber: false,
    hasAmount: false,
    columns: [
      'inspection_date',
      'business_name',
      'business_owner',
      'barangay_id',
      'lot_no',
      'oct_tct_td_no',
      'decision',
      'remarks',
      'inspector_id',
      'source_module',
      'source_record_id',
      'source_doc_no',
      'follow_up_status',
      'follow_up_date',
      'conditions_json',
    ],
    fromSql: `FROM monitoring_records r
      LEFT JOIN barangays b ON b.id = r.barangay_id
      LEFT JOIN users ins ON ins.id = r.inspector_id
      LEFT JOIN users approval_au ON approval_au.id = r.approved_by
      LEFT JOIN locational_clearances slc ON r.source_module = 'lc' AND slc.id = r.source_record_id AND slc.deleted_at IS NULL
      LEFT JOIN zoning_certificates szc ON r.source_module = 'zc' AND szc.id = r.source_record_id AND szc.deleted_at IS NULL
      LEFT JOIN occupancy_permits sop ON r.source_module = 'op' AND sop.id = r.source_record_id AND sop.deleted_at IS NULL
      ${auditJoins}`,
    selectSql: `SELECT r.*, b.number AS brgy_no, b.name AS brgy_name, ins.name AS inspector_name,
      approval_au.name AS approval_by_name,
      COALESCE(slc.id, szc.id, sop.id) AS source_live_id,
      COALESCE(slc.doc_no, szc.doc_no, sop.doc_no) AS source_live_doc_no,
      COALESCE(slc.owner_name, szc.registered_owner, sop.owner_name) AS source_owner,
      COALESCE(slc.status, szc.status, sop.status) AS source_status,
      COALESCE(slc.doc_date, szc.date_issued, sop.date_issued) AS source_date,
      slc.decision AS source_decision,
      ${auditSelect}`,
    searchColumns: [
      'r.business_name',
      'r.business_owner',
      'r.lot_no',
      'r.oct_tct_td_no',
      'r.source_doc_no',
      'slc.doc_no',
      'szc.doc_no',
      'sop.doc_no',
      'slc.owner_name',
      'szc.registered_owner',
      'sop.owner_name',
      'b.name',
      'b.number',
      'ins.name',
    ],
    filterColumns: {
      decision: 'r.decision',
      barangay_id: 'r.barangay_id',
      inspector_id: 'r.inspector_id',
      follow_up_status: 'r.follow_up_status',
      source_module: 'r.source_module',
    },
    sortColumns: {
      date: 'r.inspection_date',
      business: 'r.business_name',
      owner: 'r.business_owner',
      location: 'b.number',
      decision: 'r.decision',
      inspector: 'ins.name',
      follow_up: 'r.follow_up_date',
      follow_up_status: 'r.follow_up_status',
      source: 'r.source_doc_no',
      updated: 'r.updated_at',
    },
    defaultSort: 'date',
    schema: monitoringSchema,
    draftSchema: monitoringDraftSchema,
    requiredFields: {
      inspection_date: 'Inspection Date',
      business_name: 'Business Name',
      business_owner: 'Business Owner',
      barangay_id: 'Location',
      inspector_id: 'Inspector',
      decision: 'Decision',
    },
    prepare(input, context = {}) {
      const data = { ...input }
      const raw = data.inspector_id
      const inspectorId =
        raw === undefined || raw === null || raw === ''
          ? context.user?.role === 'monitoring'
            ? context.user.id
            : null
          : Number(raw)
      if (inspectorId) {
        const account = db.prepare('SELECT id, role, status FROM users WHERE id = ?').get(inspectorId)
        if (!account || account.role !== 'monitoring' || account.status !== 'active') {
          throw new HttpError(422, 'Please check the highlighted fields.', {
            code: 'validation',
            fieldErrors: { inspector_id: 'Choose an active Monitoring account.' },
          })
        }
        data.inspector_id = Number(account.id)
      } else {
        data.inspector_id = null
      }

      const rawSourceModule =
        data.source_module === undefined || data.source_module === null || String(data.source_module).trim() === ''
          ? null
          : String(data.source_module).trim().toLowerCase()
      const rawSourceId =
        data.source_record_id === undefined ||
        data.source_record_id === null ||
        String(data.source_record_id).trim() === ''
          ? null
          : Number(data.source_record_id)
      if ((rawSourceModule && !rawSourceId) || (!rawSourceModule && rawSourceId)) {
        throw new HttpError(422, 'Please check the highlighted fields.', {
          code: 'validation',
          fieldErrors: { source_record_id: 'Choose both the record type and the record to link.' },
        })
      }
      if (rawSourceModule) {
        if (!MONITORING_SOURCE_MODULES.includes(rawSourceModule)) {
          throw new HttpError(422, 'Please check the highlighted fields.', {
            code: 'validation',
            fieldErrors: { source_module: 'Choose LC, ZC or OP.' },
          })
        }
        if (!Number.isInteger(rawSourceId) || rawSourceId <= 0) {
          throw new HttpError(422, 'Please check the highlighted fields.', {
            code: 'validation',
            fieldErrors: { source_record_id: 'Choose a valid record to link.' },
          })
        }
        const sourceTable =
          rawSourceModule === 'lc'
            ? 'locational_clearances'
            : rawSourceModule === 'zc'
              ? 'zoning_certificates'
              : 'occupancy_permits'
        const sourceRow = db
          .prepare(`SELECT id, doc_no FROM ${sourceTable} WHERE id = ? AND deleted_at IS NULL`)
          .get(rawSourceId)
        if (!sourceRow) {
          throw new HttpError(422, 'Please check the highlighted fields.', {
            code: 'validation',
            fieldErrors: { source_record_id: 'The selected record could not be found.' },
          })
        }
        data.source_module = rawSourceModule
        data.source_record_id = Number(sourceRow.id)
        data.source_doc_no = sourceRow.doc_no || null
      } else {
        data.source_module = null
        data.source_record_id = null
        data.source_doc_no = null
      }

      const rawFollowUpStatus =
        data.follow_up_status === undefined ||
        data.follow_up_status === null ||
        String(data.follow_up_status).trim() === ''
          ? null
          : String(data.follow_up_status).trim()
      if (rawFollowUpStatus && !FOLLOW_UP_STATUSES.includes(rawFollowUpStatus)) {
        throw new HttpError(422, 'Please check the highlighted fields.', {
          code: 'validation',
          fieldErrors: { follow_up_status: 'Choose a valid follow-up status.' },
        })
      }
      data.follow_up_status = rawFollowUpStatus
      data.follow_up_date =
        data.follow_up_date === undefined || data.follow_up_date === null || String(data.follow_up_date).trim() === ''
          ? null
          : String(data.follow_up_date).trim()
      data.conditions_json = serializeMonitoringConditions(data.conditions_json)
      return data
    },
    warn(record) {
      const warnings = []
      if (record.decision === 'Compliant' && record.follow_up_status === 'for_follow_up') {
        warnings.push('Marked Compliant while Follow-up Status is set to For follow-up.')
      }
      return warnings
    },
    exportColumns: [
      { key: 'inspection_date', label: 'Inspection Date', type: 'date' },
      { key: 'business_name', label: 'Business Name', type: 'text' },
      { key: 'business_owner', label: 'Business Owner', type: 'text' },
      { key: 'location', label: 'Location', type: 'text' },
      { key: 'lot_no', label: 'Lot No.', type: 'text' },
      { key: 'oct_tct_td_no', label: 'OCT/TCT/TD No.', type: 'text' },
      { key: 'decision', label: 'Decision', type: 'text' },
      { key: 'remarks', label: 'Remarks', type: 'text' },
      { key: 'inspector_name', label: 'Inspector', type: 'text' },
      { key: 'source_label', label: 'Monitored Record', type: 'text' },
      { key: 'follow_up_status_label', label: 'Follow-up Status', type: 'text' },
      { key: 'follow_up_date', label: 'Follow-up Date', type: 'date' },
      { key: 'conditions_text', label: 'Conditions', type: 'text' },
      ...auditExportColumns,
    ],
    importFields: [],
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

const comparableTaxClassifications = (value) =>
  (Array.isArray(value) ? value : [])
    .map((name) => (name === null || name === undefined ? '' : String(name).trim()))
    .filter(Boolean)

const comparableFloors = (rows) =>
  (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      floor_level: String(row?.floor_level ?? '').trim(),
      area: row?.area === null || row?.area === undefined || row?.area === '' ? null : Number(row.area),
    }))
    .filter((row) => row.floor_level !== '' || row.area !== null)

const comparableTaxDeclarations = (rows) =>
  (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      td_no: String(row?.td_no ?? '').trim(),
      classification: String(row?.classification ?? '').trim() || null,
      area: row?.area === null || row?.area === undefined || row?.area === '' ? null : Number(row.area),
    }))
    .filter((row) => row.td_no || row.classification || row.area !== null)

const comparableFor = (field, value, moduleKey = null) => {
  if (field === 'areas') return comparableAreas(value)
  if (field === 'tax_declaration_classifications') return comparableTaxClassifications(value)
  if (field === 'tax_declarations') return comparableTaxDeclarations(value)
  if (field === 'building_floors') return comparableFloors(value)
  if (field === 'conditions_json') {
    return moduleKey === 'monitoring' ? serializeMonitoringConditions(value) : serializeLcConditions(value)
  }
  return value
}

const sameValue = (a, b) =>
  Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a) === JSON.stringify(b) : String(a ?? '') === String(b ?? '')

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
    approved_at: approval ? row[approval.at] || null : null,
    approved_by: approval ? row[approval.by] ?? null : null,
    approved_by_name: approval ? row[approval.name] || null : null,
  }
  // The old QR preference is retired: the column stays in the database but is
  // no longer part of the API for any role.
  delete record.qr_generation_mode
  if (mod.key === 'op') record.manual_override = Boolean(row.manual_override)
  // A completed occupancy permit against this clearance turns the number red
  // in the registry and the record view.
  if (mod.key === 'lc') {
    record.op_count = Number(row.op_count || 0)
    record.conditions_json = serializeLcConditions(row.conditions_json)
  }
  if (mod.key === 'monitoring') {
    record.conditions_json = serializeMonitoringConditions(row.conditions_json)
    record.conditions_text = formatMonitoringConditionsText(row.conditions_json)
    record.follow_up_status_label = row.follow_up_status
      ? FOLLOW_UP_STATUS_LABELS[row.follow_up_status] || row.follow_up_status
      : ''
    const liveDocNo = row.source_live_doc_no || row.source_doc_no || null
    record.source_label =
      row.source_module && liveDocNo
        ? `${String(row.source_module).toUpperCase()} ${liveDocNo}`
        : row.source_module && row.source_record_id
          ? `${String(row.source_module).toUpperCase()} #${row.source_record_id}`
          : null
    record.source_missing = Boolean(row.source_module && row.source_record_id && !row.source_live_id)
    record.source_owner = row.source_owner || null
    record.source_status = row.source_status || null
    record.source_date = row.source_date || null
    record.source_decision = row.source_decision || null
    delete record.source_live_id
    delete record.source_live_doc_no
  }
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
  if (mod.taxClassifications) {
    const names = db
      .prepare('SELECT name FROM zc_tax_declaration_classifications WHERE zc_id = ? ORDER BY sort_order, id')
      .all(id)
      .map((row) => row.name)
    record.tax_declaration_classifications =
      names.length || !record.tax_declaration_classification ? names : [record.tax_declaration_classification]
    if (record.status === 'draft') record.missing_fields = missingFieldsFor(key, record)
  }
  if (mod.taxDeclarations) {
    record.tax_declarations = db
      .prepare('SELECT id, td_no, classification, area FROM zc_tax_declarations WHERE zc_id = ? ORDER BY sort_order, id')
      .all(id)
      .map((row) => ({
        id: Number(row.id),
        td_no: row.td_no,
        classification: row.classification || '',
        area: row.area === null || row.area === undefined ? null : Number(row.area),
      }))
  }
  if (mod.key === 'lc') {
    record.linked_permits = db
      .prepare(
        `SELECT id, doc_no, date_issued FROM occupancy_permits
          WHERE lc_id = ? AND deleted_at IS NULL AND status = 'complete'
          ORDER BY date_issued, id`,
      )
      .all(id)
    record.building_floors = db
      .prepare(
        `SELECT id, floor_level, area
           FROM lc_building_floors
          WHERE lc_id = ?
          ORDER BY sort_order, id`,
      )
      .all(id)
      .map((floor) => ({ id: Number(floor.id), floor_level: floor.floor_level, area: Number(floor.area || 0) }))
  }
  record.payments = paymentsFor(key, id)
  record.payment_warnings = duplicateOrWarnings(key, id, record.payments)
  record.service = serviceSummary(record)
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
  if (mod.importable !== false) {
    if (params.imported === '1' || params.imported === 1 || params.imported === true) {
      clauses.push('r.import_batch_id IS NOT NULL')
    }
    if (params.import_batch_id) {
      clauses.push('r.import_batch_id = ?')
      args.push(Number(params.import_batch_id))
    }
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
  if (mod.key === 'lc' && (params.withoutOp === '1' || params.withoutOp === 1 || params.withoutOp === true)) {
    clauses.push(
      `NOT EXISTS (SELECT 1 FROM occupancy_permits o WHERE o.lc_id = r.id AND o.deleted_at IS NULL AND o.status = 'complete')`,
    )
  }
  if (mod.key === 'monitoring' && (params.overdue === '1' || params.overdue === 1 || params.overdue === true)) {
    clauses.push(`r.follow_up_status = 'for_follow_up' AND r.follow_up_date IS NOT NULL AND r.follow_up_date < ?`)
    args.push(localDateIso())
  }
  return { where: clauses.join(' AND '), args }
}

/**
 * Numeric order for document numbers: year first, then the running number.
 * Numbers the parser cannot read (including a blank draft) stay at the end in
 * both directions instead of jumping to the top on a descending sort.
 */
function compareDocNumbers(key, left, right, direction = 1) {
  const a = parseDocNumber(key, left)
  const b = parseDocNumber(key, right)
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return direction * (a.year - b.year || a.number - b.number)
}

export function listRecords(key, params = {}, user = null) {
  const mod = MODULES[key]
  const { where, args } = buildWhere(mod, params, user)
  // Tab counters show the whole filtered set, not just the selected status tab.
  const summaryParams = { ...params }
  delete summaryParams.status
  delete summaryParams.mine
  if (mod.key === 'monitoring') {
    delete summaryParams.overdue
    delete summaryParams.follow_up_status
    delete summaryParams.decision
  }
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
  const today = localDateIso()
  const monitoringTotals =
    mod.key === 'monitoring'
      ? `,
         COALESCE(SUM(CASE WHEN r.follow_up_status = 'for_follow_up' THEN 1 ELSE 0 END), 0) AS for_follow_up,
         COALESCE(SUM(CASE WHEN r.follow_up_status = 'for_follow_up' AND r.follow_up_date IS NOT NULL AND r.follow_up_date < ? THEN 1 ELSE 0 END), 0) AS overdue,
         COALESCE(SUM(CASE WHEN ${completeOnly} AND r.decision = 'Non-compliant' THEN 1 ELSE 0 END), 0) AS non_compliant,
         COALESCE(SUM(CASE WHEN r.follow_up_status = 'resolved' THEN 1 ELSE 0 END), 0) AS resolved`
      : ''
  const monitoringTotalArgs = mod.key === 'monitoring' ? [today] : []
  const filtered = db
    .prepare(`SELECT COUNT(*) AS count ${mod.fromSql} WHERE ${where}`)
    .get(...args)
  const collectionTotal =
    mod.hasAmount === false
      ? '0 AS total_collection'
      : `COALESCE(SUM(CASE WHEN ${completeOnly} THEN r.amount_paid ELSE 0 END), 0) AS total_collection`
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(CASE WHEN ${completeOnly} THEN 1 ELSE 0 END), 0) AS complete_count,
              COALESCE(SUM(CASE WHEN r.status = 'draft' THEN 1 ELSE 0 END), 0) AS draft_count,
              ${collectionTotal},
              ${decisionTotals}${monitoringTotals}
         ${mod.fromSql} WHERE ${summaryWhere}`,
    )
    .get(...monitoringTotalArgs, ...summaryArgs)
  const total = Number(filtered.count)
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(1, requestedPage), pages)
  const direction = params.dir
    ? String(params.dir).toLowerCase() === 'asc'
      ? 'ASC'
      : 'DESC'
    : sortKey === 'doc_no'
      ? 'ASC'
      : 'DESC'
  // Document numbers are compared as year + running number, never as plain
  // text: 2026-9 comes before 2026-10 and 2026-050 before 2026-100. The numbers
  // are free-form, so the ordering happens here over the filtered set and the
  // page is sliced afterwards. Other columns keep sorting in SQL.
  const byDocNumber = sortKey === 'doc_no'
  let rows = db
    .prepare(
      `${mod.selectSql} ${mod.fromSql} WHERE ${where} ORDER BY ${mod.sortColumns[sortKey]} ${direction}, r.id ${direction}${
        byDocNumber ? ' LIMIT 20000' : ' LIMIT ? OFFSET ?'
      }`,
    )
    .all(...args, ...(byDocNumber ? [] : [pageSize, (page - 1) * pageSize]))
    .map((row) => redactRecord(key, serialize(mod, row), user))
  if (byDocNumber) {
    const sign = direction === 'ASC' ? 1 : -1
    rows.sort((left, right) => compareDocNumbers(key, left.doc_no, right.doc_no, sign) || left.id - right.id)
    rows = rows.slice((page - 1) * pageSize, page * pageSize)
  }
  const last =
    mod.docNumber === false
      ? null
      : db
          .prepare(
            `SELECT doc_no FROM ${mod.table} WHERE deleted_at IS NULL AND doc_no IS NOT NULL AND TRIM(doc_no) <> '' ORDER BY id DESC LIMIT 1`,
          )
          .get()
  if (['lc', 'op', 'zc'].includes(mod.key) && rows.length) {
    const ids = rows.map((row) => row.id)
    const viewRows = db
      .prepare(
        `SELECT v.record_id, u.name AS viewer_name, v.viewed_at
           FROM registry_views v
           LEFT JOIN users u ON u.id = v.user_id
          WHERE v.module = ? AND v.record_id IN (${ids.map(() => '?').join(', ')})
          ORDER BY v.viewed_at DESC, v.id DESC`,
      )
      .all(mod.key, ...ids)
    const latestByRecord = new Map()
    for (const viewRow of viewRows) {
      const recordId = Number(viewRow.record_id)
      const existing = latestByRecord.get(recordId)
      if (!existing) {
        latestByRecord.set(recordId, {
          viewer_name: viewRow.viewer_name || 'Monitoring user',
          viewed_at: viewRow.viewed_at,
          view_count: 1,
        })
      } else {
        existing.view_count += 1
      }
    }
    for (const row of rows) {
      const info = latestByRecord.get(Number(row.id))
      row.last_viewed_by_name = info?.viewer_name || null
      row.last_viewed_at = info?.viewed_at || null
      row.monitoring_view_count = info?.view_count || 0
    }
  }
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
      ...(mod.key === 'monitoring'
        ? {
            forFollowUp: Number(totals.for_follow_up || 0),
            overdue: Number(totals.overdue || 0),
            nonCompliant: Number(totals.non_compliant || 0),
            resolved: Number(totals.resolved || 0),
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
  if (mod.taxDeclarations && records.length) {
    const placeholders = records.map(() => '?').join(', ')
    const tdRows = db
      .prepare(
        `SELECT zc_id, td_no, classification, area
           FROM zc_tax_declarations
          WHERE zc_id IN (${placeholders})
          ORDER BY sort_order, id`,
      )
      .all(...records.map((record) => record.id))
    const grouped = new Map()
    for (const row of tdRows) {
      const list = grouped.get(row.zc_id) || []
      list.push({
        td_no: row.td_no,
        classification: row.classification || '',
        area: row.area === null || row.area === undefined ? null : Number(row.area),
      })
      grouped.set(row.zc_id, list)
    }
    for (const record of records) record.tax_declarations = grouped.get(record.id) || []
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

function saveTaxClassifications(zcId, names) {
  db.prepare('DELETE FROM zc_tax_declaration_classifications WHERE zc_id = ?').run(zcId)
  const insert = db.prepare(
    'INSERT INTO zc_tax_declaration_classifications (zc_id, name, sort_order) VALUES (?, ?, ?)',
  )
  let index = 0
  for (const value of names || []) {
    const name = String(value ?? '').trim()
    if (!name) continue
    insert.run(zcId, name, index++)
  }
}

function saveTaxDeclarations(zcId, rows) {
  db.prepare('DELETE FROM zc_tax_declarations WHERE zc_id = ?').run(zcId)
  const insert = db.prepare(
    `INSERT INTO zc_tax_declarations (zc_id, td_no, classification, area, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
  const stamp = nowIso()
  let index = 0
  for (const row of rows || []) {
    const tdNo = String(row?.td_no ?? '').trim()
    if (!tdNo) continue
    const classification = String(row?.classification ?? '').trim() || null
    const area = row?.area === null || row?.area === undefined || row?.area === '' ? null : Number(row.area)
    insert.run(zcId, tdNo, classification, Number.isFinite(area) ? area : null, index++, stamp, stamp)
  }
}

function saveBuildingFloors(lcId, floors) {
  db.prepare('DELETE FROM lc_building_floors WHERE lc_id = ?').run(lcId)
  const insert = db.prepare(
    'INSERT INTO lc_building_floors (lc_id, floor_level, area, sort_order) VALUES (?, ?, ?, ?)',
  )
  let index = 0
  for (const row of floors || []) {
    const level = String(row.floor_level ?? '').trim()
    const area = Number(row.area)
    if (!level || !Number.isFinite(area) || area < 0) continue
    insert.run(lcId, level, Math.round(area * 100) / 100, index++)
  }
}

function changedFields(mod, existing, data) {
  const changes = []
  for (const column of mod.columns) {
    // The single column is the joined summary of the repeatable rows.
    if (mod.taxClassifications && column === 'tax_declaration_classification') continue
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
  if (
    mod.taxClassifications &&
    JSON.stringify(existing.tax_declaration_classifications || []) !==
      JSON.stringify(data.tax_declaration_classifications || [])
  ) {
    changes.push({
      field: 'tax_declaration_classifications',
      oldValue: (existing.tax_declaration_classifications || []).join('; '),
      newValue: (data.tax_declaration_classifications || []).join('; '),
    })
  }
  if (
    mod.taxDeclarations &&
    data.tax_declarations !== undefined &&
    JSON.stringify(comparableTaxDeclarations(existing.tax_declarations || [])) !==
      JSON.stringify(comparableTaxDeclarations(data.tax_declarations || []))
  ) {
    changes.push({
      field: 'tax_declarations',
      oldValue: (existing.tax_declarations || []).map((r) => r.td_no).join('; '),
      newValue: (data.tax_declarations || []).map((r) => r.td_no).join('; '),
    })
  }
  return changes
}

function writeRecord(mod, id, data, { user, version, status, completedAt, completedBy, clearPresence = true }) {
  const now = nowIso()
  const assignments = mod.columns.map((column) => `${column} = ?`).join(', ')
  const docNoAssignment = mod.docNumber === false ? '' : ', doc_no_norm = ?'
  db.prepare(
    `UPDATE ${mod.table}
        SET ${assignments}${docNoAssignment}, status = ?, completed_at = ?, completed_by = ?,
            version = ?, updated_by = ?, updated_at = ?${clearPresence ? ', editing_by = NULL, editing_at = NULL' : ''}
      WHERE id = ? AND deleted_at IS NULL`,
  ).run(
    ...mod.columns.map((column) => toDb(data[column])),
    ...(mod.docNumber === false ? [] : [normalizeDocNo(data.doc_no) || null]),
    status,
    completedAt,
    completedBy,
    version,
    user.id,
    now,
    id,
  )
  if (mod.areas) saveAreas(id, data.areas)
  if (mod.taxClassifications) saveTaxClassifications(id, data.tax_declaration_classifications)
  if (mod.taxDeclarations && data.tax_declarations !== undefined) saveTaxDeclarations(id, data.tax_declarations)
  if (mod.floors && data.building_floors !== undefined) saveBuildingFloors(id, data.building_floors)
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
  if (key === 'op' && status === 'complete') assertOpLinkForCompletion(data)
  const normalized = mod.docNumber === false ? null : normalizeDocNo(data.doc_no)
  const duplicate = mod.docNumber === false ? null : findDuplicate(mod, normalized)
  if (duplicate) throw duplicateError(duplicate)

  const id = tx(() => {
    const now = nowIso()
    const columns = [...mod.columns]
    const values = mod.columns.map((column) => toDb(data[column]))
    if (mod.docNumber !== false) {
      columns.push('doc_no_norm')
      values.push(normalized || null)
    }
    columns.push('status', 'completed_at', 'completed_by', 'version', 'created_by', 'updated_by', 'created_at', 'updated_at')
    values.push(
      status,
      status === 'complete' ? now : null,
      status === 'complete' ? user.id : null,
      1,
      user.id,
      user.id,
      now,
      now,
    )
    if (options.importBatchId || input.import_batch_id) {
      columns.push('import_batch_id')
      values.push(Number(options.importBatchId || input.import_batch_id))
    }
    const info = db
      .prepare(`INSERT INTO ${mod.table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...values)
    const recordId = Number(info.lastInsertRowid)
    if (mod.areas) saveAreas(recordId, data.areas)
    if (mod.taxClassifications) saveTaxClassifications(recordId, data.tax_declaration_classifications)
    if (mod.taxDeclarations && data.tax_declarations !== undefined) saveTaxDeclarations(recordId, data.tax_declarations)
    if (mod.floors && data.building_floors !== undefined) saveBuildingFloors(recordId, data.building_floors)
    syncDueDate(key, recordId, user)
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
    ? mod.prepare(
      {
        ...inputWithZa,
        lc_id: input.lc_id === undefined ? existing.lc_id : input.lc_id,
      },
      { user, existing },
    )
    : inputWithZa
  const data = parseStoredRecord(key, existing, prepared)
  const nextStatus = existing.status === 'complete' ? 'complete' : deriveStatus(key, data)
  if (key === 'op' && nextStatus === 'complete' && existing.status !== 'complete') assertOpLinkForCompletion(data)

  const normalized = normalizeDocNo(data.doc_no)
  const duplicate = mod.docNumber === false ? null : findDuplicate(mod, normalized, id)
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
    syncDueDate(key, id, user)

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
  const allowed = new Set([
    ...mod.columns,
    ...(mod.areas ? ['areas'] : []),
    ...(mod.taxClassifications ? ['tax_declaration_classifications'] : []),
    ...(mod.taxDeclarations ? ['tax_declarations'] : []),
    ...(mod.floors ? ['building_floors'] : []),
  ])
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
    const current = comparableFor(field, existing[field], key)
    const from = comparableFor(field, change.from, key)
    const to = comparableFor(field, change.to, key)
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
  const duplicate = mod.docNumber === false ? null : findDuplicate(mod, normalizeDocNo(data.doc_no), id)
  if (duplicate) throw duplicateError(duplicate)

  tx(() => {
    const current = getRecord(key, id)
    if (!current) throw new HttpError(404, `${mod.label} not found.`)
    for (const [field, change] of Object.entries(applied)) {
      const live = comparableFor(field, current[field], key)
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
    if (key === 'op' && derived === 'complete' && current.status !== 'complete') assertOpLinkForCompletion(data)
    const nextStatus = current.status === 'complete' ? 'complete' : derived
    writeRecord(mod, id, data, {
      user,
      version: Number(current.version) + 1,
      status: nextStatus,
      completedAt: nextStatus === 'complete' ? current.completed_at || nowIso() : null,
      completedBy: nextStatus === 'complete' ? current.completed_by || user.id : null,
    })
    syncDueDate(key, id, user)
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
  } else if (applied.or_no || applied.or_date || applied.amount_paid) {
    reconcilePayments(key, id, {})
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
  if (!approval) throw new HttpError(404, `${mod.label} records do not require Zoning Administrator approval.`)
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

/**
 * Release a finished record at the counter. This is deliberately separate from
 * a record edit: an approved record is locked for editing but must still be
 * releasable, so `assertClearanceEditable` is never called here.
 *
 * `version` is optional: a release cannot overwrite another person's field
 * edits, and a double click is already stopped by `already_released`.
 */
export function releaseRecord(key, id, input, user) {
  const mod = MODULES[key]
  if (!mod) throw new HttpError(404, 'Record type not found.')
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  if (existing.status !== 'complete') {
    throw new HttpError(422, `Complete the ${mod.label} before releasing it.`, { code: 'record_incomplete' })
  }
  if (existing.released_date) {
    throw new HttpError(409, 'This record has already been released.', { code: 'already_released' })
  }

  const today = localDateIso()
  let releasedDate = today
  if (input?.released_date !== undefined && input?.released_date !== null && String(input.released_date).trim() !== '') {
    if (!isZa(user)) {
      throw new HttpError(403, 'Only the Zoning Administrator can enter a release date other than today.', {
        code: 'forbidden',
      })
    }
    releasedDate = String(input.released_date).trim()
    const fieldErrors = {}
    if (!parseIsoDate(releasedDate)) fieldErrors.released_date = 'Use a valid date.'
    else if (releasedDate > today) fieldErrors.released_date = 'The release date cannot be in the future.'
    else if (existing.date_received && releasedDate < existing.date_received) {
      fieldErrors.released_date = 'The release date cannot be earlier than the date of receipt.'
    } else {
      const documentDate = key === 'lc' ? existing.doc_date : existing.date_issued
      if (documentDate && releasedDate < documentDate) {
        fieldErrors.released_date = 'The release date cannot be earlier than the document date.'
      }
    }
    if (Object.keys(fieldErrors).length) {
      throw new HttpError(422, 'Please check the release date.', { code: 'validation', fieldErrors })
    }
  }

  return tx(() => {
    const current = db
      .prepare(`SELECT version, released_date FROM ${mod.table} WHERE id = ? AND deleted_at IS NULL`)
      .get(id)
    if (!current) throw new HttpError(404, `${mod.label} not found.`)
    if (current.released_date) {
      throw new HttpError(409, 'This record has already been released.', { code: 'already_released' })
    }
    if (input?.version !== undefined) assertVersion(input, current, existing)
    const now = nowIso()
    db.prepare(
      `UPDATE ${mod.table}
          SET released_date = ?, released_by = ?, version = version + 1,
              updated_by = ?, updated_at = ?, editing_by = NULL, editing_at = NULL
        WHERE id = ? AND deleted_at IS NULL`,
    ).run(releasedDate, user.id, user.id, now, id)
    recordAudit({
      entityType: key,
      entityId: id,
      action: 'release',
      field: 'released_date',
      newValue: releasedDate,
      userId: user.id,
    })
    return { record: getRecord(key, id) }
  })
}

/** Undo a release by mistake. Zoning Administrator only, always with a reason. */
export function unreleaseRecord(key, id, input, user) {
  if (!isZa(user)) {
    throw new HttpError(403, 'Only the Zoning Administrator can undo a release.', { code: 'forbidden' })
  }
  const mod = MODULES[key]
  if (!mod) throw new HttpError(404, 'Record type not found.')
  const existing = getRecord(key, id)
  if (!existing) throw new HttpError(404, `${mod.label} not found.`)
  const reason = String(input?.reason ?? '').trim().slice(0, 500)
  if (!reason) {
    throw new HttpError(422, 'Enter the reason for undoing the release.', {
      code: 'validation',
      fieldErrors: { reason: 'Required' },
    })
  }
  if (!existing.released_date) {
    throw new HttpError(422, 'This record has not been released.', { code: 'not_released' })
  }
  return tx(() => {
    const current = db
      .prepare(`SELECT version, released_date FROM ${mod.table} WHERE id = ? AND deleted_at IS NULL`)
      .get(id)
    if (!current) throw new HttpError(404, `${mod.label} not found.`)
    if (input?.version !== undefined) assertVersion(input, current, existing)
    db.prepare(
      `UPDATE ${mod.table}
          SET released_date = NULL, released_by = NULL, version = version + 1, updated_by = ?, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL`,
    ).run(user.id, nowIso(), id)
    recordAudit({
      entityType: key,
      entityId: id,
      action: 'unrelease',
      field: 'released_date',
      oldValue: current.released_date,
      newValue: reason,
      userId: user.id,
    })
    return { record: getRecord(key, id) }
  })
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
