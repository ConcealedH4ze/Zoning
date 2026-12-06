import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, Check, RefreshCw } from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { Alert, Badge, Button, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'
import { MODULES } from '../modules.js'
import { formatDate, formatDateTime } from '../lib/format.js'

const recordLink = (module, id) => `/${module}/${id}`

function concernLink(item) {
  const base = `/${item.module}/${item.recordId}/edit`
  if (item.kind === 'op_snapshot') return `${base}?focus=lc_no`
  if (item.kind === 'zc_area') {
    return `${base}?focus=${/total area/i.test(item.message || '') ? 'total_area' : 'areas'}`
  }
  if (item.kind === 'duplicate_or') return `${base}?focus=or_no`
  if (item.kind === 'impossible_date') {
    return `${base}?focus=${item.module === 'lc' ? 'doc_date' : 'date_issued'}`
  }
  if (item.kind === 'number_format') return `${base}?focus=doc_no`
  return recordLink(item.module, item.recordId)
}

const CONCERN_LABELS = {
  op_snapshot: 'OP mismatch',
  zc_area: 'Area',
  duplicate_or: 'Duplicate OR',
  impossible_date: 'Date',
  number_format: 'Doc no.',
}

function Stat({ label, value, hint, to, alert = false }) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12.5px] text-[var(--ink-2)]">{label}</p>
        {alert ? (
          <span
            className="inline-flex h-2 w-2 shrink-0 rounded-full bg-[var(--warn)]"
            title="Needs attention"
            aria-label="Needs attention"
          />
        ) : null}
      </div>
      <p className="mt-1 text-[24px] font-semibold leading-none tabular-nums">{value}</p>
      <p className="mt-1.5 text-[11.5px] text-[var(--ink-3)]">{hint}</p>
    </>
  )
  return to ? (
    <Link to={to} className="card block p-4 hover:border-[var(--border-strong)]">
      {body}
    </Link>
  ) : (
    <div className="card p-4">{body}</div>
  )
}

export default function ZaInbox() {
  const toast = useToast()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['za', 'records', 'review'], () => setReloadKey((key) => key + 1))

  useEffect(() => {
    let alive = true
    setError('')
    api
      .get('/za/inbox')
      .then((result) => alive && setData(result))
      .catch((requestError) => alive && setError(requestError.message))
    return () => {
      alive = false
    }
  }, [reloadKey])

  const refreshOp = async (id) => {
    setBusy(`op-${id}`)
    try {
      const result = await api.post(`/checks/op/${id}/refresh`, {})
      toast(`Permit refreshed from its clearance (${result.changed} field${result.changed === 1 ? '' : 's'}).`, 'success')
      setReloadKey((value) => value + 1)
      window.dispatchEvent(new CustomEvent('za-inbox-updated'))
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const resolveCheck = async (item) => {
    const busyKey = `resolve-${item.key}`
    setBusy(busyKey)
    try {
      await api.post('/za/checks/resolve', item)
      toast('Concern marked as resolved.', 'success')
      setReloadKey((value) => value + 1)
      window.dispatchEvent(new CustomEvent('za-inbox-updated'))
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  if (error) {
    return (
      <Alert tone="danger" title="The ZA inbox could not load">
        {error}
      </Alert>
    )
  }

  return (
    <div className="page-in">
      <PageHeader
        eyebrow="Zoning Administrator"
        title="ZA inbox"
        description="Everything waiting on you: decisions, approvals, review items, reprints and consistency checks. Each row opens the record where the action is signed and audited."
      />

      {!data ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((item) => (
            <SkeletonBlock key={item} className="h-24 w-full" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat
              label="Awaiting decision"
              value={data.counts.awaitingDecision}
              hint="Complete LCs with no Granted/Denied"
              to="/lc"
            />
            <Stat
              label="Awaiting approval"
              value={data.counts.awaitingApproval}
              hint="Complete records not yet approved"
            />
            <Stat label="Review queue" value={data.counts.reviewOpen} hint="Imported rows to decide" to="/review" />
            <Stat label="Reprints (30 days)" value={data.counts.reprints} hint="Copies printed after the first" />
            <Stat label="Stale drafts" value={data.counts.staleDrafts} hint="Drafts untouched for 7 days" />
            <Stat
              label="Overdue services"
              value={data.counts.overdueServices || 0}
              hint="Past the ARTA due date, drafts included"
              alert={(data.counts.overdueServices || 0) > 0}
            />
            <Stat
              label="Consistency notes"
              value={data.counts.consistency}
              hint="Mismatches worth checking"
              alert={data.counts.consistency > 0}
            />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <SectionCard title="Decisions to record" description="Complete clearances without a decision">
              {data.awaitingDecision.length === 0 ? (
                <p className="text-[13px] text-[var(--ink-3)]">Nothing waiting.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {data.awaitingDecision.map((row) => (
                    <li key={row.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <Link to={recordLink('lc', row.id)} className="text-[13px] font-medium text-[var(--accent)] hover:underline">
                          {row.doc_no || `LC #${row.id}`}
                        </Link>
                        <p className="truncate text-[12px] text-[var(--ink-3)]">{row.owner || '—'}</p>
                      </div>
                      <span className="text-[12px] tabular-nums text-[var(--ink-3)]">{row.date || '—'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <SectionCard title="Approvals pending" description="All document types waiting for the ZA signature">
              {data.awaitingApproval.length === 0 ? (
                <p className="text-[13px] text-[var(--ink-3)]">Nothing waiting.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {data.awaitingApproval.map((row) => (
                    <li key={`${row.module}-${row.id}`} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <Link to={recordLink(row.module, row.id)} className="text-[13px] font-medium text-[var(--accent)] hover:underline">
                          {row.doc_no || `${MODULES[row.module]?.short} #${row.id}`}
                        </Link>
                        <p className="truncate text-[12px] text-[var(--ink-3)]">
                          {MODULES[row.module]?.short} · {row.owner || '—'}
                        </p>
                      </div>
                      <span className="text-[12px] tabular-nums text-[var(--ink-3)]">{row.date || '—'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <SectionCard title="Recent reprints" description="Printed after the first copy, with who and why">
              {data.reprints.length === 0 ? (
                <p className="text-[13px] text-[var(--ink-3)]">No reprints in the last 30 days.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {data.reprints.map((row) => (
                    <li key={row.id} className="py-2 first:pt-0 last:pb-0">
                      <Link to={recordLink(row.module, row.record_id)} className="text-[13px] font-medium text-[var(--accent)] hover:underline">
                        {row.doc_no || `${row.module.toUpperCase()} #${row.record_id}`}
                      </Link>
                      <p className="text-[12px] text-[var(--ink-3)]">
                        {formatDateTime(row.printed_at)} · {row.printed_by || 'unknown'}
                        {row.reason ? ` · “${row.reason}”` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <SectionCard title="Stale drafts" description="Started more than a week ago and not finished">
              {data.staleDrafts.length === 0 ? (
                <p className="text-[13px] text-[var(--ink-3)]">No stale drafts.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {data.staleDrafts.map((row) => (
                    <li key={`${row.module}-${row.id}`} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <Link to={recordLink(row.module, row.id)} className="text-[13px] font-medium text-[var(--accent)] hover:underline">
                          {row.doc_no || `${MODULES[row.module]?.short} #${row.id}`}
                        </Link>
                        <p className="truncate text-[12px] text-[var(--ink-3)]">{row.owner || '—'}</p>
                      </div>
                      <span className="text-[12px] text-[var(--ink-3)]">{formatDateTime(row.updated_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>

          <SectionCard
            className="mt-4"
            title="Overdue services (ARTA)"
            description="Applications past their published processing time. A draft counts: what ARTA measures is the time from receipt, not from encoding."
          >
            {!data.overdueServices?.length ? (
              <p className="text-[13px] text-[var(--ink-3)]">No application is past its due date.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {data.overdueServices.map((row) => (
                  <li key={`${row.module}-${row.id}`} className="flex flex-wrap items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <Link
                        to={recordLink(row.module, row.id)}
                        className="text-[13px] font-medium text-[var(--accent)] hover:underline"
                      >
                        {row.doc_no || `${MODULES[row.module]?.short} #${row.id}`}
                      </Link>
                      <p className="truncate text-[12px] text-[var(--ink-3)]">
                        {MODULES[row.module]?.short} · {row.owner || '—'}
                        {row.status === 'draft' ? ' · draft' : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-[12px] tabular-nums text-[var(--warn)]">
                      Due {formatDate(row.due_date) || row.due_date} · {row.daysLate} working day
                      {row.daysLate === 1 ? '' : 's'} late
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          <SectionCard
            className="mt-4"
            title="Consistency checks"
            description="Data that does not agree with itself. Mark a concern resolved once checked, or refresh an OP snapshot."
          >
            {data.checks.length === 0 ? (
              <p className="text-[13px] text-[var(--ink-3)]">No inconsistencies found.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {data.checks.map((item, index) => (
                  <li key={`${item.kind}-${item.module}-${item.recordId}-${index}`} className="flex flex-wrap items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="inline-flex h-2 w-2 shrink-0 rounded-full bg-[var(--warn)]"
                          title="Concern"
                          aria-hidden="true"
                        />
                        <Link to={concernLink(item)} className="text-[13px] font-medium text-[var(--accent)] hover:underline">
                          {item.docNo || `${MODULES[item.module]?.short} #${item.recordId}`}
                        </Link>
                        <Badge tone="warn">
                          <AlertCircle size={11} /> {CONCERN_LABELS[item.kind] || 'Concern'}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-[var(--ink-2)]">{item.message}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {item.action === 'refresh_op' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => refreshOp(item.recordId)}
                          loading={busy === `op-${item.recordId}`}
                        >
                          <RefreshCw size={13} /> Refresh from LC
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => resolveCheck(item)}
                        loading={busy === `resolve-${item.key}`}
                      >
                        <Check size={13} /> Resolved
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </>
      )}
    </div>
  )
}
