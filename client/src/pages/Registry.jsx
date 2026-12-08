import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpDown, Building2, Download, FileText, Search, ShieldCheck, ScrollText, X } from 'lucide-react'
import { downloadFile, api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { formatDate, formatNumber } from '../lib/format.js'
import { Alert, Button, CardSkeleton, PageHeader, Pagination } from '../components/ui.jsx'

const TABS = [
  { key: 'lc', label: 'Locational Clearances', icon: FileText },
  { key: 'op', label: 'Occupancy Permits', icon: Building2 },
  { key: 'zc', label: 'Zoning Certificates', icon: ScrollText },
]

const PAGE_SIZES = [10, 25, 50, 100]
const emptyFilters = { q: '', from: '', to: '', barangay_id: '', classification_id: '', year: '' }

function SortHeader({ label, sortKey, sort, dir, onSort, align = 'left', className = '' }) {
  const active = sort === sortKey
  const Icon = active ? (dir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <th className={className} style={{ textAlign: align }}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 whitespace-nowrap transition-colors hover:text-[var(--ink)] ${
          active ? 'text-[var(--ink)]' : ''
        } ${align === 'right' ? 'flex-row-reverse' : ''}`}
      >
        {label}
        <Icon size={11} className={active ? 'opacity-90' : 'opacity-35'} />
      </button>
    </th>
  )
}

export default function Registry() {
  const navigate = useNavigate()
  const toast = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const requested = searchParams.get('module')
  const moduleKey = TABS.some((tab) => tab.key === requested) ? requested : 'lc'
  const [filters, setFilters] = useState(emptyFilters)
  const [sort, setSort] = useState('doc_no')
  const [dir, setDir] = useState('asc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lookups, setLookups] = useState({ barangays: [], classifications: [] })
  const [exporting, setExporting] = useState('')

  useEffect(() => {
    let alive = true
    api
      .get('/lookups')
      .then((result) => {
        if (alive) setLookups({ barangays: result.barangays || [], classifications: result.classifications || [] })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useLiveRefresh(['settings'], () => {
    api
      .get('/lookups')
      .then((result) => setLookups({ barangays: result.barangays || [], classifications: result.classifications || [] }))
      .catch(() => {})
  })

  const query = useMemo(() => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
    params.set('sort', sort)
    params.set('dir', dir)
    params.set('page', String(page))
    params.set('pageSize', String(pageSize))
    return params.toString()
  }, [filters, sort, dir, page, pageSize])

  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records'], () => setReloadKey((key) => key + 1))

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    api
      .get(`/registry/${moduleKey}?${query}`, { signal: controller.signal })
      .then((result) => {
        setData(result)
        if (result.page !== page) setPage(result.page)
      })
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') setError(requestError.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [moduleKey, query, page, reloadKey])

  const changeTab = (key) => {
    setSearchParams(key === 'lc' ? {} : { module: key }, { replace: true })
    setFilters(emptyFilters)
    setPage(1)
  }

  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }))
    setPage(1)
  }

  const changeSort = (key) => {
    if (sort === key) setDir((value) => (value === 'asc' ? 'desc' : 'asc'))
    else {
      setSort(key)
      setDir(key === 'doc_no' ? 'asc' : 'desc')
    }
    setPage(1)
  }

  const exportRegistry = async (format) => {
    setExporting(format)
    try {
      const { blob, filename } = await downloadFile(`/registry/${moduleKey}/export?${query}&format=${format}`)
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
      setExporting('')
    }
  }

  const columns = []
  if (moduleKey === 'lc') {
    columns.push(
      { key: 'doc_no', label: 'Decision No.', sort: 'doc_no', render: (row) => row.doc_no || '—' },
      { key: 'date', label: 'Date', sort: 'date', render: (row) => formatDate(row.doc_date) },
      { key: 'owner', label: 'Owner', sort: 'owner', render: (row) => row.owner_name || '—' },
      { key: 'location', label: 'Location', sort: 'location', render: (row) => row.location || '—' },
      { key: 'lot', label: 'Lot No.', sort: 'lot', render: (row) => row.lot_no || '—' },
      { key: 'title', label: 'OCT / TCT / TD No.', render: (row) => row.oct_tct_td_no || '—' },
      { key: 'classification', label: 'Classification', sort: 'classification', render: (row) => row.classification_name || '—' },
      { key: 'area', label: 'Land Area', sort: 'area', align: 'right', render: (row) => formatNumber(row.land_area) },
      { key: 'coverage', label: 'Bldg. Coverage', align: 'right', render: (row) => formatNumber(row.building_coverage) },
      { key: 'building_area', label: 'Building Area', align: 'right', render: (row) => formatNumber(row.total_building_area) },
      { key: 'approved', label: 'Approved', render: (row) => formatDate(row.approved_at) },
    )
  } else if (moduleKey === 'op') {
    columns.push(
      { key: 'doc_no', label: 'Permit No.', sort: 'doc_no', render: (row) => row.doc_no || '—' },
      { key: 'date', label: 'Date Issued', sort: 'date', render: (row) => formatDate(row.date_issued) },
      { key: 'owner', label: 'Owner', sort: 'owner', render: (row) => row.owner_name || '—' },
      { key: 'lc_no', label: 'Linked LC No.', render: (row) => row.lc_no || '—' },
      { key: 'lc_date', label: 'LC Date', render: (row) => formatDate(row.lc_approval_date) },
      { key: 'lc_project', label: 'LC Project', render: (row) => row.lc_project_type || '—' },
      { key: 'approved', label: 'Approved', render: (row) => formatDate(row.approved_at) },
    )
  } else {
    columns.push(
      { key: 'doc_no', label: 'Certificate No.', sort: 'doc_no', render: (row) => row.doc_no || '—' },
      { key: 'date', label: 'Date Issued', sort: 'date', render: (row) => formatDate(row.date_issued) },
      { key: 'owner', label: 'Registered Owner', sort: 'owner', render: (row) => row.registered_owner || '—' },
      { key: 'location', label: 'Location', sort: 'location', render: (row) => row.location || '—' },
      { key: 'lot', label: 'Lot No.', sort: 'lot', render: (row) => row.lot_no || '—' },
      { key: 'classification', label: 'Classification', sort: 'classification', render: (row) => row.classification_name || '—' },
      { key: 'area', label: 'Total Area', sort: 'area', align: 'right', render: (row) => formatNumber(row.total_area) },
      { key: 'classify_area', label: 'To Classify', align: 'right', render: (row) => formatNumber(row.area_to_classify) },
      { key: 'breakdown', label: 'Area per Classification', render: (row) => row.area_breakdown || '—' },
      { key: 'approved', label: 'Approved', render: (row) => formatDate(row.approved_at) },
    )
  }

  const activeFilters = Object.values(filters).some((value) => value !== '')

  return (
    <>
      <PageHeader
        eyebrow="Monitoring Registry"
        title="Approved records"
        description="Locational clearances, occupancy permits and zoning certificates approved by the Zoning Administrator. Read-only."
      />

      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => changeTab(tab.key)}
            className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors ${
              moduleKey === tab.key
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)] hover:bg-[var(--surface-2)]'
            }`}
          >
            <tab.icon size={14} strokeWidth={1.8} />
            {tab.label}
          </button>
        ))}
        <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-3)]">
          <ShieldCheck size={12} /> Read-only
        </span>
      </div>

      <div className="card mb-4 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[240px] flex-1">
            <label className="mb-1 block text-[13px] font-semibold text-[var(--ink-2)]" htmlFor="registry-search">
              Find a record
            </label>
            <div className="relative">
              <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-3)]" />
              <input
                id="registry-search"
                className="input h-11 pl-11"
                value={filters.q}
                onChange={(event) => updateFilter('q', event.target.value)}
                placeholder="Number, owner, lot or barangay…"
              />
              {filters.q ? (
                <button
                  type="button"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--ink-3)] hover:text-[var(--ink)]"
                  onClick={() => updateFilter('q', '')}
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="registry-from">
              From
            </label>
            <input
              id="registry-from"
              type="date"
              className="input input-sm w-[148px]"
              value={filters.from}
              onChange={(event) => updateFilter('from', event.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="registry-to">
              To
            </label>
            <input
              id="registry-to"
              type="date"
              className="input input-sm w-[148px]"
              value={filters.to}
              onChange={(event) => updateFilter('to', event.target.value)}
            />
          </div>
          {moduleKey !== 'op' ? (
            <>
              <div>
                <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="registry-barangay">
                  Barangay
                </label>
                <select
                  id="registry-barangay"
                  className="input input-sm w-[165px]"
                  value={filters.barangay_id}
                  onChange={(event) => updateFilter('barangay_id', event.target.value)}
                >
                  <option value="">All barangays</option>
                  {lookups.barangays.map((barangay) => (
                    <option key={barangay.id} value={barangay.id}>
                      {barangay.number ? `${barangay.number} · ${barangay.name}` : barangay.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="registry-classification">
                  Classification
                </label>
                <select
                  id="registry-classification"
                  className="input input-sm w-[165px]"
                  value={filters.classification_id}
                  onChange={(event) => updateFilter('classification_id', event.target.value)}
                >
                  <option value="">All classifications</option>
                  {lookups.classifications.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}
          <div>
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="registry-year">
              Year
            </label>
            <input
              id="registry-year"
              type="number"
              min="1900"
              max="2999"
              placeholder="All"
              className="input input-sm w-[92px]"
              value={filters.year}
              onChange={(event) => updateFilter('year', event.target.value)}
            />
          </div>
          {activeFilters ? (
            <Button variant="ghost" size="sm" onClick={() => setFilters(emptyFilters)} className="text-[var(--ink-3)]">
              <X size={13} /> Reset
            </Button>
          ) : null}
          <div className="ml-auto flex items-center gap-1.5">
            <Button variant="secondary" size="sm" loading={exporting === 'xlsx'} onClick={() => exportRegistry('xlsx')}>
              <Download size={14} /> Excel
            </Button>
            <Button variant="secondary" size="sm" loading={exporting === 'csv'} onClick={() => exportRegistry('csv')}>
              <Download size={14} /> CSV
            </Button>
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        {error ? (
          <div className="p-4">
            <Alert tone="danger" title="The registry could not load">
              {error}
            </Alert>
          </div>
        ) : !data ? (
          <CardSkeleton rows={7} />
        ) : (
          <>
            <div className={`overflow-x-auto [container-type:inline-size] transition-opacity ${loading ? 'opacity-55' : ''}`} aria-busy={loading}>
              <table className="table">
                <thead>
                  <tr>
                    {columns.map((column) =>
                      column.sort ? (
                        <SortHeader
                          key={column.key}
                          label={column.label}
                          sortKey={column.sort}
                          sort={sort}
                          dir={dir}
                          onSort={changeSort}
                          align={column.align || 'left'}
                        />
                      ) : (
                        <th key={column.key} style={{ textAlign: column.align || 'left' }}>
                          {column.label}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.length === 0 ? (
                    <tr>
                      <td colSpan={columns.length} className="!p-0">
                        <div className="sticky left-0 w-[100cqw] px-6 py-14 text-center">
                          <p className="text-[15px] font-semibold">No approved records match</p>
                          <p className="mt-1 text-[13.5px] text-[var(--ink-3)]">
                            Only records the Zoning Administrator has approved appear here.
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    data.rows.map((row) => (
                      <tr
                        key={row.id}
                        className="row-link"
                        tabIndex={0}
                        onClick={() => navigate(`/registry/${moduleKey}/${row.id}`)}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter') return
                          event.preventDefault()
                          navigate(`/registry/${moduleKey}/${row.id}`)
                        }}
                      >
                        {columns.map((column, index) => (
                          <td key={column.key} style={{ textAlign: column.align || 'left' }}>
                            {index === 0 ? (
                              <Link
                                to={`/registry/${moduleKey}/${row.id}`}
                                onClick={(event) => event.stopPropagation()}
                                className="font-medium text-[var(--accent)] hover:underline"
                              >
                                {column.render(row)}
                              </Link>
                            ) : (
                              <span className={column.align === 'right' ? 'tabular-nums text-[var(--ink-2)]' : 'text-[var(--ink-2)]'}>
                                {column.render(row)}
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination
              page={data.page}
              pages={data.pages}
              total={data.total}
              pageSize={pageSize}
              onPage={setPage}
              onPageSize={(size) => {
                setPageSize(size)
                setPage(1)
              }}
              left={<span>{data.total} approved {data.total === 1 ? 'record' : 'records'}</span>}
            />
          </>
        )}
      </div>
    </>
  )
}
