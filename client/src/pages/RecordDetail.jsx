import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FileSpreadsheet,
  History,
  Link2,
  MoreHorizontal,
  Pencil,
  Printer,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { api, downloadFile, saveBlob } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { MODULES } from '../modules.js'
import { formatDate, formatDateTime, formatMoney, formatNumber, humanFieldLabel, todayISO } from '../lib/format.js'
import {
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_STATUS_LABELS,
  MONITORING_CONDITION_RESULT_LABELS,
  normalizeMonitoringConditions,
  summarizeMonitoringConditions,
} from '../../../shared/monitoringConditions.js'
import {
  Alert,
  Badge,
  Button,
  DetailRow,
  EmptyState,
  Input,
  PageHeader,
  SectionCard,
  Select,
  SkeletonBlock,
  Spinner,
  StatusBadge,
  Textarea,
  ZaReadOnly,
} from '../components/ui.jsx'
import { ConfirmDialog, Modal } from '../components/Modal.jsx'
import QrPanel from '../components/QrPanel.jsx'
import CertificatePrintDialog from '../components/CertificatePrintDialog.jsx'
import ConsistencyPanel from '../components/ConsistencyPanel.jsx'
import { ServiceClockBadge } from '../components/ServiceClockSection.jsx'
import { SERVICE_TYPE_LABELS } from '../../../shared/serviceClock.js'
import LCForm from './LCForm.jsx'
import OPForm from './OPForm.jsx'
import ZCForm from './ZCForm.jsx'
import MonitoringForm from './MonitoringForm.jsx'

const FIELD_LABELS = {
  doc_date: 'Date',
  doc_no: 'Document number',
  owner_name: 'Name of owner',
  applicant_address: 'Applicant address / telephone',
  corporation_name: 'Name of corporation',
  corporation_address: 'Corporation address / telephone',
  right_over_land: 'Right over land',
  barangay_id: 'Barangay',
  classification_id: 'Zoning classification',
  land_area: 'Total land area',
  lot_no: 'Lot number',
  oct_tct_td_no: 'OCT / TCT / TD number',
  building_coverage: 'Building coverage',
  total_building_area: 'Total building area',
  gross_area: 'Gross Floor Area (GFA)',
  project_type: 'Type of project',
  decision: 'Decision',
  special_conditions: 'Special conditions',
  or_no: 'OR number',
  or_date: 'OR date',
  amount_paid: 'Amount paid',
  remarks: 'ZA remarks',
  inspection_remarks: 'Inspection remarks',
  date_issued: 'Date issued',
  registered_owner: 'Registered owner',
  total_area: 'Total area',
  area_to_classify: 'Area to be classified',
  existing_classification_id: 'Existing classification',
  tax_declaration_classification: 'Tax declaration classification',
  tax_declaration_classifications: 'Tax declaration classifications',
  tax_declarations: 'Tax declarations',
  lc_id: 'Linked Locational Clearance',
  lc_no: 'Locational Clearance number',
  lc_approval_date: 'LC approval date',
  lc_project_type: 'LC project type',
  lc_special_conditions: 'LC special conditions',
  za_comment: 'ZA comment',
  business_name: 'Business name',
  business_owner: 'Business owner',
  inspection_date: 'Inspection date',
  follow_up_status: 'Follow-up status',
  follow_up_date: 'Follow-up date',
  source_module: 'Linked record type',
  source_record_id: 'Linked record',
  source_doc_no: 'Linked record number',
  payments: 'Payment receipts',
  areas: 'Area breakdown',
  building_floors: 'Building area per floor',
  conditions_json: 'Conditions checklist',
  approval: 'Approval',
  status: 'Status',
}

function humanField(field) {
  if (!field) return 'record'
  return FIELD_LABELS[field] || humanFieldLabel(field).toLowerCase()
}

// Activity rows keep whatever the database held, which for repeatable rows is
// JSON and for links is a numeric id. The panel shows plain sentences instead.
const isIdField = (field) => /(^|_)id$/.test(String(field || ''))

function parsedValue(raw) {
  const text = String(raw ?? '').trim()
  if (!text.startsWith('[') && !text.startsWith('{')) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function floorsPhrase(rows) {
  return rows
    .filter((row) => row && String(row.floor_level || '').trim())
    .map((row) => {
      const area = Number(row.area)
      const level = String(row.floor_level).trim()
      return Number.isFinite(area) ? `${level} ${formatNumber(area)} sq. m.` : level
    })
    .join(', ')
}

function paymentsPhrase(rows) {
  return rows
    .map((row) => {
      const parts = []
      if (row?.or_no) parts.push(`OR ${String(row.or_no).trim()}`)
      if (row?.or_date) parts.push(formatDate(row.or_date))
      if (row?.amount !== '' && row?.amount !== null && row?.amount !== undefined) {
        parts.push(formatMoney(row.amount))
      }
      return parts.join(' · ')
    })
    .filter(Boolean)
    .join(', ')
}

function conditionsPhrase(value) {
  const lists = ['standard', 'additional'].map((key) => (Array.isArray(value?.[key]) ? value[key] : []))
  const custom = Array.isArray(value?.custom) ? value.custom.length : 0
  const total = lists.reduce((sum, list) => sum + list.length, 0) + custom
  if (!total) return ''
  const ticked = lists.reduce((sum, list) => sum + list.filter(Boolean).length, 0) + custom
  return `${ticked} of ${total} conditions ticked`
}

function plainActivityValue(field, raw) {
  const text = raw === null || raw === undefined ? '' : String(raw).trim()
  if (!text) return ''
  if (isIdField(field)) return ''
  if (field === 'follow_up_status') return FOLLOW_UP_STATUS_LABELS[text] || text
  if (field === 'areas') return text.replace(/(^|;\s*)\d+:\s*/g, '$1').trim()
  const parsed = parsedValue(text)
  if (Array.isArray(parsed)) {
    if (field === 'building_floors') return floorsPhrase(parsed)
    if (field === 'payments') return paymentsPhrase(parsed)
    if (field === 'conditions_json') {
      const summary = summarizeMonitoringConditions(parsed)
      if (!summary.total) return 'No conditions'
      return `${summary.met} met, ${summary.not_met} not met, ${summary.na} N/A`
    }
    return ''
  }
  if (parsed && typeof parsed === 'object') {
    if (field === 'conditions_json') return conditionsPhrase(parsed)
    return ''
  }
  return text
}

function formatActivityDetail(entry) {
  // Receipt rows are audited as their count, not as a value the user typed.
  if (entry.field === 'payments' && /^\d+$/.test(String(entry.new_value ?? '').trim())) {
    const count = Number(entry.new_value)
    return count === 1 ? 'Saved 1 receipt row.' : `Saved ${count} receipt rows.`
  }
  const oldVal = plainActivityValue(entry.field, entry.old_value)
  const newVal = plainActivityValue(entry.field, entry.new_value)
  if (!oldVal && !newVal) return ''
  if (oldVal && newVal) return `Changed from “${oldVal}” to “${newVal}”.`
  if (newVal) return `Set to “${newVal}”.`
  return `Cleared the previous value (“${oldVal}”).`
}

function RecordActionsMenu({
  moduleKey,
  record,
  canExport,
  canMonitor,
  canDelete,
  showHistory,
  onDelete,
}) {
  const [open, setOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const wrapper = useRef(null)
  const toast = useToast()

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => {
      if (!wrapper.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const hasAny = canExport || canMonitor || showHistory || canDelete
  if (!hasAny) return null

  const handleExport = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const { blob, filename } = await downloadFile(`/${moduleKey}/${record.id}/export?format=xlsx`)
      saveBlob(blob, filename)
      toast(`Exported ${filename}.`)
      setOpen(false)
    } catch (error) {
      toast(error.message || 'The export failed.', 'error')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="relative" ref={wrapper}>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {exporting ? <Spinner /> : <MoreHorizontal size={15} />}
        Actions
        <ChevronDown size={13} className="text-[var(--ink-3)]" />
      </button>
      {open ? (
        <div
          className="absolute right-0 z-30 mt-1 w-56 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 shadow-[var(--shadow-md)]"
          role="menu"
        >
          {canExport ? (
            <button
              type="button"
              className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[13.5px] hover:bg-[var(--surface-2)]"
              onClick={handleExport}
              disabled={exporting}
              role="menuitem"
            >
              <span className="flex items-center gap-2">
                <FileSpreadsheet size={14} className="text-[var(--ink-2)]" />
                Export to Excel
              </span>
              <span className="text-[11.5px] text-[var(--ink-3)]">.xlsx</span>
            </button>
          ) : null}
          {canMonitor ? (
            <Link
              to={`/monitoring/new?source=${moduleKey}&id=${record.id}`}
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13.5px] hover:bg-[var(--surface-2)]"
              role="menuitem"
            >
              <ClipboardCheck size={14} className="text-[var(--ink-2)]" />
              Monitor this record
            </Link>
          ) : null}
          {showHistory ? (
            <Link
              to={`/timeline?barangay_id=${encodeURIComponent(record.barangay_id || '')}&lot_no=${encodeURIComponent(record.lot_no || '')}`}
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13.5px] hover:bg-[var(--surface-2)]"
              role="menuitem"
            >
              <History size={14} className="text-[var(--ink-2)]" />
              Property history
            </Link>
          ) : null}
          {canDelete ? (
            <>
              {canExport || canMonitor || showHistory ? <div className="my-1 border-t border-[var(--border)]" /> : null}
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13.5px] text-[var(--danger)] hover:bg-[var(--surface-2)]"
                onClick={() => {
                  setOpen(false)
                  onDelete()
                }}
                role="menuitem"
              >
                <Trash2 size={14} />
                Delete record
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function FollowUpBlock({ record, canEdit, onSave, saving }) {
  const [status, setStatus] = useState(record.follow_up_status || '')
  const [date, setDate] = useState(record.follow_up_date || '')

  useEffect(() => {
    setStatus(record.follow_up_status || '')
    setDate(record.follow_up_date || '')
  }, [record.follow_up_status, record.follow_up_date])

  const isOverdue =
    record.follow_up_status === 'for_follow_up' && record.follow_up_date && record.follow_up_date < todayISO()
  const changed = status !== (record.follow_up_status || '') || date !== (record.follow_up_date || '')
  const statusTone = isOverdue
    ? 'denied'
    : record.follow_up_status === 'for_follow_up'
      ? 'warn'
      : record.follow_up_status === 'resolved'
        ? 'granted'
        : 'neutral'

  return (
    <div className="space-y-3">
      <DetailRow label="Follow-up Status">
        {record.follow_up_status ? (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Badge tone={statusTone}>
              {FOLLOW_UP_STATUS_LABELS[record.follow_up_status] || record.follow_up_status}
            </Badge>
            {isOverdue ? <Badge tone="denied">Overdue</Badge> : null}
          </span>
        ) : (
          '—'
        )}
      </DetailRow>
      <DetailRow label={record.follow_up_status === 'resolved' ? 'Date Resolved' : 'Follow-up Date'}>
        {record.follow_up_date ? (
          <span className={isOverdue ? 'font-medium text-[var(--danger)]' : undefined}>
            {formatDate(record.follow_up_date)}
          </span>
        ) : (
          '—'
        )}
      </DetailRow>
      {canEdit ? (
        <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)]" htmlFor="detail_follow_up_status">
                Update status
              </label>
              <Select
                id="detail_follow_up_status"
                value={status}
                onChange={(event) => {
                  const next = event.target.value
                  setStatus(next)
                  if (next === 'resolved' && !date) setDate(todayISO())
                }}
              >
                <option value="">Not set</option>
                {FOLLOW_UP_STATUSES.map((key) => (
                  <option key={key} value={key}>
                    {FOLLOW_UP_STATUS_LABELS[key]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)]" htmlFor="detail_follow_up_date">
                {status === 'resolved' ? 'Date resolved' : 'Follow-up date'}
              </label>
              <Input
                id="detail_follow_up_date"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
          </div>
          <div className="mt-2.5 flex justify-end">
            <Button
              size="sm"
              variant="primary"
              loading={saving}
              disabled={!changed}
              onClick={() => onSave(status || null, date || null)}
            >
              Save follow-up
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function ZaBlock({ value, canEdit, label, onSave, saving }) {
  const [draft, setDraft] = useState(value || '')

  useEffect(() => {
    setDraft(value || '')
  }, [value])

  if (!canEdit) return <ZaReadOnly value={value} label="Zoning Administrator only" />
  return (
    <div className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-soft)] p-3.5">
      <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ok)]">
        <ShieldCheck size={12} strokeWidth={2.2} /> {label}
      </div>
      <Textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        maxLength={4000}
        rows={3}
        aria-label={`${label} remarks`}
        placeholder="Add remarks..."
      />
      <div className="mt-2 flex justify-end">
        <Button
          size="sm"
          variant="primary"
          loading={saving}
          disabled={draft === (value || '')}
          onClick={() => onSave(draft)}
        >
          Save remarks
        </Button>
      </div>
    </div>
  )
}

function TextValue({ children }) {
  if (!children) return '—'
  return <span className="whitespace-pre-wrap">{children}</span>
}

/** Receipt rows when the record has them, otherwise the legacy single OR fields. */
function PaymentSummary({ record, legacyDate = true }) {
  const payments = Array.isArray(record.payments)
    ? record.payments.filter((row) => row.or_no || row.or_date || row.amount)
    : []
  if (!payments.length) {
    return (
      <>
        <DetailRow label="OR No.">{record.or_no || '—'}</DetailRow>
        {legacyDate ? <DetailRow label="OR Date">{formatDate(record.or_date)}</DetailRow> : null}
        <DetailRow label="Amount Paid">
          <span className="tabular-nums font-medium">{formatMoney(record.amount_paid)}</span>
        </DetailRow>
      </>
    )
  }
  const total = payments.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  return (
    <>
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>OR No.</th>
              <th>OR Date</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((row, index) => (
              <tr key={`${row.or_no || 'or'}-${index}`}>
                <td>{row.or_no || '—'}</td>
                <td>{row.or_date ? formatDate(row.or_date) : '—'}</td>
                <td className="text-right tabular-nums">{formatMoney(row.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DetailRow label="Amount Paid">
        <span className="tabular-nums font-medium">{formatMoney(record.amount_paid ?? total)}</span>
      </DetailRow>
    </>
  )
}

function ImportSourceSection({ importSource }) {
  const [open, setOpen] = useState(false)
  const [rawOpen, setRawOpen] = useState(false)
  if (!importSource) return null

  const cleaned = importSource.issues?.cleaned || []
  const mapped = importSource.issues?.mapped || []
  const unreadable = importSource.issues?.unreadable || []
  const allModified = [...cleaned, ...mapped]
  const original = importSource.original || {}
  const rawKeys = Object.keys(original)

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[13px] shadow-sm overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between p-3.5 text-left bg-[var(--surface-2)] hover:bg-[var(--surface-3)] transition-colors cursor-pointer"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2">
          <FileSpreadsheet size={16} className="text-[var(--accent)] shrink-0" />
          <span className="font-semibold text-[13.5px] text-[var(--ink)]">
            Imported from Excel
          </span>
          <span className="text-[12px] text-[var(--ink-3)]">
            Sheet “{importSource.sheet_name}”, row {importSource.sheet_row}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {unreadable.length > 0 ? (
            <span className="rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-300/40 px-1.5 py-0.5 text-[11px] font-medium">
              ⚠️ {unreadable.length} unreadable
            </span>
          ) : null}
          {allModified.length > 0 ? (
            <span className="rounded bg-[var(--surface-3)] px-1.5 py-0.5 text-[11px] text-[var(--ink-2)]">
              {allModified.length} cleaned / mapped
            </span>
          ) : null}
          {open ? <ChevronDown size={15} className="text-[var(--ink-3)]" /> : <ChevronRight size={15} className="text-[var(--ink-3)]" />}
        </div>
      </button>

      {open ? (
        <div className="p-3.5 space-y-3.5 border-t border-[var(--border)]">
          <p className="text-[12px] text-[var(--ink-3)]">
            Imported in batch #{importSource.batch_id} from spreadsheet row {importSource.sheet_row}.
          </p>

          {unreadable.length > 0 ? (
            <div className="rounded-md border border-amber-300/60 bg-amber-500/10 p-3 space-y-1.5 text-[12.5px] text-amber-900 dark:text-amber-200">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle size={14} className="shrink-0" /> Could not read safely from Excel (left blank):
              </p>
              <ul className="list-disc pl-5 space-y-1 text-[12px]">
                {unreadable.map((u, i) => (
                  <li key={i}>
                    <strong>{u.label || humanFieldLabel(u.field)}</strong>: was{' '}
                    <code className="font-mono bg-black/10 dark:bg-white/10 px-1 rounded">"{u.original}"</code>
                    {u.reason ? ` — ${u.reason}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {allModified.length > 0 ? (
            <div className="space-y-1.5">
              <p className="font-medium text-[12.5px] text-[var(--ink)]">
                Values normalized or mapped from spreadsheet:
              </p>
              <div className="overflow-x-auto rounded border border-[var(--border)]">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[var(--surface-2)]">
                    <tr>
                      <th className="p-2">Field</th>
                      <th className="p-2">Original in Excel</th>
                      <th className="p-2">Stored Value</th>
                      <th className="p-2">Rule / Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allModified.map((m, i) => (
                      <tr key={i} className="border-t border-[var(--border)]">
                        <td className="p-2 font-medium">{m.label || humanFieldLabel(m.field)}</td>
                        <td className="p-2 font-mono text-[11.5px] text-[var(--ink-2)]">{m.original}</td>
                        <td className="p-2 font-medium text-[var(--ink)]">{String(m.stored ?? '—')}</td>
                        <td className="p-2 text-[11.5px] text-[var(--ink-3)]">{m.rule || 'Cleaned format'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {rawKeys.length > 0 ? (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setRawOpen((prev) => !prev)}
                className="text-[12px] text-[var(--accent)] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                {rawOpen ? 'Hide full original Excel row' : 'View full original Excel row'}
              </button>
              {rawOpen ? (
                <div className="mt-2 rounded bg-[var(--surface-2)] p-2.5 border border-[var(--border)] max-h-[220px] overflow-auto text-[11.5px] space-y-1">
                  {rawKeys.map((k) => (
                    <div key={k} className="flex gap-2">
                      <span className="font-medium text-[var(--ink)] min-w-[140px] shrink-0">{k}:</span>
                      <span className="font-mono text-[var(--ink-2)] break-all">{String(original[k] ?? '—')}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export default function RecordDetail({ moduleKey }) {
  const { id } = useParams()
  const config = MODULES[moduleKey]
  const navigate = useNavigate()
  const toast = useToast()
  const { permissions, user } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [history, setHistory] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  useLiveRefresh(['records'], () => setRefreshKey((key) => key + 1), { module: moduleKey, recordId: id })
  const [zaSavingField, setZaSavingField] = useState('')
  const [releaseBusy, setReleaseBusy] = useState('')
  const [undoOpen, setUndoOpen] = useState(false)
  const [undoReason, setUndoReason] = useState('')
  const canEditZa = Boolean(permissions?.canEditZaFields)
  const canViewZa = Boolean(permissions?.canViewZaFields)
  // Inspections are entered by the Encoder and the ZA; Monitoring reads them.
  const canEditRecord =
    moduleKey === 'monitoring'
      ? Boolean(permissions?.canWriteMonitoring)
      : Boolean(permissions?.canEditRecords)

  useEffect(() => {
    let alive = true
    if (!data) setLoading(true)
    setError('')
    api
      .get(`/${moduleKey}/${id}`)
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
    // `data` is intentionally read only to avoid a skeleton on polling refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleKey, id, refreshKey])

  useEffect(() => {
    if (data?.record?.status !== 'draft') return undefined
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setRefreshKey((key) => key + 1)
    }, 15000)
    return () => clearInterval(timer)
  }, [data?.record?.status])

  useEffect(() => {
    if (!data || !canEditZa) return undefined
    let alive = true
    api
      .get(`/${moduleKey}/${id}/za-history`)
      .then((result) => {
        if (alive) setHistory(result.history)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [data, canEditZa, moduleKey, id])

  const remove = async () => {
    setDeleting(true)
    try {
      await api.del(`/${moduleKey}/${id}`)
      toast(`${config.label} deleted.`)
      navigate(config.path, { replace: true })
    } catch (requestError) {
      toast(requestError.message, 'error')
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-4 w-24" />
        <SkeletonBlock className="h-8 w-72" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <SkeletonBlock className="h-64 w-full" />
            <SkeletonBlock className="h-52 w-full" />
          </div>
          <SkeletonBlock className="h-80 w-full" />
        </div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <>
        <PageHeader title={config.label} description="Record view" />
        <div className="card">
          <EmptyState
            title="This record could not be opened"
            description={error || 'The record may have been deleted.'}
            action={
              <Link to={config.path} className="btn btn-secondary btn-sm">
                Back to {config.plural.toLowerCase()}
              </Link>
            }
          />
        </div>
      </>
    )
  }

  const record = data.record
  const isLc = moduleKey === 'lc'
  const isOp = moduleKey === 'op'
  const isZc = moduleKey === 'zc'
  const isMonitoring = moduleKey === 'monitoring'
  const isDraft = record.status === 'draft'
  const status = isLc || isMonitoring ? record.decision : 'Issued'
  const approvalLabel = isLc ? 'Clearance' : isOp ? 'Permit' : isZc ? 'Certificate' : 'Inspection'
  const approvalNoun = approvalLabel.toLowerCase()
  const owner = isZc ? record.registered_owner : isMonitoring ? record.business_owner : record.owner_name
  const date = isLc ? record.doc_date : isMonitoring ? record.inspection_date : record.date_issued
  const displayName = isMonitoring ? record.business_name : record.doc_no
  const missing = (record.missing_fields || []).map((field) => config.missingFieldLabels?.[field] || field)
  const canDelete = canEditZa || (canEditRecord && isDraft && Number(record.created_by) === Number(user?.id))
  const activity = data.activity || []
  const saveZaField = async (field, value, savingKey = field) => {
    setZaSavingField(savingKey)
    try {
      const result = await api.patch(`/${moduleKey}/${record.id}/merge`, {
        version: record.version,
        changes: { [field]: { from: record[field] ?? null, to: value } },
      })
      setData((current) => ({ ...current, record: result.record }))
      setRefreshKey((current) => current + 1)
      toast(field === 'decision' ? 'Decision saved.' : 'Remarks saved.')
      return true
    } catch (requestError) {
      toast(requestError.message, 'error')
      return false
    } finally {
      setZaSavingField('')
    }
  }
  const saveFollowUp = async (nextStatus, nextDate) => {
    setZaSavingField('follow-up')
    try {
      const result = await api.patch(`/monitoring/${record.id}/merge`, {
        version: record.version,
        changes: {
          follow_up_status: { from: record.follow_up_status ?? null, to: nextStatus },
          follow_up_date: { from: record.follow_up_date ?? null, to: nextDate },
        },
      })
      setData((current) => ({ ...current, record: result.record }))
      setRefreshKey((current) => current + 1)
      toast('Follow-up updated.')
      return true
    } catch (requestError) {
      toast(requestError.message, 'error')
      return false
    } finally {
      setZaSavingField('')
    }
  }
  const monitoringConditions = isMonitoring ? normalizeMonitoringConditions(record.conditions_json) : []
  const monitoringConditionsSummary = isMonitoring ? summarizeMonitoringConditions(monitoringConditions) : null

  const releaseCurrent = async () => {
    setReleaseBusy('release')
    try {
      const result = await api.post(`/${moduleKey}/${record.id}/release`, { version: record.version })
      setData((current) => ({ ...current, record: result.record }))
      setRefreshKey((current) => current + 1)
      toast('Release recorded. The ARTA clock is closed for this record.')
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setReleaseBusy('')
    }
  }

  const undoRelease = async () => {
    if (!undoReason.trim()) {
      toast('Enter the reason for undoing the release.', 'error')
      return
    }
    setReleaseBusy('undo')
    try {
      const result = await api.del(`/${moduleKey}/${record.id}/release`, { body: { reason: undoReason } })
      setData((current) => ({ ...current, record: result.record }))
      setRefreshKey((current) => current + 1)
      setUndoOpen(false)
      setUndoReason('')
      toast('Release undone. The reason was recorded.')
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setReleaseBusy('')
    }
  }

  const approveCurrentRecord = async () => {
    setZaSavingField('record-approval')
    try {
      const result = await api.post(`/${moduleKey}/${record.id}/approval`, {
        version: record.version,
      })
      setData((current) => ({ ...current, record: result.record }))
      setRefreshKey((current) => current + 1)
      toast(`${approvalLabel} approved. Record staff can no longer edit it.`)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setZaSavingField('')
    }
  }

  return (
    <>
      <div className="page-in mb-5">
        <Link
          to={config.path}
          className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-3)] hover:text-[var(--ink)]"
        >
          <ArrowLeft size={13} /> {config.plural}
        </Link>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-3)]">{config.label}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1
                className={`break-words text-[24px] font-semibold leading-tight tracking-[-0.02em] md:text-[27px] ${
                  isLc && record.op_count > 0 ? 'text-[var(--danger)]' : 'text-[var(--ink)]'
                }`}
              >
                {displayName || 'Untitled draft'}
              </h1>
              <StatusBadge
                status={record.status}
                label={isDraft ? 'Not finished yet' : canViewZa || isMonitoring ? 'Complete' : 'Sent to ZA'}
              />
              {!isDraft && (isLc ? canViewZa : isMonitoring) ? <StatusBadge status={status} /> : null}
              {!isDraft && !isMonitoring && record.approved_at ? <Badge tone="granted">{approvalLabel} approved</Badge> : null}
              {!isDraft && !isLc && !isMonitoring ? <Badge tone="granted">Issued</Badge> : null}
              {isOp && record.manual_override ? <Badge tone="warn">Manual LC</Badge> : null}
              {isLc && record.op_count > 0 ? (
                <Badge tone="denied">
                  Occupancy permit issued{record.op_count > 1 ? ` (${record.op_count})` : ''}
                </Badge>
              ) : null}
            </div>
            <p className="mt-1.5 text-[14px] text-[var(--ink-2)]">
              {owner || '—'} · {formatDate(date)}
            </p>
            {isDraft ? (
              <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                {record.created_by_name ? `Encoded by ${record.created_by_name}` : 'Shared draft'}
                {record.updated_by_name && record.updated_by_name !== record.created_by_name
                  ? ` · last edited by ${record.updated_by_name}`
                  : ''}
                {missing.length
                  ? ` · ${missing.length} ${missing.length === 1 ? 'thing' : 'things'} still to fill in: ${missing.join(', ')}`
                  : ''}
              </p>
            ) : record.completed_by_name ? (
              <p className="mt-1 text-[12.5px] text-[var(--ink-3)]">
                Completed by {record.completed_by_name}
                {record.completed_at ? ` on ${formatDateTime(record.completed_at)}` : ''}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!isMonitoring && permissions?.canPrintCertificate ? (
              <button type="button" className="btn btn-secondary" onClick={() => setPrintOpen(true)}>
                <Printer size={14} /> Certificate
              </button>
            ) : null}
            <RecordActionsMenu
              moduleKey={moduleKey}
              record={record}
              canExport={Boolean(permissions?.canViewRegistries)}
              canMonitor={!isMonitoring && !isDraft && Boolean(permissions?.canWriteMonitoring)}
              canDelete={canDelete}
              showHistory={!isMonitoring && Boolean(record.barangay_id || record.lot_no)}
              onDelete={() => setConfirmOpen(true)}
            />
            {canEditRecord && (isMonitoring || !(record.approved_at && !canEditZa)) ? (
              <button type="button" className="btn btn-primary" onClick={() => setEditOpen(true)}>
                <Pencil size={14} /> {isDraft ? (canViewZa || isMonitoring ? 'Continue draft' : 'Edit submission') : 'Edit'}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {data.warnings?.length ? (
        <Alert tone="warn" className="mb-4" title="Please check these numbers">
          <ul className="list-disc space-y-1 pl-4">
            {data.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <p className="mt-1.5 text-[12.5px]">You can still save. These are reminders, not blocks.</p>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          {!isMonitoring ? (
            <SectionCard
              title={`${approvalLabel} approval`}
              description={
                isLc
                  ? 'Separate from the Granted/Denied decision. Approval prevents Encoder and Monitoring edits; the ZA can still make audited corrections.'
                  : `Approval prevents Encoder and Monitoring edits; the ZA can still make audited corrections.`
              }
            >
              <DetailRow label="Approval status">
                {record.approved_at ? <Badge tone="granted">Approved</Badge> : <Badge tone="warn">Not approved</Badge>}
              </DetailRow>
              {record.approved_at ? (
                <>
                  <DetailRow label="Approved on">{formatDate(record.approved_at)}</DetailRow>
                  <DetailRow label="Approved by">{record.approved_by_name || '—'}</DetailRow>
                </>
              ) : canEditZa && !isDraft ? (
                <div className="pt-2">
                  <Button
                    variant="primary"
                    loading={zaSavingField === 'record-approval'}
                    disabled={Boolean(zaSavingField)}
                    onClick={approveCurrentRecord}
                  >
                    Approve {approvalNoun}
                  </Button>
                </div>
              ) : (
                <p className="text-[13px] text-[var(--ink-3)]">
                  {isDraft ? `Complete this ${approvalNoun} before it can be approved.` : 'Waiting for the Zoning Administrator to approve this record.'}
                </p>
              )}
            </SectionCard>
          ) : null}
          {!isMonitoring ? (
            <SectionCard
              title="Service clock (ARTA)"
              description="Working days from the date of receipt, under R.A. 11032. These dates are not printed on the certificate."
            >
              <DetailRow label="Type of transaction">
                {record.service_type ? SERVICE_TYPE_LABELS[record.service_type] || record.service_type : 'Not tracked'}
              </DetailRow>
              <DetailRow label="Date of receipt">{formatDate(record.date_received)}</DetailRow>
              <DetailRow label="Due date">{formatDate(record.due_date)}</DetailRow>
              <DetailRow label="Clock">
                {record.service ? <ServiceClockBadge clock={record.service} /> : '—'}
              </DetailRow>
              {record.released_date ? (
                <>
                  <DetailRow label="Released on">{formatDate(record.released_date)}</DetailRow>
                  <DetailRow label="Released by">{record.released_by_name || '—'}</DetailRow>
                </>
              ) : null}
              <div className="pt-2">
                {record.released_date ? (
                  canEditZa ? (
                    undoOpen ? (
                      <div className="space-y-2">
                        <Input
                          aria-label="Reason for undoing the release"
                          value={undoReason}
                          placeholder="Why is the release being undone?"
                          onChange={(event) => setUndoReason(event.target.value)}
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="danger" loading={releaseBusy === 'undo'} onClick={undoRelease}>
                            Confirm undo
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setUndoOpen(false)
                              setUndoReason('')
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => setUndoOpen(true)}>
                        Undo release
                      </Button>
                    )
                  ) : (
                    <p className="text-[13px] text-[var(--ink-3)]">
                      Only the Zoning Administrator can undo a release.
                    </p>
                  )
                ) : record.status === 'complete' ? (
                  <Button size="sm" variant="secondary" loading={releaseBusy === 'release'} onClick={releaseCurrent}>
                    Record release
                  </Button>
                ) : (
                  <p className="text-[13px] text-[var(--ink-3)]">
                    Finish the record before it can be released to the applicant.
                  </p>
                )}
              </div>
            </SectionCard>
          ) : null}
          {isLc ? (
            <>
              <SectionCard title="Applicant">
                <DetailRow label="Name of Owner">{record.owner_name}</DetailRow>
                {record.applicant_address ? (
                  <DetailRow label="Address / Telephone">{record.applicant_address}</DetailRow>
                ) : null}
                {record.corporation_name ? (
                  <DetailRow label="Name of Corporation">{record.corporation_name}</DetailRow>
                ) : null}
                {record.corporation_address ? (
                  <DetailRow label="Corporation Address / Tel.">{record.corporation_address}</DetailRow>
                ) : null}
                <DetailRow label="Date">{formatDate(record.doc_date)}</DetailRow>
              </SectionCard>
              <SectionCard title="Property">
                <DetailRow label="Location of Property">{record.location || '—'}</DetailRow>
                <DetailRow label="Right Over Land">{record.right_over_land || 'OWNED'}</DetailRow>
                <DetailRow label="Zoning Classification">{record.classification_name || '—'}</DetailRow>
                <DetailRow label="Total Land Area">{formatNumber(record.land_area)} sq. m.</DetailRow>
                <DetailRow label="Lot No.">{record.lot_no || '—'}</DetailRow>
                <DetailRow label="OCT / TCT / TD No.">{record.oct_tct_td_no || '—'}</DetailRow>
                <DetailRow label="Bldg. Coverage">
                  {record.building_coverage === null ? '—' : `${formatNumber(record.building_coverage)} sq. m.`}
                </DetailRow>
                <DetailRow label="Total Building Area">
                  {record.total_building_area === null || record.total_building_area === undefined
                    ? '—'
                    : `${formatNumber(record.total_building_area)} sq. m.`}
                </DetailRow>
                <DetailRow label="Gross Floor Area (GFA)">
                  {record.gross_area === null || record.gross_area === undefined
                    ? '—'
                    : `${formatNumber(record.gross_area)} sq. m.`}
                </DetailRow>
                <DetailRow label="Type of Project">{record.project_type || '—'}</DetailRow>
              </SectionCard>
              {record.building_floors?.length ? (
                <SectionCard title="Building Area per Floor">
                  <div className="overflow-hidden rounded-lg border border-[var(--border)]">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Floor Level</th>
                          <th className="text-right">Floor Area (sq. m.)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {record.building_floors.map((floor, index) => (
                          <tr key={floor.id || index}>
                            <td className="font-medium">{floor.floor_level || '—'}</td>
                            <td className="text-right tabular-nums">{formatNumber(floor.area)}</td>
                          </tr>
                        ))}
                        <tr>
                          <td className="font-semibold">Total Building Area</td>
                          <td className="text-right font-semibold tabular-nums">
                            {formatNumber(record.total_building_area)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </SectionCard>
              ) : null}
              {record.linked_permits?.length ? (
                <SectionCard
                  title="Occupancy Permit"
                  description="Issued against this Locational Clearance"
                >
                  {record.linked_permits.map((permit) => (
                    <DetailRow key={permit.id} label="Occupancy Permit No.">
                      <Link to={`/op/${permit.id}`} className="font-medium text-[var(--accent)] hover:underline">
                        {permit.doc_no || 'Untitled draft'}
                      </Link>
                      {permit.date_issued ? (
                        <span className="text-[var(--ink-3)]"> · issued {formatDate(permit.date_issued)}</span>
                      ) : null}
                    </DetailRow>
                  ))}
                </SectionCard>
              ) : null}
              <SectionCard title={canViewZa ? 'Decision' : 'Special conditions'}>
                {canViewZa ? (
                  <>
                    <DetailRow label="Decision">
                      <StatusBadge status={record.decision} />
                    </DetailRow>
                    {record.decision ? (
                      <DetailRow label={record.decision === 'Granted' ? 'Decision recorded on' : 'Decision date'}>
                        {record.decision_at ? formatDate(record.decision_at) : 'Not recorded'}
                      </DetailRow>
                    ) : null}
                    {canEditZa && !isDraft && !record.decision ? (
                      <div className="flex flex-wrap gap-2 pt-2">
                        <Button
                          variant="primary"
                          loading={zaSavingField === 'decision'}
                          disabled={Boolean(zaSavingField)}
                          onClick={() => saveZaField('decision', 'Granted')}
                        >
                          Set decision: Granted
                        </Button>
                        <Button
                          variant="secondary"
                          className="border-[var(--danger)] text-[var(--danger)]"
                          loading={zaSavingField === 'decision-denied'}
                          disabled={Boolean(zaSavingField)}
                          onClick={() => saveZaField('decision', 'Denied', 'decision-denied')}
                        >
                          Set decision: Denied
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : null}
                <DetailRow label="Special Condition/s">
                  <TextValue>{record.special_conditions}</TextValue>
                </DetailRow>
              </SectionCard>
              <SectionCard title="Payment">
                <PaymentSummary record={record} />
              </SectionCard>
              <SectionCard title="Remarks">
                <div className="space-y-4">
                  {canViewZa ? (
                    <div>
                      <p className="label">{config.zaFieldLabel}</p>
                      <ZaBlock
                        value={record.remarks}
                        canEdit={canEditZa}
                        label="Zoning Administrator"
                        onSave={(value) => saveZaField('remarks', value)}
                        saving={zaSavingField === 'remarks'}
                      />
                    </div>
                  ) : null}
                  <div>
                    <p className="label">Inspection Remarks</p>
                    <p className="whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-3 text-[14px]">
                      {record.inspection_remarks || <span className="text-[var(--ink-3)]">—</span>}
                    </p>
                  </div>
                </div>
              </SectionCard>
            </>
          ) : null}

          {isOp ? (
            <>
              <SectionCard title="Permit">
                <DetailRow label="Occupancy Permit Cert No.">{record.doc_no}</DetailRow>
                <DetailRow label="Date Issued">{formatDate(record.date_issued)}</DetailRow>
                <DetailRow label="Name of Owner">{record.owner_name}</DetailRow>
              </SectionCard>
              <SectionCard
                title="Locational Clearance"
                description={record.manual_override ? 'Legacy LC entered manually' : 'Linked to an approved LC'}
              >
                <DetailRow label="Locational Clearance No.">
                  {record.lc_id ? (
                    <Link to={`/lc/${record.lc_id}`} className="font-medium text-[var(--accent)] hover:underline">
                      {record.lc_no}
                    </Link>
                  ) : (
                    record.lc_no || '—'
                  )}
                </DetailRow>
                <DetailRow label="Date of Approval">{formatDate(record.lc_approval_date)}</DetailRow>
                <DetailRow label="Type of Project">
                  <TextValue>{record.lc_project_type}</TextValue>
                </DetailRow>
                <DetailRow label="Special Condition">
                  <TextValue>{record.lc_special_conditions}</TextValue>
                </DetailRow>
              </SectionCard>
              <SectionCard title="Payment">
                <PaymentSummary record={record} />
              </SectionCard>
              {canViewZa ? (
                <SectionCard title="ZA Comment">
                  <ZaBlock
                    value={record.za_comment}
                    canEdit={canEditZa}
                    label="Zoning Administrator"
                    onSave={(value) => saveZaField('za_comment', value)}
                    saving={zaSavingField === 'za_comment'}
                  />
                </SectionCard>
              ) : null}
            </>
          ) : null}

          {isZc ? (
            <>
              <SectionCard title="Certificate">
                <DetailRow label="Zoning Certificate No.">{record.doc_no}</DetailRow>
                <DetailRow label="Registered Owner">{record.registered_owner}</DetailRow>
                <DetailRow label="Date Issued">{formatDate(record.date_issued)}</DetailRow>
                <DetailRow label="Project Description">{record.project_type || '—'}</DetailRow>
                <DetailRow label="Locational Clearance No.">{record.lc_no || '—'}</DetailRow>
                <DetailRow label="LC Date of Issue">
                  {record.lc_approval_date ? formatDate(record.lc_approval_date) : '—'}
                </DetailRow>
              </SectionCard>
              <SectionCard title="Property">
                <DetailRow label="Lot No.">{record.lot_no || '—'}</DetailRow>
                <DetailRow label="OCT / TCT / TD No.">{record.oct_tct_td_no || '—'}</DetailRow>
                <DetailRow label="Total Area">{formatNumber(record.total_area)} sq. m.</DetailRow>
                <DetailRow label="Area to be Classified">
                  {formatNumber(record.area_to_classify ?? record.total_area)} sq. m.
                  {record.area_to_classify === null || record.area_to_classify === undefined ? (
                    <span className="ml-1.5 text-[12px] text-[var(--ink-3)]">(same as Total Area)</span>
                  ) : null}
                </DetailRow>
                <DetailRow label="Property Location">{record.location || '—'}</DetailRow>
                <DetailRow label="Classification in Tax Declaration">
                  {record.tax_declaration_classifications?.length ? (
                    <ul className="space-y-0.5">
                      {record.tax_declaration_classifications.map((name, index) => (
                        <li key={`${name}-${index}`}>{name}</li>
                      ))}
                    </ul>
                  ) : (
                    record.tax_declaration_classification || '—'
                  )}
                </DetailRow>
                <DetailRow label="Existing Classification">{record.classification_name || '—'}</DetailRow>
              </SectionCard>
              {record.tax_declarations?.length ? (
                <SectionCard title="Tax Declarations">
                  <div className="overflow-hidden rounded-lg border border-[var(--border)]">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>TD / Title No.</th>
                          <th>Classification</th>
                          <th className="text-right">Area (sq. m.)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {record.tax_declarations.map((td) => (
                          <tr key={td.id || td.td_no}>
                            <td className="font-medium">{td.td_no}</td>
                            <td>{td.classification || '—'}</td>
                            <td className="text-right tabular-nums">
                              {td.area !== null && td.area !== undefined ? `${formatNumber(td.area)} sq. m.` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>
              ) : null}
              <SectionCard title="Area per Classification">
                {record.areas?.length ? (
                  <div className="overflow-hidden rounded-lg border border-[var(--border)]">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Classification</th>
                          <th className="text-right">Area (sq. m.)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {record.areas.map((area) => (
                          <tr key={area.id}>
                            <td>{area.classification_name || '—'}</td>
                            <td className="text-right tabular-nums">{formatNumber(area.area)}</td>
                          </tr>
                        ))}
                        <tr>
                          <td className="font-medium">Total</td>
                          <td className="text-right font-medium tabular-nums">
                            {formatNumber(record.areas.reduce((sum, area) => sum + Number(area.area || 0), 0))}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="py-4 text-center text-[13.5px] text-[var(--ink-3)]">No area breakdown encoded.</p>
                )}
              </SectionCard>
              <SectionCard title="Payment">
                <PaymentSummary record={record} legacyDate={false} />
              </SectionCard>
              {canViewZa ? (
                <SectionCard title="Remarks">
                  <ZaBlock
                    value={record.remarks}
                    canEdit={canEditZa}
                    label="Zoning Administrator"
                    onSave={(value) => saveZaField('remarks', value)}
                    saving={zaSavingField === 'remarks'}
                  />
                </SectionCard>
              ) : null}
            </>
          ) : null}

          {isMonitoring ? (
            <>
              <SectionCard title="Business">
                <DetailRow label="Business Name">{record.business_name || '—'}</DetailRow>
                <DetailRow label="Business Owner">{record.business_owner || '—'}</DetailRow>
              </SectionCard>
              <SectionCard title="Property">
                <DetailRow label="Location">{record.location || '—'}</DetailRow>
                <DetailRow label="Lot No.">{record.lot_no || '—'}</DetailRow>
                <DetailRow label="OCT / TCT / TD No.">{record.oct_tct_td_no || '—'}</DetailRow>
              </SectionCard>
              <SectionCard title="Inspection">
                <DetailRow label="Inspection Date">{formatDate(record.inspection_date)}</DetailRow>
                <DetailRow label="Inspector">{record.inspector_name || '—'}</DetailRow>
                <DetailRow label="Decision">
                  <StatusBadge status={record.decision} />
                </DetailRow>
                <DetailRow label="Remarks">
                  <TextValue>{record.remarks}</TextValue>
                </DetailRow>
              </SectionCard>
              <SectionCard title="Follow-up" description="Operational follow-up status and due date">
                <FollowUpBlock
                  record={record}
                  canEdit={canEditRecord}
                  onSave={saveFollowUp}
                  saving={zaSavingField === 'follow-up'}
                />
              </SectionCard>
              {record.source_module ? (
                <SectionCard title="Monitored record" description="Optional link to the clearance, certificate or permit checked">
                  {record.source_missing ? (
                    <p className="text-[13px] text-[var(--ink-3)]">
                      Monitored record no longer available ({record.source_label || record.source_module.toUpperCase()}).
                    </p>
                  ) : (
                    <>
                      <DetailRow label="Record">
                        <Link
                          to={`/${record.source_module}/${record.source_record_id}`}
                          className="inline-flex items-center gap-1.5 font-medium text-[var(--accent)] hover:underline"
                        >
                          <Link2 size={13} /> {record.source_label || `${record.source_module.toUpperCase()} #${record.source_record_id}`}
                        </Link>
                      </DetailRow>
                      {record.source_owner ? <DetailRow label="Owner">{record.source_owner}</DetailRow> : null}
                      {record.source_date ? <DetailRow label="Date">{formatDate(record.source_date)}</DetailRow> : null}
                      {record.source_decision ? (
                        <DetailRow label="Decision">
                          <StatusBadge status={record.source_decision} />
                        </DetailRow>
                      ) : null}
                    </>
                  )}
                </SectionCard>
              ) : null}
              {monitoringConditions.length > 0 ? (
                <SectionCard
                  title="Conditions checklist"
                  description={`${monitoringConditionsSummary.met} met, ${monitoringConditionsSummary.not_met} not met${monitoringConditionsSummary.na ? `, ${monitoringConditionsSummary.na} N/A` : ''}`}
                >
                  <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
                    {monitoringConditions.map((item, index) => (
                      <li key={index} className="flex items-start justify-between gap-3 px-3 py-2 text-[13px]">
                        <span className="text-[var(--ink)]">{item.text}</span>
                        <Badge
                          tone={item.result === 'met' ? 'granted' : item.result === 'not_met' ? 'denied' : 'neutral'}
                          className="shrink-0"
                        >
                          {MONITORING_CONDITION_RESULT_LABELS[item.result] || item.result}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </SectionCard>
              ) : null}
            </>
          ) : null}

          {!isMonitoring ? <ImportSourceSection importSource={data.importSource} /> : null}
        </div>

        <aside className="space-y-4">
          {data.qr && permissions?.canViewQr ? (
            <QrPanel
              qr={data.qr}
              docNo={displayName}
              moduleKey={moduleKey}
              recordId={record.id}
              draft={isDraft}
              canRevoke={Boolean(permissions?.canRevokeQr)}
              canPrintLabel={!isMonitoring}
              onChanged={() => setRefreshKey((value) => value + 1)}
            />
          ) : null}

          <SectionCard title="Record details">
            <DetailRow label="Status">
              {isDraft ? 'Not finished yet' : canViewZa || isMonitoring ? 'Complete' : 'Sent to ZA'}
            </DetailRow>
            {permissions?.canViewRegistries ? (
              <>
                <DetailRow label="Encoded by">{record.created_by_name || '—'}</DetailRow>
                <DetailRow label="Date encoded">{formatDateTime(record.created_at)}</DetailRow>
                <DetailRow label="Last edited by">{record.updated_by_name || '—'}</DetailRow>
                <DetailRow label="Last updated">{formatDateTime(record.updated_at)}</DetailRow>
              </>
            ) : null}
          </SectionCard>

          {!isMonitoring && permissions?.canViewRegistries ? (
            <SectionCard title="Monitoring views" description="Monitoring staff who viewed this approved record">
              {(data.monitoringViews || []).length === 0 ? (
                <p className="text-[13px] text-[var(--ink-3)]">Not viewed by Monitoring yet.</p>
              ) : (
                <ol className="space-y-2.5">
                  {data.monitoringViews.map((entry) => (
                    <li key={entry.user_id} className="border-l-2 border-[var(--accent)] pl-3">
                      <p className="text-[13px] font-medium text-[var(--ink)]">{entry.viewer_name}</p>
                      <p className="text-[12px] tabular-nums text-[var(--ink-3)]">{formatDateTime(entry.viewed_at)}</p>
                    </li>
                  ))}
                </ol>
              )}
            </SectionCard>
          ) : null}

          {permissions?.canViewRegistries ? (
          <SectionCard title="Activity" description="Created, edited and completed">
            {activity.length === 0 ? (
              <p className="text-[13px] text-[var(--ink-3)]">No activity recorded yet.</p>
            ) : (
              <ol className="max-h-[320px] space-y-3 overflow-y-auto pr-1">
                {activity.map((entry) => (
                  <li key={entry.id} className="border-l-2 border-[var(--border)] pl-3">
                    <p className="text-[12px] text-[var(--ink-3)]">
                      {entry.user_name || 'Unknown'} · {formatDateTime(entry.created_at)}
                    </p>
                    <p className="mt-0.5 text-[13px] text-[var(--ink)]">
                      {entry.action === 'create'
                        ? 'Created the record'
                        : entry.action === 'approve_clearance'
                          ? 'Approved the clearance'
                          : entry.action === 'approve_record'
                            ? `Approved the ${approvalNoun}`
                            : entry.action === 'import'
                              ? entry.old_value && Number(entry.old_value) > 0
                                ? `Imported (${entry.old_value} ${Number(entry.old_value) === 1 ? 'detail' : 'details'} added during import)`
                                : entry.new_value
                                  ? `Imported from Excel (Batch #${entry.new_value})`
                                  : 'Imported from Excel'
                              : entry.action === 'complete'
                                ? canViewZa
                                  ? 'Marked the record complete'
                                  : 'Submitted the record to ZA'
                                : entry.action === 'reopen'
                                  ? canViewZa
                                    ? 'Reopened the record as a draft'
                                    : 'Returned the record for edits'
                                  : entry.action === 'delete'
                                    ? 'Deleted the record'
                                    : entry.field
                                      ? `Updated ${humanField(entry.field)}`
                                      : 'Updated the record'}
                    </p>
                    {entry.field && entry.action === 'update' && (entry.old_value || entry.new_value) ? (
                      <p className="mt-0.5 break-words text-[12px] text-[var(--ink-3)]">
                        {formatActivityDetail(entry)}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>
          ) : null}

          {canEditZa && !isMonitoring ? (
            <SectionCard title="ZA review history" description="Visible to Zoning Administrators only">
              {history === null ? (
                <div className="space-y-2">
                  <SkeletonBlock className="h-4 w-full" />
                  <SkeletonBlock className="h-4 w-3/4" />
                </div>
              ) : history.length === 0 ? (
                <p className="text-[13px] text-[var(--ink-3)]">No changes to this field yet.</p>
              ) : (
                <ol className="max-h-[260px] space-y-3 overflow-y-auto pr-1">
                  {history.map((entry) => (
                    <li key={entry.id} className="border-l-2 border-[var(--border)] pl-3">
                      <p className="text-[12px] text-[var(--ink-3)]">
                        {entry.user_name || 'Unknown'} · {formatDateTime(entry.created_at)}
                      </p>
                      {entry.old_value ? (
                        <p className="mt-1 text-[12.5px] text-[var(--ink-3)] line-through decoration-[var(--border-strong)]">
                          {entry.old_value}
                        </p>
                      ) : null}
                      <p className="mt-0.5 whitespace-pre-wrap text-[13px] text-[var(--ink)]">{entry.new_value || '—'}</p>
                    </li>
                  ))}
                </ol>
              )}
            </SectionCard>
          ) : null}
        </aside>
      </div>

      <ConsistencyPanel moduleKey={moduleKey} recordId={record.id} />

      <Modal
        open={editOpen}
        onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }}
        title={`Edit ${displayName || 'untitled draft'}`}
        description="Changes save automatically and are checked against edits made by others."
        width="max-w-4xl"
      >
        {moduleKey === 'lc' ? <LCForm embedded onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }} /> : null}
        {moduleKey === 'op' ? <OPForm embedded onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }} /> : null}
        {moduleKey === 'zc' ? <ZCForm embedded onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }} /> : null}
        {moduleKey === 'monitoring' ? <MonitoringForm embedded onClose={() => {
          setEditOpen(false)
          setRefreshKey((value) => value + 1)
        }} /> : null}
      </Modal>

      {!isMonitoring ? (
        <CertificatePrintDialog
          key={`${moduleKey}-${record.id}`}
          open={printOpen}
          onClose={() => setPrintOpen(false)}
          moduleKey={moduleKey}
          recordId={record.id}
          onPrinted={() => setRefreshKey((value) => value + 1)}
        />
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={remove}
        busy={deleting}
        title={`Delete ${isDraft ? 'draft ' : ''}“${displayName || 'Untitled draft'}”?`}
        confirmLabel="Yes, delete it"
        description={`${owner ? `${owner} · ` : ''}This can’t be undone from the app. The record stays in the audit trail.`}
      />

    </>
  )
}
