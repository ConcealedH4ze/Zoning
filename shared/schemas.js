import { z } from 'zod'

const reqText = (max = 200) =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v)),
    z.string().trim().min(1, 'Required').max(max, 'Too long'),
  )

const optText = (max = 4000) =>
  z
    .preprocess((v) => (v === null || v === undefined ? '' : String(v)), z.string().trim().max(max, 'Too long'))
    .transform((v) => (v === '' ? null : v))

const reqDate = () =>
  z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v).trim()),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'),
  )

const optDate = () =>
  z
    .preprocess(
      (v) => (v === null || v === undefined ? '' : String(v).trim()),
      z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'),
    )
    .transform((v) => (v === '' ? null : v))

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

/** Roles a person may choose for themselves when registering. */
export const SELF_REGISTER_ROLES = ['encoder', 'monitoring', 'za']

export const QR_GENERATION_MODES = ['on_complete', 'during_draft']

/**
 * When the record's QR code becomes available. This is a preference, not a
 * status: a draft QR never makes a record valid.
 */
const qrMode = () =>
  z.preprocess(
    (v) => (v === undefined || v === null || v === '' ? 'on_complete' : v),
    z.enum(QR_GENERATION_MODES, {
      errorMap: () => ({ message: 'Choose when the QR code is generated.' }),
    }),
  )

/* ------------------------------------------------------------------- LC */

const lcFields = {
  doc_date: reqDate(),
  doc_no: reqText(120),
  owner_name: reqText(200),
  barangay_id: reqId('Select a barangay'),
  classification_id: reqId('Select a classification'),
  land_area: money(true),
  lot_no: optText(120),
  building_coverage: money(),
  project_type: optText(200),
  // Option A: ZA records the decision after submission, so completion never
  // requires it. ZA-only writes are still guarded on the server.
  decision: optDecision(),
  special_conditions: optText(4000),
  or_no: optText(80),
  or_date: optDate(),
  amount_paid: money(),
  remarks: optText(4000),
  inspection_remarks: optText(4000),
  qr_generation_mode: qrMode(),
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
  })

const lcDraftFields = {
  doc_date: optDate(),
  doc_no: optText(120),
  owner_name: optText(200),
  barangay_id: optId(),
  classification_id: optId(),
  land_area: money(),
  lot_no: optText(120),
  building_coverage: money(),
  project_type: optText(200),
  decision: optDecision(),
  special_conditions: optText(4000),
  or_no: optText(80),
  or_date: optDate(),
  amount_paid: money(),
  remarks: optText(4000),
  inspection_remarks: optText(4000),
  qr_generation_mode: qrMode(),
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
  })

/* ------------------------------------------------------------------- OP */

export const opCompleteSchema = z
  .object({
    doc_no: reqText(120),
    date_issued: reqDate(),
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
    qr_generation_mode: qrMode(),
    version: version(),
  })
  .superRefine((value, ctx) => {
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
    qr_generation_mode: qrMode(),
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

export const zcCompleteSchema = z.object({
  doc_no: reqText(120),
  registered_owner: reqText(200),
  lot_no: optText(120),
  oct_tct_td_no: optText(120),
  total_area: money(true),
  barangay_id: reqId('Select a barangay'),
  tax_declaration_classification: optText(120),
  existing_classification_id: optId(),
  or_no: optText(80),
  date_issued: reqDate(),
  amount_paid: money(),
  remarks: optText(4000),
  areas: z.array(zcAreaComplete).max(40).default([]),
  qr_generation_mode: qrMode(),
  version: version(),
})

export const zcDraftSchema = z
  .object({
    doc_no: optText(120),
    registered_owner: optText(200),
    lot_no: optText(120),
    oct_tct_td_no: optText(120),
    total_area: money(),
    barangay_id: optId(),
    tax_declaration_classification: optText(120),
    existing_classification_id: optId(),
    or_no: optText(80),
    date_issued: optDate(),
    amount_paid: money(),
    remarks: optText(4000),
    areas: z.array(zcAreaDraft).max(40).default([]),
    qr_generation_mode: qrMode(),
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
