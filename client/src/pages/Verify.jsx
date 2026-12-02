import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Check, ShieldX, WifiOff } from 'lucide-react'
import { api } from '../lib/api.js'
import { MODULES } from '../modules.js'
import { formatDate, formatDateTime } from '../lib/format.js'
import { BrandMark } from '../components/Shell.jsx'
import { Spinner } from '../components/ui.jsx'

const positiveResult = (value) => {
  const text = String(value || '')
  return /grant/i.test(text) || (/compliant/i.test(text) && !/non/i.test(text))
}

function Row({ label, value }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-3 last:border-0">
      <span className="text-[12.5px] text-[var(--ink-3)]">{label}</span>
      <span className="text-right text-[13.5px] font-medium text-[var(--ink)]">{value || '—'}</span>
    </div>
  )
}

export default function Verify() {
  const { module: moduleKey, id, token } = useParams()
  const config = MODULES[moduleKey]
  const [state, setState] = useState({ status: 'loading' })

  useEffect(() => {
    let alive = true
    setState({ status: 'loading' })
    const endpoint = token ? `/verify/t/${encodeURIComponent(token)}` : `/verify/${moduleKey}/${id}`
    api
      .get(endpoint)
      .then((data) => {
        if (!alive) return
        if (data.valid) {
          setState({ status: 'valid', data })
          return
        }
        if (data.status === 'revoked' || data.status === 'superseded') setState({ status: 'withdrawn', data })
        else if (data.status === 'not_found') setState({ status: 'missing', data })
        else setState({ status: 'draft', data })
      })
      .catch((error) => {
        if (!alive) return
        setState({
          status: error.status === 403 ? 'lan' : 'missing',
          message: error.message,
        })
      })
    return () => {
      alive = false
    }
  }, [moduleKey, id, token])

  const data = state.data || {}
  const form = data.form
  const formFields = form?.fields || []
  // The document number is the card's headline; every other captured entry is
  // listed beneath it in the order the office layout prints them.
  const headline =
    formFields.find((entry) => entry.key === 'doc_no') || formFields.find((entry) => entry.key === 'business_name')
  const formRows = formFields.filter((entry) => entry !== headline)

  return (
    <div className="dotted-bg flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-4 py-10">
      <div className="w-full max-w-[430px]">
        <div className="mb-5 flex items-center justify-center gap-3">
          <BrandMark size={34} />
          <div className="leading-tight">
            <p className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">OCPDC Zoning</p>
            <p className="text-[11.5px] text-[var(--ink-3)]">City of Laoag · Certificate verification</p>
          </div>
        </div>

        <div className="card overflow-hidden">
          {state.status === 'loading' ? (
            <div className="py-20 text-center">
              <Spinner size={20} className="mx-auto text-[var(--ink-3)]" />
              <p className="mt-3 text-[13px] text-[var(--ink-3)]">Checking the zoning records…</p>
            </div>
          ) : null}

          {state.status === 'valid' ? (
            <>
              <div className="border-b border-[var(--ok-border)] bg-[var(--ok-soft)] px-5 py-6 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--ok)] text-white">
                  <Check size={24} strokeWidth={2.4} />
                </div>
                <p className="mt-3 text-[17px] font-semibold text-[var(--ok)]">Valid document</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-2)]">
                  This code is in the Laoag zoning records. The entries below belong to the document it is attached to.
                </p>
              </div>

              {formFields.length ? (
                <>
                  <div className="bg-[var(--surface-2)] px-4 py-4">
                    <div className="overflow-hidden rounded-[9px] border border-[var(--border-strong)] bg-white text-[#16150f]">
                      <div className="border-b border-[#e4dfd2] px-4 py-3 text-center">
                        <p className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-[#6b655a]">
                          City of Laoag · OCPDC Zoning
                        </p>
                        <p className="mt-1 text-[13.5px] font-semibold leading-snug">{form.title}</p>
                        {headline ? (
                          <p className="mt-1 break-all font-mono text-[12px] text-[#423f37]">{headline.value}</p>
                        ) : null}
                      </div>
                      <dl className="px-4 py-1">
                        {formRows.map((entry) => (
                          <div
                            key={entry.key}
                            className="grid grid-cols-[38%_minmax(0,1fr)] items-start gap-2 border-b border-[#eae5d8] py-2 last:border-0"
                          >
                            <dt className="text-[11px] leading-snug text-[#6b655a]">{entry.label}</dt>
                            <dd
                              className={`whitespace-pre-wrap break-words text-[12.5px] font-medium leading-snug ${
                                entry.key === 'decision'
                                  ? positiveResult(entry.value)
                                    ? 'text-[#105d47]'
                                    : 'text-[#99331f]'
                                  : 'text-[#16150f]'
                              }`}
                            >
                              {entry.value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      <div className="border-t border-[#e4dfd2] bg-[#fbf8f1] px-4 py-2 text-center">
                        <p className="text-[10px] leading-relaxed text-[#6b655a]">
                          Checked {formatDateTime(data.checkedAt)}
                        </p>
                      </div>
                    </div>
                    {data.reference ? (
                      <p className="mt-2 break-all text-center font-mono text-[10px] text-[var(--ink-3)]">
                        Reference {data.reference}
                      </p>
                    ) : null}
                  </div>
                  <div className="border-t border-[var(--border)] px-5 py-3">
                    <p className="text-[11.5px] leading-relaxed text-[var(--ink-3)]">
                      These are the details captured for this document in the zoning records. Only the signed, printed
                      copy is official; payment details and internal remarks are not shown here.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <Row label="Document type" value={data.moduleLabel || config?.label} />
                    <Row label="Document no." value={data.docNo} />
                    <Row label="Owner" value={data.owner} />
                    <Row label="Date" value={formatDate(data.date)} />
                    <Row label={data.module === 'lc' ? 'Decision' : 'Status'} value={data.status} />
                  </div>
                  <div className="border-t border-[var(--border)] bg-[var(--surface-2)] px-5 py-3">
                    <p className="text-[11.5px] leading-relaxed text-[var(--ink-3)]">
                      Checked {formatDateTime(data.checkedAt)}. This page confirms the number above is on record; it does
                      not show payment details or internal remarks.
                    </p>
                    {data.reference ? (
                      <p className="mt-1 break-all font-mono text-[10.5px] text-[var(--ink-3)]">Reference {data.reference}</p>
                    ) : null}
                  </div>
                </>
              )}
            </>
          ) : null}

          {state.status === 'draft' ? (
            <>
              <div className="border-b border-[var(--warn-border)] bg-[var(--warn-soft)] px-5 py-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--warn)] text-white">
                  <ShieldX size={23} strokeWidth={2} />
                </div>
                <p className="mt-3 text-[17px] font-semibold text-[var(--warn)]">Not valid yet</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-2)]">
                  {state.data?.message || 'This record is still a draft.'}
                </p>
              </div>
              <div className="px-5 py-5 text-center text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                Only a completed record is a valid document. Ask the Zoning Office to finish this record before relying on
                it.
                {state.data?.reference ? (
                  <p className="mt-2 break-all font-mono text-[10.5px]">Reference {state.data.reference}</p>
                ) : null}
              </div>
            </>
          ) : null}

          {state.status === 'withdrawn' ? (
            <>
              <div className="border-b border-[var(--danger-border)] bg-[var(--danger-soft)] px-5 py-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--danger)] text-white">
                  <ShieldX size={23} strokeWidth={2} />
                </div>
                <p className="mt-3 text-[17px] font-semibold text-[var(--danger)]">
                  {state.data.status === 'revoked' ? 'QR code withdrawn' : 'Code replaced'}
                </p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-2)]">{state.data.message}</p>
              </div>
              <div className="px-5 py-5 text-center text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                Contact the Zoning Office to confirm the certificate. The revocation reason is kept internally and is not
                shown here.
                {state.data.reference ? (
                  <p className="mt-2 break-all font-mono text-[10.5px]">Reference {state.data.reference}</p>
                ) : null}
              </div>
            </>
          ) : null}

          {state.status === 'missing' ? (
            <>
              <div className="border-b border-[var(--danger-border)] bg-[var(--danger-soft)] px-5 py-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--danger)] text-white">
                  <ShieldX size={23} strokeWidth={2} />
                </div>
                <p className="mt-3 text-[17px] font-semibold text-[var(--danger)]">Document not found</p>
                <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                  {state.message || state.data?.message || 'This code is not in the LGU Laoag zoning records.'}
                </p>
              </div>
              <div className="px-5 py-5 text-center text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                Check the printed number, or confirm the record with the Zoning Office before relying on this document.
              </div>
            </>
          ) : null}

          {state.status === 'lan' ? (
            <>
              <div className="border-b border-[var(--border)] bg-[var(--surface-2)] px-5 py-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)]">
                  <WifiOff size={21} strokeWidth={1.8} />
                </div>
                <p className="mt-3 text-[16px] font-semibold">Verification is limited to the office network</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-2)]">
                  {state.message || 'Open this link from a computer or phone connected to the LGU Laoag network.'}
                </p>
              </div>
              <div className="px-5 py-5 text-center text-[12.5px] leading-relaxed text-[var(--ink-3)]">
                Certificate QR codes open a token link that works anywhere; older record links stay on the office network.
              </div>
            </>
          ) : null}
        </div>

        <p className="mt-5 text-center text-[11.5px] leading-relaxed text-[var(--ink-3)]">
          Official verification page · City of Laoag, Ilocos Norte
        </p>
      </div>
    </div>
  )
}
