import { z } from 'zod'
import {
  FOLLOW_UP_STATUSES,
  MONITORING_SOURCE_MODULES,
  serializeMonitoringConditions,
} from './monitoringConditions.js'
import { SERVICE_TYPES } from './serviceClock.js'

const reqText = (max = 200) =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v)),
    z.string().trim().min(1, 'Required').max(max, 'Too long'),
  )

const optText = (max = 4000) =>
  z
    .preprocess((v) => (v === null || v === undefined ? '' : String(v)), z.string().trim().max(max, 'Too long'))
    .transform((v) => (v === '' ? null : v))

/** A date the calendar actually has, so 2026-02-30 is not accepted. */
const isCalendarDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  // Date.UTC maps years 0–99 to 1900+, so reject them instead of misreading.
  if (year < 100) return false
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  )
}

const reqDate = () =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v).trim()),
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')
      .refine(isCalendarDate, 'Use a valid date'),
  )

const optDate = () =>
  z
    .preprocess(
      (v) => (v === null || v === undefined ? '' : String(v).trim()),
      z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'),
    )
    .transform((v) => (v === '' ? null : v))
    .refine((v) => v === null || isCalendarDate(v), 'Use a valid date')

const money = (required = false) =>
  z.preprocess(
    (v) => {
      if (v === '' || v === null || v === undefined) return required ? undefined : null
      const n = Number(typeof v === 'string' ? v.replace(/[₱,\s]/g, '') : v)
      return Number.isFinite(n) ? n : v
    },
    required
      ? z
          .number({ required_error: 'Required', invalid_type_error: 'Enter a number' })
          .finite()
          .min(0, 'Must be 0 or more')
      : z
          .number({ invalid_type_error: 'Enter a number' })
          .finite()
          .min(0, 'Must be 0 or more')
          .nullable(),
  )

const reqId = (message = 'Required') =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
    z.number({ required_error: message, invalid_type_error: message }).int().positive(message),
  )

const optId = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z.number().int().positive().nullable(),
  )

const decision = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : v),
    z.enum(['Granted', 'Denied'], { required_error: 'Select a decision', invalid_type_error: 'Select a decision' }),
  )

const optDecision = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : v),
    z.enum(['Granted', 'Denied'], { invalid_type_error: 'Select a decision' }).nullable(),
  )

const flag = () => z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean())
const version = () => z.coerce.number().int().optional()

/** The ARTA transaction class. Optional: an untracked record keeps a null clock. */
const optServiceType = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : String(v).trim()),
    z
      .enum(SERVICE_TYPES, { invalid_type_error: 'Choose a service type' })
      .nullable(),
  )

/** Today in the office's own calendar, so a date is never judged by UTC. */
const todayIso = () => {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const notFuture = (value, ctx, field, label) => {
  if (value && value > todayIso()) {
    ctx.addIssue({ code: 'custom', path: [field], message: `${label} cannot be in the future.` })
  }
}

/** Roles a person may choose for themselves when registering. */
export const SELF_REGISTER_ROLES = ['encoder', 'monitoring', 'za']

/* ------------------------------------------------------------------- LC */

const lcFloorSchema = z.object({
  floor_level: reqText(80),
  area: money(true),
})

const lcFields = {
  doc_date: reqDate(),
  date_received: optDate(),
  service_type: optServiceType(),
  doc_no: reqText(120),
  owner_name: reqText(200),
  applicant_address: optText(240),
  corporation_name: optText(200),
  corporation_address: optText(240),
  right_over_land: optText(120),
  barangay_id: reqId('Select a barangay'),
  classification_id: reqId('Select a classification'),
  land_area: money(true),
  lot_no: optText(120),
  oct_tct_td_no: optText(120),
  building_coverage: money(),
  total_building_area: money(),
  gross_area: money(),
  building_floors: z.array(lcFloorSchema).max(50).optional(),
  project_type: optText(200),
  // Option A: ZA records the decision after submission, so completion never
  // requires it. ZA-only writes are still guarded on the server.
  decision: optDecision(),
  special_conditions: optText(4000),
  conditions_json: optText(10000),
  or_no: optText(80),
  or_date: optDate(),
  amount_paid: money(),
  remarks: optText(4000),
  inspection_remarks: optText(4000),
  version: version(),
}

export const lcCompleteSchema = z
  .object(lcFields)
  .superRefine((value, ctx) => {
    if (value.or_date && value.doc_date && value.or_date < value.doc_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['or_date'],
        message: 'OR date cannot be earlier than the application date.',
      })
    }
    if (value.date_received && value.doc_date && value.date_received > value.doc_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['date_received'],
        message: 'The date of receipt cannot be later than the date of issue.',
      })
    }
    if (!(Number(value.land_area) > 0)) {
      ctx.addIssue({ code: 'custom', path: ['land_area'], message: 'The land area must be more than 0.' })
    }
    notFuture(value.doc_date, ctx, 'doc_date', 'The date of issue')
  })

const lcDraftFields = {
  doc_date: optDate(),
  date_received: optDate(),
  service_type: optServiceType(),
  doc_no: optText(120),
  owner_name: optText(200),
  applicant_address: optText(240),
  corporation_name: optText(200),
  corporation_address: optText(240),
  right_over_land: optText(120),
  barangay_id: optId(),
  classification_id: optId(),
  land_area: money(),
  lot_no: optText(120),
  oct_tct_td_no: optText(120),
  building_coverage: money(),
  total_building_area: money(),
  gross_area: money(),
  building_floors: z.array(lcFloorSchema).max(50).optional(),
  project_type: optText(200),
  decision: optDecision(),
  special_conditions: optText(4000),
  conditions_json: optText(10000),
  or_no: optText(80),
  or_date: optDate(),
  amount_paid: money(),
  remarks: optText(4000),
  inspection_remarks: optText(4000),
  version: version(),
}

export const lcDraftSchema = z
  .object(lcDraftFields)
  .superRefine((value, ctx) => {
    if (!value.doc_no && !value.owner_name) {
      ctx.addIssue({
        code: 'custom',
        path: ['owner_name'],
        message: 'Enter a document number or an owner name to save a draft.',
      })
    }
    if (value.or_date && value.doc_date && value.or_date < value.doc_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['or_date'],
        message: 'OR date cannot be earlier than the application date.',
      })
    }
    if (value.date_received && value.doc_date && value.date_received > value.doc_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['date_received'],
        message: 'The date of receipt cannot be later than the date of issue.',
      })
    }
  })

/* ------------------------------------------------------------------- OP */

export const opCompleteSchema = z
  .object({
    doc_no: reqText(120),
    date_issued: reqDate(),
    date_received: optDate(),
    service_type: optServiceType(),
    owner_name: reqText(200),
    lc_id: optId(),
    manual_override: flag(),
    lc_no: optText(120),
    lc_approval_date: optDate(),
    lc_project_type: optText(200),
    lc_special_conditions: optText(2000),
    or_no: optText(80),
    or_date: optDate(),
    amount_paid: money(),
    za_comment: optText(4000),
    version: version(),
  })
  .superRefine((value, ctx) => {
    notFuture(value.date_issued, ctx, 'date_issued', 'The date issued')
    if (value.date_received && value.date_issued && value.date_received > value.date_issued) {
      ctx.addIssue({
        code: 'custom',
        path: ['date_received'],
        message: 'The date of receipt cannot be later than the date issued.',
      })
    }
    if (value.or_date && value.date_issued && value.or_date < value.date_issued) {
      ctx.addIssue({
        code: 'custom',
        path: ['or_date'],
        message: 'OR date cannot be earlier than the date issued.',
      })
    }
    if (!value.lc_id && !value.lc_no) {
      ctx.addIssue({
        code: 'custom',
        path: ['lc_no'],
        message: 'Select a Locational Clearance or enter the LC number.',
      })
    }
  })

export const opDraftSchema = z
  .object({
    doc_no: optText(120),
    date_issued: optDate(),
    date_received: optDate(),
    service_type: optServiceType(),
    owner_name: optText(200),
    lc_id: optId(),
    manual_override: flag(),
    lc_no: optText(120),
    lc_approval_date: optDate(),
    lc_project_type: optText(200),
    lc_special_conditions: optText(2000),
    or_no: optText(80),
    or_date: optDate(),
    amount_paid: money(),
    za_comment: optText(4000),
    version: version(),
  })
  .superRefine((value, ctx) => {
    if (!value.doc_no && !value.owner_name) {
      ctx.addIssue({
        code: 'custom',
        path: ['owner_name'],
        message: 'Enter a document number or an owner name to save a draft.',
      })
    }
    if (value.date_received && value.date_issued && value.date_received > value.date_issued) {
      ctx.addIssue({
        code: 'custom',
        path: ['date_received'],
        message: 'The date of receipt cannot be later than the date issued.',
      })
    }
    if (value.or_date && value.date_issued && value.or_date < value.date_issued) {
      ctx.addIssue({
        code: 'custom',
        path: ['or_date'],
        message: 'OR date cannot be earlier than the date issued.',
      })
    }
  })

/* ------------------------------------------------------------------- ZC */

const zcAreaComplete = z.object({
  classification_id: reqId('Select a classification'),
  area: money(true),
})

const zcAreaDraft = z.object({
  classification_id: optId(),
  area: money(),
})

const zcTaxDeclaration = z.object({
  td_no: reqText(120),
  classification: optText(200),
  area: money(),
})

export const zcCompleteSchema = z.object({
  doc_no: reqText(120),
  registered_owner: reqText(200),
  date_received: optDate(),
  service_type: optServiceType(),
  lot_no: optText(120),
  oct_tct_td_no: optText(120),
  total_area: money(true),
  area_to_classify: money(),
  barangay_id: reqId('Select a barangay'),
  tax_declaration_classification: optText(120),
  tax_declaration_classifications: z.array(optText(200)).max(40).default([]),
  existing_classification_id: optId(),
  project_type: optText(200),
  lc_no: optText(120),
  lc_approval_date: optDate(),
  or_no: optText(80),
  date_issued: reqDate(),
  amount_paid: money(),
  remarks: optText(4000),
      areas: z.array(zcAreaComplete).max(40).default([]),
    tax_declarations: z.array(zcTaxDeclaration).max(20).optional(),
    version: version(),
  })
  .superRefine((value, ctx) => {
    if (!(Number(value.total_area) > 0)) {
      ctx.addIssue({ code: 'custom', path: ['total_area'], message: 'The total area must be more than 0.' })
    }
    const hasTarget = value.area_to_classify !== null && value.area_to_classify !== undefined
    if (hasTarget && !(Number(value.area_to_classify) > 0)) {
      ctx.addIssue({ code: 'custom', path: ['area_to_classify'], message: 'The area to be classified must be more than 0.' })
    }
    if (hasTarget && Number(value.total_area) > 0 && Number(value.area_to_classify) > Number(value.total_area) + 0.009) {
      ctx.addIssue({
        code: 'custom',
        path: ['area_to_classify'],
        message: 'The area to be classified cannot be bigger than the total area.',
      })
    }
    value.areas.forEach((row, index) => {
      if (!(Number(row.area) > 0)) {
        ctx.addIssue({ code: 'custom', path: ['areas', index, 'area'], message: 'Every area must be more than 0.' })
      }
    })
    if (value.areas.length && Number(value.total_area) > 0) {
      const target = hasTarget ? Number(value.area_to_classify) : Number(value.total_area)
      const sum = value.areas.reduce((total, row) => total + Number(row.area || 0), 0)
      if (Math.abs(sum - target) > 0.009) {
        ctx.addIssue({
          code: 'custom',
          path: ['areas'],
          message: `The area per classification adds up to ${sum.toFixed(2)} sq. m., not ${target.toFixed(2)} sq. m.`,
        })
      }
    }
    notFuture(value.date_issued, ctx, 'date_issued', 'The date issued')
    if (value.date_received && value.date_issued && value.date_received > value.date_issued) {
      ctx.addIssue({
        code: 'custom',
        path: ['date_received'],
        message: 'The date of receipt cannot be later than the date issued.',
      })
    }
  })

export const zcDraftSchema = z
  .object({
    doc_no: optText(120),
    registered_owner: optText(200),
    date_received: optDate(),
    service_type: optServiceType(),
    lot_no: optText(120),
    oct_tct_td_no: optText(120),
    total_area: money(),
    area_to_classify: money(),
    barangay_id: optId(),
    tax_declaration_classification: optText(120),
    tax_declaration_classifications: z.array(optText(200)).max(40).default([]),
    existing_classification_id: optId(),
    project_type: optText(200),
    lc_no: optText(120),
    lc_approval_date: optDate(),
    or_no: optText(80),
    date_issued: optDate(),
    amount_paid: money(),
    remarks: optText(4000),
    areas: z.array(zcAreaDraft).max(40).default([]),
    tax_declarations: z.array(zcTaxDeclaration).max(20).optional(),
    version: version(),
  })
  .superRefine((value, ctx) => {
    if (!value.doc_no && !value.registered_owner) {
      ctx.addIssue({
        code: 'custom',
        path: ['registered_owner'],
        message: 'Enter a document number or an owner name to save a draft.',
      })
    }
    if (value.date_received && value.date_issued && value.date_received > value.date_issued) {
      ctx.addIssue({
        code: 'custom',
        path: ['date_received'],
        message: 'The date of receipt cannot be later than the date issued.',
      })
    }
  })

/* ------------------------------------------------------------- Monitoring */

const monitoringDecision = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : v),
    z.enum(['Compliant', 'Non-compliant'], {
      required_error: 'Select a result',
      invalid_type_error: 'Select a result',
    }),
  )

const optMonitoringDecision = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : v),
    z.enum(['Compliant', 'Non-compliant'], { invalid_type_error: 'Select a result' }).nullable(),
  )

const optMonitoringSourceModule = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : String(v).trim().toLowerCase()),
    z.enum(MONITORING_SOURCE_MODULES, { invalid_type_error: 'Choose LC, ZC or OP' }).nullable(),
  )

const optFollowUpStatus = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : String(v).trim()),
    z.enum(FOLLOW_UP_STATUSES, { invalid_type_error: 'Choose a valid follow-up status' }).nullable(),
  )

const monitoringConditionsField = () =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? '[]' : serializeMonitoringConditions(v)),
    z.string().max(40000, 'Too long'),
  )

function validateMonitoringExtras(value, ctx) {
  const hasModule = Boolean(value.source_module)
  const hasRecordId = value.source_record_id !== null && value.source_record_id !== undefined
  if (hasModule !== hasRecordId) {
    ctx.addIssue({
      code: 'custom',
      path: [hasModule ? 'source_record_id' : 'source_module'],
      message: 'Choose both the record type and the record to link.',
    })
  }
  if (value.follow_up_status === 'for_follow_up' && !value.follow_up_date) {
    ctx.addIssue({
      code: 'custom',
      path: ['follow_up_date'],
      message: 'Enter a follow-up date when status is For follow-up.',
    })
  }
  if (value.follow_up_status === 'resolved' && !value.follow_up_date) {
    ctx.addIssue({
      code: 'custom',
      path: ['follow_up_date'],
      message: 'Enter the date resolved.',
    })
  }
  if (value.follow_up_date && value.inspection_date && value.follow_up_date < value.inspection_date) {
    ctx.addIssue({
      code: 'custom',
      path: ['follow_up_date'],
      message: 'Follow-up date cannot be before the inspection date.',
    })
  }
}

/**
 * A business inspection by the Monitoring staff. Decision and Remarks are
 * ordinary fields here: the inspector records the result, unlike the ZA-only
 * Decision and Remarks of the LC, OP and ZC modules.
 */
export const monitoringSchema = z
  .object({
    inspection_date: reqDate(),
    business_name: reqText(200),
    business_owner: reqText(200),
    barangay_id: reqId('Select a barangay'),
    lot_no: optText(120),
    oct_tct_td_no: optText(120),
    decision: monitoringDecision(),
    remarks: optText(4000),
    inspector_id: reqId('Select the inspector'),
    source_module: optMonitoringSourceModule(),
    source_record_id: optId(),
    source_doc_no: optText(120),
    follow_up_status: optFollowUpStatus(),
    follow_up_date: optDate(),
    conditions_json: monitoringConditionsField(),
    version: version(),
  })
  .superRefine((value, ctx) => {
    notFuture(value.inspection_date, ctx, 'inspection_date', 'The inspection date')
    validateMonitoringExtras(value, ctx)
  })

export const monitoringDraftSchema = z
  .object({
    inspection_date: optDate(),
    business_name: optText(200),
    business_owner: optText(200),
    barangay_id: optId(),
    lot_no: optText(120),
    oct_tct_td_no: optText(120),
    decision: optMonitoringDecision(),
    remarks: optText(4000),
    inspector_id: optId(),
    source_module: optMonitoringSourceModule(),
    source_record_id: optId(),
    source_doc_no: optText(120),
    follow_up_status: optFollowUpStatus(),
    follow_up_date: optDate(),
    conditions_json: monitoringConditionsField(),
    version: version(),
  })
  .superRefine((value, ctx) => {
    if (!value.business_name && !value.business_owner) {
      ctx.addIssue({
        code: 'custom',
        path: ['business_name'],
        message: 'Enter a business name or owner name to save a draft.',
      })
    }
    validateMonitoringExtras(value, ctx)
  })

/* ----------------------------------------------------------------- exports */

// The original names remain the strict, completion schemas for compatibility.
export const lcSchema = lcCompleteSchema
export const opSchema = opCompleteSchema
export const zcSchema = zcCompleteSchema

export const SCHEMAS = {
  lc: { complete: lcCompleteSchema, draft: lcDraftSchema },
  op: { complete: opCompleteSchema, draft: opDraftSchema },
  zc: { complete: zcCompleteSchema, draft: zcDraftSchema },
  monitoring: { complete: monitoringSchema, draft: monitoringDraftSchema },
}

/** Turn a ZodError into a { field: message } map for inline display. */
export function fieldErrorsFrom(zodError) {
  const errors = {}
  for (const issue of zodError.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_'
    if (!errors[key]) errors[key] = issue.message
  }
  return errors
}
