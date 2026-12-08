import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Download, ShieldCheck } from 'lucide-react'
import { api, downloadFile } from '../lib/api.js'
import { formatDate, formatMoney } from '../lib/format.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { Alert, Button, CardSkeleton, PageHeader, SectionCard } from '../components/ui.jsx'

const MODULES = [
  { key: 'lc', label: 'Locational Clearances' },
  { key: 'op', label: 'Occupancy Permits' },
  { key: 'zc', label: 'Zoning Certificates' },
]

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const money = (value) => formatMoney(value)

function CollectionStatCard({ label, value, hint }) {
  return (
    <div className="card p-3.5">
      <p className="text-[12px] font-medium text-[var(--ink-2)]">{label}</p>
      <p className="mt-1.5 text-[22px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-[var(--ink)]">
        {money(value)}
      </p>
      {hint ? <p className="mt-1.5 text-[11.5px] text-[var(--ink-3)]">{hint}</p> : null}
    </div>
  )
}

function ReclassificationChart({ rows, year }) {
  if (!rows.length) return null
  const max = Math.max(...rows.map((row) => row.count), 1)
  return (
    <div className="rounded-lg border border-[var(--border)] p-3">
      <p className="text-[12px] font-medium text-[var(--ink-2)]">
        Places reclassified by barangay, {year}
      </p>
      <ul className="mt-2.5 space-y-2">
        {rows.map((row) => (
          <li
            key={row.label}
            className="grid grid-cols-[minmax(80px,140px)_1fr_auto] items-center gap-2.5 text-[12px]"
          >
            <span className="truncate text-[var(--ink-2)]" title={row.label}>
              {row.label}
            </span>
            <span
              className="block h-2.5 overflow-hidden rounded-sm bg-[var(--surface-2)]"
              role="img"
              aria-label={`${row.label}: ${row.count} change${row.count === 1 ? '' : 's'} on ${row.places} place${row.places === 1 ? '' : 's'}`}
            >
              <span
                className="block h-full rounded-sm bg-[var(--accent)]"
                style={{ width: `${Math.max((row.count / max) * 100, 4)}%` }}
              />
            </span>
            <span className="whitespace-nowrap text-right tabular-nums text-[var(--ink-3)]">
              <span className="font-semibold text-[var(--ink)]">{row.count}</span>
              {row.count === 1 ? ' change' : ' changes'} · {row.places} {row.places === 1 ? 'place' : 'places'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function MonitoringReports() {
  const toast = useToast()
  const [year, setYear] = useState('')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records', 'settings'], () => setReloadKey((key) => key + 1))

  useEffect(() => {
    let alive = true
    setError('')
    api
      .get(`/reports${year ? `?year=${year}` : ''}`)
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })
    return () => {
      alive = false
    }
  }, [year, reloadKey])

  const summary = data?.summary || null
  const collections = summary?.collections || null
  const undated = collections?.undated || { counts: { lc: 0, zc: 0, op: 0 }, totals: { lc: 0, zc: 0, op: 0 }, total: 0 }
  const otherYears = collections?.otherYears || []
  const reconciliation = collections?.reconciliation || {
    yearTotal: 0,
    undatedTotal: 0,
    otherYearsTotal: 0,
    allTimeTotal: 0,
  }
  const collectionByClassification = collections?.byClassification?.rows || []
  const reclassifications = summary?.reclassifications || {
    count: 0,
    allCount: 0,
    rows: [],
    byBarangay: [],
    byTransition: [],
    places: 0,
  }

  const monthTotals = MODULES.map((module) =>
    (summary?.byMonth?.[module.key] || []).reduce((sum, row) => sum + Number(row.count || 0), 0),
  )
  const monthGrandTotal = monthTotals.reduce((sum, value) => sum + value, 0)

  const exportModule = async (moduleKey) => {
    setBusy(moduleKey)
    try {
      const query = new URLSearchParams({ format: 'xlsx' })
      if (summary?.year) query.set('year', String(summary.year))
      const { blob, filename } = await downloadFile(`/registry/${moduleKey}/export?${query.toString()}`)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.click()
      URL.revokeObjectURL(url)
      toast(`Exported ${filename}.`)
    } catch (exportError) {
      toast(exportError.message || 'The export failed.', 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Monitoring"
        title="Reports"
        description="Approved documents and collection summaries across the three registries. Read-only."
        actions={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-3)]">
            <ShieldCheck size={12} /> Read-only
          </span>
        }
      />

      {error ? (
        <Alert tone="danger" title="The report could not load">
          {error}
        </Alert>
      ) : !data ? (
        <CardSkeleton rows={8} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="report-year">
                Year
              </label>
              <select
                id="report-year"
                className="input input-sm w-[130px]"
                value={year || String(summary?.year || '')}
                onChange={(event) => setYear(event.target.value)}
              >
                {(summary?.years || []).length === 0 ? <option value="">No records</option> : null}
                {(summary?.years || []).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-[13px] text-[var(--ink-3)]">
              {summary?.count ?? 0} approved {summary?.count === 1 ? 'record' : 'records'} in {summary?.year ?? ''}.
            </p>
          </div>

          {collections ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <CollectionStatCard
                  label="Total collected this year"
                  value={collections.grandTotal}
                  hint={`${summary?.totals?.lc ?? 0} LC · ${summary?.totals?.zc ?? 0} ZC · ${summary?.totals?.op ?? 0} OP`}
                />
                <CollectionStatCard
                  label="Undated records"
                  value={undated.total}
                  hint={`${undated.counts.lc ?? 0} LC, ${undated.counts.zc ?? 0} ZC, ${undated.counts.op ?? 0} OP`}
                />
                <CollectionStatCard
                  label="Dated outside the year"
                  value={collections.otherCollectionTotal}
                  hint={`${otherYears.length} other year${otherYears.length === 1 ? '' : 's'} on file`}
                />
                <CollectionStatCard
                  label="Everything on file"
                  value={reconciliation.allTimeTotal}
                  hint="Year + undated + other years"
                />
              </div>

              <Alert tone="info" className="mt-3">
                <p className="text-[12px] leading-relaxed">
                  {money(reconciliation.yearTotal)} this year + {money(reconciliation.undatedTotal)} undated +{' '}
                  {money(reconciliation.otherYearsTotal)} dated outside {summary?.year} ={' '}
                  {money(reconciliation.allTimeTotal)} on file. Nothing is dropped or reassigned to make a year add up.
                </p>
              </Alert>
            </>
          ) : null}

          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            {MODULES.map((module) => (
              <div key={module.key} className="card flex items-center justify-between gap-3 p-3.5">
                <div>
                  <p className="text-[12px] font-medium text-[var(--ink-2)]">{module.label}</p>
                  <p className="mt-1.5 text-[24px] font-semibold leading-none tabular-nums text-[var(--ink)]">
                    {summary?.totals?.[module.key] ?? 0}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busy === module.key}
                  onClick={() => exportModule(module.key)}
                >
                  <Download size={14} /> Export
                </Button>
              </div>
            ))}
          </div>

          <SectionCard
            title="By month"
            description="Approved documents, all registries"
            className="mt-4"
            bodyClassName="py-1"
          >
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Month</th>
                    {MODULES.map((module) => (
                      <th key={module.key} className="text-right">
                        {module.label.split(' ').map((word) => word[0]).join('')}
                      </th>
                    ))}
                    <th className="text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {MONTHS.map((name, index) => {
                    const counts = MODULES.map(
                      (module) =>
                        (summary?.byMonth?.[module.key] || []).find((row) => row.month === index + 1)?.count || 0,
                    )
                    const total = counts.reduce((sum, value) => sum + value, 0)
                    return (
                      <tr key={name}>
                        <td className="font-medium text-[var(--ink)]">{name}</td>
                        {counts.map((value, position) => (
                          <td key={MODULES[position].key} className="text-right tabular-nums">
                            {value}
                          </td>
                        ))}
                        <td className="text-right font-semibold tabular-nums">{total}</td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Year total</th>
                    {monthTotals.map((value, position) => (
                      <th key={MODULES[position].key} className="text-right tabular-nums">
                        {value}
                      </th>
                    ))}
                    <th className="text-right tabular-nums">{monthGrandTotal}</th>
                  </tr>
                </tfoot>
              </table>
            </div>
          </SectionCard>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {collections ? (
              <SectionCard
                title="Collection by classification"
                description="Approved LC and ZC collection"
                bodyClassName="p-3"
              >
                {collectionByClassification.length === 0 ? (
                  <p className="py-3 text-[13px] text-[var(--ink-3)]">No approved collection by classification yet.</p>
                ) : (
                  <div className="max-h-[260px] overflow-auto rounded-lg border border-[var(--border)]">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Classification</th>
                          <th className="text-right">LC</th>
                          <th className="text-right">ZC</th>
                          <th className="text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {collectionByClassification.map((row) => (
                          <tr key={row.label}>
                            <td>{row.label}</td>
                            <td className="text-right tabular-nums">{money(row.lc)}</td>
                            <td className="text-right tabular-nums">{money(row.zc)}</td>
                            <td className="text-right font-medium tabular-nums">{money(row.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </SectionCard>
            ) : null}

            {collections ? (
              <SectionCard
                title="Years outside the selection"
                description="Kept visible so nothing silently disappears from the figures."
                bodyClassName="p-3"
              >
                {otherYears.length ? (
                  <div className="max-h-[260px] overflow-auto rounded-lg border border-[var(--border)]">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Year</th>
                          <th className="text-right">LC</th>
                          <th className="text-right">ZC</th>
                          <th className="text-right">OP</th>
                          <th className="text-right">Collection</th>
                        </tr>
                      </thead>
                      <tbody>
                        {otherYears.map((row) => (
                          <tr key={row.year}>
                            <td>
                              <button
                                type="button"
                                className="text-[var(--accent)] hover:underline"
                                onClick={() => setYear(String(row.year))}
                              >
                                {row.year}
                              </button>
                            </td>
                            <td className="text-right tabular-nums">{row.lc}</td>
                            <td className="text-right tabular-nums">{row.zc}</td>
                            <td className="text-right tabular-nums">{row.op}</td>
                            <td className="text-right tabular-nums">{money(row.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="py-3 text-[13px] text-[var(--ink-3)]">No records dated outside {summary?.year}.</p>
                )}
              </SectionCard>
            ) : null}

            <SectionCard title="By barangay" description="Approved LC and ZC records" bodyClassName="px-4 py-1">
              {(summary?.byBarangay || []).length === 0 ? (
                <p className="py-4 text-[13px] text-[var(--ink-3)]">No approved records yet.</p>
              ) : (
                <div className="max-h-[240px] overflow-y-auto pr-1">
                  <ul className="divide-y divide-[var(--border)]">
                    {summary.byBarangay.map((row) => (
                      <li key={row.label} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                        <span className="truncate text-[var(--ink-2)]">{row.label}</span>
                        <span className="tabular-nums font-medium text-[var(--ink)]">{row.count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </SectionCard>

            <SectionCard title="By classification" description="Approved LC and ZC records" bodyClassName="px-4 py-1">
              {(summary?.byClassification || []).length === 0 ? (
                <p className="py-4 text-[13px] text-[var(--ink-3)]">No approved records yet.</p>
              ) : (
                <div className="max-h-[240px] overflow-y-auto pr-1">
                  <ul className="divide-y divide-[var(--border)]">
                    {summary.byClassification.map((row) => (
                      <li key={row.label} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                        <span className="truncate text-[var(--ink-2)]">{row.label}</span>
                        <span className="tabular-nums font-medium text-[var(--ink)]">{row.count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </SectionCard>
          </div>

          <SectionCard
            title={`Reclassification log${summary?.year ? ` (${summary.year})` : ''}`}
            description="Every approved clearance and zoning certificate states the place's zone on its own date. When the same lot comes back with a different classification, the change is listed here: the earlier statement it replaces, and the record that states the new zone."
            className="mt-4"
            bodyClassName="p-3.5"
          >
            {reclassifications.rows.length > 0 ? (
              <>
                <div className="mb-3 grid gap-3 lg:grid-cols-2">
                  <div className="rounded-lg border border-[var(--border)] p-3">
                    <p className="text-[12px] font-medium text-[var(--ink-2)]">
                      Classification changes, {summary?.year}
                    </p>
                    <ul className="mt-2.5 divide-y divide-[var(--border)]">
                      {(reclassifications.byTransition || []).map((row) => (
                        <li
                          key={`${row.from}|${row.to}`}
                          className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[12px] first:pt-0 last:pb-0"
                        >
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span className="badge badge-neutral">{row.from}</span>
                            <ArrowRight size={13} className="text-[var(--ink-3)]" aria-hidden="true" />
                            <span className="badge badge-granted">{row.to}</span>
                          </span>
                          <span className="whitespace-nowrap tabular-nums text-[var(--ink-3)]">
                            <span className="font-semibold text-[var(--ink)]">{row.count}</span>
                            {row.count === 1 ? ' change' : ' changes'} · {row.places}{' '}
                            {row.places === 1 ? 'place' : 'places'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <ReclassificationChart rows={reclassifications.byBarangay || []} year={summary?.year} />
                </div>

                <div className="max-h-[280px] overflow-auto rounded-lg border border-[var(--border)]">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Barangay</th>
                        <th>Lot No.</th>
                        <th>Owner</th>
                        <th>From</th>
                        <th>To</th>
                        <th>Record</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reclassifications.rows.map((row) => (
                        <tr key={`${row.key}|${row.to.module}|${row.to.recordId}`}>
                          <td className="whitespace-nowrap tabular-nums">{formatDate(row.to.date) || row.to.date}</td>
                          <td>{row.barangay}</td>
                          <td>{row.lot_no}</td>
                          <td>{row.owner_name}</td>
                          <td>
                            <span className="badge badge-neutral">{row.from.classification}</span>
                            <Link
                              className="mt-1 block text-[11.5px] text-[var(--ink-3)] hover:text-[var(--accent)] hover:underline"
                              to={`/registry/${row.from.module}/${row.from.recordId}`}
                            >
                              {row.from.module.toUpperCase()} {row.from.docNo || `#${row.from.recordId}`}
                            </Link>
                          </td>
                          <td>
                            <span className="badge badge-granted">{row.to.classification}</span>
                          </td>
                          <td>
                            <Link
                              className="text-[var(--accent)] hover:underline"
                              to={`/registry/${row.to.module}/${row.to.recordId}`}
                            >
                              {row.to.module.toUpperCase()} {row.to.docNo || `#${row.to.recordId}`}
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <p className="mt-2 text-[12px] leading-relaxed text-[var(--ink-3)]">
                  {reclassifications.count} change{reclassifications.count === 1 ? '' : 's'} on{' '}
                  {reclassifications.places} place{reclassifications.places === 1 ? '' : 's'} in {summary?.year}. Only
                  approved LC and ZC records that name the same lot in the same barangay and carry a classification are
                  included.
                  {reclassifications.count > reclassifications.rows.length
                    ? ` Showing the first ${reclassifications.rows.length}.`
                    : ''}
                  {reclassifications.allCount > reclassifications.count
                    ? ` ${reclassifications.allCount} change${reclassifications.allCount === 1 ? '' : 's'} are on file across all years.`
                    : ''}
                </p>
              </>
            ) : (
              <p className="text-[13px] text-[var(--ink-3)]">
                No place came back with a different classification in {summary?.year}.
                {reclassifications.allCount > 0
                  ? ` ${reclassifications.allCount} change${reclassifications.allCount === 1 ? '' : 's'} are on file in other years.`
                  : ' No reclassification is on file yet.'}
              </p>
            )}
          </SectionCard>
        </>
      )}
    </>
  )
}
