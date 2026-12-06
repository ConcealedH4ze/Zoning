import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Building2, ClipboardList, FileText, Plus, ScrollText, Wallet } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useLiveRefresh } from '../lib/realtime.js'
import { formatDate, formatMoney, monthLabel } from '../lib/format.js'
import { MODULE_LIST } from '../modules.js'
import { Alert, PageHeader, SectionCard, SkeletonBlock, StatusBadge } from '../components/ui.jsx'

const MODULE_ICONS = { lc: FileText, op: Building2, zc: ScrollText }
const ALL_MODULES = { lc: true, op: true, zc: true }
const MODULE_BY_KEY = Object.fromEntries(MODULE_LIST.map((module) => [module.key, module]))

function StatCard({ label, value, hint, icon: Icon, to, accent = false }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-[12.5px] font-medium text-[var(--ink-2)]">{label}</span>
        <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--surface-2)] text-[var(--ink-3)]">
          <Icon size={15} strokeWidth={1.8} />
        </span>
      </div>
      <p className="mt-3 text-[27px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[var(--ink)]">
        {value}
      </p>
      <p className="mt-2 flex items-center gap-1 text-[12px] text-[var(--ink-3)]">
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

function CollectionCard({ month, total, byModule, active, onSelect }) {
  const options = [
    { key: 'all', label: 'All' },
    ...MODULE_LIST.map((module) => ({ key: module.key, label: module.short })),
  ]
  const value = active === 'all' ? total : byModule[active] ?? 0
  const activeModule = active === 'all' ? null : MODULE_BY_KEY[active]
  const hint = activeModule
    ? `${activeModule.plural} · ${monthLabel(month) || 'This month'}`
    : `${monthLabel(month) || 'This month'} · All modules`

  return (
    <div className="card flex flex-col justify-between bg-[var(--accent-soft)] p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12.5px] font-medium text-[var(--ink-2)]">Collection this month</span>
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-[var(--surface-2)] text-[var(--ink-3)]">
          <Wallet size={15} strokeWidth={1.8} />
        </span>
      </div>
      <p className="mt-3 text-[27px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[var(--ink)]">
        {value === null ? '—' : formatMoney(value)}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1" role="group" aria-label="Filter monthly collection by module">
        {options.map((option) => {
          const selected = active === option.key
          return (
            <button
              key={option.key}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(option.key)}
              className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                selected
                  ? 'bg-[var(--accent)] text-white'
                  : 'bg-[var(--surface)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {option.label}
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-[12px] text-[var(--ink-3)]">{hint}</p>
      {active === 'all' && value !== null ? (
        <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-0.5 border-t border-[var(--border)] pt-2 text-[11.5px] tabular-nums text-[var(--ink-2)]">
          {MODULE_LIST.map((module) => (
            <span key={module.key}>
              <span className="text-[var(--ink-3)]">{module.short}</span> {formatMoney(byModule[module.key] ?? 0)}
            </span>
          ))}
        </div>
      ) : null}
    </div>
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
  const canViewZa = Boolean(permissions?.canViewZaFields)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records', 'za', 'settings'], () => setReloadKey((key) => key + 1))
  // The office rarely needs all three registries on screen at once, so the
  // dashboard can be narrowed to the modules a person actually works with.
  const [shown, setShown] = useState(ALL_MODULES)
  const [collectionScope, setCollectionScope] = useState('all')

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
  const decisionTotal = decisions.granted + decisions.denied
  const grantedPct = decisionTotal ? Math.round((decisions.granted / decisionTotal) * 100) : 0

  const selected = MODULE_LIST.filter((module) => shown[module.key])
  const noneSelected = selected.length === 0
  const selectedDrafts = selected.reduce((total, module) => total + drafts[module.key], 0)
  const recent = (data?.recent || []).filter((record) => shown[record.module])
  const recentMine = data?.recentMine || []
  const todoRows = []
  if (canViewZa && data?.decisions?.awaitingDecision > 0) {
    todoRows.push({
      key: 'awaiting',
      text: `${data.decisions.awaitingDecision} locational clearance${
        data.decisions.awaitingDecision === 1 ? '' : 's'
      } waiting for your decision`,
      to: '/lc?view=awaiting',
    })
  }
  if (canViewZa && data?.decisions?.consistency > 0) {
    const notes = data.decisions.consistency
    todoRows.push({
      key: 'consistency',
      text: `${notes} consistency note${notes === 1 ? '' : 's'} to check in the ZA inbox`,
      to: '/za',
    })
  }
  for (const module of MODULE_LIST) {
    const mine = data?.todo?.myDrafts?.[module.key] || 0
    if (mine > 0) {
      todoRows.push({
        key: `draft-${module.key}`,
        text: `${mine} ${module.short} draft${mine === 1 ? '' : 's'} you were working on`,
        to: `${module.path}?view=mine`,
      })
    }
  }
  for (const module of MODULE_LIST) {
    const finished = data?.todo?.finishedByOthers?.[module.key] || 0
    if (finished > 0) {
      todoRows.push({
        key: `finished-${module.key}`,
        text: `${finished} ${module.short} record${finished === 1 ? '' : 's'} you started ${
          finished === 1 ? 'was' : 'were'
        } finished by the ZA`,
        to: `${module.path}?view=complete`,
      })
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title="Dashboard"
        description={`Zoning records for ${monthLabel(data?.month) || 'this month'}.`}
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

      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <span className="text-[12.5px] font-medium text-[var(--ink-2)]">Show modules</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {MODULE_LIST.map((module) => {
            const Icon = MODULE_ICONS[module.key]
            const on = shown[module.key]
            return (
              <button
                key={module.key}
                type="button"
                aria-pressed={on}
                aria-label={`${on ? 'Hide' : 'Show'} ${module.plural}`}
                title={`${on ? 'Hide' : 'Show'} ${module.plural}`}
                onClick={() => setShown((current) => ({ ...current, [module.key]: !current[module.key] }))}
                className={`inline-flex h-[34px] items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium transition-colors ${
                  on
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-dashed border-[var(--border-strong)] text-[var(--ink-3)] hover:text-[var(--ink-2)]'
                }`}
              >
                <Icon size={14} strokeWidth={1.8} />
                {module.short}
              </button>
            )
          })}
        </div>
        {noneSelected ? (
          <button
            type="button"
            className="ml-auto text-[12.5px] font-medium text-[var(--accent)] underline underline-offset-2"
            onClick={() => setShown(ALL_MODULES)}
          >
            Show all
          </button>
        ) : null}
      </div>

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
            {selected.map((module) => (
              <StatCard
                key={module.key}
                label={module.plural}
                value={data ? counts[module.key] : '—'}
                hint="View records"
                icon={MODULE_ICONS[module.key]}
                to={module.path}
              />
            ))}
            {!noneSelected ? (
              <CollectionCard
                month={data?.month}
                total={data ? data.monthCollection : null}
                byModule={data?.monthCollections || { lc: 0, op: 0, zc: 0 }}
                active={collectionScope}
                onSelect={setCollectionScope}
              />
            ) : null}
            {noneSelected ? (
              <div className="card col-span-full px-4 py-5 text-center">
                <p className="text-[13.5px] font-medium">No modules selected</p>
                <p className="mt-1 text-[12.5px] text-[var(--ink-3)]">
                  Turn at least one module back on to see its records and totals.
                </p>
              </div>
            ) : null}
          </>
        )}
      </div>

      {data?.monitoring ? (
        <SectionCard
          title="Monitoring work"
          description="Compliance inspections and open follow-ups"
          className="mt-4"
          actions={
            <Link to="/monitoring?view=followup" className="text-[13px] font-medium text-[var(--accent)] hover:underline">
              Open follow-ups →
            </Link>
          }
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Link
              to="/monitoring?view=followup"
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 transition-colors hover:border-[var(--border-strong)]"
            >
              <p className="text-[12px] text-[var(--ink-3)]">Open follow-ups</p>
              <p className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--ink)]">
                {data.monitoring.openFollowUps}
              </p>
              <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">
                {data.monitoring.dueToday} due today
              </p>
            </Link>
            <Link
              to="/monitoring?view=overdue"
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 transition-colors hover:border-[var(--border-strong)]"
            >
              <p className="text-[12px] text-[var(--ink-3)]">Overdue</p>
              <p
                className={`mt-1 text-[22px] font-semibold tabular-nums ${
                  data.monitoring.overdue > 0 ? 'text-[var(--danger)]' : 'text-[var(--ink)]'
                }`}
              >
                {data.monitoring.overdue}
              </p>
              <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">Past follow-up date</p>
            </Link>
            <Link
              to="/monitoring?view=noncompliant"
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 transition-colors hover:border-[var(--border-strong)]"
            >
              <p className="text-[12px] text-[var(--ink-3)]">Non-compliant open</p>
              <p className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--ink)]">
                {data.monitoring.nonCompliantOpen}
              </p>
              <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">Not yet resolved or closed</p>
            </Link>
            <Link
              to="/monitoring"
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 transition-colors hover:border-[var(--border-strong)]"
            >
              <p className="text-[12px] text-[var(--ink-3)]">My open follow-ups</p>
              <p className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--ink)]">
                {data.monitoring.myOpen}
              </p>
              <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">Assigned to you</p>
            </Link>
          </div>
        </SectionCard>
      ) : null}

      {data ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <SectionCard
            title="Continue where you left off"
            description="The records you touched last"
            bodyClassName="py-2"
          >
            {recentMine.length === 0 ? (
              <p className="py-5 text-[13.5px] text-[var(--ink-3)]">
                Nothing yet. Open a registry and start a record; it will show here next time.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {recentMine.map((record) => (
                  <Link
                    key={`${record.module}-${record.id}`}
                    to={`/${record.module}/${record.id}`}
                    className="flex items-center gap-3 rounded-md px-1 py-2.5 hover:bg-[var(--surface-2)]"
                  >
                    <span className="grid h-7 w-8 shrink-0 place-items-center rounded border border-[var(--border)] bg-[var(--surface-2)] text-[12px] font-semibold uppercase tracking-wide text-[var(--ink-3)]">
                      {record.module}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-medium text-[var(--ink)]">
                        {record.doc_no || 'Untitled draft'}
                      </p>
                      <p className="truncate text-[12px] text-[var(--ink-3)]">{record.owner || '—'}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11.5px] font-medium ${
                        record.status === 'draft'
                          ? 'bg-[var(--warn-soft)] text-[var(--warn)]'
                          : 'bg-[var(--ok-soft)] text-[var(--ok)]'
                      }`}
                    >
                      {record.status === 'draft' ? 'Not finished yet' : canViewZa ? 'Complete' : 'Sent to ZA'}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </SectionCard>

          <SectionCard title="To do" description="Work that is waiting for you" bodyClassName="py-2">
            {todoRows.length === 0 ? (
              <p className="flex items-center gap-2 py-5 text-[13.5px] text-[var(--ink-3)]">
                <ClipboardList size={16} /> Nothing is waiting. You are caught up.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {todoRows.map((row) => (
                  <li key={row.key}>
                    <Link
                      to={row.to}
                      className="flex items-center gap-2 rounded-md px-1 py-2.5 text-[13.5px] text-[var(--ink-2)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
                    >
                      <ArrowRight size={13} className="shrink-0 text-[var(--accent)]" />
                      <span className="flex-1">{row.text}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      ) : null}

      {data && selectedDrafts > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3.5 py-2.5 text-[13px] text-[var(--warn)]">
          <span className="font-semibold">{selectedDrafts} draft{selectedDrafts === 1 ? '' : 's'} in progress</span>
          <span className="opacity-60">·</span>
          {selected.map((module) => (
            <Link
              key={module.key}
              to={`${module.path}?view=drafts`}
              className="underline decoration-[var(--warn-border)] underline-offset-2"
            >
              {drafts[module.key]} {module.short}
            </Link>
          ))}
          <span className="text-[12px] opacity-80">Drafts are excluded from the counts and collections above.</span>
        </div>
      ) : null}

      {noneSelected ? null : (
        <div className={`mt-4 grid gap-4 ${shown.lc && canViewZa ? 'lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.35fr)]' : ''}`}>
          {shown.lc && canViewZa ? (
            <SectionCard title="Granted vs Denied" description="All locational clearance decisions">
              {!data ? (
                <div className="space-y-3">
                  <SkeletonBlock className="h-8 w-24" />
                  <SkeletonBlock className="h-2.5 w-full" />
                  <SkeletonBlock className="h-3 w-40" />
                </div>
              ) : decisionTotal === 0 ? (
                <p className="py-6 text-center text-[13.5px] text-[var(--ink-3)]">No decisions encoded yet.</p>
              ) : (
                <>
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <p className="text-[31px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
                        {grantedPct}%
                      </p>
                      <p className="mt-1.5 text-[12.5px] text-[var(--ink-3)]">granted</p>
                    </div>
                    <p className="text-[13px] text-[var(--ink-3)]">
                      {decisionTotal} decision{decisionTotal === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
                    <div className="bg-[var(--ok)]" style={{ width: `${grantedPct}%` }} />
                    <div className="bg-[var(--danger)]" style={{ width: `${100 - grantedPct}%` }} />
                  </div>
                  <div className="mt-4 space-y-2">
                    <div className="flex items-center justify-between text-[13.5px]">
                      <span className="flex items-center gap-2 text-[var(--ink-2)]">
                        <span className="h-2 w-2 rounded-full bg-[var(--ok)]" /> Granted
                      </span>
                      <span className="tabular-nums text-[var(--ink)]">{decisions.granted}</span>
                    </div>
                    <div className="flex items-center justify-between text-[13.5px]">
                      <span className="flex items-center gap-2 text-[var(--ink-2)]">
                        <span className="h-2 w-2 rounded-full bg-[var(--danger)]" /> Denied
                      </span>
                      <span className="tabular-nums text-[var(--ink)]">{decisions.denied}</span>
                    </div>
                  </div>
                </>
              )}
            </SectionCard>
          ) : null}

          <SectionCard
            title="Recent records"
            description={
              selected.length === MODULE_LIST.length
                ? 'Latest documents encoded across the three modules'
                : `Latest documents in ${selected.map((module) => module.plural).join(', ')}`
            }
            actions={
              <Link to="/lc" className="text-[13px] font-medium text-[var(--accent)] hover:underline">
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
            ) : recent.length === 0 ? (
              <div className="px-1 py-10 text-center">
                <p className="text-[14px] font-medium">
                  {data.recent.length === 0 ? 'No records encoded yet' : 'Nothing in the selected modules'}
                </p>
                <p className="mt-1 text-[13px] text-[var(--ink-3)]">
                  {data.recent.length === 0
                    ? 'Start with a Locational Clearance.'
                    : 'Turn on another module above to see its latest records.'}
                </p>
                {data.recent.length === 0 && permissions?.canEditRecords ? (
                  <Link to="/lc/new" className="btn btn-secondary btn-sm mt-4">
                    <Plus size={13} /> New record
                  </Link>
                ) : null}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {recent.map((record) => (
                  <Link
                    key={`${record.module}-${record.id}`}
                    to={`/${record.module}/${record.id}`}
                    className="flex items-center gap-3 rounded-md px-1 py-2.5 hover:bg-[var(--surface-2)]"
                  >
                    <span className="grid h-7 w-8 shrink-0 place-items-center rounded border border-[var(--border)] bg-[var(--surface-2)] text-[12px] font-semibold uppercase tracking-wide text-[var(--ink-3)]">
                      {record.module}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-medium text-[var(--ink)]">{record.doc_no}</p>
                      <p className="truncate text-[12px] text-[var(--ink-3)]">{record.owner || '—'}</p>
                    </div>
                    <StatusBadge status={record.status === 'Granted' || record.status === 'Denied' ? record.status : 'Issued'} />
                    <span className="hidden w-[84px] shrink-0 text-right text-[12px] text-[var(--ink-3)] sm:block">
                      {formatDate(record.date)}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      )}
    </>
  )
}
