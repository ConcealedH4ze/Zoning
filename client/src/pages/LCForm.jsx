import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { formatNumber, todayISO } from '../lib/format.js'
import { mergeRemoteFields, useRecordAutosave, useRecordLive } from '../lib/live.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useFocusParam } from '../lib/useFocusParam.js'
import {
  Field,
  Input,
  Select,
  Textarea,
  Button,
  Alert,
  DraftAttentionProvider,
  SkeletonBlock,
  StatusBadge,
} from '../components/ui.jsx'
import { DecisionToggle, DocField, MoneyInput, NumberInput } from '../components/FormFields.jsx'
import { BarangayPicker } from '../components/BarangayPicker.jsx'
import FormLayout, { FormSection } from '../components/FormLayout.jsx'
import ConflictDialog from '../components/ConflictDialog.jsx'
import { ZaFieldLock, ZaFieldLockProvider, useZaFieldLock } from '../components/ZaFieldLock.jsx'
import { AutosaveStatus, DraftBanner, REQUIRED_FINISHED_MESSAGE } from '../components/DraftStatus.jsx'
import PaymentRows from '../components/PaymentRows.jsx'
import ConditionsChecklist from '../components/ConditionsChecklist.jsx'
import ServiceClockSection from '../components/ServiceClockSection.jsx'
import { serializeLcConditions } from '../../../shared/lcConditions.js'

const config = MODULES.lc

// Non-ZA fields that a ZA must confirm before changing a saved value.
const LOCK_FIELDS = [
  'doc_date',
  'date_received',
  'doc_no',
  'owner_name',
  'applicant_address',
  'corporation_name',
  'corporation_address',
  'right_over_land',
  'barangay_id',
  'classification_id',
  'land_area',
  'building_coverage',
  'total_building_area',
  'gross_area',
  'lot_no',
  'oct_tct_td_no',
  'project_type',
  'special_conditions',
  'conditions_json',
  'or_no',
  'or_date',
  'amount_paid',
  'inspection_remarks',
]

const emptyForm = () => ({
  doc_date: todayISO(),
  date_received: '',
  service_type: '',
  doc_no: '',
  owner_name: '',
  applicant_address: '',
  corporation_name: '',
  corporation_address: '',
  right_over_land: '',
  barangay_id: '',
  classification_id: '',
  land_area: '',
  lot_no: '',
  oct_tct_td_no: '',
  building_coverage: '',
  total_building_area: '',
  gross_area: '',
  project_type: '',
  decision: '',
  special_conditions: '',
  conditions_json: serializeLcConditions(null),
  or_no: '',
  or_date: '',
  amount_paid: '',
  remarks: '',
  inspection_remarks: '',
  payments: [{ or_no: '', or_date: '', amount: '' }],
})

function toForm(record) {
  return {
    doc_date: record.doc_date || (record.status === 'draft' ? '' : todayISO()),
    date_received: record.date_received || '',
    service_type: record.service_type || '',
    doc_no: record.doc_no || '',
    owner_name: record.owner_name || '',
    applicant_address: record.applicant_address || '',
    corporation_name: record.corporation_name || '',
    corporation_address: record.corporation_address || '',
    right_over_land: record.right_over_land || '',
    barangay_id: record.barangay_id ? String(record.barangay_id) : '',
    classification_id: record.classification_id ? String(record.classification_id) : '',
    land_area: record.land_area !== null && record.land_area !== undefined ? Number(record.land_area).toFixed(2) : '',
    lot_no: record.lot_no || '',
    oct_tct_td_no: record.oct_tct_td_no || '',
    building_coverage:
      record.building_coverage !== null && record.building_coverage !== undefined
        ? Number(record.building_coverage).toFixed(2)
        : '',
    total_building_area:
      record.total_building_area !== null && record.total_building_area !== undefined
        ? Number(record.total_building_area).toFixed(2)
        : '',
    gross_area:
      record.gross_area !== null && record.gross_area !== undefined ? Number(record.gross_area).toFixed(2) : '',
    project_type: record.project_type || '',
    decision: record.decision || '',
    special_conditions: record.special_conditions || '',
    conditions_json: serializeLcConditions(record.conditions_json),
    or_no: record.or_no || '',
    or_date: record.or_date || '',
    amount_paid:
      record.amount_paid !== null && record.amount_paid !== undefined ? Number(record.amount_paid).toFixed(2) : '',
    remarks: record.remarks || '',
    inspection_remarks: record.inspection_remarks || '',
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

export default function LCForm({ embedded = false, onClose }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { permissions } = useAuth()
  const canViewZa = Boolean(permissions?.canViewZaFields)
  const canEditZa = Boolean(permissions?.canEditZaFields)

  const [recordId, setRecordId] = useState(id || null)
  const [form, setForm] = useState(emptyForm)
  const [source, setSource] = useState(null)
  const clearanceLocked = Boolean(source?.approved_at && !canEditZa)
  const [lookups, setLookups] = useState({ barangays: [], classifications: [] })
  const [projectTypes, setProjectTypes] = useState([])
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
  const coverageManuallyEdited = useRef(false)
  const autoSuggestedCoverage = useRef(false)
  const formRef = useRef(form)
  const sourceRef = useRef(source)
  // Locking only applies to a record that was already saved when the form
  // opened, never to a draft created by typing in this session.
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
    api
      .get('/lc/project-types')
      .then((result) => {
        if (alive) setProjectTypes(result.projectTypes || [])
      })
      .catch(() => {})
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
        .get(`/lc/${id}`)
        .then((result) => {
          if (!alive) return
          setSource(result.record)
          setRecordId(result.record.id)
          setForm(toForm(result.record))
        })
        .catch((error) => {
          toast(error.message, 'error')
          navigate('/lc', { replace: true })
        })
        .finally(() => {
          if (alive) setLoading(false)
        })
    } else {
      setLoading(false)
      setSource(null)
      setRecordId(null)
      api
        .get('/lc?pageSize=10')
        .then((result) => {
          if (alive) setLastDocNo(result.lastDocNo)
        })
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [id, navigate, toast])

  const set = (key) => (event) => {
    const value = event.target ? event.target.value : event
    setForm((current) => ({ ...current, [key]: value }))
    setErrors((current) => ({ ...current, [key]: undefined }))
    if (key === 'doc_no') {
      setDuplicate(null)
      // Changing a rejected number must let saving start again; otherwise the
      // form stays paused with no message left to resolve.
      if (duplicate) setAutosaveEnabled(true)
    }
  }

  // Non-ZA callers never send the ZA-only keys at all. That keeps the stored
  // decision, remarks and QR preference untouched on a full PUT.
  const stripZa = (data) => {
    if (canViewZa) return data
    const next = { ...data }
    for (const key of config.zaFields) delete next[key]
    return next
  }

  const payload = (() => {
    const {
      version: _version,
      or_no: _orNo,
      or_date: _orDate,
      amount_paid: _amountPaid,
      ...fields
    } = form
    return stripZa(fields)
  })()

  const applyRemote = (remote) => {
    const remoteForm = toForm(remote)
    const result = mergeRemoteFields(sourceRef.current, formRef.current, remoteForm)
    setForm(result.form)
    setSource(remote)
    if (result.dirty.length) {
      setLiveNotice({
        by: remote.updated_by_name,
        fields: result.dirty.map((field) => config.missingFieldLabels[field] || field),
      })
      setAutosaveEnabled(false)
    } else {
      setLiveNotice(null)
    }
  }

  const editors = useRecordLive({
    moduleKey: 'lc',
    recordId,
    enabled: Boolean(recordId),
    source,
    onRemote: applyRemote,
  })

  const handleSource = (record) => {
    const previous = sourceRef.current
    setSource(record)
    // A save that went through clears a duplicate warning left from an earlier
    // attempt, so the form never shows a stale rejection.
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
    moduleKey: 'lc',
    recordId,
    source,
    payload,
    enabled: Boolean(autosaveEnabled) && !barangayDirty && !clearanceLocked,
    identityFields: ['doc_no', 'owner_name'],
    onSource: handleSource,
    onCreated: (record) => {
      setRecordId(record.id)
      setSource(record)
      window.history.replaceState(null, '', `/lc/${record.id}/edit`)
    },
    onConflict: (data) => {
      setConflict(data)
      setAutosaveEnabled(false)
    },
    onError: (error) => {
      if (error.data?.code === 'duplicate_doc_no') {
        setDuplicate(error.data)
        setErrors({ doc_no: 'This number already exists.' })
        // Keep saving enabled: the next edit after the number is corrected
        // must go through without a reload.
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
      // A refused blank required field stays in the form with an inline message.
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
      const result = await api.get(`/lc/${recordId}`)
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
      const result = await api.get(`/lc/${recordId}`)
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
    if (clearanceLocked) return
    if (barangayDirty && barangayRef.current) {
      const resolved = await barangayRef.current.resolve({ quiet: false })
      if (!resolved?.ok) {
        toast('Finish the barangay first: confirm it or correct it.', 'error')
        return
      }
      // Let the new location reach the form before saving it.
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
    navigate(targetId ? `/lc/${targetId}` : '/lc')
  }

  const classificationOptions = lookups.classifications.filter(
    (item) => item.active || String(item.id) === String(form.classification_id),
  )
  const isComplete = source?.status === 'complete'

  const landArea = Number(String(form.land_area).replace(/[,\s]/g, '')) || 0
  const coverage = Number(String(form.building_coverage).replace(/[,\s]/g, '')) || 0
  const coverageExceedsLand = landArea > 0 && coverage > landArea
  const coverageRatioText =
    landArea > 0 && coverage > 0 ? `Coverage: ${((coverage / landArea) * 100).toFixed(1)}% of total land area` : undefined
  const floorsSum = (form.building_floors || []).reduce((sum, row) => {
    const value = Number(String(row?.area ?? '').replace(/[,\s]/g, ''))
    return sum + (Number.isFinite(value) && value >= 0 ? value : 0)
  }, 0)
  const buildingArea = (form.building_floors || []).length
    ? floorsSum
    : Number(String(form.total_building_area ?? '').replace(/[,\s]/g, '')) || 0
  const landAreaText = formatNumber(landArea)
  const buildingAreaExceedsLand = landArea > 0 && buildingArea > landArea
  // The land area is the ceiling for both the footprint and the floor areas.
  // A record that goes over it can be saved as a draft but not finished.
  const squareMetersExceedLand = coverageExceedsLand || buildingAreaExceedsLand
  const squareMetersMessage = buildingAreaExceedsLand
    ? `The floor areas add up to ${formatNumber(buildingArea)} sq. m., more than the ${landAreaText} sq. m. land area. Check the floor areas, or continue if this is a multi-storey building.`
    : `The building coverage is more than the ${landAreaText} sq. m. land area. Please check both numbers.`
  const softWarnings = []
  if (String(form.land_area).trim() !== '' && landArea === 0) {
    softWarnings.push('The land area is 0 square meters. Please check this number.')
  }
  if (form.doc_date && form.doc_date > todayISO()) {
    softWarnings.push('The date is in the future. Please check the year.')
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
        disabled={clearanceLocked}
        backTo={recordId ? `/lc/${recordId}` : '/lc'}
        backLabel={recordId ? source?.doc_no || 'Untitled draft' : 'Locational Clearances'}
        eyebrow="Locational Clearance 2026"
        title={recordId ? `Edit ${source?.doc_no || 'untitled draft'}` : 'New Locational Clearance'}
        subtitle={
          recordId
            ? isComplete
              ? 'Changes are recorded in the audit trail. Saving checks for edits made by others.'
              : 'This is a shared draft. Add what you know; it saves automatically.'
            : 'Start typing. A draft is created automatically, and anyone on the records team can finish it.'
        }
        meta={
          <>
            {clearanceLocked ? (
              <Alert tone="warn" title="This clearance has been approved">
                Only the Zoning Administrator can make further changes.
              </Alert>
            ) : null}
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
                Enter a document number or owner name to start the draft. You can leave the rest for later.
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
                disabled={!autosaveEnabled || barangayDirty || clearanceLocked}
                pausedLabel={
                  clearanceLocked
                    ? 'Read-only while this clearance is approved'
                    : 'Saving is paused until this part is finished'
                }
              />
            </div>
            <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => (embedded ? onClose?.() : navigate(recordId ? `/lc/${recordId}` : '/lc'))}
              >
                Close
              </Button>
              <Button variant="primary" onClick={done} disabled={clearanceLocked}>
                Done
              </Button>
            </div>
          </>
        }
      >
        <FormSection title="Applicant & date" description="The application date and the owner named on the decision.">
          <Field
            label="Date of Issue"
            htmlFor="doc_date"
            required
            error={errors.doc_date}
            help="The date of the decision, printed as Date of Issue. Use the calendar, or type the year first."
          >
            <ZaFieldLock field="doc_date" label="Date of Issue">
              <Input
                id="doc_date"
                type="date"
                value={form.doc_date}
                invalid={Boolean(errors.doc_date)}
                onChange={set('doc_date')}
              />
            </ZaFieldLock>
          </Field>
          <Field
            label="Date of Receipt"
            htmlFor="date_received"
            error={errors.date_received}
            help="Optional. Leave blank to print the date of issue. It cannot be later than the issue date."
          >
            <ZaFieldLock field="date_received" label="Date of Receipt">
              <Input
                id="date_received"
                type="date"
                value={form.date_received}
                invalid={Boolean(errors.date_received)}
                onChange={set('date_received')}
              />
            </ZaFieldLock>
          </Field>
          <ZaFieldLock field="doc_no" label="Locational Decision No.">
            <DocField
              modulePath="/lc"
              label="Locational Decision No."
              value={form.doc_no}
              onChange={(value) => {
                setForm((current) => ({ ...current, doc_no: value }))
                setErrors((current) => ({ ...current, doc_no: undefined }))
                setDuplicate(null)
                if (duplicate) setAutosaveEnabled(true)
              }}
              error={errors.doc_no}
              lastDocNo={lastDocNo}
              duplicate={duplicate}
            />
          </ZaFieldLock>
          <Field
            label="Name of Owner"
            htmlFor="owner_name"
            required
            error={errors.owner_name}
            help="The full name written on the document, e.g. Juan Dela Cruz."
          >
            <ZaFieldLock field="owner_name" label="Name of Owner">
              <Input
                id="owner_name"
                value={form.owner_name}
                invalid={Boolean(errors.owner_name)}
                onChange={set('owner_name')}
                placeholder="Full name of the owner"
              />
            </ZaFieldLock>
          </Field>
          <Field
            label="Address / Telephone of Applicant"
            htmlFor="applicant_address"
            error={errors.applicant_address}
            help="Leave blank to use the property location on the certificate."
          >
            <ZaFieldLock field="applicant_address" label="Address / Telephone of Applicant">
              <Input
                id="applicant_address"
                value={form.applicant_address}
                invalid={Boolean(errors.applicant_address)}
                onChange={set('applicant_address')}
                placeholder="Defaults to property location if blank"
              />
            </ZaFieldLock>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Name of Corporation"
              htmlFor="corporation_name"
              error={errors.corporation_name}
              help="Prints N/A on the certificate when left blank."
            >
              <ZaFieldLock field="corporation_name" label="Name of Corporation">
                <Input
                  id="corporation_name"
                  value={form.corporation_name}
                  invalid={Boolean(errors.corporation_name)}
                  onChange={set('corporation_name')}
                  placeholder="N/A"
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Address / Telephone of Corporation"
              htmlFor="corporation_address"
              error={errors.corporation_address}
              help="Prints N/A on the certificate when left blank."
            >
              <ZaFieldLock field="corporation_address" label="Address / Telephone of Corporation">
                <Input
                  id="corporation_address"
                  value={form.corporation_address}
                  invalid={Boolean(errors.corporation_address)}
                  onChange={set('corporation_address')}
                  placeholder="N/A"
                />
              </ZaFieldLock>
            </Field>
          </div>
          <Field
            label="Right Over Land"
            htmlFor="right_over_land"
            error={errors.right_over_land}
            help="e.g. OWNED, LEASED, DEED OF SALE. Prints OWNED when left blank."
          >
            <ZaFieldLock field="right_over_land" label="Right Over Land">
              <Input
                id="right_over_land"
                value={form.right_over_land}
                invalid={Boolean(errors.right_over_land)}
                onChange={set('right_over_land')}
                placeholder="OWNED"
              />
            </ZaFieldLock>
          </Field>
        </FormSection>

        <ServiceClockSection
          moduleKey="lc"
          form={form}
          source={source}
          disabled={clearanceLocked}
          showReceived={false}
          onField={(field, value) => set(field)({ target: { value } })}
          onChanged={reload}
        />

        <FormSection title="Property" description="Location, zoning and the physical description of the project.">
          <Field
            label="Location of Property"
            htmlFor="barangay_number"
            required
            help="The barangay where the property is. Type the number or the name, then choose a suggestion."
          >
            <ZaFieldLock field="barangay_id" label="Location of Property">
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
            label="Zoning Classification"
            htmlFor="classification_id"
            required
            error={errors.classification_id}
            help="The zoning classification of the property, e.g. Residential."
          >
            <ZaFieldLock field="classification_id" label="Zoning Classification">
              <Select
                id="classification_id"
                value={form.classification_id}
                invalid={Boolean(errors.classification_id)}
                onChange={set('classification_id')}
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
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Total Land Area (sq. m.)"
              htmlFor="land_area"
              required
              error={errors.land_area}
              help="Land area in square meters, e.g. 250."
            >
              <ZaFieldLock field="land_area" label="Total Land Area">
                <NumberInput
                  id="land_area"
                  value={form.land_area}
                  invalid={Boolean(errors.land_area)}
                  onChange={(value) => {
                    setForm((current) => ({ ...current, land_area: value }))
                    setErrors((current) => ({ ...current, land_area: undefined }))
                  }}
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Bldg. Coverage (sq. m.)"
              htmlFor="building_coverage"
              error={
                errors.building_coverage ||
                (coverageExceedsLand ? 'Building coverage cannot exceed the total land area.' : undefined)
              }
              hint={coverageRatioText}
              help="The covered area in square meters. Leave empty if the document does not show it."
            >
              <ZaFieldLock field="building_coverage" label="Bldg. Coverage">
                <NumberInput
                  id="building_coverage"
                  value={form.building_coverage}
                  invalid={Boolean(errors.building_coverage || coverageExceedsLand)}
                  onChange={(value) => {
                    setForm((current) => ({ ...current, building_coverage: value }))
                    setErrors((current) => ({ ...current, building_coverage: undefined }))
                  }}
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Total Building Area (sq. m.)"
              htmlFor="total_building_area"
              error={errors.total_building_area}
              help="Total building area in square meters."
            >
              <ZaFieldLock field="total_building_area" label="Total Building Area">
                <NumberInput
                  id="total_building_area"
                  value={form.total_building_area}
                  invalid={Boolean(errors.total_building_area)}
                  onChange={(value) => {
                    setForm((current) => ({ ...current, total_building_area: value }))
                    setErrors((current) => ({ ...current, total_building_area: undefined }))
                  }}
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Gross Floor Area (GFA) (sq. m.)"
              htmlFor="gross_area"
              error={errors.gross_area}
              help="The gross floor area of the building in square meters."
            >
              <ZaFieldLock field="gross_area" label="Gross Floor Area (GFA)">
                <NumberInput
                  id="gross_area"
                  value={form.gross_area}
                  invalid={Boolean(errors.gross_area)}
                  onChange={(value) => {
                    setForm((current) => ({ ...current, gross_area: value }))
                    setErrors((current) => ({ ...current, gross_area: undefined }))
                  }}
                />
              </ZaFieldLock>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Lot No."
              htmlFor="lot_no"
              error={errors.lot_no}
              help="The lot number from the title, e.g. 1234-A."
            >
              <ZaFieldLock field="lot_no" label="Lot No.">
                <Input id="lot_no" value={form.lot_no} onChange={set('lot_no')} placeholder="e.g. 1234-A" />
              </ZaFieldLock>
            </Field>
            <Field
              label="OCT/TCT/TD No."
              htmlFor="oct_tct_td_no"
              error={errors.oct_tct_td_no}
              help="Include the document prefix (OCT, TCT, or TD) along with the number, e.g. TCT No. 012-2023001234."
            >
              <ZaFieldLock field="oct_tct_td_no" label="OCT/TCT/TD No.">
                <Input
                  id="oct_tct_td_no"
                  value={form.oct_tct_td_no}
                  onChange={set('oct_tct_td_no')}
                  placeholder="e.g. TCT No. 012-2023001234"
                />
              </ZaFieldLock>
            </Field>
          </div>
          <Field
            label="Type of Project"
            htmlFor="project_type"
            error={errors.project_type}
            hint="Start typing to reuse a project type from past entries."
            help="What is being built, e.g. Residential House or Commercial Building."
          >
            <ZaFieldLock field="project_type" label="Type of Project">
              <Input
                id="project_type"
                list="lc-project-types"
                value={form.project_type}
                onChange={set('project_type')}
                placeholder="e.g. Residential House"
                autoComplete="off"
              />
            </ZaFieldLock>
            <datalist id="lc-project-types">
              {projectTypes.map((type) => (
                <option key={type} value={type} />
              ))}
            </datalist>
          </Field>
        </FormSection>

        {canViewZa ? (
          <FormSection title="Decision" description="Record the zoning decision and any special conditions.">
            <Field
              label="Decision"
              htmlFor="decision"
              error={errors.decision}
              help="Granted or Denied. The decision is recorded after the record is sent to the Zoning Administrator."
            >
              <DecisionToggle
                value={form.decision}
                onChange={(value) => {
                  setForm((current) => ({ ...current, decision: value }))
                  setErrors((current) => ({ ...current, decision: undefined }))
                }}
              />
            </Field>
            <Field
              label="Special Condition/s (if any)"
              htmlFor="special_conditions"
              error={errors.special_conditions}
              hint="Optional."
              help="Any condition attached to the decision. Leave empty if there is none."
            >
              <ZaFieldLock field="special_conditions" label="Special Condition/s">
                <Textarea id="special_conditions" value={form.special_conditions} onChange={set('special_conditions')} />
              </ZaFieldLock>
            </Field>
          </FormSection>
        ) : (
          <FormSection title="Special conditions" description="Conditions attached to this clearance.">
            <Field
              label="Special Condition/s (if any)"
              htmlFor="special_conditions"
              error={errors.special_conditions}
              hint="Optional."
            >
              <ZaFieldLock field="special_conditions" label="Special Condition/s">
                <Textarea id="special_conditions" value={form.special_conditions} onChange={set('special_conditions')} />
              </ZaFieldLock>
            </Field>
          </FormSection>
        )}

        <FormSection
          title="Conditions"
          description="Choose which standard and additional conditions are checked on the printed Locational Clearance."
        >
          <ConditionsChecklist
            value={form.conditions_json}
            onChange={(next) => setForm((current) => ({ ...current, conditions_json: next }))}
          />
        </FormSection>

        <FormSection title="Payments" description="Official receipts for the fees collected. One row per OR.">
          <PaymentRows
            payments={form.payments}
            warnings={source?.payment_warnings || []}
            onChange={(rows) => setForm((current) => ({ ...current, payments: rows }))}
          />
        </FormSection>

        <FormSection
          title="Remarks"
          description={
            canViewZa
              ? 'Inspection remarks are open to all staff. ZA remarks are restricted and audited.'
              : 'Inspection remarks for this record.'
          }
        >
          {canViewZa ? (
            <Field
              label="Remarks (Zoning Admin / OR use only)"
              htmlFor="remarks"
              hint="Only a Zoning Administrator can change this field. Every change is recorded."
            >
              <Textarea id="remarks" value={form.remarks} onChange={set('remarks')} maxLength={4000} />
            </Field>
          ) : null}
          <Field label="Inspection Remarks" htmlFor="inspection_remarks" error={errors.inspection_remarks} hint="Optional.">
            <ZaFieldLock field="inspection_remarks" label="Inspection Remarks">
              <Textarea id="inspection_remarks" value={form.inspection_remarks} onChange={set('inspection_remarks')} />
            </ZaFieldLock>
          </Field>
        </FormSection>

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

        {Object.values(errors).some(Boolean) || squareMetersExceedLand ? (
          <Alert tone="danger" title="Some fields need attention">
            {Object.values(errors).filter(Boolean)[0] || squareMetersMessage}
          </Alert>
        ) : null}
      </FormLayout>
      </DraftAttentionProvider>

      <ConflictDialog
        conflict={conflict}
        fieldLabels={config.missingFieldLabels}
        onClose={() => setConflict(null)}
        onReload={reload}
        onKeepMine={keepMine}
      />
    </ZaFieldLockProvider>
  )
}
