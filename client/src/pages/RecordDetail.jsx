import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Pencil,
  Printer,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { formatDate, formatDateTime, formatMoney, formatNumber } from '../lib/format.js'
import {
  Alert,
  Badge,
  Button,
  DetailRow,
  EmptyState,
  PageHeader,
  SectionCard,
  SkeletonBlock,
  StatusBadge,
  Textarea,
  ZaReadOnly,
} from '../components/ui.jsx'
import { ConfirmDialog, Modal } from '../components/Modal.jsx'
import QrPanel from '../components/QrPanel.jsx'
import CertificatePrintDialog from '../components/CertificatePrintDialog.jsx'
import LCForm from './LCForm.jsx'
import OPForm from './OPForm.jsx'
import ZCForm from './ZCForm.jsx'

function ZaBlock({ value, canEdit, label, onSave, saving }) {
  const [draft, setDraft] = useState(value || '')

  useEffect(() => {
    setDraft(value || '')
  }, [value])

  if (!canEdit) return <ZaReadOnly value={value} label="Zoning Administrator only" />
  return (
    <div className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-soft)] p-3.5">
      <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ok)]">
        <ShieldCheck size={12} strokeWidth={2.2} /> {label}
      </div>
      <Textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        maxLength={4000}
        rows={3}
        aria-label={`${label} remarks`}
        placeholder="Add remarks..."
      />
      <div className="mt-2 flex justify-end">
        <Button
          size="sm"
          variant="primary"
          loading={saving}
          disabled={draft === (value || '')}
          onClick={() => onSave(draft)}
        >
          Save remarks
        </Button>
      </div>
    </div>
  )
}

function TextValue({ children }) {
  if (!children) return '—'
  return <span className="whitespace-pre-wrap">{children}</span>
}

function ImportSourceSection({ importSource }) {
  const [open, setOpen] = useState(false)
  const [rawOpen, setRawOpen] = useState(false)
  if (!importSource) return null

  const cleaned = importSource.issues?.cleaned || []
  const mapped = importSource.issues?.mapped || []
  const unreadable = importSource.issues?.unreadable || []
  const allModified = [...cleaned, ...mapped]
  const original = importSource.original || {}
  const rawKeys = Object.keys(original)

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[13px] shadow-sm overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between p-3.5 text-left bg-[var(--surface-2)] hover:bg-[var(--surface-3)] transition-colors cursor-pointer"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2">
          <FileSpreadsheet size={16} className="text-[var(--accent)] shrink-0" />
          <span className="font-semibold text-[13.5px] text-[var(--ink)]">
            Imported from Excel
          </span>
          <span className="text-[12px] text-[var(--ink-3)]">
            Sheet “{importSource.sheet_name}”, row {importSource.sheet_row}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {unreadable.length > 0 ? (
            <span className="rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-300/40 px-1.5 py-0.5 text-[11px] font-medium">
              ⚠️ {unreadable.length} unreadable
            </span>
          ) : null}
          {allModified.length > 0 ? (
            <span className="rounded bg-[var(--surface-3)] px-1.5 py-0.5 text-[11px] text-[var(--ink-2)]">
              {allModified.length} cleaned / mapped
            </span>
          ) : null}
          {open ? <ChevronDown size={15} className="text-[var(--ink-3)]" /> : <ChevronRight size={15} className="text-[var(--ink-3)]" />}
        </div>
      </button>

      {open ? (
        <div className="p-3.5 space-y-3.5 border-t border-[var(--border)]">
          <p className="text-[12px] text-[var(--ink-3)]">
            Imported in batch #{importSource.batch_id} from spreadsheet row {importSource.sheet_row}.
          </p>

          {unreadable.length > 0 ? (
            <div className="rounded-md border border-amber-300/60 bg-amber-500/10 p-3 space-y-1.5 text-[12.5px] text-amber-900 dark:text-amber-200">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle size={14} className="shrink-0" /> Could not read safely from Excel (left blank):
              </p>
              <ul className="list-disc pl-5 space-y-1 text-[12px]">
                {unreadable.map((u, i) => (
                  <li key={i}>
                    <strong>{u.field}</strong>: was <code className="font-mono bg-black/10 dark:bg-white/10 px-1 rounded">"{u.original}"</code>
                    {u.reason ? ` — ${u.reason}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {allModified.length > 0 ? (
            <div className="space-y-1.5">
              <p className="font-medium text-[12.5px] text-[var(--ink)]">
                Values normalized or mapped from spreadsheet:
              </p>
              <div className="overflow-x-auto rounded border border-[var(--border)]">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[var(--surface-2)]">
                    <tr>
                      <th className="p-2">Field</th>
                      <th className="p-2">Original in Excel</th>
                      <th className="p-2">Stored Value</th>
                      <th className="p-2">Rule / Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allModified.map((m, i) => (
                      <tr key={i} className="border-t border-[var(--border)]">
                        <td className="p-2 font-medium">{m.field}</td>
                        <td className="p-2 font-mono text-[11.5px] text-[var(--ink-2)]">{m.original}</td>
                        <td className="p-2 font-medium text-[var(--ink)]">{String(m.stored ?? '—')}</td>
                        <td className="p-2 text-[11.5px] text-[var(--ink-3)]">{m.rule || 'Cleaned format'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {rawKeys.length > 0 ? (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setRawOpen((prev) => !prev)}
                className="text-[12px] text-[var(--accent)] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                {rawOpen ? 'Hide full original Excel row' : 'View full original Excel row'}
              </button>
              {rawOpen ? (
                <div className="mt-2 rounded bg-[var(--surface-2)] p-2.5 border border-[var(--border)] max-h-[220px] overflow-auto text-[11.5px] space-y-1">
                  {rawKeys.map((k) => (
                    <div key={k} className="flex gap-2">
                      <span className="font-medium text-[var(--ink)] min-w-[140px] shrink-0">{k}:</span>
                      <span className="font-mono text-[var(--ink-2)] break-all">{String(original[k] ?? '—')}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export default function RecordDetail({ moduleKey }) {
  const { id } = useParams()
  const config = MODULES[moduleKey]
  const navigate = useNavigate()
  const toast = useToast()
  const { permissions, user } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [history, setHistory] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [zaSavingField, setZaSavingField] = useState('')
  const canEditZa = Boolean(permissions?.canEditZaFields)
  const canViewZa = Boolean(permissions?.canViewZaFields)

  useEffect(() => {
    let alive = true
    if (!data) setLoading(true)
    setError('')
    api
      .get(`/${moduleKey}/${id}`)
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
    // `data` is intentionally read only to avoid a skeleton on polling refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleKey, id, refreshKey])

  useEffect(() => {
    if (data?.record?.status !== 'draft') return undefined
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setRefreshKey((key) => key + 1)
    }, 15000)
    return () => clearInterval(timer)
  }, [data?.record?.status])

  useEffect(() => {
    if (!data || !canEditZa) return undefined
    let alive = true
    api
      .get(`/${moduleKey}/${id}/za-history`)
      .then((result) => {
        if (alive) setHistory(result.history)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [data, canEditZa, moduleKey, id])

  const remove = async () => {
    setDeleting(true)
    try {
      await api.del(`/${moduleKey}/${id}`)
      toast(`${config.label} deleted.`)
      navigate(config.path, { replace: true })
    } catch (requestError) {
      toast(requestError.message, 'error')
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-4 w-24" />
        <SkeletonBlock className="h-8 w-72" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <SkeletonBlock className="h-64 w-full" />
            <SkeletonBlock className="h-52 w-full" />
          </div>
          <SkeletonBlock className="h-80 w-full" />
        </div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <>
        <PageHeader title={config.label} description="Record view" />
        <div className="card">
          <EmptyState
            title="This record could not be opened"
            description={error || 'The record may have been deleted.'}
            action={
              <Link to={config.path} className="btn btn-secondary btn-sm">
                Back to {config.plural.toLowerCase()}
              </Link>
            }
          />
        </div>
      </>
    )
  }

  const record = data.record
  const isLc = moduleKey === 'lc'
  const isOp = moduleKey === 'op'
  const isZc = moduleKey === 'zc'
  const isDraft = record.status === 'draft'
  const status = isLc ? record.decision : 'Issued'
  const approvalLabel = isLc ? 'Clearance' : isOp ? 'Permit' : 'Certificate'
  const approvalNoun = approvalLabel.toLowerCase()
  const owner = isZc ? record.registered_owner : record.owner_name
  const date = isLc ? record.doc_date : record.date_issued
  const missing = (record.missing_fields || []).map((field) => config.missingFieldLabels?.[field] || field)
  const canDelete = canEditZa || (isDraft && Number(record.created_by) === Number(user?.id))
  const activity = data.activity || []
  const saveZaField = async (field, value, savingKey = field) => {
    setZaSavingField(savingKey)
    try {
      const result = await api.patch(`/${moduleKey}/${record.id}/merge`, {
        version: record.version,
        changes: { [field]: { from: record[field] ?? null, to: value } },
      })
      setData((current) => ({ ...current, record: result.record }))
      setRefreshKey((current) => current + 1)
      toast(field === 'decision' ? 'Decision saved.' : 'Remarks saved.')
      return true
    } catch (requestError) {
      toast(requestError.message, 'error')
      return false
    } finally {
      setZaSavingField('')
    }
  }
  const approveCurrentRecord = async () => {
    setZaSavingField('record-approval')
    try {
      const result = await api.post(`/${moduleKey}/${record.id}/approval`, {
        version: record.version,
      })
      setData((current) => ({ ...current, record: result.record }))
      setRefreshKey((current) => current + 1)
      toast(`${approvalLabel} approved. Record staff can no longer edit it.`)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setZaSavingField('')
    }
  }

  return (
    <>
      <div className="page-in mb-5">
        <Link
          to={config.path}
          className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-3)] hover:text-[var(--ink)]"
        >
          <ArrowLeft size={13} /> {config.plural}
        </Link>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-3)]">{config.label}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1 className="break-words text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)] md:text-[27px]">
                {record.doc_no || 'Untitled draft'}
              </h1>
              <StatusBadge
                status={record.status}
                label={isDraft ? 'Not finished yet' : canViewZa ? 'Complete' : 'Sent to ZA'}
              />
              {!isDraft && isLc && canViewZa ? <StatusBadge status={status} /> : null}
              {!isDraft && record.approved_at ? <Badge tone="granted">{approvalLabel} approved</Badge> : null}
              {!isDraft && !isLc ? <Badge tone="granted">Issued</Badge> : null}
              {isOp && record.manual_override ? <Badge tone="warn">Manual LC</Badge> : null}
            </div>
            <p className="mt-1.5 text-[14px] text-[var(--ink-2)]">
              {owner || '—'} · {formatDate(date)}
            </p>
            {isDraft ? (
              <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                {record.created_by_name ? `Encoded by ${record.created_by_name}` : 'Shared draft'}
                {record.updated_by_name && record.updated_by_name !== record.created_by_name
                  ? ` · last edited by ${record.updated_by_name}`
                  : ''}
                {missing.length
                  ? ` · ${missing.length} ${missing.length === 1 ? 'thing' : 'things'} still to fill in: ${missing.join(', ')}`
                  : ''}
              </p>
            ) : record.completed_by_name ? (
              <p className="mt-1 text-[12.5px] text-[var(--ink-3)]">
                Completed by {record.completed_by_name}
                {record.completed_at ? ` on ${formatDateTime(record.completed_at)}` : ''}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canDelete ? (
              <Button variant="secondary" size="icon" onClick={() => setConfirmOpen(true)} aria-label="Delete record" title="Delete record">
                <Trash2 size={15} />
              </Button>
            ) : null}
            <button type="button" className="btn btn-secondary" onClick={() => setPrintOpen(true)}>
              <Printer size={14} /> Certificate
            </button>
            {record.barangay_id || record.lot_no ? (
              <Link
                to={`/timeline?barangay_id=${encodeURIComponent(record.barangay_id || '')}&lot_no=${encodeURIComponent(record.lot_no || '')}`}
                className="btn btn-secondary"
                title="Every clearance, certificate and permit for this lot"
              >
                Property history
              </Link>
            ) : null}
            {!isDraft ? (
              <Link
                to={`/${moduleKey}/new?from=${record.id}`}
                className="btn btn-secondary"
                title="Start a new record with this record’s details filled in"
              >
                <Copy size={14} /> Copy as new
              </Link>
            ) : null}
            {!(record.approved_at && !canEditZa) ? (
              <button type="button" className="btn btn-primary" onClick={() => setEditOpen(true)}>
                <Pencil size={14} /> {isDraft ? (canViewZa ? 'Continue draft' : 'Edit submission') : 'Edit'}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {data.warnings?.length ? (
        <Alert tone="warn" className="mb-4" title="Please check these numbers">
          <ul className="list-disc space-y-1 pl-4">
            {data.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <p className="mt-1.5 text-[12.5px]">You can still save. These are reminders, not blocks.</p>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <SectionCard
            title={`${approvalLabel} approval`}
            description={
              isLc
                ? 'Separate from the Granted/Denied decision. Approval prevents Encoder and Monitoring edits; the ZA can still make audited corrections.'
                : `Approval prevents Encoder and Monitoring edits; the ZA can still make audited corrections.`
            }
          >
            <DetailRow label="Approval status">
              {record.approved_at ? <Badge tone="granted">Approved</Badge> : <Badge tone="warn">Not approved</Badge>}
            </DetailRow>
            {record.approved_at ? (
              <>
                <DetailRow label="Approved on">{formatDate(record.approved_at)}</DetailRow>
                <DetailRow label="Approved by">{record.approved_by_name || '—'}</DetailRow>
              </>
            ) : canEditZa && !isDraft ? (
              <div className="pt-2">
                <Button
                  variant="primary"
                  loading={zaSavingField === 'record-approval'}
                  disabled={Boolean(zaSavingField)}
                  onClick={approveCurrentRecord}
                >
                  Approve {approvalNoun}
                </Button>
              </div>
            ) : (
              <p className="text-[13px] text-[var(--ink-3)]">
                {isDraft ? `Complete this ${approvalNoun} before it can be approved.` : 'Waiting for the Zoning Administrator to approve this record.'}
              </p>
            )}
          </SectionCard>
          {isLc ? (
            <>
              <SectionCard title="Applicant">
                <DetailRow label="Name of Owner">{record.owner_name}</DetailRow>
                <DetailRow label="Date">{formatDate(record.doc_date)}</DetailRow>
              </SectionCard>
              <SectionCard title="Property">
                <DetailRow label="Location of Property">{record.location || '—'}</DetailRow>
                <DetailRow label="Zoning Classification">{record.classification_name || '—'}</DetailRow>
                <DetailRow label="Total Land Area">{formatNumber(record.land_area)} sq. m.</DetailRow>
                <DetailRow label="Lot No.">{record.lot_no || '—'}</DetailRow>
                <DetailRow label="Bldg. Coverage">
                  {record.building_coverage === null ? '—' : `${formatNumber(record.building_coverage)} sq. m.`}
                </DetailRow>
                <DetailRow label="Type of Project">{record.project_type || '—'}</DetailRow>
              </SectionCard>
              <SectionCard title={canViewZa ? 'Decision' : 'Special conditions'}>
                {canViewZa ? (
                  <>
                    <DetailRow label="Decision">
                      <StatusBadge status={record.decision} />
                    </DetailRow>
                    {record.decision ? (
                      <DetailRow label={record.decision === 'Granted' ? 'Decision recorded on' : 'Decision date'}>
                        {record.decision_at ? formatDate(record.decision_at) : 'Not recorded'}
                      </DetailRow>
                    ) : null}
                    {canEditZa && !isDraft ? (
                      <div className="flex flex-wrap gap-2 pt-2">
                        <Button
                          variant="primary"
                          loading={zaSavingField === 'decision'}
                          disabled={Boolean(zaSavingField)}
                          onClick={() => saveZaField('decision', 'Granted')}
                        >
                          Set decision: Granted
                        </Button>
                        <Button
                          variant="secondary"
                          className="border-[var(--danger)] text-[var(--danger)]"
                          loading={zaSavingField === 'decision-denied'}
                          disabled={Boolean(zaSavingField)}
                          onClick={() => saveZaField('decision', 'Denied', 'decision-denied')}
                        >
                          Set decision: Denied
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : null}
                <DetailRow label="Special Condition/s">
                  <TextValue>{record.special_conditions}</TextValue>
                </DetailRow>
              </SectionCard>
              <SectionCard title="Payment">
                <DetailRow label="OR No.">{record.or_no || '—'}</DetailRow>
                <DetailRow label="OR Date">{formatDate(record.or_date)}</DetailRow>
                <DetailRow label="Amount Paid">
                  <span className="tabular-nums font-medium">{formatMoney(record.amount_paid)}</span>
                </DetailRow>
              </SectionCard>
              <SectionCard title="Remarks">
                <div className="space-y-4">
                  {canViewZa ? (
                    <div>
                      <p className="label">{config.zaFieldLabel}</p>
                      <ZaBlock
                        value={record.remarks}
                        canEdit={canEditZa}
                        label="Zoning Administrator"
                        onSave={(value) => saveZaField('remarks', value)}
                        saving={zaSavingField === 'remarks'}
                      />
                    </div>
                  ) : null}
                  <div>
                    <p className="label">Inspection Remarks</p>
                    <p className="whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-3 text-[14px]">
                      {record.inspection_remarks || <span className="text-[var(--ink-3)]">—</span>}
                    </p>
                  </div>
                </div>
              </SectionCard>
            </>
          ) : null}

          {isOp ? (
            <>
              <SectionCard title="Permit">
                <DetailRow label="Occupancy Permit Cert No.">{record.doc_no}</DetailRow>
                <DetailRow label="Date Issued">{formatDate(record.date_issued)}</DetailRow>
                <DetailRow label="Name of Owner">{record.owner_name}</DetailRow>
              </SectionCard>
              <SectionCard
                title="Locational Clearance"
                description={record.manual_override ? 'Legacy LC entered manually' : 'Linked to an approved LC'}
              >
                <DetailRow label="Locational Clearance No.">
                  {record.lc_id ? (
                    <Link to={`/lc/${record.lc_id}`} className="font-medium text-[var(--accent)] hover:underline">
                      {record.lc_no}
                    </Link>
                  ) : (
                    record.lc_no || '—'
                  )}
                </DetailRow>
                <DetailRow label="Date of Approval">{formatDate(record.lc_approval_date)}</DetailRow>
                <DetailRow label="Type of Project">
                  <TextValue>{record.lc_project_type}</TextValue>
                </DetailRow>
                <DetailRow label="Special Condition">
                  <TextValue>{record.lc_special_conditions}</TextValue>
                </DetailRow>
              </SectionCard>
              <SectionCard title="Payment">
                <DetailRow label="OR No.">{record.or_no || '—'}</DetailRow>
                <DetailRow label="OR Date">{formatDate(record.or_date)}</DetailRow>
                <DetailRow label="Amount Paid">
                  <span className="tabular-nums font-medium">{formatMoney(record.amount_paid)}</span>
                </DetailRow>
              </SectionCard>
              {canViewZa ? (
                <SectionCard title="ZA Comment">
                  <ZaBlock
                    value={record.za_comment}
                    canEdit={canEditZa}
                    label="Zoning Administrator"
                    onSave={(value) => saveZaField('za_comment', value)}
                    saving={zaSavingField === 'za_comment'}
                  />
                </SectionCard>
              ) : null}
            </>
          ) : null}

          {isZc ? (
            <>
              <SectionCard title="Certificate">
                <DetailRow label="Zoning Certificate No.">{record.doc_no}</DetailRow>
                <DetailRow label="Registered Owner">{record.registered_owner}</DetailRow>
                <DetailRow label="Date Issued">{formatDate(record.date_issued)}</DetailRow>
              </SectionCard>
              <SectionCard title="Property">
                <DetailRow label="Lot No.">{record.lot_no || '—'}</DetailRow>
                <DetailRow label="OCT / TCT / TD No.">{record.oct_tct_td_no || '—'}</DetailRow>
                <DetailRow label="Total Area">{formatNumber(record.total_area)} sq. m.</DetailRow>
                <DetailRow label="Property Location">{record.location || '—'}</DetailRow>
                <DetailRow label="Classification in Tax Declaration">{record.tax_declaration_classification || '—'}</DetailRow>
                <DetailRow label="Existing Classification">{record.classification_name || '—'}</DetailRow>
              </SectionCard>
              <SectionCard title="Area per Classification">
                {record.areas?.length ? (
                  <div className="overflow-hidden rounded-lg border border-[var(--border)]">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Classification</th>
                          <th className="text-right">Area (sq. m.)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {record.areas.map((area) => (
                          <tr key={area.id}>
                            <td>{area.classification_name || '—'}</td>
                            <td className="text-right tabular-nums">{formatNumber(area.area)}</td>
                          </tr>
                        ))}
                        <tr>
                          <td className="font-medium">Total</td>
                          <td className="text-right font-medium tabular-nums">
                            {formatNumber(record.areas.reduce((sum, area) => sum + Number(area.area || 0), 0))}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="py-4 text-center text-[13.5px] text-[var(--ink-3)]">No area breakdown encoded.</p>
                )}
              </SectionCard>
              <SectionCard title="Payment">
                <DetailRow label="OR No.">{record.or_no || '—'}</DetailRow>
                <DetailRow label="Amount Paid">
                  <span className="tabular-nums font-medium">{formatMoney(record.amount_paid)}</span>
                </DetailRow>
              </SectionCard>
              {canViewZa ? (
                <SectionCard title="Remarks">
                  <ZaBlock
                    value={record.remarks}
                    canEdit={canEditZa}
                    label="Zoning Administrator"
                    onSave={(value) => saveZaField('remarks', value)}
                    saving={zaSavingField === 'remarks'}
                  />
                </SectionCard>
              ) : null}
            </>
          ) : null}

          <ImportSourceSection importSource={data.importSource} />
        </div>

        <aside className="space-y-4">
          {data.qr ? (
            <QrPanel
              qr={data.qr}
              docNo={record.doc_no}
              moduleKey={moduleKey}
              recordId={record.id}
              draft={isDraft}
              canRevoke={Boolean(permissions?.canRevokeQr)}
              onChanged={() => setRefreshKey((value) => value + 1)}
            />
          ) : null}

          <SectionCard title="Record details">
            <DetailRow label="Status">
              {isDraft ? 'Not finished yet' : canViewZa ? 'Complete' : 'Sent to ZA'}
            </DetailRow>
            <DetailRow label="Encoded by">{record.created_by_name || '—'}</DetailRow>
            <DetailRow label="Date encoded">{formatDateTime(record.created_at)}</DetailRow>
            <DetailRow label="Last edited by">{record.updated_by_name || '—'}</DetailRow>
            <DetailRow label="Last updated">{formatDateTime(record.updated_at)}</DetailRow>
            <DetailRow label="Version">v{record.version}</DetailRow>
          </SectionCard>

          <SectionCard title="Activity" description="Created, edited and completed">
            {activity.length === 0 ? (
              <p className="text-[13px] text-[var(--ink-3)]">No activity recorded yet.</p>
            ) : (
              <ol className="max-h-[320px] space-y-3 overflow-y-auto pr-1">
                {activity.map((entry) => (
                  <li key={entry.id} className="border-l-2 border-[var(--border)] pl-3">
                    <p className="text-[12px] text-[var(--ink-3)]">
                      {entry.user_name || 'Unknown'} · {formatDateTime(entry.created_at)}
                    </p>
                    <p className="mt-0.5 text-[13px] text-[var(--ink)]">
                      {entry.action === 'create'
                        ? 'Created the record'
                        : entry.action === 'approve_clearance'
                          ? 'Approved the clearance'
                          : entry.action === 'approve_record'
                            ? `Approved the ${approvalNoun}`
                            : entry.action === 'import'
                              ? entry.old_value && Number(entry.old_value) > 0
                                ? `Imported (${entry.old_value} ${Number(entry.old_value) === 1 ? 'detail' : 'details'} added during import)`
                                : entry.new_value
                                  ? `Imported from Excel (Batch #${entry.new_value})`
                                  : 'Imported from Excel'
                              : entry.action === 'complete'
                                ? canViewZa
                                  ? 'Marked the record complete'
                                  : 'Submitted the record to ZA'
                                : entry.action === 'reopen'
                                  ? canViewZa
                                    ? 'Reopened the record as a draft'
                                    : 'Returned the record for edits'
                                  : entry.action === 'delete'
                                    ? 'Deleted the record'
                                    : entry.field
                                      ? `Edited ${entry.field}`
                                      : 'Edited the record'}
                    </p>
                    {entry.field && entry.action === 'update' && (entry.old_value || entry.new_value) ? (
                      <p className="mt-0.5 break-words text-[12px] text-[var(--ink-3)]">
                        {entry.old_value ? `${entry.old_value} → ` : ''}
                        {entry.new_value || '—'}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>

          {canEditZa ? (
            <SectionCard title="ZA review history" description="Visible to Zoning Administrators only">
              {history === null ? (
                <div className="space-y-2">
                  <SkeletonBlock className="h-4 w-full" />
                  <SkeletonBlock className="h-4 w-3/4" />
                </div>
              ) : history.length === 0 ? (
                <p className="text-[13px] text-[var(--ink-3)]">No changes to this field yet.</p>
              ) : (
                <ol className="max-h-[260px] space-y-3 overflow-y-auto pr-1">
                  {history.map((entry) => (
                    <li key={entry.id} className="border-l-2 border-[var(--border)] pl-3">
                      <p className="text-[12px] text-[var(--ink-3)]">
                        {entry.user_name || 'Unknown'} · {formatDateTime(entry.created_at)}
                      </p>
                      {entry.old_value ? (
                        <p className="mt-1 text-[12.5px] text-[var(--ink-3)] line-through decoration-[var(--border-strong)]">
                          {entry.old_value}
                        </p>
                      ) : null}
                      <p className="mt-0.5 whitespace-pre-wrap text-[13px] text-[var(--ink)]">{entry.new_value || '—'}</p>
                    </li>
                  ))}
                </ol>
              )}
            </SectionCard>
          ) : null}
        </aside>
      </div>

      <Modal
        open={editOpen}
        onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }}
        title={`Edit ${record.doc_no || 'untitled draft'}`}
        description="Changes save automatically and are checked against edits made by others."
        width="max-w-4xl"
      >
        {moduleKey === 'lc' ? <LCForm embedded onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }} /> : null}
        {moduleKey === 'op' ? <OPForm embedded onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }} /> : null}
        {moduleKey === 'zc' ? <ZCForm embedded onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }} /> : null}
      </Modal>

      <CertificatePrintDialog
        key={`${moduleKey}-${record.id}`}
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        moduleKey={moduleKey}
        recordId={record.id}
        onPrinted={() => setRefreshKey((value) => value + 1)}
      />

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={remove}
        busy={deleting}
        title={`Delete ${isDraft ? 'draft ' : ''}“${record.doc_no || 'Untitled draft'}”?`}
        confirmLabel="Yes, delete it"
        description={`${owner ? `${owner} · ` : ''}This can’t be undone from the app. The record stays in the audit trail.`}
      />

    </>
  )
}
