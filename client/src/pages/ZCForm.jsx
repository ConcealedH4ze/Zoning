import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Plus, Trash2 } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { cx, formatNumber, todayISO } from '../lib/format.js'
import { mergeRemoteFields, useRecordAutosave, useRecordLive } from '../lib/live.js'
import { Alert, Button, DraftAttentionProvider, Field, Input, Select, SkeletonBlock, StatusBadge, Textarea } from '../components/ui.jsx'
import { DocField, MoneyInput, NumberInput } from '../components/FormFields.jsx'
import { BarangayPicker } from '../components/BarangayPicker.jsx'
import FormLayout, { FormSection } from '../components/FormLayout.jsx'
import ConflictDialog from '../components/ConflictDialog.jsx'
import { ZaFieldLock, ZaFieldLockProvider, useZaFieldLock } from '../components/ZaFieldLock.jsx'
import { AutosaveStatus, DraftBanner, REQUIRED_FINISHED_MESSAGE } from '../components/DraftStatus.jsx'
import PaymentRows from '../components/PaymentRows.jsx'

const config = MODULES.zc
const fieldLabels = { ...config.missingFieldLabels, areas: 'Area per Classification' }

// Non-ZA fields that a ZA must confirm before changing a saved value.
const LOCK_FIELDS = [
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

const emptyForm = () => ({
  doc_no: '',
  registered_owner: '',
  lot_no: '',
  oct_tct_td_no: '',
  total_area: '',
  barangay_id: '',
  tax_declaration_classification: '',
  existing_classification_id: '',
  or_no: '',
  payments: [{ or_no: '', or_date: '', amount: '' }],
  date_issued: todayISO(),
  amount_paid: '',
  remarks: '',
  areas: [newArea()],
})

function toForm(record, duplicate = false) {
  return {
    doc_no: duplicate ? '' : record.doc_no || '',
    registered_owner: record.registered_owner || '',
    lot_no: record.lot_no || '',
    oct_tct_td_no: record.oct_tct_td_no || '',
    total_area:
      record.total_area !== null && record.total_area !== undefined ? Number(record.total_area).toFixed(2) : '',
    barangay_id: record.barangay_id ? String(record.barangay_id) : '',
    tax_declaration_classification: record.tax_declaration_classification || '',
    existing_classification_id: record.existing_classification_id ? String(record.existing_classification_id) : '',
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
    date_issued: duplicate ? todayISO() : record.date_issued || (record.status === 'draft' ? '' : todayISO()),
    amount_paid:
      record.amount_paid !== null && record.amount_paid !== undefined ? Number(record.amount_paid).toFixed(2) : '',
    remarks: duplicate ? '' : record.remarks || '',
    areas: record.areas?.length
      ? record.areas.map((area) => newArea(area.classification_id, Number(area.area).toFixed(2), !duplicate))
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
  const [searchParams] = useSearchParams()
  const duplicateId = searchParams.get('from')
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
  const [loading, setLoading] = useState(Boolean(id || duplicateId))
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
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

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
    } else if (duplicateId) {
      setLoading(true)
      api
        .get(`/zc/${duplicateId}`)
        .then((result) => {
          if (!alive) return
          setSource(null)
          setRecordId(null)
          setForm(toForm(result.record, true))
        })
        .catch((error) => toast(error.message, 'error'))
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
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [id, duplicateId, navigate, toast])

  const update = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }))
    setErrors((current) => ({ ...current, [key]: undefined }))
    if (key === 'doc_no') setDuplicate(null)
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

  const cleanAreas = form.areas
    .filter((area) => String(area.classification_id) !== '' || String(area.area).trim() !== '')
    .map((area) => ({
      classification_id: area.classification_id === '' ? null : area.classification_id,
      area: String(area.area).trim() === '' ? null : area.area,
    }))

  const stripZa = (data) => {
    if (canViewZa) return data
    const next = { ...data }
    for (const key of config.zaFields) delete next[key]
    return next
  }

  const payload = (() => {
    const { version: _version, ...fields } = form
    return stripZa({ ...fields, areas: cleanAreas })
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
        setAutosaveEnabled(false)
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
  const hasAreaRows = form.areas.some((area) => String(area.area).trim() !== '')
  const mismatch = hasAreaRows && Math.abs(areaSum - totalArea) > 0.009
  const classificationOptions = lookups.classifications.filter(
    (item) => item.active || String(item.id) === String(form.existing_classification_id),
  )
  const isComplete = source?.status === 'complete'
  const softWarnings = []
  if (String(form.total_area).trim() !== '' && totalArea === 0) {
    softWarnings.push('The total area is 0 square meters. Please check this number.')
  }
  if (hasAreaRows && mismatch) {
    softWarnings.push(
      `The area per classification adds up to ${formatNumber(areaSum)} sq. m., but the total area is ${formatNumber(
        totalArea,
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
              <AutosaveStatus state={autosave} disabled={!autosaveEnabled || barangayDirty || approvalLocked} />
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

        <FormSection title="Property" description="Title, location and classification of the property.">
          <div className="grid gap-4 sm:grid-cols-2">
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
              label="OCT / TCT / TD No."
              htmlFor="oct_tct_td_no"
              error={errors.oct_tct_td_no}
              help="The title or tax declaration number printed on the document."
            >
              <ZaFieldLock field="oct_tct_td_no" label="OCT / TCT / TD No.">
                <Input
                  id="oct_tct_td_no"
                  value={form.oct_tct_td_no}
                  onChange={(event) => update('oct_tct_td_no', event.target.value)}
                />
              </ZaFieldLock>
            </Field>
          </div>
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
            htmlFor="tax_declaration_classification"
            error={errors.tax_declaration_classification}
            hint="Free text, with suggestions from the classification list."
            help="The classification written on the tax declaration, e.g. Residential."
          >
            <ZaFieldLock field="tax_declaration_classification" label="Classification in the Tax Declaration">
              <Input
                id="tax_declaration_classification"
                list="zc-classifications"
                autoComplete="off"
                value={form.tax_declaration_classification}
                onChange={(event) => update('tax_declaration_classification', event.target.value)}
              />
            </ZaFieldLock>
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
          title="Area per Classification"
          description="One row per classification. A mismatch with the total area is a warning, not a block."
        >
          <div className="hidden grid-cols-[minmax(0,1fr)_120px_36px] gap-2 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)] sm:grid">
            <span>Classification</span>
            <span>Area (sq. m.)</span>
            <span />
          </div>
          <div className="space-y-2">
            {form.areas.map((area, index) => {
              const used = new Set(
                form.areas
                  .filter((row, position) => position !== index && row.classification_id !== '')
                  .map((row) => row.classification_id),
              )
              const classError = errors[`areas.${index}.classification_id`]
              const areaError = errors[`areas.${index}.area`]
              return (
                <div key={area.key} className="rounded-lg border border-[var(--border)] p-2.5 sm:border-0 sm:p-0">
                  <ZaFieldLock
                    field={area.key}
                    label={`Area per Classification row ${index + 1}`}
                    saved={area.saved}
                  >
                    <div className="grid grid-cols-[minmax(0,1fr)_110px_36px] items-start gap-2">
                      <Select
                        aria-label={`Classification for row ${index + 1}`}
                        value={area.classification_id}
                        invalid={Boolean(classError)}
                        onChange={(event) => updateArea(index, 'classification_id', event.target.value)}
                      >
                        <option value="">Classification…</option>
                        {lookups.classifications
                          .filter((item) => item.active || String(item.id) === area.classification_id)
                          .filter((item) => !used.has(String(item.id)))
                          .map((item) => (
                            <option key={item.id} value={String(item.id)}>
                              {item.name}
                            </option>
                          ))}
                      </Select>
                      <NumberInput
                        aria-label={`Area for row ${index + 1}`}
                        value={area.area}
                        invalid={Boolean(areaError)}
                        onChange={(value) => updateArea(index, 'area', value)}
                      />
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
              'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-[13px]',
              mismatch
                ? 'border-[var(--warn-border)] bg-[var(--warn-soft)] text-[var(--warn)]'
                : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--ink-2)]',
            )}
          >
            <span>
              Sum of areas: <strong className="tabular-nums">{formatNumber(areaSum)}</strong> sq. m.
            </span>
            <span>
              Total area: <strong className="tabular-nums">{formatNumber(totalArea)}</strong> sq. m.
            </span>
          </div>
          {mismatch ? (
            <p className="hint text-[var(--warn)]">
              The areas do not add up to the total area. You can still save, but please check both numbers.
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
