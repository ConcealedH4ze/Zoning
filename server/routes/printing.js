import express from 'express'
import { requireAuth, requireRecordAccess } from '../auth.js'
import { baseUrlFor } from '../config.js'
import { getRecord } from '../modules.js'
import { DOCUMENT_PAGES } from '../../shared/certificateOfficers.js'
import { certificateDocumentIssues } from '../certificateDocuments.js'
import { resolveForDocument } from '../signatories.js'
import { HttpError, parseId, wrap } from '../util.js'
import {
  MODULE_NAMES,
  defaultPrinter,
  layoutFor,
  previewFields,
  printFilename,
  printLogFor,
  recordPrint,
  renderDocumentPdf,
  renderPdfResolved,
} from '../printing.js'

const router = express.Router()
router.use(requireAuth, requireRecordAccess)

const MODULES = ['lc', 'zc', 'op']
const canTune = (user) => user.role === 'za'

function requireModule(value) {
  if (!MODULES.includes(value)) throw new HttpError(404, 'Unknown record type.')
  return value
}

function recordFor(module, id) {
  const record = getRecord(module, parseId(id))
  if (!record) throw new HttpError(404, 'Record not found.')
  return record
}

/** What the print dialog needs to explain the full certificate before printing. */
function documentPreview(module, record, user) {
  if (!DOCUMENT_PAGES[module]) return null
  const resolved = resolveForDocument(module, record, { user })
  const issues = certificateDocumentIssues(module, record)
  const slots = resolved.slots.map((slot) => ({
    slot: slot.slot,
    label: slot.label,
    office: slot.office,
    officeLabel: slot.officeLabel,
    required: slot.required,
    term: slot.term,
    hasDraft: Boolean(slot.hasDraft),
    overridden: slot.overridden,
    warning: slot.warning,
  }))
  return {
    date: resolved.date,
    page: DOCUMENT_PAGES[module],
    slots,
    // Only the ZA may choose a different term, so nobody else receives the list.
    options: canTune(user)
      ? resolved.slots.map((slot) => ({
          slot: slot.slot,
          label: slot.label,
          officeLabel: slot.officeLabel,
          terms: slot.options,
        }))
      : [],
    warnings: [...issues.warnings, ...resolved.warnings],
    blockers: [...issues.blockers, ...(resolved.blocked ? [resolved.blockReason] : [])],
    blocked: issues.blockers.length > 0 || resolved.blocked,
  }
}

router.get(
  '/:module/:id/preview',
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    const record = recordFor(module, req.params.id)
    const layout = layoutFor(module)
    const printer = defaultPrinter()
    const logs = printLogFor(module, record.id)
    res.json({
      module,
      moduleLabel: MODULE_NAMES[module],
      record: {
        id: record.id,
        doc_no: record.doc_no,
        status: record.status,
        owner_name: record.owner_name,
        registered_owner: record.registered_owner,
      },
      layout,
      printer,
      fields: previewFields(module, record, layout, printer, req.user),
      document: documentPreview(module, record, req.user),
      printCount: logs.length,
      lastPrint: logs[0] || null,
      canReprint: true,
      canTune: canTune(req.user),
    })
  }),
)

router.post(
  '/:module/:id/pdf',
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    const record = recordFor(module, req.params.id)
    const layout = layoutFor(module)
    const printer = defaultPrinter()
    const previous = printLogFor(module, record.id).length
    const isReprint = previous > 0
    const reason = String(req.body?.reason || '').trim().slice(0, 500)
    const hasDocument = Boolean(DOCUMENT_PAGES[module])
    const mode = hasDocument ? 'document' : 'full'
    let pdf
    let signatories = null
    const baseUrl = baseUrlFor(req)
    if (hasDocument) {
      const overrides = req.body?.signatories && typeof req.body.signatories === 'object' ? req.body.signatories : {}
      const rendered = await renderDocumentPdf(module, record, { printer, user: req.user, overrides, baseUrl })
      pdf = rendered.pdf
      signatories = rendered.resolved.slots
    } else {
      pdf = await renderPdfResolved(module, record, { layout, printer, user: req.user, mode, baseUrl })
    }
    recordPrint(module, record.id, { user: req.user, printer, isReprint, reason, layout, mode, signatories })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${printFilename(module, record)}"`)
    res.send(pdf)
  }),
)

/**
 * Same document, without a print-log row. The dialog embeds this PDF so what
 * the office sees is exactly what the printer receives.
 */
router.get(
  '/:module/:id/preview.pdf',
  wrap(async (req, res) => {
    const module = requireModule(req.params.module)
    const record = recordFor(module, req.params.id)
    if (!DOCUMENT_PAGES[module]) throw new HttpError(422, 'This document type has no full certificate.')
    const printer = defaultPrinter()
    const overrides = {
      recommending: req.query.recommending,
      approving: req.query.approving,
      issuer: req.query.issuer,
    }
    const { pdf } = await renderDocumentPdf(module, record, {
      printer,
      user: req.user,
      overrides,
      baseUrl: baseUrlFor(req),
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="preview-${module}.pdf"`)
    res.send(pdf)
  }),
)

export default router
