import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChevronRight,
  ClipboardList,
  FileText,
  Plus,
  Search,
  ScrollText,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useAuth } from '../lib/auth.jsx'
import { MODULES } from '../modules.js'
import { cx, formatDate, formatDateTime, formatMoney, formatNumber, todayISO } from '../lib/format.js'
import { FOLLOW_UP_STATUSES, FOLLOW_UP_STATUS_LABELS } from '../../../shared/monitoringConditions.js'
import { Alert, Badge, Button, CardSkeleton, PageHeader, StatusBadge, Pagination } from '../components/ui.jsx'
import ExportMenu from '../components/ExportMenu.jsx'
import ImportDialog from '../components/ImportDialog.jsx'

const emptyFilters = {
  q: '',
  from: '',
  to: '',
  classification_id: '',
  decision: '',
  barangay_id: '',
  inspector_id: '',
  follow_up_status: '',
  imported: '',
}

function DraftMeta({ row }) {
  if (row.status !== 'draft') {
    if (!row.last_viewed_at) return null
    return (
      <span className="mt-0.5 block text-[11px] text-[var(--ink-3)]">
        Viewed by {row.last_viewed_by_name || 'Monitoring'} · {formatDateTime(row.last_viewed_at)}
      </span>
    )
  }
  const missing = row.missing_fields?.length || 0
  if (missing === 0) {
    return (
      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--ink-3)]">
        <span className="rounded-full bg-[var(--warn-soft)] px-1.5 py-0.5 font-medium text-[var(--warn)]">
          Not finished yet
        </span>
        {row.updated_by_name ? <span>by {row.updated_by_name}</span> : null}
      </span>
    )
  }
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--ink-3)]">
      <span className="rounded-full bg-[var(--warn-soft)] px-1.5 py-0.5 font-medium text-[var(--warn)]">
        {missing} {missing === 1 ? 'thing' : 'things'} still to fill in
      </span>
      {row.updated_by_name ? <span>edited by {row.updated_by_name}</span> : null}
    </span>
  )
}

function SortHeader({ label, sortKey, sort, dir, onSort, align = 'left', className = '' }) {
  const active = sort === sortKey
  const Icon = active ? (dir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <th className={className} style={{ textAlign: align }}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cx(
          'inline-flex items-center gap-1 whitespace-nowrap transition-colors hover:text-[var(--ink)]',
          active && 'text-[var(--ink)]',
          align === 'right' && 'flex-row-reverse',
        )}
      >
        {label}
        <Icon size={11} className={active ? 'opacity-90' : 'opacity-35'} />
      </button>
    </th>
  )
}

export default function RecordList({ moduleKey }) {
  const config = MODULES[moduleKey]
  const { permissions } = useAuth()
  const canViewZa = Boolean(permissions?.canViewZaFields)
  // Inspections are entered by the Encoder and the ZA; the Monitoring role is
  // read-only everywhere. The zoning registries stay editable for the Encoder.
  const canCreate =
    moduleKey === 'monitoring'
      ? Boolean(permissions?.canWriteMonitoring)
      : Boolean(permissions?.canEditRecords)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedView = searchParams.get('view')
  const [filters, setFilters] = useState(emptyFilters)
  // A role without the Complete tab is shown Submitted instead of a blank tab.
  const initialView = requestedView === 'complete' && !canViewZa ? 'submitted' : requestedView
  const [view, setView] = useState(
    ['drafts', 'complete', 'submitted', 'awaiting', 'mine', 'imported', 'followup', 'overdue', 'noncompliant'].includes(initialView)
      ? initialView
      : 'all',
  )
  const [debouncedQ, setDebouncedQ] = useState('')
  const [sort, setSort] = useState(moduleKey === 'monitoring' ? 'date' : 'doc_no')
  const [dir, setDir] = useState(moduleKey === 'monitoring' ? 'desc' : 'asc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lookups, setLookups] = useState({ barangays: [], classifications: [] })
  const [inspectors, setInspectors] = useState([])
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records'], () => setReloadKey((key) => key + 1), { module: moduleKey })
  const [importOpen, setImportOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const hasData = useRef(false)

  useEffect(() => {
    hasData.current = false
    setSort(moduleKey === 'monitoring' ? 'date' : 'doc_no')
    setDir(moduleKey === 'monitoring' ? 'desc' : 'asc')
  }, [moduleKey])

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setReloadKey((key) => key + 1)
    }, 15000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(filters.q.trim()), 250)
    return () => clearTimeout(timer)
  }, [filters.q])

  useEffect(() => {
    let alive = true
    api
      .get('/lookups')
      .then((result) => {
        if (alive) setLookups(result)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useLiveRefresh(['settings'], () => {
    api
      .get('/lookups')
      .then((result) => setLookups(result))
      .catch(() => {})
  })

  useEffect(() => {
    if (moduleKey !== 'monitoring') return undefined
    let alive = true
    api
      .get('/monitoring/inspectors')
      .then((result) => {
        if (alive) setInspectors(result.inspectors || [])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [moduleKey])

  const queryString = useMemo(() => {
    const params = new URLSearchParams()
    if (debouncedQ) params.set('q', debouncedQ)
    if (filters.from) params.set('from', filters.from)
    if (filters.to) params.set('to', filters.to)
    if (filters.classification_id) params.set('classification_id', filters.classification_id)
    if ((canViewZa || moduleKey === 'monitoring') && filters.decision) params.set('decision', filters.decision)
    if (filters.barangay_id) params.set('barangay_id', filters.barangay_id)
    if (moduleKey === 'monitoring' && filters.inspector_id) params.set('inspector_id', filters.inspector_id)
    if (moduleKey === 'monitoring' && filters.follow_up_status) params.set('follow_up_status', filters.follow_up_status)
    if (view === 'drafts') params.set('status', 'draft')
    if (view === 'complete' || view === 'submitted') params.set('status', 'complete')
    if (view === 'awaiting') params.set('awaitingDecision', '1')
    if (view === 'followup') params.set('follow_up_status', 'for_follow_up')
    if (view === 'overdue') params.set('overdue', '1')
    if (view === 'noncompliant') {
      params.set('decision', 'Non-compliant')
      params.set('status', 'complete')
    }
    if (view === 'mine') {
      params.set('mine', '1')
      params.set('status', 'draft')
    }
    if (view === 'imported' || filters.imported) {
      params.set('imported', '1')
    }
    params.set('sort', sort)
    params.set('dir', dir)
    params.set('page', String(page))
    params.set('pageSize', String(pageSize))
    return params.toString()
  }, [debouncedQ, filters, sort, dir, page, pageSize, view])

  useEffect(() => {
    const controller = new AbortController()
    if (!hasData.current) setLoading(true)
    setError('')
    api
      .get(`/${moduleKey}?${queryString}`, { signal: controller.signal })
      .then((result) => {
        setData(result)
        hasData.current = true
        if (result.page !== page) setPage(result.page)
      })
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') setError(requestError.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [moduleKey, queryString, page, reloadKey])

  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }))
    setPage(1)
  }

  const changeSort = (key) => {
    if (sort === key) setDir((value) => (value === 'asc' ? 'desc' : 'asc'))
    else {
      setSort(key)
      // Document numbers read smallest to largest (2026-001, 2026-002, …);
      // dates and names start with the newest or last.
      setDir(key === 'doc_no' ? 'asc' : 'desc')
    }
    setPage(1)
  }

  const activeFilters = Object.entries(filters).some(([, value]) => value !== '')
  // The simple search box is always visible; everything else is tucked away.
  const advancedCount = Object.entries(filters).filter(([key, value]) => key !== 'q' && value !== '').length

  const resetFilters = () => {
    setFilters(emptyFilters)
    setPage(1)
  }

  const exportParams = {
    q: debouncedQ,
    from: filters.from,
    to: filters.to,
    classification_id: filters.classification_id,
    barangay_id: filters.barangay_id,
    inspector_id: filters.inspector_id,
    ...(moduleKey === 'monitoring' ? { follow_up_status: filters.follow_up_status } : {}),
    ...(canViewZa || moduleKey === 'monitoring' ? { decision: filters.decision } : {}),
    sort,
    dir,
  }

  const docHeader = {
    lc: 'Decision No.',
    op: 'Permit No.',
    zc: 'Certificate No.',
    monitoring: 'Business',
  }[moduleKey]
  const EmptyIcon = { lc: FileText, op: Building2, zc: ScrollText, monitoring: ClipboardList }[moduleKey]

  const columns = []
  if (moduleKey === 'lc') {
    columns.push(
      {
        key: 'date',
        label: 'Date',
        sort: 'date',
        className: 'whitespace-nowrap',
        render: (row) => <span className="text-[var(--ink-2)]">{formatDate(row.doc_date)}</span>,
      },
      {
        key: 'doc_no',
        label: docHeader,
        sort: 'doc_no',
        render: (row) => (
          <>
            <Link
              to={`/lc/${row.id}`}
              onClick={(event) => event.stopPropagation()}
              className={cx(
                'font-medium hover:underline',
                row.op_count > 0 ? 'text-[var(--danger)]' : 'text-[var(--accent)]',
              )}
            >
              {row.doc_no || 'Untitled draft'}
            </Link>
            {row.op_count > 0 ? (
              <span
                className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-[var(--danger)]"
                title="An occupancy permit has been issued against this locational clearance"
              >
                OP issued{row.op_count > 1 ? ` (${row.op_count})` : ''}
              </span>
            ) : null}
            <DraftMeta row={row} />
          </>
        ),
      },
      { key: 'owner', label: 'Owner', sort: 'owner', render: (row) => <span className="block max-w-[240px] truncate">{row.owner_name || '—'}</span> },
      {
        key: 'location',
        label: 'Location',
        sort: 'location',
        className: 'hidden lg:table-cell',
        render: (row) => <span className="block max-w-[190px] truncate text-[var(--ink-2)]">{row.location || '—'}</span>,
      },
      {
        key: 'classification',
        label: 'Classification',
        sort: 'classification',
        className: 'hidden md:table-cell',
        render: (row) => <span className="text-[var(--ink-2)]">{row.classification_name || '—'}</span>,
      },
      {
        key: 'lot',
        label: 'Lot No.',
        sort: 'lot',
        className: 'hidden md:table-cell',
        render: (row) => (
          <span className="block max-w-[120px] truncate text-[var(--ink-2)]" title={row.lot_no || ''}>
            {row.lot_no || '—'}
          </span>
        ),
      },
      {
        key: 'title',
        label: 'OCT / TCT / TD No.',
        sort: 'title',
        className: 'hidden xl:table-cell',
        render: (row) => (
          <span className="block max-w-[160px] truncate text-[var(--ink-2)]" title={row.oct_tct_td_no || ''}>
            {row.oct_tct_td_no || '—'}
          </span>
        ),
      },
      {
        key: 'area',
        label: 'Land Area (sq. m.)',
        sort: 'area',
        align: 'right',
        className: 'hidden xl:table-cell',
        render: (row) => <span className="tabular-nums text-[var(--ink-2)]">{formatNumber(row.land_area)}</span>,
      },
      {
        key: 'building_coverage',
        label: 'Bldg. Coverage (sq. m.)',
        sort: 'building_coverage',
        align: 'right',
        className: 'hidden xl:table-cell',
        render: (row) => (
          <span className="tabular-nums text-[var(--ink-2)]">{formatNumber(row.building_coverage)}</span>
        ),
      },
      {
        key: 'gross_area',
        label: 'GFA (sq. m.)',
        sort: 'gross_area',
        align: 'right',
        className: 'hidden xl:table-cell',
        render: (row) => (
          <span className="tabular-nums text-[var(--ink-2)]">{formatNumber(row.gross_area)}</span>
        ),
      },
      ...(canViewZa
        ? [
            {
              key: 'decision',
              label: 'Decision',
              sort: 'decision',
              render: (row) => <StatusBadge status={row.decision} />,
            },
          ]
        : []),
      {
        key: 'amount',
        label: 'Amount',
        sort: 'amount',
        align: 'right',
        render: (row) => <span className="tabular-nums font-medium">{formatMoney(row.amount_paid)}</span>,
      },
    )
  } else if (moduleKey === 'op') {
    columns.push(
      {
        key: 'doc_no',
        label: docHeader,
        sort: 'doc_no',
        render: (row) => {
          const hasLinkedLc = Boolean(row.lc_id && !row.manual_override)
          return (
            <>
              <Link
                to={`/op/${row.id}`}
                onClick={(event) => event.stopPropagation()}
                className={cx(
                  'font-medium hover:underline',
                  hasLinkedLc ? 'text-sky-700' : 'text-[var(--accent)]',
                )}
              >
                {row.doc_no || 'Untitled draft'}
              </Link>
              {hasLinkedLc ? (
                <span
                  className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-sky-700"
                  title={`Linked to Locational Clearance ${row.linked_lc_doc_no || row.lc_no || ''}`}
                >
                  LC issued
                </span>
              ) : null}
              <DraftMeta row={row} />
            </>
          )
        },
      },
      {
        key: 'date',
        label: 'Date Issued',
        sort: 'date',
        className: 'whitespace-nowrap',
        render: (row) => <span className="text-[var(--ink-2)]">{formatDate(row.date_issued)}</span>,
      },
      { key: 'owner', label: 'Owner', sort: 'owner', render: (row) => <span className="block max-w-[260px] truncate">{row.owner_name || '—'}</span> },
      {
        key: 'lc',
        label: 'Locational Clearance',
        render: (row) => (
          <span className="flex items-center gap-2">
            <span className="max-w-[160px] truncate text-[var(--ink-2)]">{row.lc_no || '—'}</span>
            {row.manual_override ? <Badge tone="warn">Manual</Badge> : null}
          </span>
        ),
      },
      {
        key: 'amount',
        label: 'Amount',
        sort: 'amount',
        align: 'right',
        render: (row) => <span className="tabular-nums font-medium">{formatMoney(row.amount_paid)}</span>,
      },
    )
  } else if (moduleKey === 'zc') {
    columns.push(
      {
        key: 'doc_no',
        label: docHeader,
        sort: 'doc_no',
        render: (row) => (
          <>
            <Link
              to={`/zc/${row.id}`}
              onClick={(event) => event.stopPropagation()}
              className="font-medium text-[var(--accent)] hover:underline"
            >
              {row.doc_no || 'Untitled draft'}
            </Link>
            <DraftMeta row={row} />
          </>
        ),
      },
      {
        key: 'date',
        label: 'Date Issued',
        sort: 'date',
        className: 'whitespace-nowrap',
        render: (row) => <span className="text-[var(--ink-2)]">{formatDate(row.date_issued)}</span>,
      },
      {
        key: 'owner',
        label: 'Registered Owner',
        sort: 'owner',
        render: (row) => <span className="block max-w-[230px] truncate">{row.registered_owner || '—'}</span>,
      },
      {
        key: 'location',
        label: 'Location',
        sort: 'location',
        className: 'hidden lg:table-cell',
        render: (row) => <span className="block max-w-[190px] truncate text-[var(--ink-2)]">{row.location || '—'}</span>,
      },
      {
        key: 'classification',
        label: 'Classification',
        sort: 'classification',
        className: 'hidden lg:table-cell',
        render: (row) => <span className="text-[var(--ink-2)]">{row.classification_name || '—'}</span>,
      },
      {
        key: 'lot',
        label: 'Lot No.',
        sort: 'lot',
        className: 'hidden lg:table-cell',
        render: (row) => (
          <span className="block max-w-[120px] truncate text-[var(--ink-2)]" title={row.lot_no || ''}>
            {row.lot_no || '—'}
          </span>
        ),
      },
      {
        key: 'title',
        label: 'OCT / TCT / TD No.',
        sort: 'title',
        className: 'hidden xl:table-cell',
        render: (row) => (
          <span className="block max-w-[160px] truncate text-[var(--ink-2)]" title={row.oct_tct_td_no || ''}>
            {row.oct_tct_td_no || '—'}
          </span>
        ),
      },
      {
        key: 'area',
        label: 'Total area',
        sort: 'area',
        align: 'right',
        className: 'hidden xl:table-cell',
        render: (row) => <span className="tabular-nums text-[var(--ink-2)]">{formatNumber(row.total_area)}</span>,
      },
      {
        key: 'classify_area',
        label: 'Area to classify',
        sort: 'classify_area',
        align: 'right',
        className: 'hidden xl:table-cell',
        render: (row) => (
          <span className="tabular-nums text-[var(--ink-2)]">{formatNumber(row.area_to_classify)}</span>
        ),
      },
      {
        key: 'amount',
        label: 'Amount',
        sort: 'amount',
        align: 'right',
        render: (row) => <span className="tabular-nums font-medium">{formatMoney(row.amount_paid)}</span>,
      },
    )
  } else {
    columns.push(
      {
        key: 'date',
        label: 'Inspection Date',
        sort: 'date',
        className: 'whitespace-nowrap',
        render: (row) => <span className="text-[var(--ink-2)]">{formatDate(row.inspection_date)}</span>,
      },
      {
        key: 'business',
        label: 'Business',
        sort: 'business',
        render: (row) => (
          <>
            <Link
              to={`/monitoring/${row.id}`}
              onClick={(event) => event.stopPropagation()}
              className="font-medium text-[var(--accent)] hover:underline"
            >
              {row.business_name || 'Untitled draft'}
            </Link>
            <DraftMeta row={row} />
          </>
        ),
      },
      {
        key: 'owner',
        label: 'Business Owner',
        sort: 'owner',
        render: (row) => <span className="block max-w-[230px] truncate">{row.business_owner || '—'}</span>,
      },
      {
        key: 'location',
        label: 'Location',
        sort: 'location',
        className: 'hidden lg:table-cell',
        render: (row) => <span className="block max-w-[190px] truncate text-[var(--ink-2)]">{row.location || '—'}</span>,
      },
      {
        key: 'lot',
        label: 'Lot No.',
        className: 'hidden md:table-cell',
        render: (row) => <span className="text-[var(--ink-2)]">{row.lot_no || '—'}</span>,
      },
      {
        key: 'title',
        label: 'OCT / TCT / TD No.',
        className: 'hidden xl:table-cell',
        render: (row) => (
          <span className="block max-w-[160px] truncate text-[var(--ink-2)]" title={row.oct_tct_td_no || ''}>
            {row.oct_tct_td_no || '—'}
          </span>
        ),
      },
      {
        key: 'decision',
        label: 'Decision',
        sort: 'decision',
        render: (row) => <StatusBadge status={row.decision} />,
      },
      {
        key: 'remarks',
        label: 'Remarks',
        render: (row) => {
          const singleLine = String(row.remarks ?? '').replace(/\s+/g, ' ').trim()
          if (!singleLine) return <span className="text-[var(--ink-2)]">—</span>
          return (
            <span className="block max-w-[220px] truncate text-[var(--ink-2)]" title={singleLine}>
              {singleLine}
            </span>
          )
        },
      },
      {
        key: 'inspector',
        label: 'Inspector',
        sort: 'inspector',
        render: (row) => <span className="text-[var(--ink-2)]">{row.inspector_name || '—'}</span>,
      },
      {
        key: 'follow_up_status',
        label: 'Follow-up',
        sort: 'follow_up_status',
        className: 'hidden xl:table-cell',
        render: (row) => {
          if (!row.follow_up_status) return <span className="text-[var(--ink-3)]">—</span>
          const isOverdue =
            row.follow_up_status === 'for_follow_up' && row.follow_up_date && row.follow_up_date < todayISO()
          const tone = isOverdue
            ? 'denied'
            : row.follow_up_status === 'for_follow_up'
              ? 'warn'
              : row.follow_up_status === 'resolved'
                ? 'granted'
                : 'neutral'
          return (
            <Badge tone={tone}>
              {FOLLOW_UP_STATUS_LABELS[row.follow_up_status] || row.follow_up_status}
            </Badge>
          )
        },
      },
      {
        key: 'follow_up',
        label: 'Due',
        sort: 'follow_up',
        className: 'hidden xl:table-cell whitespace-nowrap',
        render: (row) => {
          if (!row.follow_up_date) return <span className="text-[var(--ink-3)]">—</span>
          const isOverdue = row.follow_up_status === 'for_follow_up' && row.follow_up_date < todayISO()
          return (
            <span className={isOverdue ? 'font-medium text-[var(--danger)]' : 'text-[var(--ink-2)]'}>
              {formatDate(row.follow_up_date)}
            </span>
          )
        },
      },
      {
        key: 'source',
        label: 'Monitored record',
        sort: 'source',
        className: 'hidden xl:table-cell whitespace-nowrap',
        render: (row) => <span className="text-[var(--ink-2)]">{row.source_label || '—'}</span>,
      },
    )
  }

  const summary = data?.summary || { count: 0, draftCount: 0, completeCount: 0, totalCollection: 0 }
  const views = [
    ['all', 'All', summary.count],
    ...(moduleKey === 'monitoring'
      ? [
          ['followup', 'For follow-up', summary.forFollowUp ?? 0],
          ['overdue', 'Overdue', summary.overdue ?? 0],
          ['noncompliant', 'Non-compliant', summary.nonCompliant ?? 0],
        ]
      : []),
    ['drafts', 'Not finished', summary.draftCount],
    ['complete', canViewZa || moduleKey === 'monitoring' ? 'Complete' : 'Sent to ZA', summary.completeCount],
    ...(canViewZa && config.decisionField
      ? [['awaiting', 'Awaiting decision', summary.awaitingDecision ?? 0]]
      : []),
    ['mine', 'My drafts', null],
    ...(moduleKey === 'monitoring' ? [] : [['imported', 'Imported', null]]),
  ]

  return (
    <>
      <PageHeader
        eyebrow="Registry"
        title={config.plural}
        description={config.description}
        actions={
          <>
            <ExportMenu
              moduleKey={moduleKey}
              params={exportParams}
              canImport={Boolean(permissions?.canImport && moduleKey !== 'monitoring')}
              canExport={Boolean(permissions?.canExport)}
              onImport={() => setImportOpen(true)}
            />
            {canCreate ? (
              <Link to={`${config.path}/new`} className="btn btn-primary">
                <Plus size={15} /> New {config.short}
              </Link>
            ) : null}
          </>
        }
      />

      <div className="mb-3 flex flex-wrap gap-1.5">
        {views.map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setView(key)
              setPage(1)
              setSearchParams(key === 'all' ? {} : { view: key }, { replace: true })
            }}
            className={cx(
              'flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors',
              view === key
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
            )}
          >
            {label}
            {count !== null && count !== undefined ? <span className="tabular-nums opacity-70">{count}</span> : null}
          </button>
        ))}
      </div>

      <div className="card mb-4 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[260px] flex-1">
            <label className="mb-1 block text-[13px] font-semibold text-[var(--ink-2)]" htmlFor="search">
              Find a record by number or owner name
            </label>
            <div className="relative">
              <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-3)]" />
              <input
                id="search"
                className="input h-12 pl-11 text-[16px]"
                value={filters.q}
                onChange={(event) => updateFilter('q', event.target.value)}
                placeholder="Type a number or a name…"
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

          <Button
            variant="secondary"
            className="h-12"
            onClick={() => setMoreOpen((current) => !current)}
            aria-expanded={moreOpen}
            aria-controls="more-filters"
          >
            <SlidersHorizontal size={15} /> More options
            {advancedCount ? (
              <span className="rounded-full bg-[var(--accent-soft)] px-1.5 text-[12px] font-semibold text-[var(--accent)]">
                {advancedCount}
              </span>
            ) : null}
          </Button>
        </div>

        {moreOpen ? (
          <div
            id="more-filters"
            className="mt-3 flex flex-wrap items-end gap-2 border-t border-[var(--border)] pt-3"
          >
          <div>
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="from">
              From
            </label>
            <input
              id="from"
              type="date"
              className="input input-sm w-[148px]"
              value={filters.from}
              onChange={(event) => updateFilter('from', event.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="to">
              To
            </label>
            <input
              id="to"
              type="date"
              className="input input-sm w-[148px]"
              value={filters.to}
              onChange={(event) => updateFilter('to', event.target.value)}
            />
          </div>

          {moduleKey === 'lc' || moduleKey === 'zc' ? (
            <>
              <div>
                <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="barangay">
                  Barangay
                </label>
                <select
                  id="barangay"
                  className="input input-sm w-[170px]"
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
                <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="classification">
                  Classification
                </label>
                <select
                  id="classification"
                  className="input input-sm w-[170px]"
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

          {moduleKey === 'monitoring' ? (
            <>
              <div>
                <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="inspector">
                  Inspector
                </label>
                <select
                  id="inspector"
                  className="input input-sm w-[170px]"
                  value={filters.inspector_id}
                  onChange={(event) => updateFilter('inspector_id', event.target.value)}
                >
                  <option value="">All inspectors</option>
                  {inspectors.map((inspector) => (
                    <option key={inspector.id} value={inspector.id}>
                      {inspector.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="follow_up_status">
                  Follow-up
                </label>
                <select
                  id="follow_up_status"
                  className="input input-sm w-[175px]"
                  value={filters.follow_up_status}
                  onChange={(event) => updateFilter('follow_up_status', event.target.value)}
                >
                  <option value="">All statuses</option>
                  {FOLLOW_UP_STATUSES.map((statusKey) => (
                    <option key={statusKey} value={statusKey}>
                      {FOLLOW_UP_STATUS_LABELS[statusKey]}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}

          {moduleKey === 'monitoring' ? (
            <div>
              <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="decision">
                Decision
              </label>
              <select
                id="decision"
                className="input input-sm w-[160px]"
                value={filters.decision}
                onChange={(event) => updateFilter('decision', event.target.value)}
              >
                <option value="">All</option>
                <option value="Compliant">Compliant</option>
                <option value="Non-compliant">Non-compliant</option>
              </select>
            </div>
          ) : null}

          {moduleKey === 'lc' && canViewZa ? (
            <div>
              <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="decision">
                Decision
              </label>
              <select
                id="decision"
                className="input input-sm w-[128px]"
                value={filters.decision}
                onChange={(event) => updateFilter('decision', event.target.value)}
              >
                <option value="">All</option>
                <option value="Granted">Granted</option>
                <option value="Denied">Denied</option>
              </select>
            </div>
          ) : null}

          {moduleKey !== 'monitoring' ? (
            <div>
              <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-3)]" htmlFor="imported">
                Imported
              </label>
              <label className="flex h-8 items-center gap-1.5 cursor-pointer text-[12.5px] text-[var(--ink-2)]">
                <input
                  id="imported"
                  type="checkbox"
                  checked={filters.imported === '1'}
                  onChange={(event) => updateFilter('imported', event.target.checked ? '1' : '')}
                />
                Imported only
              </label>
            </div>
          ) : null}

          {activeFilters ? (
            <Button variant="ghost" size="sm" onClick={resetFilters} className="text-[var(--ink-3)]">
              <X size={13} /> Reset all filters
            </Button>
          ) : null}
          </div>
        ) : null}
      </div>

      <div className="card overflow-hidden">
        {error ? (
          <div className="p-4">
            <Alert
              tone="danger"
              title="The records could not load"
              action={
                <Button size="sm" variant="secondary" onClick={() => setReloadKey((key) => key + 1)}>
                  Try again
                </Button>
              }
            >
              {error}
            </Alert>
          </div>
        ) : !data ? (
          <CardSkeleton rows={7} />
        ) : (
          <>
            <div className={cx('overflow-x-auto [container-type:inline-size] transition-opacity', loading && 'opacity-55')} aria-busy={loading}>
              <table className="table">
                <thead>
                  <tr>
                    {columns.map((column) => {
                      if (!column.sort) {
                        return (
                          <th key={column.key} className={column.className} style={{ textAlign: column.align || 'left' }}>
                            {column.label}
                          </th>
                        )
                      }
                      return (
                        <SortHeader
                          key={column.key}
                          label={column.label}
                          sortKey={column.sort}
                          sort={sort}
                          dir={dir}
                          onSort={changeSort}
                          align={column.align || 'left'}
                          className={column.className}
                        />
                      )
                    })}
                    <th className="w-8" aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {data.rows.length === 0 ? (
                    <tr>
                      <td colSpan={columns.length + 1} className="!p-0">
                        <div className="sticky left-0 flex w-[100cqw] flex-col items-center justify-center px-6 py-16 text-center">
                          <div className="mb-4 grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[var(--ink-3)]">
                            <EmptyIcon size={20} strokeWidth={1.6} />
                          </div>
                          <h3 className="text-[15px] font-semibold">
                            {activeFilters ? 'No records match these filters' : config.emptyTitle}
                          </h3>
                          <p className="mt-1 max-w-[46ch] text-[13.5px] text-[var(--ink-3)]">
                            {activeFilters
                              ? 'Adjust the search or date range, or reset the filters.'
                              : config.emptyDescription}
                          </p>
                          <div className="mt-4">
                            {activeFilters ? (
                              <Button size="sm" variant="secondary" onClick={resetFilters}>
                                Clear filters
                              </Button>
                            ) : (
                              <Link to={`${config.path}/new`} className="btn btn-secondary btn-sm">
                                <Plus size={13} /> New {config.short}
                              </Link>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    data.rows.map((row) => (
                      <tr
                        key={row.id}
                        className="row-link"
                        tabIndex={0}
                        onClick={() => navigate(`/${moduleKey}/${row.id}`)}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter') return
                          event.preventDefault()
                          navigate(`/${moduleKey}/${row.id}`)
                        }}
                      >
                        {columns.map((column) => (
                          <td key={column.key} className={column.className} style={{ textAlign: column.align || 'left' }}>
                            {column.render(row)}
                          </td>
                        ))}
                        <td className="w-8 text-right">
                          <ChevronRight size={14} className="inline text-[var(--ink-3)]" />
                        </td>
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
              left={
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {data?.total ?? summary.count} {(data?.total ?? summary.count) === 1 ? 'record' : 'records'}
                  </span>
                  {moduleKey !== 'monitoring' ? (
                    <>
                      <span className="text-[var(--border-strong)]">·</span>
                      <span className="font-medium text-[var(--ink)]">
                        {config.short} collection: {formatMoney(summary.totalCollection)}
                      </span>
                      <span className="text-[11.5px] text-[var(--ink-3)]">OR check in Reports</span>
                    </>
                  ) : null}
                </div>
              }
            />
          </>
        )}
      </div>

      {permissions?.canImport && moduleKey !== 'monitoring' ? (
        <ImportDialog
          open={importOpen}
          onClose={() => setImportOpen(false)}
          moduleKey={moduleKey}
          module={config}
          onDone={() => setReloadKey((key) => key + 1)}
        />
      ) : null}
    </>
  )
}
