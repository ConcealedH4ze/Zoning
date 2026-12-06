import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ShieldCheck } from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { formatDate, formatDateTime, formatMoney, formatNumber } from '../lib/format.js'
import { Alert, CardSkeleton, DetailRow, PageHeader, SectionCard } from '../components/ui.jsx'

const MODULE_LABELS = {
  lc: 'Locational Clearance',
  op: 'Occupancy Permit',
  zc: 'Zoning Certificate',
}

const TITLES = {
  lc: (record) => record.doc_no || 'Locational Clearance',
  op: (record) => record.doc_no || 'Occupancy Permit',
  zc: (record) => record.doc_no || 'Zoning Certificate',
}

function Text({ children }) {
  if (children === null || children === undefined || children === '') return '—'
  return <span className="whitespace-pre-wrap">{children}</span>
}

export default function RegistryDetail() {
  const { module, id } = useParams()
  const key = ['lc', 'op', 'zc'].includes(module) ? module : 'lc'
  const [record, setRecord] = useState(null)
  const [monitoringViews, setMonitoringViews] = useState([])
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records'], () => setReloadKey((current) => current + 1))

  useEffect(() => {
    let alive = true
    setError('')
    setRecord(null)
    setMonitoringViews([])
    api
      .get(`/registry/${key}/${id}`)
      .then((result) => {
        if (alive) {
          setRecord(result.record)
          setMonitoringViews(result.monitoringViews || [])
        }
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })
    return () => {
      alive = false
    }
  }, [key, id, reloadKey])

  if (error) {
    return (
      <Alert
        tone="danger"
        title="This record is not available"
        action={
          <Link to={`/registry?module=${key}`} className="btn btn-secondary btn-sm">
            Back to the registry
          </Link>
        }
      >
        {error} Only approved records are listed for Monitoring.
      </Alert>
    )
  }

  if (!record) return <CardSkeleton rows={8} />

  return (
    <>
      <Link to={`/registry?module=${key}`} className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]">
        <ArrowLeft size={14} /> Monitoring Registry
      </Link>

      <PageHeader
        eyebrow={`${MODULE_LABELS[key]} · Monitoring Registry`}
        title={TITLES[key](record)}
        description={`Approved ${formatDate(record.approved_at)}.`}
        actions={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-3)]">
            <ShieldCheck size={12} /> Read-only
          </span>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.9fr)]">
        <SectionCard title="Record">
          {key === 'lc' ? (
            <>
              <DetailRow label="Date"><Text>{formatDate(record.doc_date)}</Text></DetailRow>
              <DetailRow label="Name of Owner"><Text>{record.owner_name}</Text></DetailRow>
              <DetailRow label="Location of Property"><Text>{record.location}</Text></DetailRow>
              <DetailRow label="Lot No."><Text>{record.lot_no}</Text></DetailRow>
              <DetailRow label="OCT / TCT / TD No."><Text>{record.oct_tct_td_no}</Text></DetailRow>
              <DetailRow label="Zoning Classification"><Text>{record.classification_name}</Text></DetailRow>
            </>
          ) : null}
          {key === 'op' ? (
            <>
              <DetailRow label="Date Issued"><Text>{formatDate(record.date_issued)}</Text></DetailRow>
              <DetailRow label="Name of Owner"><Text>{record.owner_name}</Text></DetailRow>
              <DetailRow label="Locational Clearance No."><Text>{record.lc_no}</Text></DetailRow>
              <DetailRow label="Date of Approval of LC"><Text>{formatDate(record.lc_approval_date)}</Text></DetailRow>
              <DetailRow label="Type of Project (in the LC)"><Text>{record.lc_project_type}</Text></DetailRow>
            </>
          ) : null}
          {key === 'zc' ? (
            <>
              <DetailRow label="Date Issued"><Text>{formatDate(record.date_issued)}</Text></DetailRow>
              <DetailRow label="Registered Owner"><Text>{record.registered_owner}</Text></DetailRow>
              <DetailRow label="Property Location"><Text>{record.location}</Text></DetailRow>
              <DetailRow label="Lot No."><Text>{record.lot_no}</Text></DetailRow>
              <DetailRow label="OCT / TCT / TD No."><Text>{record.oct_tct_td_no}</Text></DetailRow>
              <DetailRow label="Classification in the Tax Declaration"><Text>{record.tax_declaration_classification}</Text></DetailRow>
              <DetailRow label="Existing Classification"><Text>{record.classification_name}</Text></DetailRow>
              <DetailRow label="Project Description"><Text>{record.project_type}</Text></DetailRow>
              <DetailRow label="Locational Clearance No."><Text>{record.lc_no}</Text></DetailRow>
              <DetailRow label="LC Date of Issue"><Text>{formatDate(record.lc_approval_date)}</Text></DetailRow>
            </>
          ) : null}
        </SectionCard>

        <SectionCard title="Areas and approval">
          {key === 'lc' ? (
            <>
              <DetailRow label="Total Land Area"><Text>{`${formatNumber(record.land_area)} sq. m.`}</Text></DetailRow>
              <DetailRow label="Bldg. Coverage"><Text>{`${formatNumber(record.building_coverage)} sq. m.`}</Text></DetailRow>
              <DetailRow label="Total Building Area"><Text>{`${formatNumber(record.total_building_area)} sq. m.`}</Text></DetailRow>
            </>
          ) : null}
          {key === 'op' ? (
            <DetailRow label="Linked clearance">
              <Text>{record.lc_no ? `LC ${record.lc_no}` : '—'}</Text>
            </DetailRow>
          ) : null}
          {key === 'zc' ? (
            <>
              <DetailRow label="Total Area"><Text>{`${formatNumber(record.total_area)} sq. m.`}</Text></DetailRow>
              <DetailRow label="Area to be Classified"><Text>{`${formatNumber(record.area_to_classify)} sq. m.`}</Text></DetailRow>
              <DetailRow label="Area per Classification"><Text>{record.area_breakdown}</Text></DetailRow>
            </>
          ) : null}
          <DetailRow label="Date Approved"><Text>{formatDate(record.approved_at)}</Text></DetailRow>
          <DetailRow label="Status"><Text>Approved and issued</Text></DetailRow>
          <DetailRow label="Amount Paid"><Text>{formatMoney(null)}</Text></DetailRow>
        </SectionCard>
      </div>

      <SectionCard
        title="Monitoring views"
        description="Monitoring accounts that opened this approved record and when they last saw it."
        className="mt-4"
      >
        {monitoringViews.length === 0 ? (
          <p className="text-[13px] text-[var(--ink-3)]">No monitoring views recorded yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {monitoringViews.map((entry) => (
              <li key={entry.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px] first:pt-0 last:pb-0">
                <span className="font-medium text-[var(--ink)]">{entry.viewer_name}</span>
                <span className="tabular-nums text-[var(--ink-3)]">{formatDateTime(entry.viewed_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <p className="mt-4 text-[12.5px] text-[var(--ink-3)]">
        Monitoring sees approved records only. Payment details, ZA remarks and attachment files are not part of this view.
      </p>
    </>
  )
}
