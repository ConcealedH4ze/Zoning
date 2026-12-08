import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useLiveRefresh } from '../lib/realtime.js'
import { MODULES } from '../modules.js'
import { formatDate } from '../lib/format.js'
import { BrandMark } from '../components/Shell.jsx'
import { Button, Spinner } from '../components/ui.jsx'

export default function PrintLabel() {
  const { module: moduleKey, id } = useParams()
  const config = MODULES[moduleKey]
  const { permissions } = useAuth()
  const canViewRecords = Boolean(permissions?.canViewRecords)
  const canViewZa = Boolean(permissions?.canViewZaFields)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records'], () => setReloadKey((key) => key + 1), {
    module: moduleKey,
    recordId: id,
    enabled: canViewRecords,
  })

  useEffect(() => {
    let alive = true
    if (!canViewRecords) return undefined
    api
      .get(`/${moduleKey}/${id}`)
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })
    return () => {
      alive = false
    }
  }, [moduleKey, id, canViewRecords, reloadKey])

  if (!canViewRecords) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg)] px-4">
        <div className="card max-w-sm p-6 text-center">
          <p className="text-[15px] font-semibold">Label unavailable</p>
          <p className="mt-1 text-[13px] leading-relaxed text-[var(--ink-3)]">
            You do not have access to zoning records.
          </p>
          <Link to={`/${moduleKey}`} className="btn btn-secondary btn-sm mt-4">
            Back to the registry
          </Link>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg)] px-4">
        <div className="card max-w-sm p-6 text-center">
          <p className="text-[15px] font-semibold">Label unavailable</p>
          <p className="mt-1 text-[13px] text-[var(--ink-3)]">{error}</p>
          <Link to={`/${moduleKey}`} className="btn btn-secondary btn-sm mt-4">
            Back to the registry
          </Link>
        </div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg)]">
        <Spinner size={20} className="text-[var(--ink-3)]" />
      </div>
    )
  }

  const record = data.record
  const isDraft = record.status === 'draft'

  // Every saved record has a QR, so a draft can always print a label. A draft
  // label is watermarked and states that it is not valid.
  if (isDraft && !data.qr?.dataUrl) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg)] px-4">
        <div className="card max-w-sm p-6 text-center">
          <p className="text-[15px] font-semibold">Label unavailable</p>
          <p className="mt-1 text-[13px] leading-relaxed text-[var(--ink-3)]">
            This record has no QR code yet. It appears automatically as soon as the record is saved.
          </p>
          <Link to={`/${moduleKey}/${id}`} className="btn btn-secondary btn-sm mt-4">
            Back to record
          </Link>
        </div>
      </div>
    )
  }

  const owner = moduleKey === 'zc' ? record.registered_owner : record.owner_name
  const date = moduleKey === 'lc' ? record.doc_date : record.date_issued
  const statusLine = isDraft
    ? 'DRAFT — NOT VALID'
    : moduleKey === 'lc'
      ? canViewZa
        ? record.decision
        : 'Complete'
      : 'Issued'

  return (
    <div className="min-h-screen bg-[var(--bg)] px-4 py-6 print:bg-white print:p-0">
      <div className="no-print mx-auto mb-6 flex max-w-[520px] flex-wrap items-center justify-between gap-2">
        <Link
          to={`/${moduleKey}/${id}`}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
        >
          <ArrowLeft size={14} /> Back to record
        </Link>
        <Button variant={isDraft ? 'danger' : 'primary'} onClick={() => window.print()}>
          <Printer size={15} /> {isDraft ? 'Print draft label' : 'Print label'}
        </Button>
      </div>

      {isDraft ? (
        <div className="no-print mx-auto mb-3 max-w-[430px] rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-center text-[12.5px] leading-relaxed text-[var(--danger)]">
          This label is for a record that is still being prepared. It is not proof of a valid or approved document.
        </div>
      ) : null}

      <div className="print-sheet mx-auto w-[90mm]">
        <div className="print-card">
          {isDraft ? <div className="draft-watermark">DRAFT — NOT VALID</div> : null}

          <div className="relative flex items-center gap-2">
            <BrandMark size={24} />
            <div className="leading-tight">
              <p style={{ fontSize: '9pt', fontWeight: 600 }}>OCPDC Zoning</p>
              <p style={{ fontSize: '6.5pt', color: '#666' }}>City of Laoag</p>
            </div>
            {isDraft ? (
              <span
                style={{
                  marginLeft: 'auto',
                  border: '1px solid #a23a2a',
                  color: '#a23a2a',
                  fontSize: '7pt',
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  padding: '1mm 2mm',
                  borderRadius: '1mm',
                }}
              >
                DRAFT
              </span>
            ) : null}
          </div>

          <div style={{ marginTop: '5mm', borderTop: '1px solid #ddd', paddingTop: '3mm' }}>
            <p style={{ fontSize: '6.5pt', letterSpacing: '0.08em', textTransform: 'uppercase', color: '#777' }}>
              {config.label}
            </p>
            <p style={{ fontSize: '12pt', fontWeight: 600, marginTop: '1mm', letterSpacing: '-0.01em' }}>
              {record.doc_no || 'Untitled draft'}
            </p>
          </div>

          <div style={{ display: 'flex', gap: '4mm', marginTop: '3mm', alignItems: 'flex-start' }}>
            {data.qr?.dataUrl ? (
              <img
                src={data.qr.dataUrl}
                alt={`QR code for ${record.doc_no || 'draft'}`}
                style={{ width: '31mm', height: '31mm' }}
              />
            ) : (
              <div style={{ width: '31mm', height: '31mm', background: '#f2f0e9' }} />
            )}
            <div style={{ fontSize: '7pt', lineHeight: 1.5, color: '#333', paddingTop: '1mm' }}>
              <p style={{ fontWeight: 600 }}>{owner || '—'}</p>
              <p>{formatDate(date)}</p>
              <p style={{ fontWeight: isDraft ? 700 : 400, color: isDraft ? '#a23a2a' : '#333' }}>{statusLine}</p>
              <p style={{ marginTop: '2mm', color: '#777' }}>Scan to verify</p>
            </div>
          </div>

          {isDraft ? (
            <p
              style={{
                marginTop: '3mm',
                borderTop: '1px solid #e9cbc3',
                paddingTop: '2mm',
                fontSize: '6.5pt',
                fontWeight: 700,
                letterSpacing: '0.04em',
                color: '#a23a2a',
                textAlign: 'center',
              }}
            >
              DRAFT — NOT VALID
            </p>
          ) : null}
        </div>
      </div>

      <p className="no-print mx-auto mt-5 max-w-[420px] text-center text-[12px] leading-relaxed text-[var(--ink-3)]">
        The card is 90 × 55 mm. Print at 100% on A4 or a label sheet, then cut along the border.
      </p>
    </div>
  )
}
