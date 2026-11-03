import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Copy, Pencil, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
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
  ZaReadOnly,
} from '../components/ui.jsx'
import { ConfirmDialog } from '../components/Modal.jsx'
import QrPanel from '../components/QrPanel.jsx'

function ZaBlock({ value, canEdit, label }) {
  if (!canEdit) return <ZaReadOnly value={value} label="Zoning Administrator only" />
  return (
    <div className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-soft)] px-3.5 py-3">
      <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ok)]">
        <ShieldCheck size={12} strokeWidth={2.2} /> {label}
      </div>
      <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--ink)]">
        {value ? value : <span className="italic text-[var(--ink-3)]">Nothing written yet. Use Edit to add your remarks.</span>}
      </p>
    </div>
  )
}

function TextValue({ children }) {
  if (!children) return '—'
  return <span className="whitespace-pre-wrap">{children}</span>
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
  const [deleting, setDeleting] = useState(false)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [reopening, setReopening] = useState(false)
  const [history, setHistory] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const canEditZa = Boolean(permissions?.canEditZaFields)
  const canViewZa = Boolean(permissions?.canViewZaFields)
  const canGenerateQr = Boolean(permissions?.canGenerateQr)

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

  const reopen = async () => {
    setReopening(true)
    try {
      const result = await api.post(`/${moduleKey}/${id}/reopen`, { version: data.record.version })
      setData((current) => ({ ...current, record: result.record, qr: null }))
      setReopenOpen(false)
      toast('Reopened as a draft. It is no longer a valid document until completed again.', 'info')
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setReopening(false)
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
  const owner = isZc ? record.registered_owner : record.owner_name
  const date = isLc ? record.doc_date : record.date_issued
  const missing = (record.missing_fields || []).map((field) => config.missingFieldLabels?.[field] || field)
  const canDelete = canEditZa || (isDraft && Number(record.created_by) === Number(user?.id))
  const activity = data.activity || []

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
                label={
                  isDraft
                    ? missing.length === 0
                      ? canViewZa
                        ? 'Submitted to ZA'
                        : 'Submitted'
                      : 'Draft'
                    : undefined
                }
              />
              {!isDraft && isLc && canViewZa ? <StatusBadge status={status} /> : null}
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
                  ? ` · missing ${missing.length}: ${missing.join(', ')}`
                  : canViewZa
                    ? ' · ready for ZA review & completion'
                    : ' · submitted to Zoning Administrator'}
              </p>
            ) : record.completed_by_name ? (
              <p className="mt-1 text-[12.5px] text-[var(--ink-3)]">
                Completed by {record.completed_by_name}
                {record.completed_at ? ` on ${formatDateTime(record.completed_at)}` : ''}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => navigate(`/${moduleKey}/new?from=${record.id}`)}>
              <Copy size={14} /> Duplicate
            </Button>
            {permissions?.canReopen && !isDraft ? (
              <Button variant="secondary" onClick={() => setReopenOpen(true)}>
                <RotateCcw size={14} /> Reopen
              </Button>
            ) : null}
            {canDelete ? (
              <Button variant="secondary" size="icon" onClick={() => setConfirmOpen(true)} aria-label="Delete record" title="Delete record">
                <Trash2 size={15} />
              </Button>
            ) : null}
            <Link to={`/${moduleKey}/${record.id}/edit`} className="btn btn-primary">
              {isDraft && canViewZa && missing.length === 0 ? (
                <>
                  <CheckCircle2 size={14} /> Review & Complete
                </>
              ) : (
                <>
                  <Pencil size={14} /> {isDraft ? (canViewZa ? 'Continue draft' : 'Edit submission') : 'Edit'}
                </>
              )}
            </Link>
          </div>
        </div>
      </div>

      {data.warnings?.length ? (
        <Alert tone="warn" className="mb-4" title="Please confirm these figures">
          <ul className="list-disc space-y-1 pl-4">
            {data.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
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
                  <DetailRow label="Decision">
                    <StatusBadge status={record.decision} />
                  </DetailRow>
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
                      <ZaBlock value={record.remarks} canEdit={canEditZa} label="Zoning Administrator" />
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
                  <ZaBlock value={record.za_comment} canEdit={canEditZa} label="Zoning Administrator" />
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
                  <ZaBlock value={record.remarks} canEdit={canEditZa} label="Zoning Administrator" />
                </SectionCard>
              ) : null}
            </>
          ) : null}
        </div>

        <aside className="space-y-4">
          {canGenerateQr ? (
            <QrPanel
              qr={data.qr}
              docNo={record.doc_no}
              moduleKey={moduleKey}
              recordId={record.id}
              draft={isDraft}
              qrGenerationMode={record.qr_generation_mode}
            />
          ) : null}

          <SectionCard title="Record details">
            <DetailRow label="Status">{isDraft ? 'Draft' : canViewZa ? 'Complete' : 'Submitted'}</DetailRow>
            <DetailRow label="Encoded by">{record.created_by_name || '—'}</DetailRow>
            <DetailRow label="Date encoded">{formatDateTime(record.created_at)}</DetailRow>
            <DetailRow label="Last edited by">{record.updated_by_name || '—'}</DetailRow>
            <DetailRow label="Last updated">{formatDateTime(record.updated_at)}</DetailRow>
            <DetailRow label="Version">v{record.version}</DetailRow>
          </SectionCard>

          <SectionCard title="Activity" description="Created, edited, completed and reopened">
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
                        ? 'Created the draft'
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

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={remove}
        busy={deleting}
        title={`Delete ${record.doc_no || 'this draft'}?`}
        description={
          isDraft && !canEditZa
            ? 'This draft will be discarded. It stays in the audit trail but cannot be restored from the app.'
            : `${owner || 'This record'} will be removed from the ${config.plural.toLowerCase()} list.`
        }
      />

      <ConfirmDialog
        open={reopenOpen}
        onClose={() => setReopenOpen(false)}
        onConfirm={reopen}
        busy={reopening}
        confirmLabel="Reopen as draft"
        tone="warn"
        title="Reopen this completed record?"
        description="The record becomes an editable draft again."
      >
        The QR code and verification page will show “Not valid yet” until the record is marked complete again. The action
        is recorded in the audit trail.
      </ConfirmDialog>
    </>
  )
}
