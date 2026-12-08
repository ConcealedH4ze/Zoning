import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'
import { MODULES } from '../modules.js'
import { formatDate } from '../lib/format.js'

export default function PropertyTimeline() {
  const [params] = useSearchParams()
  const toast = useToast()
  const barangayId = params.get('barangay_id') || ''
  const lotNo = params.get('lot_no') || ''
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [lot, setLot] = useState(lotNo)
  const [barangay, setBarangay] = useState(barangayId)
  const [activeQuery, setActiveQuery] = useState({ barangay: barangayId, lot: lotNo })

  const load = (nextBarangay, nextLot, { silent = false } = {}) => {
    const query = new URLSearchParams()
    if (nextBarangay) query.set('barangay_id', nextBarangay)
    if (nextLot) query.set('lot_no', nextLot)
    setError('')
    if (!silent) setData(null)
    api
      .get(`/timeline?${query.toString()}`)
      .then(setData)
      .catch((requestError) => {
        setError(requestError.message)
        if (!silent) toast(requestError.message, 'error')
      })
  }

  useEffect(() => {
    setBarangay(barangayId)
    setLot(lotNo)
    setActiveQuery({ barangay: barangayId, lot: lotNo })
    if (!barangayId && !lotNo) {
      setData({ records: [], events: [] })
      return
    }
    load(barangayId, lotNo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barangayId, lotNo])

  useLiveRefresh(
    ['records'],
    () => {
      if (!activeQuery.barangay && !activeQuery.lot) return
      load(activeQuery.barangay, activeQuery.lot, { silent: true })
    },
    { enabled: Boolean(activeQuery.barangay || activeQuery.lot) },
  )

  return (
    <div className="page-in">
      <PageHeader
        eyebrow="Property history"
        title="Locational clearances, certificates and permits for one lot"
        description="Grouped by the lot number and barangay stored on each record, in date order. Open a record to see its decision, payments and QR code."
      />

      <form
        className="card mb-4 flex flex-wrap items-end gap-2 p-3"
        onSubmit={(event) => {
          event.preventDefault()
          const query = new URLSearchParams()
          if (barangay) query.set('barangay_id', barangay)
          if (lot.trim()) query.set('lot_no', lot.trim())
          window.history.replaceState(null, '', `/timeline?${query.toString()}`)
          setActiveQuery({ barangay, lot: lot.trim() })
          load(barangay, lot.trim())
        }}
      >
        <label className="block">
          <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">Barangay id</span>
          <input className="input w-[130px]" value={barangay} onChange={(event) => setBarangay(event.target.value)} placeholder="e.g. 51-A" />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11.5px] font-medium text-[var(--ink-3)]">Lot no.</span>
          <input className="input w-[180px]" value={lot} onChange={(event) => setLot(event.target.value)} placeholder="e.g. 1234-A" />
        </label>
        <button type="submit" className="btn btn-primary">
          Show history
        </button>
      </form>

      {error ? <p className="text-[13px] text-[var(--danger)]">{error}</p> : null}

      {!data ? (
        <SkeletonBlock className="h-48 w-full" />
      ) : data.records.length === 0 ? (
        <div className="card px-6 py-16 text-center">
          <p className="text-[15px] font-semibold">Nothing on file for this lot</p>
          <p className="mt-1 text-[13px] text-[var(--ink-3)]">Open a record and use “Property history”, or try just the lot number.</p>
        </div>
      ) : (
        <SectionCard title={`${data.records.length} record${data.records.length === 1 ? '' : 's'}`}>
          <ol className="relative space-y-3 border-l border-[var(--border)] pl-4">
            {data.records.map((row) => (
              <li key={`${row.module}-${row.id}`} className="relative">
                <span className="absolute -left-[21px] top-2 h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />
                <Link to={`/${row.module}/${row.id}`} className="card block p-3 transition-colors hover:border-[var(--border-strong)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[13.5px] font-semibold">
                      {MODULES[row.module]?.short || row.module} ·{' '}
                      {row.module === 'monitoring'
                        ? row.business_name || 'Untitled draft'
                        : row.doc_no || 'Untitled draft'}
                    </p>
                    <p className="text-[12.5px] text-[var(--ink-3)]">{formatDate(row.date)}</p>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-[var(--ink-2)]">
                    {row.owner_name || '—'}
                    {row.status ? ` · ${row.status}` : ''}
                  </p>
                </Link>
              </li>
            ))}
          </ol>
        </SectionCard>
      )}
    </div>
  )
}
