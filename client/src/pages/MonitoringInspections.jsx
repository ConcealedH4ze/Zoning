import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileText,
  ScrollText,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react'
import { api, downloadFile } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { formatDate, formatDateTime } from '../lib/format.js'
import { Alert, Badge, Button, CardSkeleton, PageHeader, Pagination } from '../components/ui.jsx'

const TABS = [
  { key: '', label: 'All', countKey: 'all', icon: ClipboardCheck },
  { key: 'lc', label: 'Locational Clearances', countKey: 'lc', icon: FileText },
  { key: 'op', label: 'Occupancy Permits', countKey: 'op', icon: Building2 },
  { key: 'zc', label: 'Zoning Certificates', countKey: 'zc', icon: ScrollText },
]

const emptyFilters = { q: '', from: '', to: '', barangay_id: '', decision: '' }

function SortHeader({ label, sortKey, sort, dir, onSort, className = '' }) {
  const active = sort === sortKey
  const Icon = active ? (dir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <th className={className}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 whitespace-nowrap transition-colors hover:text-[var(--ink)] ${
          active ? 'text-[var(--ink)]' : ''
        }`}
      >
        {label}
        <Icon size={11} className={active ? 'opacity-90' : 'opacity-35'} />
      </button>
    </th>
  )
}

function DecisionBadge({ decision }) {
  const tone =
    decision === 'Non-compliant' ? 'denied' : decision === 'Compliant' ? 'granted' : decision === 'Approved' ? 'accent' : 'neutral'
  return <Badge tone={tone}>{decision || 'Approved'}</Badge>
}

export default function MonitoringInspections() {
  const navigate = useNavigate()
  const toast = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedModule = searchParams.get('module') || ''
  const moduleFilter = ['lc', 'op', 'zc'].includes(requestedModule) ? requestedModule : ''

  const [filters, setFilters] = useState(emptyFilters)
  const [debouncedQ, setDebouncedQ] = useState('')
  const [sort, setSort] = useState('date')
  const [dir, setDir] = useState('desc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lookups, setLookups] = useState({ barangays: [] })
  const [exporting, setExporting] = useState('')
  const [expanded, setExpanded] = useState(() => new Set())

  const toggleGroup = (key) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(filters.q.trim()), 250)
    return () => clearTimeout(timer)
  }, [filters.q])

  useEffect(() => {
    let alive = true
    api
      .get('/lookups')
      .then((result) => {
        if (alive) setLookups({ barangays: result.barangays || [] })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useLiveRefresh(['settings'], () => {
    api
      .get('/lookups')
      .then((result) => setLookups({ barangays: result.barangays || [] }))
      .catch(() => {})
  })

  const query = useMemo(() => {
    const params = new URLSearchParams()
    if (moduleFilter) params.set('module', moduleFilter)
    if (debouncedQ) params.set('q', debouncedQ)
    if (filters.from) params.set('from', filters.from)
    if (filters.to) params.set('to', filters.to)
    if (filters.barangay_id) params.set('barangay_id', filters.barangay_id)
    if (filters.decision) params.set('decision', filters.decision)
    params.set('sort', sort)
    params.set('dir', dir)
    params.set('grouped', '1')
    params.set('page', String(page))
    params.set('pageSize', String(pageSize))
    return params.toString()
  }, [moduleFilter, debouncedQ, filters.from, filters.to, filters.barangay_id, filters.decision, sort, dir, page, pageSize])

  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records'], () => setReloadKey((key) => key + 1))

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    api
      .get(`/registry/inspections?${query}`, { signal: controller.signal })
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
  }, [query, page, reloadKey])

  const changeTab = (nextModule) => {
    setSearchParams(nextModule ? { module: nextModule } : {}, { replace: true })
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
      setDir(key === 'date' ? 'desc' : 'asc')
    }
    setPage(1)
  }

  const exportInspections = async (format) => {
    setExporting(format)
    try {
      const { blob, filename } = await downloadFile(`/registry/inspections/export?${query}&format=${format}`)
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

  const activeFilters = Object.values(filters).some((value) => value !== '')
  const counts = data?.counts || { all: 0, lc: 0, op: 0, zc: 0 }

  // Use server-side groups when available; fall back to grouping data.rows
  // locally so the table still renders if the API server hasn't restarted yet.
  const groups = useMemo(() => {
    if (Array.isArray(data?.groups)) return data.groups
    const rows = data?.rows || []
    if (!rows.length) return []
    const normOwner = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
    const groupedMap = new Map()
    const groupedList = []
    for (const row of rows) {
      const ownerKey = normOwner(row.owner_name)
      const key = ownerKey ? `owner:${ownerKey}` : `row:${row.module}:${row.id}`
      let group = groupedMap.get(key)
      if (!group) {
        group = { key, primary: row, others: [], count: 1 }
        groupedMap.set(key, group)
        groupedList.push(group)
      } else {
        group.others.push(row)
        group.count += 1
      }
    }
    return groupedList
  }, [data])
  const groupTotal = data?.groupTotal ?? groups.length

  return (
    <>
      <PageHeader
        eyebrow="Monitoring"
        title="Inspections"
        description="Populated directly from approved Locational Clearances, Occupancy Permits and Zoning Certificates. Decision and remarks reflect any linked inspection."
        actions={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-3)]">
            <ShieldCheck size={12} /> Read-only
          </span>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {TABS.map((tab) => (
          <button
            key={tab.countKey}
            type="button"
            onClick={() => changeTab(tab.key)}
            className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors ${
              moduleFilter === tab.key
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)] hover:bg-[var(--surface-2)]'
            }`}
          >
            <tab.icon size={14} strokeWidth={1.8} />
            {tab.label}
            <span className="tabular-nums opacity-70">{counts[tab.countKey] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="card mb-4 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[240px] flex-1">
            <label className="mb-1 block text-[13px] font-semibold text-[var(--ink-2)]" htmlFor="inspections-search">
              Find a record
            </label>
            <div className="relative">
              <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-3)]" />
              <input
                id="inspections-search"
                className="input h-11 pl-11"
                value={filters.q}
                onChange={(event) => updateFilter('q', event.target.value)}
                placeholder="Business, owner, document no., lot or barangay…"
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
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="inspections-from">
              From
            </label>
            <input
              id="inspections-from"
              type="date"
              className="input input-sm w-[148px]"
              value={filters.from}
              onChange={(event) => updateFilter('from', event.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="inspections-to">
              To
            </label>
            <input
              id="inspections-to"
              type="date"
              className="input input-sm w-[148px]"
              value={filters.to}
              onChange={(event) => updateFilter('to', event.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="inspections-barangay">
              Barangay
            </label>
            <select
              id="inspections-barangay"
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
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="inspections-decision">
              Decision
            </label>
            <select
              id="inspections-decision"
              className="input input-sm w-[150px]"
              value={filters.decision}
              onChange={(event) => updateFilter('decision', event.target.value)}
            >
              <option value="">All</option>
              <option value="Approved">Approved</option>
              <option value="Compliant">Compliant</option>
              <option value="Non-compliant">Non-compliant</option>
            </select>
          </div>

          {activeFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setFilters(emptyFilters)
                setPage(1)
              }}
              className="text-[var(--ink-3)]"
            >
              <X size={13} /> Reset
            </Button>
          ) : null}

          <div className="ml-auto flex items-center gap-1.5">
            <Button variant="secondary" size="sm" loading={exporting === 'xlsx'} onClick={() => exportInspections('xlsx')}>
              <Download size={14} /> Excel
            </Button>
            <Button variant="secondary" size="sm" loading={exporting === 'csv'} onClick={() => exportInspections('csv')}>
              <Download size={14} /> CSV
            </Button>
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        {error ? (
          <div className="p-4">
            <Alert tone="danger" title="The inspections list could not load">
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
                    <SortHeader label="Date" sortKey="date" sort={sort} dir={dir} onSort={changeSort} className="whitespace-nowrap" />
                    <SortHeader label="Business" sortKey="business" sort={sort} dir={dir} onSort={changeSort} />
                    <SortHeader label="Business Owner" sortKey="owner" sort={sort} dir={dir} onSort={changeSort} />
                    <SortHeader label="Location" sortKey="location" sort={sort} dir={dir} onSort={changeSort} className="hidden lg:table-cell" />
                    <th className="hidden md:table-cell">Lot No.</th>
                    <th className="hidden xl:table-cell">OCT / TCT / TD No.</th>
                    <SortHeader label="Decision" sortKey="decision" sort={sort} dir={dir} onSort={changeSort} />
                    <th>Remarks</th>
                    <th className="whitespace-nowrap">Viewed by</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="!p-0">
                        <div className="sticky left-0 w-[100cqw] px-6 py-14 text-center">
                          <p className="text-[15px] font-semibold">
                            {activeFilters ? 'No records match these filters' : 'No approved records yet'}
                          </p>
                          <p className="mt-1 text-[13.5px] text-[var(--ink-3)]">
                            {activeFilters
                              ? 'Adjust the search or filters to see approved client records.'
                              : 'Approved Locational Clearances, Occupancy Permits and Zoning Certificates appear here automatically.'}
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    groups.map((group) => {
                      const row = group.primary
                      const others = group.others || []
                      const hasOthers = others.length > 0
                      const isOpen = hasOthers && expanded.has(group.key)
                      const otherModules = [...new Set(others.map((item) => item.module.toUpperCase()))].join(', ')
                      const remarks = String(row.remarks ?? '').replace(/\s+/g, ' ').trim()

                      return (
                        <Fragment key={group.key}>
                          <tr
                            className="row-link"
                            tabIndex={0}
                            onClick={() => navigate(`/registry/${row.module}/${row.id}`)}
                            onKeyDown={(event) => {
                              if (event.key !== 'Enter') return
                              event.preventDefault()
                              navigate(`/registry/${row.module}/${row.id}`)
                            }}
                          >
                            <td className="whitespace-nowrap text-[var(--ink-2)]">
                              <div className="flex items-center gap-1.5">
                                {hasOthers ? (
                                  <button
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      toggleGroup(group.key)
                                    }}
                                    aria-expanded={isOpen}
                                    aria-label={
                                      isOpen
                                        ? `Hide other records for ${row.owner_name || 'this client'}`
                                        : `Show ${others.length} more ${others.length === 1 ? 'record' : 'records'} for ${row.owner_name || 'this client'}`
                                    }
                                    className="-ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--ink-3)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
                                  >
                                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                  </button>
                                ) : null}
                                <span>{formatDate(row.date)}</span>
                              </div>
                            </td>
                            <td>
                              <Link
                                to={`/registry/${row.module}/${row.id}`}
                                onClick={(event) => event.stopPropagation()}
                                className="font-medium text-[var(--accent)] hover:underline"
                              >
                                {row.business_name || row.doc_no || `${row.module.toUpperCase()} #${row.id}`}
                              </Link>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                {row.doc_no ? (
                                  <span className="text-[11.5px] text-[var(--ink-3)]">
                                    {row.module.toUpperCase()} {row.doc_no}
                                  </span>
                                ) : null}
                                {hasOthers ? (
                                  <button
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      toggleGroup(group.key)
                                    }}
                                    aria-expanded={isOpen}
                                    className="inline-flex items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-2)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                  >
                                    {isOpen ? 'Hide' : `+${others.length} more${otherModules ? ` (${otherModules})` : ''}`}
                                  </button>
                                ) : null}
                              </div>
                            </td>
                            <td>
                              <span className="block max-w-[230px] truncate">{row.owner_name || '—'}</span>
                            </td>
                            <td className="hidden lg:table-cell">
                              <span className="block max-w-[190px] truncate text-[var(--ink-2)]">{row.location || '—'}</span>
                            </td>
                            <td className="hidden md:table-cell text-[var(--ink-2)]">{row.lot_no || '—'}</td>
                            <td className="hidden xl:table-cell">
                              <span className="block max-w-[160px] truncate text-[var(--ink-2)]" title={row.oct_tct_td_no || ''}>
                                {row.oct_tct_td_no || '—'}
                              </span>
                            </td>
                            <td>
                              <DecisionBadge decision={row.decision} />
                            </td>
                            <td>
                              {remarks ? (
                                <span className="block max-w-[220px] truncate text-[var(--ink-2)]" title={remarks}>
                                  {remarks}
                                </span>
                              ) : (
                                <span className="text-[var(--ink-3)]">—</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap">
                              {row.last_viewed_at ? (
                                <>
                                  <span className="block text-[12.5px] font-medium text-[var(--ink)]">
                                    {row.last_viewed_by_name || 'Monitoring'}
                                    {row.view_count > 1 ? (
                                      <span className="ml-1 text-[11px] font-normal text-[var(--ink-3)]">
                                        +{row.view_count - 1}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="block text-[11.5px] tabular-nums text-[var(--ink-3)]">
                                    {formatDateTime(row.last_viewed_at)}
                                  </span>
                                </>
                              ) : (
                                <span className="text-[12px] text-[var(--ink-3)]">Not viewed</span>
                              )}
                            </td>
                          </tr>

                          {isOpen
                            ? others.map((child) => {
                                const childRemarks = String(child.remarks ?? '').replace(/\s+/g, ' ').trim()
                                return (
                                  <tr
                                    key={`${child.module}-${child.id}`}
                                    className="row-link bg-[var(--surface-2)]/50"
                                    tabIndex={0}
                                    onClick={() => navigate(`/registry/${child.module}/${child.id}`)}
                                    onKeyDown={(event) => {
                                      if (event.key !== 'Enter') return
                                      event.preventDefault()
                                      navigate(`/registry/${child.module}/${child.id}`)
                                    }}
                                  >
                                    <td className="whitespace-nowrap border-l-2 border-l-[var(--accent)] pl-8 text-[var(--ink-2)]">
                                      {formatDate(child.date)}
                                    </td>
                                    <td>
                                      <Link
                                        to={`/registry/${child.module}/${child.id}`}
                                        onClick={(event) => event.stopPropagation()}
                                        className="font-medium text-[var(--accent)] hover:underline"
                                      >
                                        {child.business_name || child.doc_no || `${child.module.toUpperCase()} #${child.id}`}
                                      </Link>
                                      {child.doc_no ? (
                                        <span className="mt-0.5 block text-[11.5px] text-[var(--ink-3)]">
                                          {child.module.toUpperCase()} {child.doc_no}
                                        </span>
                                      ) : null}
                                    </td>
                                    <td>
                                      <span className="block max-w-[230px] truncate text-[var(--ink-3)]">
                                        {child.owner_name || '—'}
                                      </span>
                                    </td>
                                    <td className="hidden lg:table-cell">
                                      <span className="block max-w-[190px] truncate text-[var(--ink-2)]">
                                        {child.location || '—'}
                                      </span>
                                    </td>
                                    <td className="hidden md:table-cell text-[var(--ink-2)]">{child.lot_no || '—'}</td>
                                    <td className="hidden xl:table-cell">
                                      <span
                                        className="block max-w-[160px] truncate text-[var(--ink-2)]"
                                        title={child.oct_tct_td_no || ''}
                                      >
                                        {child.oct_tct_td_no || '—'}
                                      </span>
                                    </td>
                                    <td>
                                      <DecisionBadge decision={child.decision} />
                                    </td>
                                    <td>
                                      {childRemarks ? (
                                        <span className="block max-w-[220px] truncate text-[var(--ink-2)]" title={childRemarks}>
                                          {childRemarks}
                                        </span>
                                      ) : (
                                        <span className="text-[var(--ink-3)]">—</span>
                                      )}
                                    </td>
                                    <td className="whitespace-nowrap">
                                      {child.last_viewed_at ? (
                                        <>
                                          <span className="block text-[12.5px] font-medium text-[var(--ink)]">
                                            {child.last_viewed_by_name || 'Monitoring'}
                                            {child.view_count > 1 ? (
                                              <span className="ml-1 text-[11px] font-normal text-[var(--ink-3)]">
                                                +{child.view_count - 1}
                                              </span>
                                            ) : null}
                                          </span>
                                          <span className="block text-[11.5px] tabular-nums text-[var(--ink-3)]">
                                            {formatDateTime(child.last_viewed_at)}
                                          </span>
                                        </>
                                      ) : (
                                        <span className="text-[12px] text-[var(--ink-3)]">Not viewed</span>
                                      )}
                                    </td>
                                  </tr>
                                )
                              })
                            : null}
                        </Fragment>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
            <Pagination
              page={data.page}
              pages={data.pages}
              total={groupTotal}
              pageSize={pageSize}
              onPage={setPage}
              onPageSize={(size) => {
                setPageSize(size)
                setPage(1)
              }}
              left={
                <span>
                  {groupTotal} {groupTotal === 1 ? 'client' : 'clients'} · {data.total} approved{' '}
                  {data.total === 1 ? 'record' : 'records'}
                </span>
              }
            />
          </>
        )}
      </div>
    </>
  )
}
