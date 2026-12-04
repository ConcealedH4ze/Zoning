import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Link2 } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { formatDate, todayISO } from '../lib/format.js'
import { mergeRemoteFields, useRecordAutosave, useRecordLive } from '../lib/live.js'
import { useFocusParam } from '../lib/useFocusParam.js'
import { Alert, Button, DraftAttentionProvider, Field, Input, SkeletonBlock, StatusBadge, Textarea } from '../components/ui.jsx'
import { DocField, MoneyInput } from '../components/FormFields.jsx'
import FormLayout, { FormSection } from '../components/FormLayout.jsx'
import LcPicker from '../components/LcPicker.jsx'
import ConflictDialog from '../components/ConflictDialog.jsx'
import { ZaFieldLock, ZaFieldLockProvider, useZaFieldLock } from '../components/ZaFieldLock.jsx'
import { AutosaveStatus, DraftBanner, REQUIRED_FINISHED_MESSAGE } from '../components/DraftStatus.jsx'
import PaymentRows from '../components/PaymentRows.jsx'
import ServiceClockSection from '../components/ServiceClockSection.jsx'

const config = MODULES.op

// Non-ZA fields that a ZA must confirm before changing a saved value.
const LOCK_FIELDS = [
  'doc_no',
  'date_issued',
  'date_received',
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
  date_received: '',
  service_type: '',
  owner_name: '',
  lc_id: '',
  manual_override: false,
  lc_no: '',
  lc_approval_date: '',
  lc_project_type: '',
  lc_special_conditions: '',
  or_no: '',
  payments: [{ or_no: '', or_date: '', amount: '' }],
  or_date: '',
  amount_paid: '',
  za_comment: '',
})

function toForm(record) {
  return {
    doc_no: record.doc_no || '',
    date_issued: record.date_issued || (record.status === 'draft' ? '' : todayISO()),
    date_received: record.date_received || '',
    service_type: record.service_type || '',
    owner_name: record.owner_name || '',
    lc_id: record.lc_id ? String(record.lc_id) : '',
    manual_override: Boolean(record.manual_override),
    lc_no: record.lc_no || '',
    lc_approval_date: record.lc_approval_date || '',
    lc_project_type: record.lc_project_type || '',
    lc_special_conditions: record.lc_special_conditions || '',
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
    or_date: record.or_date || '',
    amount_paid:
      record.amount_paid !== null && record.amount_paid !== undefined ? Number(record.amount_paid).toFixed(2) : '',
    za_comment: record.za_comment || '',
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

export default function OPForm({ embedded = false, onClose }) {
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
  const [lastDocNo, setLastDocNo] = useState(null)
  const [loading, setLoading] = useState(Boolean(id))
  useFocusParam(loading)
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
    } else {
      setLoading(false)
      setSource(null)
      setRecordId(null)
      api
        .get('/op?pageSize=10')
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
    const { version: _version, or_no: _orNo, or_date: _orDate, amount_paid: _amountPaid, ...fields } = form
    return stripZa({
      ...fields,
      lc_id: form.manual_override ? null : fields.lc_id,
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
    moduleKey: 'op',
    recordId,
    source,
    payload,
    enabled: Boolean(autosaveEnabled) && !approvalLocked,
    identityFields: ['doc_no', 'owner_name'],
    onSource: handleSource,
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

  // A finishing step that saves pending changes before it closes the form.
  const done = async () => {
    if (approvalLocked) {
      toast('This permit is approved. Only the Zoning Administrator can edit it.', 'error')
      return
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
    navigate(targetId ? `/op/${targetId}` : '/op')
  }

  const linked = !form.manual_override
  const savedLc = Boolean(source && (source.lc_id || source.lc_no))
  const isComplete = source?.status === 'complete'
  const softWarnings = []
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
                canViewZa={canViewZa}
              />
              {!source ? (
                <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                  Enter a document number or owner name to start the draft. The LC link can be added later.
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
                  disabled={!autosaveEnabled || approvalLocked}
                  pausedLabel={
                    approvalLocked ? 'Read-only while this permit is approved' : 'Saving is paused until this part is finished'
                  }
                />
              </div>
              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <Button
                  variant="secondary"
                  onClick={() => (embedded ? onClose?.() : navigate(recordId ? `/op/${recordId}` : '/op'))}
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
            <Field
              label="Date Issued"
              htmlFor="date_issued"
              required
              error={errors.date_issued}
              help="The date the permit was issued, e.g. 05 Nov 2026."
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
              label="Name of Owner"
              htmlFor="owner_name"
              required
              error={errors.owner_name}
              help="The full name written on the permit, e.g. Juan Dela Cruz."
            >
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

          <ServiceClockSection
            moduleKey="op"
            form={form}
            source={source}
            disabled={approvalLocked}
            onField={(field, value) => update(field, value)}
            onChanged={reload}
          />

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
                hint="Search by LC number or owner name. Only complete LCs without an issued OP are listed."
                help="Link the approved Locational Clearance this permit belongs to. LCs that already have an issued OP are hidden."
              >
                <ZaFieldLock field="lc_id" label="Locational Clearance No." saved={savedLc}>
                  <LcPicker
                    value={form.lc_id}
                    lcNo={form.lc_no}
                    date={form.date_issued}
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

          <FormSection title="Payments" description="Official receipts for the permit fees. One row per OR.">
            <PaymentRows
              payments={form.payments}
              warnings={source?.payment_warnings || []}
              onChange={(rows) => setForm((current) => ({ ...current, payments: rows }))}
            />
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
        fieldLabels={config.missingFieldLabels}
        onClose={() => setConflict(null)}
        onReload={reload}
        onKeepMine={keepMine}
      />
    </ZaFieldLockProvider>
  )
}
