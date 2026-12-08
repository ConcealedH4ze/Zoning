import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Printer } from 'lucide-react'
import { api, downloadFile, saveBlob } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { Alert, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'
import { MODULE_LIST } from '../modules.js'
import { formatDate, formatMoney, monthLabel } from '../lib/format.js'

const money = (value) => formatMoney(value)

function Card({ label, value, hint }) {
  return (
    <div className="card p-4">
      <p className="text-[12.5px] font-medium text-[var(--ink-2)]">{label}</p>
      <p className="mt-2 text-[24px] font-semibold tabular-nums leading-none tracking-[-0.02em]">{money(value)}</p>
      {hint ? <p className="mt-2 text-[12px] text-[var(--ink-3)]">{hint}</p> : null}
    </div>
  )
}

function ReclassificationChart({ rows, year }) {
  if (!rows.length) return null
  const max = Math.max(...rows.map((row) => row.count), 1)
  return (
    <div className="mb-4 rounded-lg border border-[var(--border)] p-4">
      <p className="text-[12.5px] font-medium text-[var(--ink-2)]">
        Places reclassified by barangay, {year}
      </p>
      <ul className="mt-3 space-y-2.5">
        {rows.map((row) => (
          <li
            key={row.label}
            className="grid grid-cols-[minmax(80px,150px)_1fr_auto] items-center gap-3 text-[12.5px]"
          >
            <span className="truncate text-[var(--ink-2)]" title={row.label}>
              {row.label}
            </span>
            <span
              className="block h-3 overflow-hidden rounded-sm bg-[var(--surface-2)]"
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

export default function Reports() {
  const { permissions } = useAuth()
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
        if (!alive) return
        setData(result)
        if (!year) setYear(String(result.year))
      })
      .catch((requestError) => alive && setError(requestError.message))
    return () => {
      alive = false
    }
  }, [year, reloadKey])

  const exportModule = async (module) => {
    setBusy(module)
    try {
      const result = await downloadFile(`/reports/export?module=${module}&year=${data.year}`)
      saveBlob(result.blob, result.filename)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const exportArta = async () => {
    setBusy('arta')
    try {
      const result = await downloadFile(`/reports/arta/export?year=${data.year}`)
      saveBlob(result.blob, result.filename)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  if (error) return <Alert tone="danger" title="The report could not be loaded">{error}</Alert>
  if (!data) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-7 w-52" />
        <div className="grid gap-3 md:grid-cols-4">
          {[1, 2, 3, 4].map((key) => (
            <SkeletonBlock key={key} className="h-28 w-full" />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="page-in">
      <PageHeader
        eyebrow="Reports"
        title={`Collection and counts for ${data.year}`}
        description="Collection is attributed to the record's own date — the row the workbook's Total Collection column sits on — not the OR date. Drafts are included in the counts but carry no collection until they are complete."
        actions={
          <>
            <label className="flex items-center gap-2 text-[13px] text-[var(--ink-2)] no-print">
              Year
              <select
                className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2"
                value={year}
                onChange={(event) => setYear(event.target.value)}
              >
                {data.years.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn btn-secondary no-print" onClick={() => window.print()}>
              <Printer size={14} /> Print
            </button>
          </>
        }
      />

      <div className="mb-4 grid gap-3 md:grid-cols-4">
        <Card label="Total collected this year" value={data.grandTotal} hint={`${data.records.lc} LC · ${data.records.zc} ZC · ${data.records.op} OP`} />
        <Card label="Undated records" value={data.undated.total} hint={`${data.undated.counts.lc} LC, ${data.undated.counts.zc} ZC, ${data.undated.counts.op} OP`} />
        <Card label="Dated outside the year" value={data.otherCollectionTotal} hint={`${data.otherYears.length} other year${data.otherYears.length === 1 ? '' : 's'} on file`} />
        <Card label="Everything on file" value={data.reconciliation.allTimeTotal} hint="Year + undated + other years" />
      </div>

      <Alert tone="info" className="mb-4">
        <p className="text-[12.5px] leading-relaxed">
          {money(data.reconciliation.yearTotal)} this year + {money(data.reconciliation.undatedTotal)} undated +{' '}
          {money(data.reconciliation.otherYearsTotal)} dated outside {data.year} = {money(data.reconciliation.allTimeTotal)} on
          file. Nothing is dropped or reassigned to make a year add up.
        </p>
      </Alert>

      {data.receipts?.duplicateTotal > 0 ? (
        <Alert tone="warn" className="mb-4" title="Duplicate OR numbers">
          <p className="text-[12.5px] leading-relaxed">
            {money(data.receipts.duplicateTotal)} of this year&apos;s collection sits on OR numbers entered more than once.
            The same receipt may have been used on two records; check these before reporting the collection.
          </p>
          <ul className="mt-2 space-y-1 text-[12.5px]">
            {data.receipts.duplicates.slice(0, 8).map((duplicate) => (
              <li key={duplicate.or_no}>
                <span className="font-medium">{duplicate.or_no}</span>
                {' — '}
                {duplicate.extra > 0 ? `${money(duplicate.extra)} extra on ` : ''}
                {duplicate.records.map((row, index) => (
                  <span key={`${row.module}-${row.recordId}-${index}`}>
                    {index ? ', ' : ''}
                    <Link className="underline" to={`/${row.module}/${row.recordId}`}>
                      {row.module.toUpperCase()} {row.docNo || `#${row.recordId}`}
                    </Link>
                  </span>
                ))}
              </li>
            ))}
          </ul>
          {data.receipts.count > 8 ? (
            <p className="mt-1.5 text-[12px]">…and {data.receipts.count - 8} more in the Receipt check export sheet.</p>
          ) : null}
        </Alert>
      ) : null}

      {data.arta ? (
        <SectionCard
          className="mb-4"
          title={`ARTA service compliance (${data.arta.year})`}
          description="Applications received this year. A release on or before the due date is on time; the receipt day is day 0 and weekends and the Settings holiday list are not counted."
        >
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              ['Released', data.arta.released, `${data.arta.onTimeRate === null ? '—' : `${data.arta.onTimeRate}%`} on time`],
              ['On time', data.arta.onTime, `${data.arta.averageWorkingDays ?? '—'} working days on average`],
              ['Released late', data.arta.late, 'past the due date'],
              ['Overdue now', data.arta.overdueNow, `${data.arta.open} still in process`],
            ].map(([label, value, hint]) => (
              <div key={label} className="rounded-lg border border-[var(--border)] p-3">
                <p className="text-[12.5px] text-[var(--ink-2)]">{label}</p>
                <p className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--ink)]">{value}</p>
                <p className="text-[11.5px] text-[var(--ink-3)]">{hint}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 overflow-x-auto rounded-lg border border-[var(--border)]">
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th className="text-right">Received</th>
                  <th className="text-right">Released</th>
                  <th className="text-right">On time</th>
                  <th className="text-right">Late</th>
                  <th className="text-right">In process</th>
                  <th className="text-right">Overdue now</th>
                </tr>
              </thead>
              <tbody>
                {data.arta.byModule.map((row) => (
                  <tr key={row.key}>
                    <td>{row.label}</td>
                    <td className="text-right tabular-nums">{row.received}</td>
                    <td className="text-right tabular-nums">{row.released}</td>
                    <td className="text-right tabular-nums">{row.onTime}</td>
                    <td className="text-right tabular-nums">{row.late}</td>
                    <td className="text-right tabular-nums">{row.open}</td>
                    <td className="text-right tabular-nums">{row.overdueNow}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[12px] text-[var(--ink-3)]">
            {data.arta.notTracked} record{data.arta.notTracked === 1 ? '' : 's'} of this year have no service type or receipt
            date and are not counted as compliant.
          </p>
          {permissions?.canEditZaFields ? (
            <div className="mt-3">
              <button type="button" className="btn btn-secondary" onClick={exportArta} disabled={busy === 'arta'}>
                <Download size={14} /> {busy === 'arta' ? 'Building workbook…' : 'Export ARTA workbook'}
              </button>
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Collection by month" description="Locational clearances, zoning certificates and occupancy permits.">
          <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
            <table className="table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="text-right">LC</th>
                  <th className="text-right">ZC</th>
                  <th className="text-right">OP</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.monthly.map((row) => (
                  <tr key={row.month}>
                    <td>{row.name}</td>
                    <td className="text-right tabular-nums">{money(row.lc)}</td>
                    <td className="text-right tabular-nums">{money(row.zc)}</td>
                    <td className="text-right tabular-nums">{money(row.op)}</td>
                    <td className="text-right font-medium tabular-nums">{money(row.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>Year total</th>
                  <th className="text-right tabular-nums">{money(data.monthlyTotals.lc)}</th>
                  <th className="text-right tabular-nums">{money(data.monthlyTotals.zc)}</th>
                  <th className="text-right tabular-nums">{money(data.monthlyTotals.op)}</th>
                  <th className="text-right tabular-nums">{money(data.monthlyTotals.total)}</th>
                </tr>
              </tfoot>
            </table>
          </div>
        </SectionCard>

        <SectionCard title="Collection by classification">
          <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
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
                {data.classifications.rows.map((row) => (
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
        </SectionCard>

        <SectionCard title="Decisions and work still open">
          <dl className="grid grid-cols-2 gap-3 text-[13.5px]">
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Granted</dt>
              <dd className="text-[20px] font-semibold tabular-nums">{data.decisions.Granted}</dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Denied</dt>
              <dd className="text-[20px] font-semibold tabular-nums">{data.decisions.Denied}</dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">No decision yet</dt>
              <dd className="text-[20px] font-semibold tabular-nums">{data.decisions.Undecided}</dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Granted LCs with no OP</dt>
              <dd className="text-[20px] font-semibold tabular-nums">{data.pendingOp.count}</dd>
            </div>
          </dl>
          <p className="mt-3 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
            {data.inspections.total} LC this year; {data.inspections.withRemarks} carry inspection remarks. This build keeps
            inspection remarks on the clearance, so there is no separate inspection count.
          </p>
          {data.pendingOp.rows.length ? (
            <ul className="mt-3 space-y-1 text-[12.5px]">
              {data.pendingOp.rows.slice(0, 8).map((row) => (
                <li key={row.id}>
                  <Link to={`/lc/${row.id}`} className="text-[var(--accent)] hover:underline">
                    {row.doc_no}
                  </Link>{' '}
                  · {row.owner_name} · {row.doc_date}
                </li>
              ))}
            </ul>
          ) : null}
        </SectionCard>

        <SectionCard title="Years outside the selection" description="Kept visible so nothing silently disappears from the figures.">
          {data.otherYears.length ? (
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
                {data.otherYears.map((row) => (
                  <tr key={row.year}>
                    <td>
                      <button type="button" className="text-[var(--accent)] hover:underline" onClick={() => setYear(String(row.year))}>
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
          ) : (
            <p className="text-[13px] text-[var(--ink-3)]">No records dated outside {data.year}.</p>
          )}
        </SectionCard>
      </div>

      <SectionCard
        title={`Reclassification log (${data.year})`}
        description="Every clearance and zoning certificate states the place's zone on its own date. When the same lot comes back with a different classification, the change is listed here: the earlier statement it replaces, and the record that states the new zone."
        className="mt-4"
      >
        {data.reclassifications.rows.length ? (
          <>
            <ReclassificationChart rows={data.reclassifications.byBarangay || []} year={data.year} />
            <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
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
                  {data.reclassifications.rows.map((row) => (
                    <tr key={`${row.key}|${row.to.module}|${row.to.recordId}`}>
                      <td className="whitespace-nowrap tabular-nums">{formatDate(row.to.date) || row.to.date}</td>
                      <td>{row.barangay}</td>
                      <td>{row.lot_no}</td>
                      <td>{row.owner_name}</td>
                      <td>
                        <span className="badge badge-neutral">{row.from.classification}</span>
                        <span className="mt-1 block text-[11.5px] text-[var(--ink-3)]">
                          {row.from.module.toUpperCase()} {row.from.docNo || `#${row.from.recordId}`}
                        </span>
                      </td>
                      <td>
                        <span className="badge badge-granted">{row.to.classification}</span>
                      </td>
                      <td>
                        <Link className="text-[var(--accent)] hover:underline" to={`/${row.to.module}/${row.to.recordId}`}>
                          {row.to.module.toUpperCase()} {row.to.docNo || `#${row.to.recordId}`}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--ink-3)]">
              {data.reclassifications.count} change{data.reclassifications.count === 1 ? '' : 's'} on{' '}
              {data.reclassifications.places} place{data.reclassifications.places === 1 ? '' : 's'} in {data.year}. A change is
              only listed when both records name the same lot in the same barangay and carry a classification.
              {data.reclassifications.count > data.reclassifications.rows.length
                ? ` Showing the first ${data.reclassifications.rows.length}.`
                : ''}
              {data.reclassifications.allCount > data.reclassifications.count
                ? ` ${data.reclassifications.allCount} change${data.reclassifications.allCount === 1 ? '' : 's'} are on file across all years.`
                : ''}
            </p>
          </>
        ) : (
          <p className="text-[13px] text-[var(--ink-3)]">
            No place came back with a different classification in {data.year}.
            {data.reclassifications.allCount > 0
              ? ` ${data.reclassifications.allCount} change${data.reclassifications.allCount === 1 ? '' : 's'} are on file in other years.`
              : ' No reclassification is on file yet.'}
          </p>
        )}
      </SectionCard>

      {data.monitoring ? (
        <SectionCard
          title={`Monitoring inspections (${data.year})`}
          description="Compliance checks, follow-ups and overdue counts. Monitoring carries no collection and is never added to the money totals above."
          className="mt-4"
        >
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Inspections</dt>
              <dd className="text-[20px] font-semibold tabular-nums">{data.monitoring.inspections}</dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Compliant</dt>
              <dd className="text-[20px] font-semibold tabular-nums text-[var(--ok)]">{data.monitoring.compliant}</dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Non-compliant</dt>
              <dd className="text-[20px] font-semibold tabular-nums text-[var(--danger)]">{data.monitoring.nonCompliant}</dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Open follow-ups</dt>
              <dd className="text-[20px] font-semibold tabular-nums">{data.monitoring.openFollowUps}</dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Overdue</dt>
              <dd
                className={`text-[20px] font-semibold tabular-nums ${
                  data.monitoring.overdue > 0 ? 'text-[var(--danger)]' : ''
                }`}
              >
                {data.monitoring.overdue}
              </dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <dt className="text-[12px] text-[var(--ink-3)]">Resolved</dt>
              <dd className="text-[20px] font-semibold tabular-nums">{data.monitoring.resolved}</dd>
            </div>
          </dl>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
              <table className="table">
                <thead>
                  <tr>
                    <th>Inspector</th>
                    <th className="text-right">Inspections</th>
                    <th className="text-right">Non-compliant</th>
                  </tr>
                </thead>
                <tbody>
                  {data.monitoring.byInspector.length ? (
                    data.monitoring.byInspector.map((row) => (
                      <tr key={row.name}>
                        <td>{row.name}</td>
                        <td className="text-right tabular-nums">{row.inspections}</td>
                        <td className="text-right tabular-nums">{row.nonCompliant}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3} className="text-center text-[var(--ink-3)]">
                        No inspections in {data.year}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
              <table className="table">
                <thead>
                  <tr>
                    <th>Barangay</th>
                    <th className="text-right">Inspections</th>
                    <th className="text-right">Non-compliant</th>
                  </tr>
                </thead>
                <tbody>
                  {data.monitoring.byBarangay.length ? (
                    data.monitoring.byBarangay.map((row) => (
                      <tr key={row.barangay}>
                        <td>{row.barangay}</td>
                        <td className="text-right tabular-nums">{row.inspections}</td>
                        <td className="text-right tabular-nums">{row.nonCompliant}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3} className="text-center text-[var(--ink-3)]">
                        No inspections in {data.year}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
              <table className="table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th className="text-right">Total</th>
                    <th className="text-right">Compliant</th>
                    <th className="text-right">Non-compliant</th>
                  </tr>
                </thead>
                <tbody>
                  {data.monitoring.byMonth.map((row) => (
                    <tr key={row.month}>
                      <td>{monthLabel(row.month) || row.month}</td>
                      <td className="text-right tabular-nums">{row.inspections}</td>
                      <td className="text-right tabular-nums">{row.compliant}</td>
                      <td className="text-right tabular-nums">{row.nonCompliant}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </SectionCard>
      ) : null}

      <SectionCard title="Workbook-layout exports" description="The source workbook's column order, with Total Collection computed from the receipt rows." className="mt-4">
        <div className="flex flex-wrap gap-2 no-print">
          {MODULE_LIST.map((module) => (
            <button
              key={module.key}
              type="button"
              className="btn btn-secondary"
              disabled={busy === module.key}
              onClick={() => exportModule(module.key)}
            >
              <Download size={14} /> {module.label} .xlsx
            </button>
          ))}
          {permissions?.canViewMonitoring ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy === 'monitoring'}
              onClick={() => exportModule('monitoring')}
            >
              <Download size={14} /> Monitoring .xlsx
            </button>
          ) : null}
        </div>
        <p className="mt-2 text-[12px] text-[var(--ink-3)]">Exports need the Monitoring or Zoning Administrator role.</p>
      </SectionCard>
    </div>
  )
}
