import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, Link2, Search, Unlink } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { formatDate, todayISO } from '../lib/format.js'
import { mergeRemoteFields, useRecordAutosave, useRecordLive } from '../lib/live.js'
import { useLiveRefresh } from '../lib/realtime.js'
import {
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_STATUS_LABELS,
  normalizeMonitoringConditions,
  serializeMonitoringConditions,
} from '../../../shared/monitoringConditions.js'
import {
  Alert,
  Badge,
  Button,
  DraftAttentionProvider,
  Field,
  Input,
  Select,
  SkeletonBlock,
  StatusBadge,
  Textarea,
} from '../components/ui.jsx'
import { DecisionToggle } from '../components/FormFields.jsx'
import { BarangayPicker } from '../components/BarangayPicker.jsx'
import MonitoringConditionsChecklist from '../components/MonitoringConditionsChecklist.jsx'
import FormLayout, { FormSection } from '../components/FormLayout.jsx'
import ConflictDialog from '../components/ConflictDialog.jsx'
import { ZaFieldLock, ZaFieldLockProvider, useZaFieldLock } from '../components/ZaFieldLock.jsx'
import { AutosaveStatus, DraftBanner, REQUIRED_FINISHED_MESSAGE } from '../components/DraftStatus.jsx'

const config = MODULES.monitoring
const fieldLabels = {
  ...config.missingFieldLabels,
  follow_up_status: 'Follow-up Status',
  follow_up_date: 'Follow-up Date',
  source_module: 'Linked record type',
  source_record_id: 'Linked record',
  conditions_json: 'Conditions checklist',
}

// Saved values stay view-only for the ZA until confirmed, as on the other
// forms. Decision and Remarks are not ZA-only, so they are guarded too.
const LOCK_FIELDS = [
  'inspection_date',
  'business_name',
  'business_owner',
  'barangay_id',
  'lot_no',
  'oct_tct_td_no',
  'inspector_id',
  'decision',
  'remarks',
  'follow_up_status',
  'follow_up_date',
  'source_module',
  'source_record_id',
  'source_doc_no',
  'conditions_json',
]

const DECISION_OPTIONS = [
  { value: 'Compliant', tone: 'accent' },
  { value: 'Non-compliant', tone: 'danger' },
]

const SOURCE_MODULE_LABELS = {
  lc: 'Locational Clearance (LC)',
  zc: 'Zoning Certificate (ZC)',
  op: 'Occupancy Permit (OP)',
}

function addDaysIso(dateIso, days) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(dateIso || '')) ? dateIso : todayISO()
  const [y, m, d] = base.split('-').map(Number)
  const date = new Date(y, m - 1, d + days)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const emptyForm = (inspectorId = '') => ({
  inspection_date: todayISO(),
  business_name: '',
  business_owner: '',
  barangay_id: '',
  lot_no: '',
  oct_tct_td_no: '',
  decision: '',
  remarks: '',
  inspector_id: inspectorId,
  follow_up_status: '',
  follow_up_date: '',
  source_module: '',
  source_record_id: '',
  source_doc_no: '',
  conditions_json: '[]',
})

function toForm(record) {
  return {
    inspection_date: record.inspection_date || '',
    business_name: record.business_name || '',
    business_owner: record.business_owner || '',
    barangay_id: record.barangay_id ? String(record.barangay_id) : '',
    lot_no: record.lot_no || '',
    oct_tct_td_no: record.oct_tct_td_no || '',
    decision: record.decision || '',
    remarks: record.remarks || '',
    inspector_id: record.inspector_id ? String(record.inspector_id) : '',
    follow_up_status: record.follow_up_status || '',
    follow_up_date: record.follow_up_date || '',
    source_module: record.source_module || '',
    source_record_id: record.source_record_id ? String(record.source_record_id) : '',
    source_doc_no: record.source_doc_no || '',
    conditions_json: serializeMonitoringConditions(record.conditions_json),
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

export default function MonitoringForm({ embedded = false, onClose }) {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { permissions, user } = useAuth()
  const canViewZa = Boolean(permissions?.canViewZaFields)
  const canEditZa = Boolean(permissions?.canEditZaFields)

  const [recordId, setRecordId] = useState(id || null)
  const [form, setForm] = useState(() => emptyForm(user?.role === 'monitoring' ? String(user.id) : ''))
  const [source, setSource] = useState(null)
  const [barangays, setBarangays] = useState([])
  const [inspectors, setInspectors] = useState([])
  const [loading, setLoading] = useState(Boolean(id))
  const [errors, setErrors] = useState({})
  const [conflict, setConflict] = useState(null)
  const [liveNotice, setLiveNotice] = useState(null)
  const [autosaveEnabled, setAutosaveEnabled] = useState(true)
  const [barangayDirty, setBarangayDirty] = useState(false)

  // Secondary linked-record convenience state
  const [linkOpen, setLinkOpen] = useState(false)
  const [pickerModule, setPickerModule] = useState('lc')
  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerRows, setPickerRows] = useState([])
  const [pickerLoading, setPickerLoading] = useState(false)
  const [linkedInfo, setLinkedInfo] = useState(null)
  const [prefillChoices, setPrefillChoices] = useState([])

  const barangayRef = useRef(null)
  const formRef = useRef(form)
  const sourceRef = useRef(source)
  const openedExisting = useRef(Boolean(id))
  const prefilledParamRef = useRef(false)
  formRef.current = form
  sourceRef.current = source
  const approvalLocked = false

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
        if (alive) setBarangays(result.barangays || [])
      })
      .catch(() => {})
    api
      .get('/monitoring/inspectors')
      .then((result) => {
        if (alive) setInspectors(result.inspectors || [])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useLiveRefresh(['settings'], () => {
    api
      .get('/lookups')
      .then((result) => setBarangays(result.barangays || []))
      .catch(() => {})
  })

  useEffect(() => {
    let alive = true
    if (id) {
      setLoading(true)
      api
        .get(`/monitoring/${id}`)
        .then((result) => {
          if (!alive) return
          setSource(result.record)
          setRecordId(result.record.id)
          setForm(toForm(result.record))
          if (result.record.source_module) {
            setLinkOpen(true)
            setPickerModule(result.record.source_module)
            if (!result.record.source_missing && result.record.source_record_id) {
              api
                .get(`/monitoring/sources?module=${encodeURIComponent(result.record.source_module)}&id=${result.record.source_record_id}`)
                .then((res) => {
                  if (alive && res.rows?.[0]) setLinkedInfo(res.rows[0])
                })
                .catch(() => {})
            }
          }
        })
        .catch((error) => {
          toast(error.message, 'error')
          navigate('/monitoring', { replace: true })
        })
        .finally(() => {
          if (alive) setLoading(false)
        })
    } else {
      setLoading(false)
      setSource(null)
      setRecordId(null)
    }
    return () => {
      alive = false
    }
  }, [id, navigate, toast])

  // Prefill from ?source=lc|zc|op&id=<id> when opened from "Monitor this record"
  useEffect(() => {
    if (id || prefilledParamRef.current) return
    const paramModule = (searchParams.get('source') || '').toLowerCase()
    const paramId = Number(searchParams.get('id'))
    if (!['lc', 'zc', 'op'].includes(paramModule) || !Number.isInteger(paramId) || paramId <= 0) return
    prefilledParamRef.current = true
    setLinkOpen(true)
    setPickerModule(paramModule)
    api
      .get(`/monitoring/sources?module=${encodeURIComponent(paramModule)}&id=${paramId}`)
      .then((result) => {
        const picked = result.rows?.[0]
        if (picked) applyLinkedSource(picked)
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, searchParams])

  // Search source records when the linked-record panel is expanded and not yet linked
  useEffect(() => {
    if (!linkOpen || form.source_record_id || approvalLocked) return undefined
    let alive = true
    const timer = setTimeout(() => {
      setPickerLoading(true)
      const params = new URLSearchParams({ module: pickerModule, limit: '10' })
      if (pickerQuery.trim()) params.set('q', pickerQuery.trim())
      api
        .get(`/monitoring/sources?${params.toString()}`)
        .then((result) => {
          if (alive) setPickerRows(result.rows || [])
        })
        .catch(() => {
          if (alive) setPickerRows([])
        })
        .finally(() => {
          if (alive) setPickerLoading(false)
        })
    }, 200)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [linkOpen, pickerModule, pickerQuery, form.source_record_id, approvalLocked])

  const update = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }))
    setErrors((current) => ({ ...current, [key]: undefined }))
  }

  const updateDecision = (nextDecision) => {
    setForm((current) => {
      const next = { ...current, decision: nextDecision }
      // Suggest follow-up defaults only when the user has not set a status yet.
      if (!current.follow_up_status) {
        if (nextDecision === 'Non-compliant') {
          next.follow_up_status = 'for_follow_up'
          if (!current.follow_up_date) {
            next.follow_up_date = addDaysIso(current.inspection_date || todayISO(), 14)
          }
        } else if (nextDecision === 'Compliant') {
          next.follow_up_status = 'not_needed'
        }
      }
      return next
    })
    setErrors((current) => ({ ...current, decision: undefined, follow_up_status: undefined, follow_up_date: undefined }))
  }

  const applyLinkedSource = (picked) => {
    const current = formRef.current
    const next = {
      ...current,
      source_module: picked.module,
      source_record_id: String(picked.id),
      source_doc_no: picked.doc_no || '',
    }
    const conflicts = []

    const tryPrefill = (field, label, linkedValue, displayValue = linkedValue) => {
      if (!linkedValue) return
      const existingVal = String(current[field] || '').trim()
      if (!existingVal) {
        next[field] = String(linkedValue)
      } else if (existingVal !== String(linkedValue)) {
        conflicts.push({ field, label, value: String(linkedValue), display: String(displayValue) })
      }
    }

    tryPrefill('business_owner', 'Business Owner', picked.owner)
    tryPrefill('barangay_id', 'Location', picked.barangay_id ? String(picked.barangay_id) : '', picked.location || '')
    tryPrefill('lot_no', 'Lot No.', picked.lot_no)
    tryPrefill('oct_tct_td_no', 'OCT / TCT / TD No.', picked.oct_tct_td_no)

    if (picked.conditions?.length && normalizeMonitoringConditions(current.conditions_json).length === 0) {
      next.conditions_json = serializeMonitoringConditions(
        picked.conditions.map((text) => ({ text, result: 'na' })),
      )
    }

    setForm(next)
    setLinkedInfo(picked)
    setPrefillChoices(conflicts)
    setErrors((prev) => ({ ...prev, source_module: undefined, source_record_id: undefined }))
  }

  const removeLink = () => {
    setForm((current) => ({
      ...current,
      source_module: '',
      source_record_id: '',
      source_doc_no: '',
    }))
    setLinkedInfo(null)
    setPrefillChoices([])
  }

  const applyPrefillChoice = (choice, useLinked) => {
    if (useLinked) {
      update(choice.field, choice.value)
    }
    setPrefillChoices((current) => current.filter((item) => item.field !== choice.field))
  }

  const payload = (() => {
    const { version: _version, ...fields } = form
    return {
      ...fields,
      source_module: fields.source_module || null,
      source_record_id: fields.source_record_id ? Number(fields.source_record_id) : null,
      source_doc_no: fields.source_doc_no || null,
      follow_up_status: fields.follow_up_status || null,
      follow_up_date: fields.follow_up_date || null,
      conditions_json: serializeMonitoringConditions(fields.conditions_json),
    }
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
    moduleKey: 'monitoring',
    recordId,
    enabled: Boolean(recordId),
    source,
    onRemote: applyRemote,
  })

  const handleSource = (record) => {
    const previous = sourceRef.current
    setSource(record)
    if (record.status === 'complete' && previous?.status !== 'complete') {
      toast('All needed fields are filled. This record is complete.', 'info')
    }
  }

  const { state: autosave, flush } = useRecordAutosave({
    moduleKey: 'monitoring',
    recordId,
    source,
    payload,
    enabled: Boolean(autosaveEnabled) && !barangayDirty && !approvalLocked,
    identityFields: ['business_name', 'business_owner'],
    onSource: handleSource,
    onCreated: (record) => {
      setRecordId(record.id)
      setSource(record)
      window.history.replaceState(null, '', `/monitoring/${record.id}/edit`)
    },
    onConflict: (data) => {
      setConflict(data)
      setAutosaveEnabled(false)
    },
    onError: (error) => {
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

  // Errors come from a refused save, so a later successful save clears them.
  useEffect(() => {
    if (autosave.status === 'saved') setErrors({})
  }, [autosave.status])

  const reload = async () => {
    if (!recordId) return
    try {
      const result = await api.get(`/monitoring/${recordId}`)
      setSource(result.record)
      setForm(toForm(result.record))
      setConflict(null)
      setLiveNotice(null)
      setAutosaveEnabled(true)
      toast('Latest version loaded.', 'info')
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  const keepMine = async () => {
    if (!recordId) return
    try {
      const result = await api.get(`/monitoring/${recordId}`)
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

  const done = async () => {
    if (approvalLocked) {
      toast('This monitoring record is approved. Only the Zoning Administrator can edit it.', 'error')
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
    navigate(targetId ? `/monitoring/${targetId}` : '/monitoring')
  }

  const isComplete = source?.status === 'complete'
  const followUpDateRequired = form.follow_up_status === 'for_follow_up' || form.follow_up_status === 'resolved'
  const followUpDateLabel = form.follow_up_status === 'resolved' ? 'Date Resolved' : 'Follow-up Date'
  const hasLink = Boolean(form.source_module && form.source_record_id)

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
          backTo={recordId ? `/monitoring/${recordId}` : '/monitoring'}
          backLabel={recordId ? source?.business_name || 'Untitled draft' : 'Monitoring Records'}
          eyebrow="Monitoring"
          title={recordId ? `Edit ${source?.business_name || 'untitled draft'}` : 'New Monitoring Record'}
          subtitle={
            recordId
              ? isComplete
                ? 'Changes are recorded in the audit trail. Saving checks for edits made by others.'
                : 'This is a shared draft. Record the inspection now and finish the result later.'
              : 'Start typing the business name or owner. A draft is created automatically for the whole records team.'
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
                  Enter a business name or business owner to start the draft.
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
                  label={isComplete ? 'Complete' : 'Not finished yet'}
                />
                <AutosaveStatus
                  state={autosave}
                  disabled={!autosaveEnabled || barangayDirty || approvalLocked}
                  pausedLabel={
                    approvalLocked
                      ? 'Read-only while this monitoring record is approved'
                      : 'Saving is paused until this part is finished'
                  }
                />
              </div>
              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <Button
                  variant="secondary"
                  onClick={() => (embedded ? onClose?.() : navigate(recordId ? `/monitoring/${recordId}` : '/monitoring'))}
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
          <FormSection title="Business" description="The business that was inspected and who owns it.">
            <Field
              label="Business Name"
              htmlFor="business_name"
              required
              error={errors.business_name}
              help="The name of the business, e.g. Laoag Hardware Supply."
            >
              <ZaFieldLock field="business_name" label="Business Name">
                <Input
                  id="business_name"
                  autoFocus={!recordId}
                  value={form.business_name}
                  invalid={Boolean(errors.business_name)}
                  onChange={(event) => update('business_name', event.target.value)}
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Business Owner"
              htmlFor="business_owner"
              required
              error={errors.business_owner}
              help="The owner named on the business permit, e.g. Juan Dela Cruz."
            >
              <ZaFieldLock field="business_owner" label="Business Owner">
                <Input
                  id="business_owner"
                  value={form.business_owner}
                  invalid={Boolean(errors.business_owner)}
                  onChange={(event) => update('business_owner', event.target.value)}
                />
              </ZaFieldLock>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Inspection Date"
                htmlFor="inspection_date"
                required
                error={errors.inspection_date}
                help="The date the business was inspected."
              >
                <ZaFieldLock field="inspection_date" label="Inspection Date">
                  <Input
                    id="inspection_date"
                    type="date"
                    value={form.inspection_date}
                    invalid={Boolean(errors.inspection_date)}
                    onChange={(event) => update('inspection_date', event.target.value)}
                  />
                </ZaFieldLock>
              </Field>
              <Field
                label="Inspector"
                htmlFor="inspector_id"
                required
                error={errors.inspector_id}
                help="The Monitoring staff member who inspected the business."
              >
                <ZaFieldLock field="inspector_id" label="Inspector">
                  <Select
                    id="inspector_id"
                    value={form.inspector_id}
                    invalid={Boolean(errors.inspector_id)}
                    onChange={(event) => update('inspector_id', event.target.value)}
                  >
                    <option value="">Select inspector…</option>
                    {inspectors.map((inspector) => (
                      <option key={inspector.id} value={String(inspector.id)}>
                        {inspector.name}
                      </option>
                    ))}
                  </Select>
                </ZaFieldLock>
              </Field>
            </div>
          </FormSection>

          <FormSection title="Property" description="Where the business is located.">
            <Field
              label="Location"
              htmlFor="barangay_number"
              required
              help="The barangay where the business is. Type the number or the name, then choose a suggestion."
            >
              <ZaFieldLock field="barangay_id" label="Location">
                <BarangayPicker
                  ref={barangayRef}
                  value={form.barangay_id}
                  barangays={barangays}
                  error={errors.barangay_id}
                  onSelect={(nextId) => {
                    setForm((current) => ({ ...current, barangay_id: nextId }))
                    setErrors((current) => ({ ...current, barangay_id: undefined }))
                  }}
                  onLookupsChange={setBarangays}
                  onDirtyChange={setBarangayDirty}
                />
              </ZaFieldLock>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Lot No." htmlFor="lot_no" error={errors.lot_no} help="The lot number, e.g. 1234-A.">
                <ZaFieldLock field="lot_no" label="Lot No.">
                  <Input id="lot_no" value={form.lot_no} onChange={(event) => update('lot_no', event.target.value)} />
                </ZaFieldLock>
              </Field>
              <Field
                label="OCT / TCT / TD No."
                htmlFor="oct_tct_td_no"
                error={errors.oct_tct_td_no}
                help="Optional. Include prefixes such as OCT, TCT, or TD, e.g. TCT No. 012-2023001234."
              >
                <ZaFieldLock field="oct_tct_td_no" label="OCT / TCT / TD No.">
                  <Input
                    id="oct_tct_td_no"
                    value={form.oct_tct_td_no}
                    onChange={(event) => update('oct_tct_td_no', event.target.value)}
                    placeholder="e.g. TCT No. 012-2023001234"
                  />
                </ZaFieldLock>
              </Field>
            </div>
          </FormSection>

          <FormSection title="Inspection" description="The result of the inspection and the inspector's remarks.">
            <Field
              label="Decision"
              htmlFor="decision"
              required
              error={errors.decision}
              help="Compliant when the business passed the inspection; Non-compliant when it did not."
            >
              <ZaFieldLock field="decision" label="Decision">
                <DecisionToggle
                  value={form.decision}
                  onChange={updateDecision}
                  options={DECISION_OPTIONS}
                />
              </ZaFieldLock>
            </Field>
            <Field
              label="Remarks"
              htmlFor="remarks"
              error={errors.remarks}
              help="What the inspector found, and what the business should do next."
            >
              <ZaFieldLock field="remarks" label="Remarks">
                <Textarea id="remarks" value={form.remarks} onChange={(event) => update('remarks', event.target.value)} />
              </ZaFieldLock>
            </Field>
          </FormSection>

          <FormSection
            title="Follow-up"
            description="Track whether a re-inspection is needed, when it is due, and when it is resolved."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Follow-up Status"
                htmlFor="follow_up_status"
                error={errors.follow_up_status}
              >
                <ZaFieldLock field="follow_up_status" label="Follow-up Status">
                  <Select
                    id="follow_up_status"
                    value={form.follow_up_status}
                    invalid={Boolean(errors.follow_up_status)}
                    onChange={(event) => update('follow_up_status', event.target.value)}
                  >
                    <option value="">Not set</option>
                    {FOLLOW_UP_STATUSES.map((statusKey) => (
                      <option key={statusKey} value={statusKey}>
                        {FOLLOW_UP_STATUS_LABELS[statusKey]}
                      </option>
                    ))}
                  </Select>
                </ZaFieldLock>
              </Field>
              <Field
                label={followUpDateLabel}
                htmlFor="follow_up_date"
                required={followUpDateRequired}
                error={errors.follow_up_date}
              >
                <ZaFieldLock field="follow_up_date" label={followUpDateLabel}>
                  <Input
                    id="follow_up_date"
                    type="date"
                    value={form.follow_up_date}
                    invalid={Boolean(errors.follow_up_date)}
                    onChange={(event) => update('follow_up_date', event.target.value)}
                  />
                </ZaFieldLock>
              </Field>
            </div>
            <p className="text-[12.5px] leading-relaxed text-[var(--ink-3)]">
              <strong>No follow-up needed</strong> — compliant, nothing more to check.{' '}
              <strong>For follow-up</strong> — needs a re-inspection by the due date.{' '}
              <strong>Resolved</strong> — finding was corrected on the date resolved (original decision stays unchanged).{' '}
              <strong>Closed</strong> — business closed or relocated.
            </p>
          </FormSection>

          <FormSection
            title="Conditions checklist"
            description="Optional. Record whether specific clearance or zoning conditions were met during this inspection."
          >
            <ZaFieldLock field="conditions_json" label="Conditions checklist">
              <MonitoringConditionsChecklist
                value={form.conditions_json}
                disabled={approvalLocked}
                onChange={(nextJson) => update('conditions_json', nextJson)}
              />
            </ZaFieldLock>
          </FormSection>

          <FormSection
            title="Linked record (optional)"
            description="Optional convenience. Link this inspection to an existing LC, ZC or OP to prefill empty fields and copy conditions."
          >
            <div className="space-y-3">
              {!hasLink ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
                  <span className="text-[13px] text-[var(--ink-2)]">
                    Standalone inspection — no clearance, certificate or permit linked.
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-expanded={linkOpen}
                    onClick={() => setLinkOpen((prev) => !prev)}
                  >
                    {linkOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    {linkOpen ? 'Hide picker' : 'Link to LC / ZC / OP'}
                  </button>
                </div>
              ) : (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3.5 text-[13px]">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link2 size={14} className="text-[var(--accent)]" />
                        <span className="font-semibold text-[var(--ink)]">
                          {form.source_module.toUpperCase()} {form.source_doc_no || `#${form.source_record_id}`}
                        </span>
                        {linkedInfo?.decision || source?.source_decision ? (
                          <StatusBadge status={linkedInfo?.decision || source?.source_decision} />
                        ) : null}
                      </div>
                      {source?.source_missing ? (
                        <p className="text-[12.5px] text-[var(--danger)]">
                          The linked record is no longer available. You can remove the link while keeping the business details above.
                        </p>
                      ) : (
                        <p className="text-[12.5px] text-[var(--ink-2)]">
                          {linkedInfo?.owner || source?.source_owner || '—'}
                          {linkedInfo?.date || source?.source_date
                            ? ` · ${formatDate(linkedInfo?.date || source?.source_date)}`
                            : ''}
                          {linkedInfo?.location ? ` · ${linkedInfo.location}` : ''}
                        </p>
                      )}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={approvalLocked}
                      onClick={removeLink}
                    >
                      <Unlink size={13} /> Remove link
                    </Button>
                  </div>

                  {linkedInfo?.conditions?.length ? (
                    <div className="mt-3 border-t border-[var(--border)] pt-2.5">
                      <p className="mb-1 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)]">
                        Source LC conditions ({linkedInfo.conditions.length})
                      </p>
                      <ul className="max-h-36 list-disc space-y-1 overflow-y-auto pl-4 text-[12px] text-[var(--ink-2)]">
                        {linkedInfo.conditions.map((text, index) => (
                          <li key={index}>{text}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              )}

              {prefillChoices.length ? (
                <div className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] p-3 text-[12.5px] space-y-2">
                  <p className="font-semibold text-[var(--ink)]">
                    Some fields already have values. Choose whether to keep yours or use the linked record:
                  </p>
                  {prefillChoices.map((choice) => (
                    <div key={choice.field} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>{choice.label}:</strong> linked value is “{choice.display}”
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => applyPrefillChoice(choice, false)}>
                          Keep current
                        </Button>
                        <Button size="sm" variant="primary" onClick={() => applyPrefillChoice(choice, true)}>
                          Use linked value
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {linkOpen && !hasLink ? (
                <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5">
                  <div className="grid gap-3 sm:grid-cols-[220px_minmax(0,1fr)]">
                    <Field label="Record type" htmlFor="picker_module">
                      <Select
                        id="picker_module"
                        disabled={approvalLocked}
                        value={pickerModule}
                        onChange={(event) => {
                          setPickerModule(event.target.value)
                          setPickerQuery('')
                        }}
                      >
                        {Object.entries(SOURCE_MODULE_LABELS).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Find completed record" htmlFor="picker_query">
                      <div className="relative">
                        <Search
                          size={15}
                          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-3)]"
                        />
                        <Input
                          id="picker_query"
                          className="pl-9"
                          disabled={approvalLocked}
                          value={pickerQuery}
                          onChange={(event) => setPickerQuery(event.target.value)}
                          placeholder="Search by document no., owner, or lot no.…"
                        />
                      </div>
                    </Field>
                  </div>

                  {pickerLoading ? (
                    <p className="text-[12.5px] text-[var(--ink-3)]">Searching completed records…</p>
                  ) : pickerRows.length === 0 ? (
                    <p className="text-[12.5px] text-[var(--ink-3)]">No matching completed records found.</p>
                  ) : (
                    <ul className="max-h-56 divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-[var(--border)]">
                      {pickerRows.map((row) => (
                        <li
                          key={`${row.module}-${row.id}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12.5px] hover:bg-[var(--surface-2)]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--ink)]">
                                {row.module.toUpperCase()} {row.doc_no || `#${row.id}`}
                              </span>
                              {row.decision ? <Badge tone={row.decision === 'Granted' ? 'granted' : 'denied'}>{row.decision}</Badge> : null}
                            </div>
                            <p className="truncate text-[12px] text-[var(--ink-3)]">
                              {row.owner || '—'}
                              {row.date ? ` · ${formatDate(row.date)}` : ''}
                              {row.location ? ` · ${row.location}` : ''}
                              {row.lot_no ? ` · Lot ${row.lot_no}` : ''}
                              {row.oct_tct_td_no ? ` · ${row.oct_tct_td_no}` : ''}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={approvalLocked}
                            onClick={() => applyLinkedSource(row)}
                          >
                            Select
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          </FormSection>

          {Object.values(errors).some(Boolean) ? (
            <Alert tone="danger" title="Some fields need attention">
              {Object.values(errors).filter(Boolean)[0]}
            </Alert>
          ) : null}
        </FormLayout>
        <ConflictDialog
          conflict={conflict}
          fieldLabels={fieldLabels}
          onClose={() => setConflict(null)}
          onReload={reload}
          onKeepMine={keepMine}
        />
      </DraftAttentionProvider>
    </ZaFieldLockProvider>
  )
}
