import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Link2 } from 'lucide-react'
import { opDraftSchema, opSchema, fieldErrorsFrom } from '@shared/schemas.js'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { formatDate, todayISO } from '../lib/format.js'
import { mergeRemoteFields, useRecordAutosave, useRecordLive } from '../lib/live.js'
import { Alert, Button, Field, Input, SkeletonBlock, Textarea } from '../components/ui.jsx'
import { DocField, MoneyInput } from '../components/FormFields.jsx'
import FormLayout, { FormSection } from '../components/FormLayout.jsx'
import LcPicker from '../components/LcPicker.jsx'
import ConflictDialog from '../components/ConflictDialog.jsx'
import QrPreference from '../components/QrPreference.jsx'
import { ZaFieldLock, ZaFieldLockProvider, useZaFieldLock } from '../components/ZaFieldLock.jsx'
import { AutosaveStatus, DraftBanner } from '../components/DraftStatus.jsx'

const config = MODULES.op

// Non-ZA fields that a ZA must confirm before changing a saved value.
const LOCK_FIELDS = [
  'doc_no',
  'date_issued',
  'owner_name',
  'lc_id',
  'lc_no',
  'lc_approval_date',
  'lc_project_type',
  'lc_special_conditions',
  'or_no',
  'or_date',
  'amount_paid',
]

const emptyForm = () => ({
  doc_no: '',
  date_issued: todayISO(),
  owner_name: '',
  lc_id: '',
  manual_override: false,
  lc_no: '',
  lc_approval_date: '',
  lc_project_type: '',
  lc_special_conditions: '',
  or_no: '',
  or_date: '',
  amount_paid: '',
  za_comment: '',
  qr_generation_mode: 'on_complete',
})

function toForm(record, duplicate = false) {
  return {
    doc_no: duplicate ? '' : record.doc_no || '',
    date_issued: duplicate ? todayISO() : record.date_issued || (record.status === 'draft' ? '' : todayISO()),
    owner_name: record.owner_name || '',
    lc_id: record.lc_id ? String(record.lc_id) : '',
    manual_override: Boolean(record.manual_override),
    lc_no: record.lc_no || '',
    lc_approval_date: record.lc_approval_date || '',
    lc_project_type: record.lc_project_type || '',
    lc_special_conditions: record.lc_special_conditions || '',
    or_no: record.or_no || '',
    or_date: record.or_date || '',
    amount_paid:
      record.amount_paid !== null && record.amount_paid !== undefined ? Number(record.amount_paid).toFixed(2) : '',
    za_comment: duplicate ? '' : record.za_comment || '',
    qr_generation_mode: duplicate ? 'on_complete' : record.qr_generation_mode || 'on_complete',
  }
}

function focusFirst(errors) {
  const key = Object.keys(errors)[0]
  if (!key) return
  const element = document.getElementById(key)
  if (element) {
    element.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setTimeout(() => element.focus({ preventScroll: true }), 120)
  }
}

export default function OPForm() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const duplicateId = searchParams.get('from')
  const navigate = useNavigate()
  const toast = useToast()
  const { permissions } = useAuth()
  const canViewZa = Boolean(permissions?.canViewZaFields)

  const [recordId, setRecordId] = useState(id || null)
  const [form, setForm] = useState(emptyForm)
  const [source, setSource] = useState(null)
  const [lastDocNo, setLastDocNo] = useState(null)
  const [loading, setLoading] = useState(Boolean(id || duplicateId))
  const [saving, setSaving] = useState('')
  const [errors, setErrors] = useState({})
  const [duplicate, setDuplicate] = useState(null)
  const [conflict, setConflict] = useState(null)
  const [liveNotice, setLiveNotice] = useState(null)
  const [autosaveEnabled, setAutosaveEnabled] = useState(true)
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
    if (id) {
      setLoading(true)
      api
        .get(`/op/${id}`)
        .then((result) => {
          if (!alive) return
          setSource(result.record)
          setRecordId(result.record.id)
          setForm(toForm(result.record))
        })
        .catch((error) => {
          toast(error.message, 'error')
          navigate('/op', { replace: true })
        })
        .finally(() => {
          if (alive) setLoading(false)
        })
    } else if (duplicateId) {
      setLoading(true)
      api
        .get(`/op/${duplicateId}`)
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
        .get('/op?pageSize=10')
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

  const chooseLc = (row) => {
    setForm((current) => ({
      ...current,
      lc_id: String(row.id),
      lc_no: row.doc_no,
      lc_approval_date: row.doc_date || '',
      lc_project_type: row.project_type || '',
      lc_special_conditions: row.special_conditions || '',
      owner_name: row.owner_name || current.owner_name,
    }))
    setErrors((current) => ({ ...current, lc_no: undefined, lc_id: undefined }))
  }

  const clearLc = () => {
    setForm((current) => ({
      ...current,
      lc_id: '',
      lc_no: '',
      lc_approval_date: '',
      lc_project_type: '',
      lc_special_conditions: '',
    }))
  }

  const toggleManual = (enabled) => {
    setForm((current) =>
      enabled
        ? {
            ...current,
            manual_override: true,
            lc_id: '',
          }
        : {
            ...current,
            manual_override: false,
            lc_no: '',
            lc_approval_date: '',
            lc_project_type: '',
            lc_special_conditions: '',
          },
    )
    setErrors((current) => ({ ...current, lc_no: undefined, lc_id: undefined }))
  }

  const stripZa = (data) => {
    if (canViewZa) return data
    const next = { ...data }
    for (const key of config.zaFields) delete next[key]
    return next
  }

  const payload = (() => {
    const { version: _version, ...fields } = form
    return stripZa({ ...fields, lc_id: form.manual_override ? null : fields.lc_id })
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
    moduleKey: 'op',
    recordId,
    enabled: Boolean(recordId) && !saving && source?.status === 'draft',
    source,
    onRemote: applyRemote,
  })

  const autosave = useRecordAutosave({
    moduleKey: 'op',
    recordId,
    source,
    payload,
    enabled: Boolean(autosaveEnabled) && !saving,
    identityFields: ['doc_no', 'owner_name'],
    onSource: setSource,
    onCreated: (record) => {
      setRecordId(record.id)
      setSource(record)
      window.history.replaceState(null, '', `/op/${record.id}/edit`)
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
      }
    },
  })

  const reload = async () => {
    if (!recordId) return
    try {
      const result = await api.get(`/op/${recordId}`)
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
      const result = await api.get(`/op/${recordId}`)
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

  const submit = async (mode = 'draft') => {
    setErrors({})
    setDuplicate(null)
    const submission = stripZa(payload)
    const completing = mode === 'complete' || mode === 'save-complete'
    const parsed = (completing ? opSchema : opDraftSchema).safeParse(submission)
    if (!parsed.success) {
      const next = fieldErrorsFrom(parsed.error)
      setErrors(next)
      toast(completing ? 'Complete the highlighted fields first.' : 'Check the highlighted fields.', 'error')
      focusFirst(next)
      return
    }
    setSaving(mode)
    setAutosaveEnabled(false)
    try {
      let result
      if (!recordId) {
        result = await api.post('/op', { ...stripZa(parsed.data), status: mode === 'complete' ? 'complete' : 'draft' })
      } else if (mode === 'complete') {
        result = await api.post(`/op/${recordId}/complete`, { ...stripZa(parsed.data), version: source?.version })
      } else {
        result = await api.put(`/op/${recordId}`, { ...stripZa(parsed.data), version: source?.version })
      }
      toast(
        mode === 'complete'
          ? canViewZa
            ? 'Occupancy Permit marked complete.'
            : 'Submitted to ZA.'
          : mode === 'save-complete'
            ? 'Occupancy Permit saved.'
            : 'Draft saved.',
      )
      navigate(`/op/${result.record.id}`, { replace: true })
    } catch (error) {
      if (error.data?.code === 'version_conflict' || error.data?.code === 'field_conflicts') {
        setConflict(error.data)
        return
      }
      if (error.data?.code === 'duplicate_doc_no') {
        setDuplicate(error.data)
        setErrors({ doc_no: 'This number already exists.' })
        return
      }
      if (error.data?.fieldErrors) {
        setErrors(error.data.fieldErrors)
        focusFirst(error.data.fieldErrors)
      }
      toast(error.message, 'error')
    } finally {
      setSaving('')
    }
  }

  const linked = !form.manual_override
  const savedLc = Boolean(source && (source.lc_id || source.lc_no))
  const isComplete = source?.status === 'complete'
  const defaultMode = isComplete ? 'save-complete' : 'draft'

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
      <FormLayout
        backTo={recordId ? `/op/${recordId}` : '/op'}
        backLabel={recordId ? source?.doc_no || 'Untitled draft' : 'Occupancy Permits'}
        eyebrow="Occupancy Permit"
        title={recordId ? `Edit ${source?.doc_no || 'untitled draft'}` : 'New Occupancy Permit'}
        subtitle={
          recordId
            ? isComplete
              ? 'Changes are recorded in the audit trail. Saving checks for edits made by others.'
              : 'This is a shared draft. Link an LC or enter a legacy LC, and finish it when ready.'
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
              disabled={Boolean(saving)}
              canViewZa={canViewZa}
            />
            {!source ? (
              <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                Enter a document number or owner name to start the draft. The LC link can be added later.
              </p>
            ) : null}
          </>
        }
        onSubmit={(event) => {
          event.preventDefault()
          submit(defaultMode)
        }}
        footer={
          <>
            <div className="min-w-0">
              <AutosaveStatus state={autosave} disabled={!autosaveEnabled} />
            </div>
            <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
              {!canViewZa && !isComplete ? (
                <p className="w-full text-right text-[12px] leading-relaxed text-[var(--ink-3)]">
                  Sends this to ZA for decision. You can still edit it afterwards.
                </p>
              ) : null}
              <Button
                variant="secondary"
                onClick={() => navigate(recordId ? `/op/${recordId}` : '/op')}
                disabled={Boolean(saving)}
              >
                Cancel
              </Button>
              {isComplete ? (
                <Button variant="primary" onClick={() => submit('save-complete')} loading={saving === 'save-complete'}>
                  Save changes
                </Button>
              ) : (
                <>
                  <Button variant="secondary" onClick={() => submit('draft')} loading={saving === 'draft'}>
                    Save draft
                  </Button>
                  <Button variant="primary" onClick={() => submit('complete')} loading={saving === 'complete'}>
                    {canViewZa ? 'Mark complete' : 'Submit'}
                  </Button>
                </>
              )}
            </div>
          </>
        }
      >
        <FormSection title="Permit" description="The certificate number, issue date and owner.">
          <ZaFieldLock field="doc_no" label="Occupancy Permit Cert No.">
            <DocField
              modulePath="/op"
              label="Occupancy Permit Cert No."
              value={form.doc_no}
              onChange={(value) => update('doc_no', value)}
              error={errors.doc_no}
              lastDocNo={lastDocNo}
              duplicate={duplicate}
            />
          </ZaFieldLock>
          <Field label="Date Issued" htmlFor="date_issued" required error={errors.date_issued}>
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
          <Field label="Name of Owner" htmlFor="owner_name" required error={errors.owner_name}>
            <ZaFieldLock field="owner_name" label="Name of Owner">
              <Input
                id="owner_name"
                value={form.owner_name}
                invalid={Boolean(errors.owner_name)}
                onChange={(event) => update('owner_name', event.target.value)}
              />
            </ZaFieldLock>
          </Field>
        </FormSection>

        <FormSection
          title="Locational Clearance"
          description="Approval date, project type and special condition come from the linked LC."
        >
          <ZaFieldLock field="lc_manual" label="Legacy LC mode" saved={savedLc}>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                checked={form.manual_override}
                onChange={(event) => toggleManual(event.target.checked)}
              />
              <span>
                <span className="block text-[13.5px] font-medium text-[var(--ink)]">Legacy LC not in the system</span>
                <span className="mt-0.5 block text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                  Enter the LC details by hand. The permit is not linked to an LC record.
                </span>
              </span>
            </label>
          </ZaFieldLock>

          {linked ? (
            <Field
              label="Locational Clearance No."
              error={errors.lc_no || errors.lc_id}
              hint="Search by LC number or owner name. Only complete LCs are listed."
            >
              <ZaFieldLock field="lc_id" label="Locational Clearance No." saved={savedLc}>
                <LcPicker
                  value={form.lc_id}
                  lcNo={form.lc_no}
                  onSelect={chooseLc}
                  onClear={clearLc}
                  error={errors.lc_no || errors.lc_id}
                />
              </ZaFieldLock>
            </Field>
          ) : (
            <>
              <Field label="Locational Clearance No." htmlFor="lc_no" error={errors.lc_no}>
                <ZaFieldLock field="lc_no" label="Locational Clearance No.">
                  <Input
                    id="lc_no"
                    value={form.lc_no}
                    invalid={Boolean(errors.lc_no)}
                    onChange={(event) => update('lc_no', event.target.value)}
                    placeholder="Legacy LC number"
                  />
                </ZaFieldLock>
              </Field>
              <Field label="Date of Approval of LC" htmlFor="lc_approval_date" error={errors.lc_approval_date}>
                <ZaFieldLock field="lc_approval_date" label="Date of Approval of LC">
                  <Input
                    id="lc_approval_date"
                    type="date"
                    value={form.lc_approval_date}
                    invalid={Boolean(errors.lc_approval_date)}
                    onChange={(event) => update('lc_approval_date', event.target.value)}
                  />
                </ZaFieldLock>
              </Field>
              <Field label="Type of Project (in the LC)" htmlFor="lc_project_type" error={errors.lc_project_type}>
                <ZaFieldLock field="lc_project_type" label="Type of Project (in the LC)">
                  <Input
                    id="lc_project_type"
                    value={form.lc_project_type}
                    onChange={(event) => update('lc_project_type', event.target.value)}
                  />
                </ZaFieldLock>
              </Field>
              <Field
                label="Special Condition (in the LC)"
                htmlFor="lc_special_conditions"
                error={errors.lc_special_conditions}
              >
                <ZaFieldLock field="lc_special_conditions" label="Special Condition (in the LC)">
                  <Textarea
                    id="lc_special_conditions"
                    value={form.lc_special_conditions}
                    onChange={(event) => update('lc_special_conditions', event.target.value)}
                  />
                </ZaFieldLock>
              </Field>
            </>
          )}

          {linked ? (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
              <p className="mb-3 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
                <Link2 size={11} /> From the linked LC · read only
              </p>
              <div className="space-y-3">
                <Field label="Date of Approval of LC" htmlFor="lc_approval_display">
                  <Input
                    id="lc_approval_display"
                    disabled
                    value={form.lc_approval_date ? formatDate(form.lc_approval_date) : ''}
                    placeholder="Select a Locational Clearance above"
                  />
                </Field>
                <Field label="Type of Project (in the LC)" htmlFor="lc_project_display">
                  <Input id="lc_project_display" disabled value={form.lc_project_type || ''} />
                </Field>
                <Field label="Special Condition (in the LC)" htmlFor="lc_condition_display">
                  <Textarea
                    id="lc_condition_display"
                    disabled
                    className="min-h-[78px]"
                    value={form.lc_special_conditions || ''}
                  />
                </Field>
              </div>
            </div>
          ) : null}
        </FormSection>

        <FormSection title="Payment" description="Official receipt details for the permit fees.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="OR No." htmlFor="or_no" error={errors.or_no}>
              <ZaFieldLock field="or_no" label="OR No.">
                <Input id="or_no" value={form.or_no} onChange={(event) => update('or_no', event.target.value)} />
              </ZaFieldLock>
            </Field>
            <Field label="OR Date" htmlFor="or_date" error={errors.or_date}>
              <ZaFieldLock field="or_date" label="OR Date">
                <Input
                  id="or_date"
                  type="date"
                  value={form.or_date}
                  invalid={Boolean(errors.or_date)}
                  onChange={(event) => update('or_date', event.target.value)}
                />
              </ZaFieldLock>
            </Field>
          </div>
          <Field label="Amount Paid" htmlFor="amount_paid" error={errors.amount_paid}>
            <ZaFieldLock field="amount_paid" label="Amount Paid">
              <MoneyInput
                id="amount_paid"
                value={form.amount_paid}
                invalid={Boolean(errors.amount_paid)}
                onChange={(value) => update('amount_paid', value)}
              />
            </ZaFieldLock>
          </Field>
        </FormSection>

        {canViewZa ? (
          <FormSection title="ZA Comment" description="Reserved for the Zoning Administrator. Every change is audited.">
            <Field label="ZA Comment" htmlFor="za_comment" hint="Only a Zoning Administrator can change this field.">
              <Textarea
                id="za_comment"
                value={form.za_comment}
                onChange={(event) => update('za_comment', event.target.value)}
              />
            </Field>
          </FormSection>
        ) : null}

        {canViewZa ? (
          <FormSection
            title="QR code"
            description="Choose when the verification code becomes available. A QR code never makes a draft valid."
          >
            <QrPreference
              value={form.qr_generation_mode}
              onChange={(value) => setForm((current) => ({ ...current, qr_generation_mode: value }))}
              moduleKey="op"
              recordId={recordId}
              status={source?.status}
              docNo={source?.doc_no}
            />
          </FormSection>
        ) : null}

        {Object.values(errors).some(Boolean) ? (
          <Alert tone="danger" title="Some fields need attention">
            {Object.values(errors).filter(Boolean)[0]}
          </Alert>
        ) : null}
      </FormLayout>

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
