import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Printer } from 'lucide-react'
import { api, downloadFile, saveBlob } from '../lib/api.js'
import { useToast } from '../lib/toast.jsx'
import { Alert, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'
import { MODULE_LIST } from '../modules.js'
import { formatMoney } from '../lib/format.js'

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

export default function Reports() {
  const toast = useToast()
  const [year, setYear] = useState('')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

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
  }, [year])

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

        <SectionCard title="Collection by barangay" description="Occupancy permits are attributed through their locational clearance.">
          <div className="max-h-[420px] overflow-auto rounded-lg border border-[var(--border)]">
            <table className="table">
              <thead>
                <tr>
                  <th>Barangay</th>
                  <th className="text-right">LC</th>
                  <th className="text-right">ZC</th>
                  <th className="text-right">OP</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.barangays.rows.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td className="text-right tabular-nums">{money(row.lc)}</td>
                    <td className="text-right tabular-nums">{money(row.zc)}</td>
                    <td className="text-right tabular-nums">{money(row.op)}</td>
                    <td className="text-right font-medium tabular-nums">{money(row.total)}</td>
                  </tr>
                ))}
              </tbody>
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

        <SectionCard title="Records by barangay (counts)" description="Includes drafts; collection figures only use complete records.">
          <div className="max-h-[380px] overflow-auto rounded-lg border border-[var(--border)]">
            <table className="table">
              <thead>
                <tr>
                  <th>Barangay</th>
                  <th className="text-right">LC</th>
                  <th className="text-right">ZC</th>
                  <th className="text-right">OP</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.barangayCounts.rows.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td className="text-right tabular-nums">{row.lc}</td>
                    <td className="text-right tabular-nums">{row.zc}</td>
                    <td className="text-right tabular-nums">{row.op}</td>
                    <td className="text-right font-medium tabular-nums">{row.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
        </div>
        <p className="mt-2 text-[12px] text-[var(--ink-3)]">Exports need the Monitoring or Zoning Administrator role.</p>
      </SectionCard>
    </div>
  )
}
