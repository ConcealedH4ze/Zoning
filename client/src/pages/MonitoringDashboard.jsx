import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Building2, FileText, ScrollText, ShieldCheck } from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { Alert, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'

const MODULES = [
  { key: 'lc', label: 'Locational Clearances', short: 'LC', icon: FileText },
  { key: 'op', label: 'Occupancy Permits', short: 'OP', icon: Building2 },
  { key: 'zc', label: 'Zoning Certificates', short: 'ZC', icon: ScrollText },
]

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export default function MonitoringDashboard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records', 'za'], () => setReloadKey((key) => key + 1))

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

  const summary = data?.registry || null
  const monthCount = (key) => {
    const rows = summary?.byMonth?.[key] || []
    const currentMonth = new Date().getMonth() + 1
    return rows.find((row) => row.month === currentMonth)?.count || 0
  }

  return (
    <>
      <PageHeader
        eyebrow="Monitoring"
        title="Dashboard"
        description="Approved documents across the three zoning registries. Read-only."
        actions={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-3)]">
            <ShieldCheck size={12} /> View and reports only
          </span>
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

      {!data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <SkeletonBlock key={key} className="h-28 w-full" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {MODULES.map((module) => (
              <Link
                key={module.key}
                to={`/registry?module=${module.key}`}
                className="card group p-4 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="text-[12.5px] font-medium text-[var(--ink-2)]">{module.label}</span>
                  <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--surface-2)] text-[var(--ink-3)]">
                    <module.icon size={15} strokeWidth={1.8} />
                  </span>
                </div>
                <p className="mt-3 text-[27px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[var(--ink)]">
                  {summary?.totals?.[module.key] ?? 0}
                </p>
                <p className="mt-2 flex items-center gap-1 text-[12px] text-[var(--ink-3)]">
                  approved in {summary?.year ?? new Date().getFullYear()}
                  <ArrowRight size={11} className="opacity-0 transition-opacity group-hover:opacity-100" />
                </p>
              </Link>
            ))}
            <div className="card bg-[var(--accent-soft)] p-4">
              <div className="flex items-start justify-between gap-3">
                <span className="text-[12.5px] font-medium text-[var(--ink-2)]">All approved</span>
                <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--surface-2)] text-[var(--ink-3)]">
                  <ShieldCheck size={15} strokeWidth={1.8} />
                </span>
              </div>
              <p className="mt-3 text-[27px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[var(--ink)]">
                {summary?.count ?? 0}
              </p>
              <p className="mt-2 text-[12px] text-[var(--ink-3)]">this year, all three registries</p>
            </div>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <SectionCard title="Approved this month" description="Documents the ZA approved, by registry">
              <div className="grid grid-cols-3 gap-3">
                {MODULES.map((module) => (
                  <div key={module.key} className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
                    <p className="text-[12px] text-[var(--ink-3)]">{module.short}</p>
                    <p className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--ink)]">{monthCount(module.key)}</p>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Records by barangay" description={`Approved LC and ZC records in ${summary?.year ?? ''}`}>
              {(summary?.byBarangay || []).length === 0 ? (
                <p className="py-5 text-[13.5px] text-[var(--ink-3)]">No approved records yet.</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {summary.byBarangay.slice(0, 6).map((row) => (
                    <li key={row.label} className="flex items-center justify-between gap-3 py-2 text-[13.5px]">
                      <span className="truncate text-[var(--ink-2)]">{row.label}</span>
                      <span className="tabular-nums font-medium text-[var(--ink)]">{row.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>

          <SectionCard title="By month" description={`Approved documents per month in ${summary?.year ?? ''}`} className="mt-4">
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-12">
              {MONTHS.map((name, index) => {
                const total = MODULES.reduce(
                  (sum, module) =>
                    sum + (summary?.byMonth?.[module.key] || []).find((row) => row.month === index + 1)?.count || 0,
                  0,
                )
                return (
                  <div key={name} className="rounded-lg border border-[var(--border)] p-2 text-center">
                    <p className="text-[11px] uppercase tracking-[0.06em] text-[var(--ink-3)]">{name}</p>
                    <p className="mt-1 text-[16px] font-semibold tabular-nums text-[var(--ink)]">{total}</p>
                  </div>
                )
              })}
            </div>
          </SectionCard>
        </>
      )}
    </>
  )
}
