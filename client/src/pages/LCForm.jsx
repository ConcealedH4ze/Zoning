import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { lcDraftSchema, lcSchema, fieldErrorsFrom } from '@shared/schemas.js'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { todayISO } from '../lib/format.js'
import { mergeRemoteFields, useRecordAutosave, useRecordLive } from '../lib/live.js'
import { Field, Input, Select, Textarea, Button, Alert, SkeletonBlock, ZaReadOnly } from '../components/ui.jsx'
import { DecisionToggle, DocField, MoneyInput, NumberInput } from '../components/FormFields.jsx'
import { BarangayPicker } from '../components/BarangayPicker.jsx'
import FormLayout, { FormSection } from '../components/FormLayout.jsx'
import ConflictDialog from '../components/ConflictDialog.jsx'
import QrPreference from '../components/QrPreference.jsx'
import { AutosaveStatus, DraftBanner } from '../components/DraftStatus.jsx'

const config = MODULES.lc

const emptyForm = () => ({
  doc_date: todayISO(),
  doc_no: '',
  owner_name: '',
  barangay_id: '',
  classification_id: '',
  land_area: '',
  lot_no: '',
  building_coverage: '',
  project_type: '',
  decision: 'Granted',
  special_conditions: '',
  or_no: '',
  or_date: '',
  amount_paid: '',
  remarks: '',
  inspection_remarks: '',
  qr_generation_mode: 'on_complete',
})

function toForm(record, duplicate = false) {
  return {
    doc_date: duplicate ? todayISO() : record.doc_date || (record.status === 'draft' ? '' : todayISO()),
    doc_no: duplicate ? '' : record.doc_no || '',
    owner_name: record.owner_name || '',
    barangay_id: record.barangay_id ? String(record.barangay_id) : '',
    classification_id: record.classification_id ? String(record.classification_id) : '',
    land_area: record.land_area !== null && record.land_area !== undefined ? Number(record.land_area).toFixed(2) : '',
    lot_no: record.lot_no || '',
    building_coverage:
      record.building_coverage !== null && record.building_coverage !== undefined
        ? Number(record.building_coverage).toFixed(2)
        : '',
    project_type: record.project_type || '',
    decision: record.decision || (duplicate ? 'Granted' : ''),
    special_conditions: record.special_conditions || '',
    or_no: record.or_no || '',
    or_date: record.or_date || '',
    amount_paid:
      record.amount_paid !== null && record.amount_paid !== undefined ? Number(record.amount_paid).toFixed(2) : '',
    remarks: duplicate ? '' : record.remarks || '',
    inspection_remarks: record.inspection_remarks || '',
    qr_generation_mode: duplicate ? 'on_complete' : record.qr_generation_mode || 'on_complete',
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

export default function LCForm() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const duplicateId = searchParams.get('from')
  const navigate = useNavigate()
  const toast = useToast()
  const { permissions } = useAuth()
  const canEditZa = Boolean(permissions?.canEditZaFields)

  const [recordId, setRecordId] = useState(id || null)
  const [form, setForm] = useState(emptyForm)
  const [source, setSource] = useState(null)
  const [lookups, setLookups] = useState({ barangays: [], classifications: [] })
  const [projectTypes, setProjectTypes] = useState([])
  const [lastDocNo, setLastDocNo] = useState(null)
  const [loading, setLoading] = useState(Boolean(id || duplicateId))
  const [saving, setSaving] = useState('')
  const [errors, setErrors] = useState({})
  const [duplicate, setDuplicate] = useState(null)
  const [conflict, setConflict] = useState(null)
  const [liveNotice, setLiveNotice] = useState(null)
  const [autosaveEnabled, setAutosaveEnabled] = useState(true)
  const [barangayDirty, setBarangayDirty] = useState(false)
  const barangayRef = useRef(null)
  const formRef = useRef(form)
  const sourceRef = useRef(source)
  formRef.current = form
  sourceRef.current = source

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
    } else if (duplicateId) {
      setLoading(true)
      api
        .get(`/lc/${duplicateId}`)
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
        .get('/lc?pageSize=10')
        .then((result) => {
          if (alive) setLastDocNo(result.lastDocNo)
        })
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [id, duplicateId, navigate, toast])

  const set = (key) => (event) => {
    const value = event.target ? event.target.value : event
    setForm((current) => ({ ...current, [key]: value }))
    setErrors((current) => ({ ...current, [key]: undefined }))
    if (key === 'doc_no') setDuplicate(null)
  }

  const payload = (() => {
    const { version: _version, ...fields } = form
    return fields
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
    enabled: Boolean(recordId) && !saving && source?.status === 'draft',
    source,
    onRemote: applyRemote,
  })

  const autosave = useRecordAutosave({
    moduleKey: 'lc',
    recordId,
    source,
    payload,
    enabled: Boolean(autosaveEnabled) && !barangayDirty && !saving,
    identityFields: ['doc_no', 'owner_name'],
    onSource: setSource,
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
        setAutosaveEnabled(false)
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

  const submit = async (mode = 'draft') => {
    setErrors({})
    setDuplicate(null)
    const resolved = barangayRef.current
      ? await barangayRef.current.resolve({ quiet: false })
      : { ok: true, id: form.barangay_id }
    if (!resolved.ok) {
      toast(resolved.message || 'Finish the barangay entry first.', 'error')
      return
    }
    if (String(resolved.id) !== String(form.barangay_id)) {
      setForm((current) => ({ ...current, barangay_id: resolved.id }))
    }
    const submission = { ...payload, barangay_id: resolved.id }
    const completing = mode === 'complete' || mode === 'save-complete'
    const parsed = (completing ? lcSchema : lcDraftSchema).safeParse(submission)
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
        result = await api.post('/lc', { ...parsed.data, status: mode === 'complete' ? 'complete' : 'draft' })
      } else if (mode === 'complete') {
        result = await api.post(`/lc/${recordId}/complete`, { ...parsed.data, version: source?.version })
      } else {
        result = await api.put(`/lc/${recordId}`, { ...parsed.data, version: source?.version })
      }
      toast(
        mode === 'complete'
          ? 'Locational Clearance marked complete.'
          : mode === 'save-complete'
            ? 'Locational Clearance saved.'
            : 'Draft saved.',
      )
      navigate(`/lc/${result.record.id}`, { replace: true })
    } catch (error) {
      if (error.data?.code === 'version_conflict' || error.data?.code === 'field_conflicts') {
        setConflict(error.data)
        return
      }
      if (error.data?.code === 'duplicate_doc_no') {
        setDuplicate(error.data)
        setErrors({ doc_no: 'This number already exists.' })
        document.getElementById('doc_no')?.focus()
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

  const classificationOptions = lookups.classifications.filter(
    (item) => item.active || String(item.id) === String(form.classification_id),
  )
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
    <>
      <FormLayout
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
            <DraftBanner
              record={source}
              config={config}
              editors={editors}
              notice={liveNotice}
              onReload={reload}
              disabled={Boolean(saving)}
            />
            {!source ? (
              <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--ink-3)]">
                Enter a document number or owner name to start the draft. You can leave the rest for later.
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
              <AutosaveStatus state={autosave} disabled={!autosaveEnabled || barangayDirty} />
            </div>
            <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => navigate(recordId ? `/lc/${recordId}` : '/lc')}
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
                    Mark complete
                  </Button>
                </>
              )}
            </div>
          </>
        }
      >
        <FormSection title="Applicant & date" description="The application date and the owner named on the decision.">
          <Field label="Date" htmlFor="doc_date" required error={errors.doc_date}>
            <Input
              id="doc_date"
              type="date"
              value={form.doc_date}
              invalid={Boolean(errors.doc_date)}
              onChange={set('doc_date')}
            />
          </Field>
          <DocField
            modulePath="/lc"
            label="Locational Decision No."
            value={form.doc_no}
            onChange={(value) => {
              setForm((current) => ({ ...current, doc_no: value }))
              setErrors((current) => ({ ...current, doc_no: undefined }))
              setDuplicate(null)
            }}
            error={errors.doc_no}
            lastDocNo={lastDocNo}
            duplicate={duplicate}
          />
          <Field label="Name of Owner" htmlFor="owner_name" required error={errors.owner_name}>
            <Input
              id="owner_name"
              value={form.owner_name}
              invalid={Boolean(errors.owner_name)}
              onChange={set('owner_name')}
              placeholder="Full name of the owner"
            />
          </Field>
        </FormSection>

        <FormSection title="Property" description="Location, zoning and the physical description of the project.">
          <Field label="Location of Property" htmlFor="barangay_number" required>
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
          </Field>
          <Field label="Zoning Classification" htmlFor="classification_id" required error={errors.classification_id}>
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
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Total Land Area (sq. m.)" htmlFor="land_area" required error={errors.land_area}>
              <NumberInput
                id="land_area"
                value={form.land_area}
                invalid={Boolean(errors.land_area)}
                onChange={(value) => {
                  setForm((current) => ({ ...current, land_area: value }))
                  setErrors((current) => ({ ...current, land_area: undefined }))
                }}
              />
            </Field>
            <Field label="Bldg. Coverage (sq. m.)" htmlFor="building_coverage" error={errors.building_coverage}>
              <NumberInput
                id="building_coverage"
                value={form.building_coverage}
                invalid={Boolean(errors.building_coverage)}
                onChange={(value) => {
                  setForm((current) => ({ ...current, building_coverage: value }))
                  setErrors((current) => ({ ...current, building_coverage: undefined }))
                }}
              />
            </Field>
          </div>
          <Field label="Lot No." htmlFor="lot_no" error={errors.lot_no}>
            <Input id="lot_no" value={form.lot_no} onChange={set('lot_no')} placeholder="e.g. 1234-A" />
          </Field>
          <Field
            label="Type of Project"
            htmlFor="project_type"
            error={errors.project_type}
            hint="Start typing to reuse a project type from past entries."
          >
            <Input
              id="project_type"
              list="lc-project-types"
              value={form.project_type}
              onChange={set('project_type')}
              placeholder="e.g. Residential House"
              autoComplete="off"
            />
            <datalist id="lc-project-types">
              {projectTypes.map((type) => (
                <option key={type} value={type} />
              ))}
            </datalist>
          </Field>
        </FormSection>

        <FormSection title="Decision" description="Record the zoning decision and any special conditions.">
          <Field label="Decision" htmlFor="decision" required error={errors.decision}>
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
          >
            <Textarea id="special_conditions" value={form.special_conditions} onChange={set('special_conditions')} />
          </Field>
        </FormSection>

        <FormSection title="Payment" description="Official receipt details for the fees collected.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="OR No." htmlFor="or_no" error={errors.or_no}>
              <Input id="or_no" value={form.or_no} onChange={set('or_no')} />
            </Field>
            <Field
              label="OR Date"
              htmlFor="or_date"
              error={errors.or_date}
              hint="Cannot be earlier than the application date."
            >
              <Input id="or_date" type="date" value={form.or_date} invalid={Boolean(errors.or_date)} onChange={set('or_date')} />
            </Field>
          </div>
          <Field label="Amount Paid" htmlFor="amount_paid" error={errors.amount_paid}>
            <MoneyInput
              id="amount_paid"
              value={form.amount_paid}
              invalid={Boolean(errors.amount_paid)}
              onChange={(value) => {
                setForm((current) => ({ ...current, amount_paid: value }))
                setErrors((current) => ({ ...current, amount_paid: undefined }))
              }}
            />
          </Field>
        </FormSection>

        <FormSection
          title="Remarks"
          description="Inspection remarks are open to all staff. ZA remarks are restricted and audited."
        >
          {canEditZa ? (
            <Field
              label="Remarks (Zoning Admin / OR use only)"
              htmlFor="remarks"
              hint="Only a Zoning Administrator can change this field. Every change is recorded."
            >
              <Textarea id="remarks" value={form.remarks} onChange={set('remarks')} maxLength={4000} />
            </Field>
          ) : (
            <div>
              <p className="label">Remarks (Zoning Admin / OR use only)</p>
              <ZaReadOnly value={form.remarks} />
            </div>
          )}
          <Field label="Inspection Remarks" htmlFor="inspection_remarks" error={errors.inspection_remarks} hint="Optional.">
            <Textarea id="inspection_remarks" value={form.inspection_remarks} onChange={set('inspection_remarks')} />
          </Field>
        </FormSection>

        <FormSection
          title="QR code"
          description="Choose when the verification code becomes available. A QR code never makes a draft valid."
        >
          <QrPreference
            value={form.qr_generation_mode}
            onChange={(value) => setForm((current) => ({ ...current, qr_generation_mode: value }))}
            moduleKey="lc"
            recordId={recordId}
            status={source?.status}
            docNo={source?.doc_no}
          />
        </FormSection>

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
    </>
  )
}
