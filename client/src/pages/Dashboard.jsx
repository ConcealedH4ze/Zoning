import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Building2, FileText, Plus, ScrollText, Wallet } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { formatDate, formatMoney, monthLabel } from '../lib/format.js'
import { MODULES } from '../modules.js'
import { Alert, PageHeader, SectionCard, SkeletonBlock, StatusBadge } from '../components/ui.jsx'

function StatCard({ label, value, hint, icon: Icon, to, accent = false }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11.5px] font-medium text-[var(--ink-2)]">{label}</span>
        <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--surface-2)] text-[var(--ink-3)]">
          <Icon size={15} strokeWidth={1.8} />
        </span>
      </div>
      <p className="mt-3 text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[var(--ink)]">
        {value}
      </p>
      <p className="mt-2 flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
        {hint}
        {to ? <ArrowRight size={11} className="opacity-0 transition-opacity group-hover:opacity-100" /> : null}
      </p>
    </>
  )
  if (!to) return <div className={`card p-4 ${accent ? 'bg-[var(--accent-soft)]' : ''}`}>{body}</div>
  return (
    <Link to={to} className={`card group p-4 transition-colors hover:border-[var(--border-strong)] ${accent ? 'bg-[var(--accent-soft)]' : ''}`}>
      {body}
    </Link>
  )
}

function SkeletonCard() {
  return (
    <div className="card space-y-3 p-4">
      <SkeletonBlock className="h-3 w-24" />
      <SkeletonBlock className="h-7 w-14" />
      <SkeletonBlock className="h-3 w-20" />
    </div>
  )
}

export default function Dashboard() {
  const { permissions } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    setError('')
    api
      .get('/dashboard')
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })
    return () => {
      alive = false
    }
  }, [reloadKey])

  const counts = data?.counts || { lc: 0, op: 0, zc: 0 }
  const decisions = data?.decisions || { granted: 0, denied: 0 }
  const drafts = data?.drafts || { lc: 0, op: 0, zc: 0 }
  const draftTotal = drafts.lc + drafts.op + drafts.zc
  const decisionTotal = decisions.granted + decisions.denied
  const grantedPct = decisionTotal ? Math.round((decisions.granted / decisionTotal) * 100) : 0

  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title="Dashboard"
        description={`Zoning records for ${monthLabel(data?.month) || 'this month'}.`}
        actions={
          <Link to="/lc/new" className="btn btn-primary">
            <Plus size={15} /> New Locational Clearance
          </Link>
        }
      />

      {error ? (
        <Alert
          tone="danger"
          className="mb-4"
          title="The dashboard could not load"
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReloadKey((key) => key + 1)}>
              Try again
            </button>
          }
        >
          {error}
        </Alert>
      ) : null}

      {permissions?.canManageUsers && data?.pendingUsers > 0 ? (
        <Alert
          tone="warn"
          className="mb-4"
          title={`${data.pendingUsers} account${data.pendingUsers === 1 ? '' : 's'} waiting for approval`}
          action={
            <Link to="/users" className="btn btn-secondary btn-sm">
              Review accounts
            </Link>
          }
        >
          New staff cannot sign in until an administrator approves them and assigns a role.
        </Alert>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {!data && !error ? (
          <>
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </>
        ) : (
          <>
            <StatCard
              label={MODULES.lc.plural}
              value={data ? counts.lc : '—'}
              hint="View records"
              icon={FileText}
              to="/lc"
            />
            <StatCard
              label={MODULES.op.plural}
              value={data ? counts.op : '—'}
              hint="View records"
              icon={Building2}
              to="/op"
            />
            <StatCard
              label={MODULES.zc.plural}
              value={data ? counts.zc : '—'}
              hint="View records"
              icon={ScrollText}
              to="/zc"
            />
            <StatCard
              label="Collection this month"
              value={data ? formatMoney(data.monthCollection) : '—'}
              hint={monthLabel(data?.month) || 'Locational clearances'}
              icon={Wallet}
              accent
            />
          </>
        )}
      </div>

      {data && draftTotal > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3.5 py-2.5 text-[12px] text-[var(--warn)]">
          <span className="font-semibold">{draftTotal} draft{draftTotal === 1 ? '' : 's'} in progress</span>
          <span className="opacity-60">·</span>
          <Link to="/lc?view=drafts" className="underline decoration-[var(--warn-border)] underline-offset-2">
            {drafts.lc} LC
          </Link>
          <Link to="/op?view=drafts" className="underline decoration-[var(--warn-border)] underline-offset-2">
            {drafts.op} OP
          </Link>
          <Link to="/zc?view=drafts" className="underline decoration-[var(--warn-border)] underline-offset-2">
            {drafts.zc} ZC
          </Link>
          <span className="text-[11px] opacity-80">Drafts are excluded from the counts and collections above.</span>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.35fr)]">
        <SectionCard title="Granted vs Denied" description="All locational clearance decisions">
          {!data ? (
            <div className="space-y-3">
              <SkeletonBlock className="h-8 w-24" />
              <SkeletonBlock className="h-2.5 w-full" />
              <SkeletonBlock className="h-3 w-40" />
            </div>
          ) : decisionTotal === 0 ? (
            <p className="py-6 text-center text-[12.5px] text-[var(--ink-3)]">No decisions encoded yet.</p>
          ) : (
            <>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-[30px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
                    {grantedPct}%
                  </p>
                  <p className="mt-1.5 text-[11.5px] text-[var(--ink-3)]">granted</p>
                </div>
                <p className="text-[12px] text-[var(--ink-3)]">
                  {decisionTotal} decision{decisionTotal === 1 ? '' : 's'}
                </p>
              </div>
              <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
                <div className="bg-[var(--ok)]" style={{ width: `${grantedPct}%` }} />
                <div className="bg-[var(--danger)]" style={{ width: `${100 - grantedPct}%` }} />
              </div>
              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="flex items-center gap-2 text-[var(--ink-2)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--ok)]" /> Granted
                  </span>
                  <span className="tabular-nums text-[var(--ink)]">{decisions.granted}</span>
                </div>
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="flex items-center gap-2 text-[var(--ink-2)]">
                    <span className="h-2 w-2 rounded-full bg-[var(--danger)]" /> Denied
                  </span>
                  <span className="tabular-nums text-[var(--ink)]">{decisions.denied}</span>
                </div>
              </div>
            </>
          )}
        </SectionCard>

        <SectionCard
          title="Recent records"
          description="Latest documents encoded across the three modules"
          actions={
            <Link to="/lc" className="text-[12px] font-medium text-[var(--accent)] hover:underline">
              Open registry
            </Link>
          }
          bodyClassName="py-2"
        >
          {!data ? (
            <div className="space-y-3 px-1 py-2">
              {[0, 1, 2, 3].map((row) => (
                <SkeletonBlock key={row} className="h-9 w-full" />
              ))}
            </div>
          ) : data.recent.length === 0 ? (
            <div className="px-1 py-10 text-center">
              <p className="text-[13px] font-medium">No records encoded yet</p>
              <p className="mt-1 text-[12px] text-[var(--ink-3)]">Start with a Locational Clearance.</p>
              <Link to="/lc/new" className="btn btn-secondary btn-sm mt-4">
                <Plus size={13} /> New record
              </Link>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {data.recent.map((record) => (
                <Link
                  key={`${record.module}-${record.id}`}
                  to={`/${record.module}/${record.id}`}
                  className="flex items-center gap-3 rounded-md px-1 py-2.5 hover:bg-[var(--surface-2)]"
                >
                  <span className="grid h-7 w-8 shrink-0 place-items-center rounded border border-[var(--border)] bg-[var(--surface-2)] text-[9.5px] font-semibold uppercase tracking-wide text-[var(--ink-3)]">
                    {record.module}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-[var(--ink)]">{record.doc_no}</p>
                    <p className="truncate text-[11px] text-[var(--ink-3)]">{record.owner || '—'}</p>
                  </div>
                  <StatusBadge status={record.status === 'Granted' || record.status === 'Denied' ? record.status : 'Issued'} />
                  <span className="hidden w-[84px] shrink-0 text-right text-[11px] text-[var(--ink-3)] sm:block">
                    {formatDate(record.date)}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </>
  )
}
