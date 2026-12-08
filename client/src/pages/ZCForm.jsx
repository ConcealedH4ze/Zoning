import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Plus, Trash2 } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { cx, formatNumber, todayISO } from '../lib/format.js'
import { mergeRemoteFields, useRecordAutosave, useRecordLive } from '../lib/live.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useFocusParam } from '../lib/useFocusParam.js'
import { Alert, Button, DraftAttentionProvider, Field, Input, Select, SkeletonBlock, StatusBadge, Textarea } from '../components/ui.jsx'
import { DocField, MoneyInput, NumberInput } from '../components/FormFields.jsx'
import { BarangayPicker } from '../components/BarangayPicker.jsx'
import FormLayout, { FormSection } from '../components/FormLayout.jsx'
import ConflictDialog from '../components/ConflictDialog.jsx'
import { ZaFieldLock, ZaFieldLockProvider, useZaFieldLock } from '../components/ZaFieldLock.jsx'
import { AutosaveStatus, DraftBanner, REQUIRED_FINISHED_MESSAGE } from '../components/DraftStatus.jsx'
import PaymentRows from '../components/PaymentRows.jsx'
import ServiceClockSection from '../components/ServiceClockSection.jsx'

const config = MODULES.zc
const fieldLabels = { ...config.missingFieldLabels, areas: 'Area per Classification' }

// Non-ZA fields that a ZA must confirm before changing a saved value.
const LOCK_FIELDS = [
  'doc_no',
  'registered_owner',
  'date_received',
  'lot_no',
  'oct_tct_td_no',
  'total_area',
  'area_to_classify',
  'barangay_id',
  'existing_classification_id',
  'project_type',
  'lc_no',
  'lc_approval_date',
  'or_no',
  'date_issued',
  'amount_paid',
]

let areaSequence = 0
const keptSum = (areas) =>
  areas.reduce((sum, area) => sum + (Number(String(area.area).replace(/[,\s]/g, '')) || 0), 0)
const newArea = (classification = '', area = '', saved = false) => ({
  key: `area-${++areaSequence}`,
  classification_id: classification ? String(classification) : '',
  area,
  saved,
})

let taxSequence = 0
const newTaxClassification = (name = '', saved = false) => ({
  key: `tax-${++taxSequence}`,
  name,
  saved,
})

let taxDeclarationSequence = 0
const newTaxDeclaration = (tdNo = '', classification = '', area = '', saved = false) => ({
  key: `td-${++taxDeclarationSequence}`,
  td_no: tdNo,
  classification,
  area,
  saved,
})

const emptyForm = () => ({
  doc_no: '',
  registered_owner: '',
  date_received: '',
  service_type: '',
  lot_no: '',
  oct_tct_td_no: '',
  tax_declarations: [],
  total_area: '',
  area_to_classify: '',
  barangay_id: '',
  tax_declaration_classifications: [newTaxClassification()],
  existing_classification_id: '',
  project_type: '',
  lc_no: '',
  lc_approval_date: '',
  or_no: '',
  payments: [{ or_no: '', or_date: '', amount: '' }],
  date_issued: todayISO(),
  amount_paid: '',
  remarks: '',
  areas: [newArea()],
})

function toForm(record) {
  return {
    doc_no: record.doc_no || '',
    registered_owner: record.registered_owner || '',
    date_received: record.date_received || '',
    service_type: record.service_type || '',
    lot_no: record.lot_no || '',
    oct_tct_td_no: record.oct_tct_td_no || '',
    tax_declarations: Array.isArray(record.tax_declarations) && record.tax_declarations.length
      ? record.tax_declarations.map((row) =>
        newTaxDeclaration(
          row.td_no || '',
          row.classification || '',
          row.area === null || row.area === undefined ? '' : Number(row.area).toFixed(2),
          true,
        ),
      )
      : record.oct_tct_td_no
        ? [newTaxDeclaration(record.oct_tct_td_no, record.tax_declaration_classification || '', '', true)]
        : [],
    total_area:
      record.total_area !== null && record.total_area !== undefined ? Number(record.total_area).toFixed(2) : '',
    area_to_classify:
      record.area_to_classify !== null && record.area_to_classify !== undefined
        ? Number(record.area_to_classify).toFixed(2)
        : '',
    barangay_id: record.barangay_id ? String(record.barangay_id) : '',
    tax_declaration_classifications: (() => {
      const names =
        Array.isArray(record.tax_declaration_classifications) && record.tax_declaration_classifications.length
          ? record.tax_declaration_classifications
          : record.tax_declaration_classification
            ? [record.tax_declaration_classification]
            : []
      return names.length
        ? names.map((name) => newTaxClassification(name, true))
        : [newTaxClassification()]
    })(),
    existing_classification_id: record.existing_classification_id ? String(record.existing_classification_id) : '',
    project_type: record.project_type || '',
    lc_no: record.lc_no || '',
    lc_approval_date: record.lc_approval_date || '',
    payments:
      Array.isArray(record.payments) && record.payments.length
        ? record.payments.map((row) => ({
          or_no: row.or_no || '',
          or_date: row.or_date || '',
          amount: row.amount === null || row.amount === undefined ? '' : Number(row.amount).toFixed(2),
        }))
        : [
          {
            or_no: record.or_no || '',
            or_date: record.or_date || '',
            amount:
              record.amount_paid === null || record.amount_paid === undefined
                ? ''
                : Number(record.amount_paid).toFixed(2),
          },
        ],
    or_no: record.or_no || '',
    date_issued: record.date_issued || (record.status === 'draft' ? '' : todayISO()),
    amount_paid:
      record.amount_paid !== null && record.amount_paid !== undefined ? Number(record.amount_paid).toFixed(2) : '',
    remarks: record.remarks || '',
    areas: record.areas?.length
      ? record.areas.map((area) => newArea(area.classification_id, Number(area.area).toFixed(2), true))
      : [newArea()],
  }
}

function focusFirst(errors) {
  const key = Object.keys(errors)[0]
  if (!key) return
  const id = key === 'barangay_id' ? 'barangay_number' : key.split('.')[0]
  const element = document.getElementById(id)
  if (element) {
    element.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setTimeout(() => element.focus({ preventScroll: true }), 120)
  }
}

export default function ZCForm({ embedded = false, onClose }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { permissions } = useAuth()
  const canViewZa = Boolean(permissions?.canViewZaFields)
  const canEditZa = Boolean(permissions?.canEditZaFields)

  const [recordId, setRecordId] = useState(id || null)
  const [form, setForm] = useState(emptyForm)
  const [source, setSource] = useState(null)
  const approvalLocked = Boolean(source?.approved_at && !canEditZa)
  const [lookups, setLookups] = useState({ barangays: [], classifications: [] })
  const [lastDocNo, setLastDocNo] = useState(null)
  const [loading, setLoading] = useState(Boolean(id))
  useFocusParam(loading)
  const [errors, setErrors] = useState({})
  const [duplicate, setDuplicate] = useState(null)
  const [conflict, setConflict] = useState(null)
  const [liveNotice, setLiveNotice] = useState(null)
  const [autosaveEnabled, setAutosaveEnabled] = useState(true)
  const [barangayDirty, setBarangayDirty] = useState(false)
  const barangayRef = useRef(null)
  const formRef = useRef(form)
  const sourceRef = useRef(source)
  const openedExisting = useRef(Boolean(id))
  formRef.current = form
  sourceRef.current = source

  const zaLock = useZaFieldLock({
    enabled: canViewZa && openedExisting.current,
    source,
    recordId,
    fields: LOCK_FIELDS,
  })

  useEffect(() => {
    let alive = true
    api
      .get('/lookups')
      .then((result) => {
        if (alive) setLookups(result)
      })
      .catch(() => { })
    return () => {
      alive = false
    }
  }, [])

  useLiveRefresh(['settings'], () => {
    api
      .get('/lookups')
      .then((result) => setLookups(result))
      .catch(() => {})
  })

  useEffect(() => {
    let alive = true
    if (id) {
      setLoading(true)
      api
        .get(`/zc/${id}`)
        .then((result) => {
          if (!alive) return
          setSource(result.record)
          setRecordId(result.record.id)
          setForm(toForm(result.record))
        })
        .catch((error) => {
          toast(error.message, 'error')
          navigate('/zc', { replace: true })
        })
        .finally(() => {
          if (alive) setLoading(false)
        })
    } else {
      setLoading(false)
      setSource(null)
      setRecordId(null)
      api
        .get('/zc?pageSize=10')
        .then((result) => {
          if (alive) setLastDocNo(result.lastDocNo)
        })
        .catch(() => { })
    }
    return () => {
      alive = false
    }
  }, [id, navigate, toast])

  const update = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }))
    setErrors((current) => ({ ...current, [key]: undefined }))
    if (key === 'doc_no') {
      setDuplicate(null)
      // Changing a rejected number must let saving start again.
      if (duplicate) setAutosaveEnabled(true)
    }
  }

  const updateArea = (index, key, value) => {
    setForm((current) => ({
      ...current,
      areas: current.areas.map((area, position) => (position === index ? { ...area, [key]: value } : area)),
    }))
    setErrors((current) => {
      const next = { ...current }
      delete next[`areas.${index}.${key}`]
      delete next[`areas.${index}.classification_id`]
      delete next[`areas.${index}.area`]
      return next
    })
  }

  const removeArea = (index) => {
    setForm((current) => ({ ...current, areas: current.areas.filter((_, position) => position !== index) }))
    setErrors((current) => {
      const next = {}
      for (const [key, value] of Object.entries(current)) {
        if (!key.startsWith('areas.')) next[key] = value
      }
      return next
    })
  }

  const updateTaxClassification = (index, value) => {
    setForm((current) => ({
      ...current,
      tax_declaration_classifications: current.tax_declaration_classifications.map((row, position) =>
        position === index ? { ...row, name: value } : row,
      ),
    }))
  }

  const removeTaxClassification = (index) => {
    setForm((current) => ({
      ...current,
      tax_declaration_classifications: current.tax_declaration_classifications.filter(
        (_, position) => position !== index,
      ),
    }))
  }

  const cleanAreas = form.areas
    .filter((area) => String(area.classification_id) !== '' || String(area.area).trim() !== '')
    .map((area) => ({
      classification_id: area.classification_id === '' ? null : area.classification_id,
      area: String(area.area).trim() === '' ? null : area.area,
    }))

  const cleanTaxClassifications = form.tax_declaration_classifications
    .map((row) => String(row.name).trim())
    .filter(Boolean)

  const stripZa = (data) => {
    if (canViewZa) return data
    const next = { ...data }
    for (const key of config.zaFields) delete next[key]
    return next
  }

  const cleanTaxDeclarations = form.tax_declarations
    .filter((row) => String(row.td_no).trim() !== '' || String(row.classification).trim() !== '' || String(row.area).trim() !== '')
    .map((row) => ({
      td_no: String(row.td_no ?? '').trim(),
      classification: String(row.classification ?? '').trim() || null,
      area: String(row.area ?? '').trim() === '' ? null : row.area,
    }))

  const payload = (() => {
    const { version: _version, or_no: _orNo, amount_paid: _amountPaid, oct_tct_td_no: _oct, ...fields } = form
    return stripZa({
      ...fields,
      areas: cleanAreas,
      tax_declaration_classifications: cleanTaxClassifications,
      tax_declarations: cleanTaxDeclarations,
    })
  })()

  const applyRemote = (remote) => {
    const remoteForm = toForm(remote)
    const result = mergeRemoteFields(sourceRef.current, formRef.current, remoteForm)
    setForm(result.form)
    setSource(remote)
    if (result.dirty.length) {
      setLiveNotice({
        by: remote.updated_by_name,
        fields: result.dirty.map((field) => fieldLabels[field] || field),
      })
      setAutosaveEnabled(false)
    } else {
      setLiveNotice(null)
    }
  }

  const editors = useRecordLive({
    moduleKey: 'zc',
    recordId,
    enabled: Boolean(recordId),
    source,
    onRemote: applyRemote,
  })

  const handleSource = (record) => {
    const previous = sourceRef.current
    setSource(record)
    setDuplicate(null)
    setErrors((current) => (current.doc_no ? { ...current, doc_no: undefined } : current))
    if (record.status === 'complete' && previous?.status !== 'complete') {
      toast(
        canViewZa
          ? 'All needed fields are filled. This record is complete.'
          : 'All needed fields are filled. Sent to the Zoning Administrator.',
        'info',
      )
    }
  }

  const { state: autosave, flush } = useRecordAutosave({
    moduleKey: 'zc',
    recordId,
    source,
    payload,
    enabled: Boolean(autosaveEnabled) && !barangayDirty && !approvalLocked,
    identityFields: ['doc_no', 'registered_owner'],
    onSource: handleSource,
    onCreated: (record) => {
      setRecordId(record.id)
      setSource(record)
      window.history.replaceState(null, '', `/zc/${record.id}/edit`)
    },
    onConflict: (data) => {
      setConflict(data)
      setAutosaveEnabled(false)
    },
    onError: (error) => {
      if (error.data?.code === 'duplicate_doc_no') {
        setDuplicate(error.data)
        setErrors({ doc_no: 'This number already exists.' })
        return
      }
      if (error.data?.code === 'required_field_empty') {
        const fields = error.data.missing_fields || Object.keys(error.data.fieldErrors || {})
        const nextErrors = {}
        for (const field of fields) nextErrors[field] = REQUIRED_FINISHED_MESSAGE
        setErrors(nextErrors)
        focusFirst(nextErrors)
        return
      }
      if (error.data?.fieldErrors) {
        const nextErrors = {}
        for (const [field, message] of Object.entries(error.data.fieldErrors)) {
          nextErrors[field] =
            message === 'Required' ? 'This is needed to finish the record. Please fill it in.' : message
        }
        setErrors(nextErrors)
        focusFirst(nextErrors)
      }
    },
  })

  const reload = async () => {
    if (!recordId) return
    try {
      const result = await api.get(`/zc/${recordId}`)
      setSource(result.record)
      setForm(toForm(result.record))
      setConflict(null)
      setLiveNotice(null)
      setDuplicate(null)
      setAutosaveEnabled(true)
      toast('Latest version loaded.', 'info')
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  const keepMine = async () => {
    if (!recordId) return
    try {
      const result = await api.get(`/zc/${recordId}`)
      setSource(result.record)
      setForm((current) => ({ ...current, version: result.record.version }))
      setConflict(null)
      setLiveNotice(null)
      setAutosaveEnabled(true)
      toast('Your values are kept. Review them and save when ready.', 'info')
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  // A finishing step that saves pending changes before it closes the form.
  const done = async () => {
    if (approvalLocked) {
      toast('This certificate is approved. Only the Zoning Administrator can edit it.', 'error')
      return
    }
    if (barangayDirty && barangayRef.current) {
      const resolved = await barangayRef.current.resolve({ quiet: false })
      if (!resolved?.ok) {
        toast('Finish the barangay first: confirm it or correct it.', 'error')
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    if (!autosaveEnabled) {
      toast('Resolve the message above before finishing.', 'error')
      return
    }
    const saved = await flush()
    if (!saved?.ok) {
      toast('Some changes are not saved yet. Check the message in the footer.', 'error')
      return
    }
    const targetId = saved.record?.id || recordId
    toast('Everything is saved.')
    if (embedded) {
      onClose?.()
      return
    }
    navigate(targetId ? `/zc/${targetId}` : '/zc')
  }

  const areaSum = keptSum(form.areas)
  const totalArea = Number(String(form.total_area).replace(/[,\s]/g, '')) || 0
  const isCustomClassified = String(form.area_to_classify ?? '').trim() !== ''
  const classifiedTarget = Number(String(isCustomClassified ? form.area_to_classify : form.total_area).replace(/[,\s]/g, '')) || 0
  const classifiedExceedsTotal = totalArea > 0 && classifiedTarget > totalArea + 0.009
  const hasAreaRows = form.areas.some((area) => String(area.area).trim() !== '')
  const mismatch = hasAreaRows && Math.abs(areaSum - classifiedTarget) > 0.009
  const classificationOptions = lookups.classifications.filter(
    (item) => item.active || String(item.id) === String(form.existing_classification_id),
  )
  const isComplete = source?.status === 'complete'
  const softWarnings = []
  if (String(form.total_area).trim() !== '' && totalArea === 0) {
    softWarnings.push('The total area is 0 square meters. Please check this number.')
  }
  if (classifiedExceedsTotal) {
    softWarnings.push(
      `Area to be classified (${formatNumber(classifiedTarget)} sq. m.) exceeds Total Area (${formatNumber(
        totalArea,
      )} sq. m.).`,
    )
  }
  if (hasAreaRows && mismatch) {
    softWarnings.push(
      `The classified areas add up to ${formatNumber(areaSum)} sq. m., but the area to be classified is ${formatNumber(
        classifiedTarget,
      )} sq. m. Please check both.`,
    )
  }
  if (form.date_issued && form.date_issued > todayISO()) {
    softWarnings.push('The issue date is in the future. Please check the year.')
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <SkeletonBlock className="h-4 w-32" />
        <SkeletonBlock className="h-8 w-72" />
        <SkeletonBlock className="h-56 w-full" />
        <SkeletonBlock className="h-64 w-full" />
      </div>
    )
  }

  return (
    <ZaFieldLockProvider value={zaLock}>
      <DraftAttentionProvider fields={source?.missing_fields || []}>
        <FormLayout
          embedded={embedded}
          disabled={approvalLocked}
          backTo={recordId ? `/zc/${recordId}` : '/zc'}
          backLabel={recordId ? source?.doc_no || 'Untitled draft' : 'Zoning Certificates'}
          eyebrow="Zoning Certificate"
          title={recordId ? `Edit ${source?.doc_no || 'untitled draft'}` : 'New Zoning Certificate'}
          subtitle={
            recordId
              ? isComplete
                ? 'Changes are recorded in the audit trail. Saving checks for edits made by others.'
                : 'This is a shared draft. Encode the certificate now and finish the area breakdown later.'
              : 'Start typing. A draft is created automatically, and anyone on the records team can finish it.'
          }
          meta={
            <>
              <DraftBanner
                record={source}
                config={config}
                editors={editors}
                notice={liveNotice}
                onReload={reload}
                canViewZa={canViewZa}
              />
              {!source ? (
                <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                  Enter a document number or registered owner to start the draft. Areas can be added later.
                </p>
              ) : null}
            </>
          }
          onSubmit={(event) => event.preventDefault()}
          footer={
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <StatusBadge
                  status={source?.status || 'draft'}
                  label={isComplete ? (canViewZa ? 'Complete' : 'Sent to ZA') : 'Not finished yet'}
                />
                <AutosaveStatus
                  state={autosave}
                  disabled={!autosaveEnabled || barangayDirty || approvalLocked}
                  pausedLabel={
                    approvalLocked ? 'Read-only while this certificate is approved' : 'Saving is paused until this part is finished'
                  }
                />
              </div>
              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <Button
                  variant="secondary"
                  onClick={() => (embedded ? onClose?.() : navigate(recordId ? `/zc/${recordId}` : '/zc'))}
                >
                  Close
                </Button>
                <Button variant="primary" onClick={done} disabled={approvalLocked}>
                  Done
                </Button>
              </div>
            </>
          }
        >
          <FormSection title="Certificate" description="The certificate number, issue date and registered owner.">
            <ZaFieldLock field="doc_no" label="Zoning Certificate No.">
              <DocField
                modulePath="/zc"
                label="Zoning Certificate No."
                value={form.doc_no}
                onChange={(value) => update('doc_no', value)}
                error={errors.doc_no}
                lastDocNo={lastDocNo}
                duplicate={duplicate}
              />
            </ZaFieldLock>
            <Field
              label="Date Issued"
              htmlFor="date_issued"
              required
              error={errors.date_issued}
              help="The date the certificate was issued, e.g. 05 Nov 2026."
            >
              <ZaFieldLock field="date_issued" label="Date Issued">
                <Input
                  id="date_issued"
                  type="date"
                  value={form.date_issued}
                  invalid={Boolean(errors.date_issued)}
                  onChange={(event) => update('date_issued', event.target.value)}
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Registered Owner"
              htmlFor="registered_owner"
              required
              error={errors.registered_owner}
              help="The owner named on the certificate, e.g. Juan Dela Cruz."
            >
              <ZaFieldLock field="registered_owner" label="Registered Owner">
                <Input
                  id="registered_owner"
                  value={form.registered_owner}
                  invalid={Boolean(errors.registered_owner)}
                  onChange={(event) => update('registered_owner', event.target.value)}
                />
              </ZaFieldLock>
            </Field>
          </FormSection>

          <ServiceClockSection
            moduleKey="zc"
            form={form}
            source={source}
            disabled={approvalLocked}
            onField={(field, value) => update(field, value)}
            onChanged={reload}
          />

          <FormSection title="Property" description="Title, location and classification of the property.">
            <Field
              label="Lot No."
              htmlFor="lot_no"
              error={errors.lot_no}
              help="The lot number from the title, e.g. 1234-A."
            >
              <ZaFieldLock field="lot_no" label="Lot No.">
                <Input id="lot_no" value={form.lot_no} onChange={(event) => update('lot_no', event.target.value)} />
              </ZaFieldLock>
            </Field>
            <Field
              label="Tax Declarations (OCT / TCT / TD)"

            >
              {form.tax_declarations.length ? (
                <div className="space-y-2">
                  {form.tax_declarations.map((row, index) => {
                    const tdError = errors[`tax_declarations.${index}.td_no`]
                    const areaError = errors[`tax_declarations.${index}.area`]
                    return (
                      <div
                        key={row.key}
                        className="grid gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px_36px]"
                      >
                        <label className="block">
                          <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">TD / Title No.</span>
                          <Input
                            id={index === 0 ? 'oct_tct_td_no' : undefined}
                            aria-label={`Tax declaration number ${index + 1}`}
                            value={row.td_no}
                            invalid={Boolean(tdError)}
                            placeholder="e.g. T-39207"
                            onChange={(event) => {
                              const nextVal = event.target.value
                              setForm((current) => ({
                                ...current,
                                tax_declarations: current.tax_declarations.map((item, pos) =>
                                  pos === index ? { ...item, td_no: nextVal } : item,
                                ),
                              }))
                              setErrors((current) => ({ ...current, [`tax_declarations.${index}.td_no`]: undefined }))
                            }}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">Classification</span>
                          <Input
                            aria-label={`Tax declaration classification ${index + 1}`}
                            list="zc-classifications"
                            autoComplete="off"
                            value={row.classification}
                            placeholder="Optional"
                            onChange={(event) => {
                              const nextVal = event.target.value
                              setForm((current) => ({
                                ...current,
                                tax_declarations: current.tax_declarations.map((item, pos) =>
                                  pos === index ? { ...item, classification: nextVal } : item,
                                ),
                              }))
                            }}
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">Area (sq. m.)</span>
                          <NumberInput
                            aria-label={`Tax declaration area ${index + 1}`}
                            value={row.area}
                            invalid={Boolean(areaError)}
                            onChange={(nextVal) => {
                              setForm((current) => ({
                                ...current,
                                tax_declarations: current.tax_declarations.map((item, pos) =>
                                  pos === index ? { ...item, area: nextVal } : item,
                                ),
                              }))
                              setErrors((current) => ({ ...current, [`tax_declarations.${index}.area`]: undefined }))
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          className="icon-btn self-end text-[var(--danger)]"
                          onClick={() =>
                            setForm((current) => ({
                              ...current,
                              tax_declarations: current.tax_declarations.filter((_, pos) => pos !== index),
                            }))
                          }
                          aria-label={`Remove tax declaration ${index + 1}`}
                          title="Remove tax declaration"
                        >
                          <Trash2 size={14} />
                        </button>
                        {tdError || areaError ? (
                          <p className="field-error sm:col-span-4">{tdError || areaError}</p>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-3 text-[12.5px] text-[var(--ink-3)]">
                  No tax declarations added yet. Click below to add one or more OCT / TCT / TD numbers.
                </p>
              )}
              <div className="mt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      tax_declarations: [...current.tax_declarations, newTaxDeclaration()],
                    }))
                  }
                >
                  <Plus size={13} /> Add tax declaration
                </Button>
              </div>
            </Field>
            <Field
              label="Total Area (sq. m.)"
              htmlFor="total_area"
              required
              error={errors.total_area}
              help="The total area in square meters, as written on the certificate, e.g. 250."
            >
              <ZaFieldLock field="total_area" label="Total Area">
                <NumberInput
                  id="total_area"
                  value={form.total_area}
                  invalid={Boolean(errors.total_area)}
                  onChange={(value) => update('total_area', value)}
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Property Location"
              htmlFor="barangay_number"
              required
              help="The barangay where the property is. Type the number or the name, then choose a suggestion."
            >
              <ZaFieldLock field="barangay_id" label="Property Location">
                <BarangayPicker
                  ref={barangayRef}
                  value={form.barangay_id}
                  barangays={lookups.barangays}
                  error={errors.barangay_id}
                  onSelect={(nextId) => {
                    setForm((current) => ({ ...current, barangay_id: nextId }))
                    setErrors((current) => ({ ...current, barangay_id: undefined }))
                  }}
                  onLookupsChange={(next) => setLookups((current) => ({ ...current, barangays: next }))}
                  onDirtyChange={setBarangayDirty}
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Classification in the Tax Declaration"
              hint="Free text, with suggestions from the classification list."
              help="The classifications written on the tax declaration, e.g. Residential. Add one row for each."
            >
              <div className="space-y-2">
                {form.tax_declaration_classifications.map((row, index) => (
                  <ZaFieldLock
                    key={row.key}
                    field={row.key}
                    label={`Classification in the Tax Declaration row ${index + 1}`}
                    saved={row.saved}
                  >
                    <div className="grid grid-cols-[minmax(0,1fr)_36px] items-start gap-2">
                      <Input
                        aria-label={`Classification in the tax declaration row ${index + 1}`}
                        list="zc-classifications"
                        autoComplete="off"
                        value={row.name}
                        onChange={(event) => updateTaxClassification(index, event.target.value)}
                      />
                      <button
                        type="button"
                        className="icon-btn mt-1.5"
                        onClick={() => removeTaxClassification(index)}
                        aria-label={`Remove classification row ${index + 1}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </ZaFieldLock>
                ))}
              </div>
              <div className="mt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      tax_declaration_classifications: [
                        ...current.tax_declaration_classifications,
                        newTaxClassification(),
                      ],
                    }))
                  }
                >
                  <Plus size={13} /> Add classification
                </Button>
              </div>
              <datalist id="zc-classifications">
                {lookups.classifications.map((item) => (
                  <option key={item.id} value={item.name} />
                ))}
              </datalist>
            </Field>
            <Field
              label="Existing Classification (per Zoning Ordinance)"
              htmlFor="existing_classification_id"
              error={errors.existing_classification_id}
              help="The classification in the Zoning Ordinance, chosen from the list."
            >
              <ZaFieldLock field="existing_classification_id" label="Existing Classification">
                <Select
                  id="existing_classification_id"
                  value={form.existing_classification_id}
                  onChange={(event) => update('existing_classification_id', event.target.value)}
                >
                  <option value="">Select classification…</option>
                  {classificationOptions.map((item) => (
                    <option key={item.id} value={String(item.id)}>
                      {item.name}
                      {item.active ? '' : ' (inactive)'}
                    </option>
                  ))}
                </Select>
              </ZaFieldLock>
            </Field>
          </FormSection>

          <FormSection
            title="Certificate details"
            description="These words appear in the certification paragraph. They can be filled later; the certificate prints blanks until they are."
          >
            <Field
              label="Project Description"
              htmlFor="project_type"
              error={errors.project_type}
              help="As written in the certification, e.g. One Residential Garage, Store and Office."
            >
              <ZaFieldLock field="project_type" label="Project Description">
                <Input
                  id="project_type"
                  value={form.project_type}
                  invalid={Boolean(errors.project_type)}
                  onChange={(event) => update('project_type', event.target.value)}
                />
              </ZaFieldLock>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Locational Clearance No."
                htmlFor="lc_no"
                error={errors.lc_no}
                help="The LC number quoted in the certification."
              >
                <ZaFieldLock field="lc_no" label="Locational Clearance No.">
                  <Input
                    id="lc_no"
                    value={form.lc_no}
                    invalid={Boolean(errors.lc_no)}
                    onChange={(event) => update('lc_no', event.target.value)}
                  />
                </ZaFieldLock>
              </Field>
              <Field
                label="LC Date of Issue"
                htmlFor="lc_approval_date"
                error={errors.lc_approval_date}
                help="The date the quoted Locational Clearance was issued."
              >
                <ZaFieldLock field="lc_approval_date" label="LC Date of Issue">
                  <Input
                    id="lc_approval_date"
                    type="date"
                    value={form.lc_approval_date}
                    invalid={Boolean(errors.lc_approval_date)}
                    onChange={(event) => update('lc_approval_date', event.target.value)}
                  />
                </ZaFieldLock>
              </Field>
            </div>
          </FormSection>

          <FormSection
            title="Area per Classification"
            description="One row per classification. Syncs with Total Area by default, or adjust Area to be Classified for partial-lot certification."
          >
            <Field
              label="Area to be Classified (sq. m.)"
              htmlFor="area_to_classify"
              error={errors.area_to_classify}
              hint={
                classifiedExceedsTotal ? undefined : 'Auto-syncs with Total Area unless edited for partial-lot classification.'
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-48">
                  <ZaFieldLock field="area_to_classify" label="Area to be Classified">
                    <NumberInput
                      id="area_to_classify"
                      value={isCustomClassified ? form.area_to_classify : form.total_area}
                      invalid={Boolean(errors.area_to_classify)}
                      onChange={(value) => update('area_to_classify', value)}
                    />
                  </ZaFieldLock>
                </div>
                {isCustomClassified ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => update('area_to_classify', '')}
                  >
                    Sync with Total Area
                  </button>
                ) : null}
              </div>
              {classifiedExceedsTotal ? (
                <p className="hint text-[var(--warn)]">
                  Area to be classified exceeds Total Area ({formatNumber(totalArea)} sq. m.). You can still save, but please check both numbers.
                </p>
              ) : null}
            </Field>

            <div className="hidden grid-cols-[minmax(0,1fr)_120px_64px_36px] gap-2 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)] sm:grid">
              <span>Classification</span>
              <span>Area (sq. m.)</span>
              <span className="text-right">Share</span>
              <span />
            </div>
            <div className="space-y-2">
              {form.areas.map((area, index) => {
                const used = new Set(
                  form.areas
                    .filter((row, position) => position !== index && row.classification_id !== '')
                    .map((row) => String(row.classification_id)),
                )
                const classError = errors[`areas.${index}.classification_id`]
                const areaError = errors[`areas.${index}.area`]
                const rowArea = Number(String(area.area ?? '').replace(/[,\s]/g, '')) || 0
                const shareText =
                  classifiedTarget > 0 && rowArea > 0 ? `${((rowArea / classifiedTarget) * 100).toFixed(1)}%` : '—'
                return (
                  <div key={area.key} className="rounded-lg border border-[var(--border)] p-2.5 sm:border-0 sm:p-0">
                    <ZaFieldLock
                      field={area.key}
                      label={`Area per Classification row ${index + 1}`}
                      saved={area.saved}
                    >
                      <div className="grid grid-cols-[minmax(0,1fr)_110px_56px_36px] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_120px_64px_36px]">
                        <Select
                          aria-label={`Classification for row ${index + 1}`}
                          value={area.classification_id}
                          invalid={Boolean(classError)}
                          onChange={(event) => updateArea(index, 'classification_id', event.target.value)}
                        >
                          <option value="">Classification…</option>
                          {lookups.classifications
                            .filter((item) => item.active || String(item.id) === String(area.classification_id))
                            .map((item) => (
                              <option key={item.id} value={String(item.id)} disabled={used.has(String(item.id))}>
                                {item.name}
                              </option>
                            ))}
                        </Select>
                        <NumberInput
                          id={index === 0 ? 'areas' : undefined}
                          aria-label={`Area for row ${index + 1}`}
                          value={area.area}
                          invalid={Boolean(areaError)}
                          onChange={(value) => updateArea(index, 'area', value)}
                        />
                        <span className="mt-2.5 text-right text-[12.5px] tabular-nums text-[var(--ink-3)]">
                          {shareText}
                        </span>
                        <button
                          type="button"
                          className="icon-btn mt-1.5"
                          onClick={() => removeArea(index)}
                          aria-label={`Remove row ${index + 1}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </ZaFieldLock>
                    {classError || areaError ? <p className="field-error">{classError || areaError}</p> : null}
                  </div>
                )
              })}
            </div>
            <div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setForm((current) => ({ ...current, areas: [...current.areas, newArea()] }))}
              >
                <Plus size={13} /> Add classification
              </Button>
            </div>
            <div
              className={cx(
                'flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-lg border px-3 py-2.5 text-[13px]',
                mismatch
                  ? 'border-[var(--warn-border)] bg-[var(--warn-soft)] text-[var(--warn)]'
                  : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--ink-2)]',
              )}
            >
              <span>
                Sum of classified areas: <strong className="tabular-nums">{formatNumber(areaSum)}</strong> sq. m.
              </span>
              <span>
                Area to be classified: <strong className="tabular-nums">{formatNumber(classifiedTarget)}</strong> sq. m.
              </span>
              <span>
                Total area: <strong className="tabular-nums">{formatNumber(totalArea)}</strong> sq. m.
              </span>
            </div>
            {mismatch ? (
              <p className="hint text-[var(--warn)]">
                The classified areas do not add up to the area to be classified. You can still save, but please check both numbers.
              </p>
            ) : null}
          </FormSection>

          <FormSection title="Payments" description="Official receipts for the certificate fees. One row per OR.">
            <PaymentRows
              payments={form.payments}
              warnings={source?.payment_warnings || []}
              onChange={(rows) => setForm((current) => ({ ...current, payments: rows }))}
            />
          </FormSection>

          {canViewZa ? (
            <FormSection title="Remarks" description="Reserved for the Zoning Administrator. Every change is audited.">
              <Field
                label="Remarks (Zoning Administrator use only)"
                htmlFor="remarks"
                hint="Only a Zoning Administrator can change this field."
              >
                <Textarea id="remarks" value={form.remarks} onChange={(event) => update('remarks', event.target.value)} />
              </Field>
            </FormSection>
          ) : null}

          {softWarnings.length ? (
            <Alert tone="warn" title="Please check these numbers">
              <ul className="list-disc space-y-1 pl-4">
                {softWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
              <p className="mt-1.5 text-[12.5px]">You can still save. These are reminders, not blocks.</p>
            </Alert>
          ) : null}

          {Object.values(errors).some(Boolean) ? (
            <Alert tone="danger" title="Some fields need attention">
              {Object.values(errors).filter(Boolean)[0]}
            </Alert>
          ) : null}
        </FormLayout>
      </DraftAttentionProvider>

      <ConflictDialog
        conflict={conflict}
        fieldLabels={fieldLabels}
        onClose={() => setConflict(null)}
        onReload={reload}
        onKeepMine={keepMine}
      />
    </ZaFieldLockProvider>
  )
}
