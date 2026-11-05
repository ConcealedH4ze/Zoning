import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { api } from '../lib/api.js'
import { MODULES } from '../modules.js'
import { formatDate, formatMoney, formatNumber } from '../lib/format.js'
import { Alert, Spinner } from '../components/ui.jsx'

/**
 * A single page that mirrors the paper layout, for checking a record against
 * its folder. It is deliberately outside the app shell so printing leaves no
 * navigation or buttons on the sheet.
 */
function Row({ label, value }) {
  return (
    <div className="grid grid-cols-[46mm_minmax(0,1fr)] gap-3 border-b border-solid border-[#d5d0c0] py-1.5 text-[13px]">
      <dt className="paper-muted">{label}</dt>
      <dd className="whitespace-pre-wrap font-medium">{value === null || value === undefined || value === '' ? '—' : value}</dd>
    </div>
  )
}

function Signature({ role }) {
  return (
    <div className="mt-10 text-center text-[12px]">
      <div className="mx-auto w-[70mm] border-b border-solid border-[#2a2820]" />
      <p className="mt-1 font-semibold">{role}</p>
      <p className="paper-muted">Signature over printed name / date</p>
    </div>
  )
}

export default function RecordSummary() {
  const { moduleKey, id } = useParams()
  const config = MODULES[moduleKey] || MODULES.lc
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setData(null)
    setError('')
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
  }, [moduleKey, id])

  if (error) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <Alert tone="danger" title="This summary could not be opened">
          {error}
        </Alert>
        <Link to={`/${moduleKey}/${id}`} className="btn btn-secondary mt-4">
          Back to the record
        </Link>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="grid min-h-screen place-items-center">
        <Spinner size={20} className="text-[var(--ink-3)]" />
      </div>
    )
  }

  const record = data.record
  const isLc = moduleKey === 'lc'
  const isOp = moduleKey === 'op'
  const isZc = moduleKey === 'zc'
  const title = isLc ? 'Locational Clearance' : isOp ? 'Occupancy Permit' : 'Zoning Certificate'
  const number = record.doc_no || 'Untitled draft'
  const owner = isZc ? record.registered_owner : record.owner_name
  const date = isLc ? record.doc_date : record.date_issued

  return (
    <div className="min-h-screen bg-[var(--bg)] px-3 py-4 print:bg-white print:p-0">
      <div className="no-print mx-auto mb-3 flex max-w-[210mm] flex-wrap items-center justify-between gap-2">
        <Link
          to={`/${moduleKey}/${id}`}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-3)] hover:text-[var(--ink)]"
        >
          <ArrowLeft size={13} /> Back to the record
        </Link>
        <div className="flex items-center gap-2">
          <Link to={`/${moduleKey}/${id}/edit`} className="btn btn-secondary btn-sm">
            Edit
          </Link>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
            <Printer size={14} /> Print summary
          </button>
        </div>
      </div>

      <div className="paper mx-auto max-w-[210mm] px-8 py-8 print:border-0 print:px-0 print:py-0">
        <header className="flex items-start justify-between gap-6 border-b-2 border-solid border-[#2a2820] pb-3">
          <div>
            <p className="text-[11.5px] font-semibold uppercase tracking-[0.16em] paper-muted">
              Office of the City Planning and Development Coordinator
            </p>
            <h1 className="mt-1 text-[22px] font-bold leading-tight">OCPDC Zoning · City of Laoag</h1>
            <p className="mt-0.5 text-[13px] paper-muted">{title} — Record summary</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] paper-muted">
              {isLc ? 'Decision No.' : isOp ? 'Permit No.' : 'Certificate No.'}
            </p>
            <p className="text-[19px] font-bold">{number}</p>
            <p className="mt-0.5 text-[12px] paper-muted">{formatDate(date)}</p>
            {data.qr?.dataUrl ? (
              <div className="avoid-break mt-2 flex shrink-0 flex-col items-end">
                <img
                  src={data.qr.dataUrl}
                  alt={`QR code that opens the verification page for ${number}`}
                  className="h-[26mm] w-[26mm] object-contain"
                />
                <p className="mt-1 text-center text-[10px] leading-tight paper-muted">
                  {record.status === 'draft' ? 'Scan to check · draft, not valid yet' : 'Scan to check this record'}
                </p>
              </div>
            ) : null}
          </div>
        </header>

        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-[12px] paper-muted">
          <span>
            Status:{' '}
            <strong className="text-[#16150f]">
              {record.status === 'draft' ? 'Not finished yet (not valid)' : 'Complete'}
            </strong>
          </span>
          <span>Printed from OCPDC Zoning on {formatDate(new Date().toISOString().slice(0, 10))}</span>
          {record.status === 'draft' ? <span className="font-semibold text-[#8a2f1d]">DRAFT — NOT VALID</span> : null}
        </div>

        <section className="mt-4">
          <h2 className="border-b border-solid border-[#2a2820] pb-1 text-[13.5px] font-bold uppercase tracking-[0.1em]">
            {isLc ? 'Applicant' : isOp ? 'Permit' : 'Certificate'}
          </h2>
          <dl className="mt-1">
            <Row label={isZc ? 'Registered Owner' : 'Name of Owner'} value={owner} />
            <Row label={isLc ? 'Date' : 'Date Issued'} value={formatDate(date)} />
            {isOp ? <Row label="Locational Clearance No." value={record.lc_no} /> : null}
            {isOp ? <Row label="Date of Approval of LC" value={formatDate(record.lc_approval_date)} /> : null}
            {isOp ? <Row label="Type of Project (in the LC)" value={record.lc_project_type} /> : null}
          </dl>
        </section>

        <section className="mt-4">
          <h2 className="border-b border-solid border-[#2a2820] pb-1 text-[13.5px] font-bold uppercase tracking-[0.1em]">
            Property
          </h2>
          <dl className="mt-1">
            {!isOp ? <Row label={isZc ? 'Property Location' : 'Location of Property'} value={record.location} /> : null}
            {isZc ? <Row label="Lot No." value={record.lot_no} /> : null}
            {isZc ? <Row label="OCT / TCT / TD No." value={record.oct_tct_td_no} /> : null}
            {isZc ? <Row label="Total Area" value={`${formatNumber(record.total_area)} sq. m.`} /> : null}
            {isZc ? <Row label="Classification in Tax Declaration" value={record.tax_declaration_classification} /> : null}
            {isZc ? <Row label="Existing Classification" value={record.classification_name} /> : null}
            {isLc ? <Row label="Zoning Classification" value={record.classification_name} /> : null}
            {isLc ? <Row label="Total Land Area" value={`${formatNumber(record.land_area)} sq. m.`} /> : null}
            {isLc ? <Row label="Lot No." value={record.lot_no} /> : null}
            {isLc ? (
              <Row
                label="Bldg. Coverage"
                value={record.building_coverage === null ? '—' : `${formatNumber(record.building_coverage)} sq. m.`}
              />
            ) : null}
            {isLc ? <Row label="Type of Project" value={record.project_type} /> : null}
          </dl>
        </section>

        {isZc && record.areas?.length ? (
          <section className="mt-4 avoid-break">
            <h2 className="border-b border-solid border-[#2a2820] pb-1 text-[13.5px] font-bold uppercase tracking-[0.1em]">
              Area per Classification
            </h2>
            <table className="mt-1 w-full text-[13px]">
              <thead>
                <tr className="text-left">
                  <th className="py-1 font-semibold paper-muted">Classification</th>
                  <th className="py-1 text-right font-semibold paper-muted">Area (sq. m.)</th>
                </tr>
              </thead>
              <tbody>
                {record.areas.map((area) => (
                  <tr key={area.id} className="border-b border-solid border-[#d5d0c0]">
                    <td className="py-1.5">{area.classification_name || '—'}</td>
                    <td className="py-1.5 text-right tabular-nums">{formatNumber(area.area)}</td>
                  </tr>
                ))}
                <tr>
                  <td className="py-1.5 font-semibold">Total</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">
                    {formatNumber(record.areas.reduce((sum, area) => sum + Number(area.area || 0), 0))}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        ) : null}

        <section className="mt-4">
          <h2 className="border-b border-solid border-[#2a2820] pb-1 text-[13.5px] font-bold uppercase tracking-[0.1em]">
            Payment
          </h2>
          <dl className="mt-1">
            <Row label="OR No." value={record.or_no} />
            <Row label="OR Date" value={isLc ? formatDate(record.or_date) : '—'} />
            <Row label="Amount Paid" value={formatMoney(record.amount_paid)} />
          </dl>
        </section>

        {isLc || isOp || isZc ? (
          <section className="mt-4 avoid-break">
            <h2 className="border-b border-solid border-[#2a2820] pb-1 text-[13.5px] font-bold uppercase tracking-[0.1em]">
              {isLc ? 'Decision and remarks' : isOp ? 'Conditions and comment' : 'Remarks'}
            </h2>
            <dl className="mt-1">
              {isLc && Object.hasOwn(record, 'decision') ? <Row label="Decision" value={record.decision} /> : null}
              {isLc ? <Row label="Special Condition/s" value={record.special_conditions} /> : null}
              {isOp ? <Row label="Special Condition (in the LC)" value={record.lc_special_conditions} /> : null}
              {(isLc || isZc) && Object.hasOwn(record, 'remarks') ? <Row label="ZA Remarks" value={record.remarks} /> : null}
              {isOp && Object.hasOwn(record, 'za_comment') ? <Row label="ZA Comment" value={record.za_comment} /> : null}
              {isLc ? <Row label="Inspection Remarks" value={record.inspection_remarks} /> : null}
            </dl>
          </section>
        ) : null}

        {data.warnings?.length ? (
          <section className="avoid-break mt-4 border border-solid border-[#b8975a] bg-[#fbf1dd] px-3 py-2 text-[12.5px]">
            <p className="font-semibold">Please confirm these figures</p>
            <ul className="mt-1 pl-4" style={{ listStyleType: 'disc' }}>
              {data.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="avoid-break mt-6 flex justify-between gap-8">
          <Signature role="Prepared by" />
          <Signature role="Zoning Administrator" />
        </div>

        <footer className="mt-8 border-t border-solid border-[#2a2820] pt-2 text-[11px] paper-muted">
          <p>
            Record ID {record.id} · Encoded by {record.created_by_name || '—'}
            {record.updated_by_name ? ` · Last edited by ${record.updated_by_name}` : ''}
            {record.version ? ` · Version ${record.version}` : ''}
          </p>
          <p className="mt-0.5">
            This summary is for office checking, not a permit. Scan the QR code at the top, or open the /verify page, to
            see whether this record is valid.
          </p>
        </footer>
      </div>
    </div>
  )
}
