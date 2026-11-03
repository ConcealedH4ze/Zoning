import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Check, ShieldX, WifiOff } from 'lucide-react'
import { api } from '../lib/api.js'
import { MODULES } from '../modules.js'
import { formatDate, formatDateTime } from '../lib/format.js'
import { BrandMark } from '../components/Shell.jsx'
import { Spinner } from '../components/ui.jsx'

function Row({ label, value }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-3 last:border-0">
      <span className="text-[11.5px] text-[var(--ink-3)]">{label}</span>
      <span className="text-right text-[12.5px] font-medium text-[var(--ink)]">{value || '—'}</span>
    </div>
  )
}

export default function Verify() {
  const { module: moduleKey, id } = useParams()
  const config = MODULES[moduleKey]
  const [state, setState] = useState({ status: 'loading' })

  useEffect(() => {
    let alive = true
    setState({ status: 'loading' })
    api
      .get(`/verify/${moduleKey}/${id}`)
      .then((data) => {
        if (!alive) return
        if (data.valid === false) setState({ status: 'draft', data })
        else setState({ status: 'valid', data })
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
  }, [moduleKey, id])

  return (
    <div className="dotted-bg flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-4 py-10">
      <div className="w-full max-w-[430px]">
        <div className="mb-5 flex items-center justify-center gap-3">
          <BrandMark size={34} />
          <div className="leading-tight">
            <p className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink)]">LGU Laoag</p>
            <p className="text-[10.5px] text-[var(--ink-3)]">Zoning Encoding System</p>
          </div>
        </div>

        <div className="card overflow-hidden">
          {state.status === 'loading' ? (
            <div className="py-20 text-center">
              <Spinner size={20} className="mx-auto text-[var(--ink-3)]" />
              <p className="mt-3 text-[12px] text-[var(--ink-3)]">Checking the zoning records…</p>
            </div>
          ) : null}

          {state.status === 'valid' ? (
            <>
              <div className="border-b border-[var(--ok-border)] bg-[var(--ok-soft)] px-5 py-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--ok)] text-white">
                  <Check size={24} strokeWidth={2.4} />
                </div>
                <p className="mt-3 text-[16px] font-semibold text-[var(--ok)]">Valid document</p>
                <p className="mt-1 text-[11.5px] text-[var(--ink-2)]">Found in the LGU Laoag zoning records.</p>
              </div>
              <div>
                <Row label="Document type" value={state.data.moduleLabel || config?.label} />
                <Row label="Document no." value={state.data.docNo} />
                <Row label="Owner" value={state.data.owner} />
                <Row label="Date" value={formatDate(state.data.date)} />
                <Row label={state.data.module === 'lc' ? 'Decision' : 'Status'} value={state.data.status} />
              </div>
              <div className="border-t border-[var(--border)] bg-[var(--surface-2)] px-5 py-3">
                <p className="text-[10.5px] leading-relaxed text-[var(--ink-3)]">
                  Checked {formatDateTime(state.data.checkedAt)}. This page does not show payment details or internal
                  remarks.
                </p>
              </div>
            </>
          ) : null}

          {state.status === 'draft' ? (
            <>
              <div className="border-b border-[var(--warn-border)] bg-[var(--warn-soft)] px-5 py-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--warn)] text-white">
                  <ShieldX size={23} strokeWidth={2} />
                </div>
                <p className="mt-3 text-[16px] font-semibold text-[var(--warn)]">Not valid yet</p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                  {state.data.message || 'This record is still a draft.'}
                </p>
              </div>
              <div className="px-5 py-5 text-center text-[11.5px] leading-relaxed text-[var(--ink-3)]">
                Only a completed record is a valid document. Ask the Zoning Office to finish and complete this record
                before relying on it.
              </div>
            </>
          ) : null}

          {state.status === 'missing' ? (
            <>
              <div className="border-b border-[var(--danger-border)] bg-[var(--danger-soft)] px-5 py-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--danger)] text-white">
                  <ShieldX size={23} strokeWidth={2} />
                </div>
                <p className="mt-3 text-[16px] font-semibold text-[var(--danger)]">Document not found</p>
                <p className="mt-1 text-[11.5px] text-[var(--ink-2)]">
                  {state.message || 'This record is not in the LGU Laoag zoning records.'}
                </p>
              </div>
              <div className="px-5 py-5 text-center text-[11.5px] leading-relaxed text-[var(--ink-3)]">
                Check the document number, or confirm the record with the Zoning Office before relying on this
                document.
              </div>
            </>
          ) : null}

          {state.status === 'lan' ? (
            <>
              <div className="border-b border-[var(--border)] bg-[var(--surface-2)] px-5 py-7 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)]">
                  <WifiOff size={21} strokeWidth={1.8} />
                </div>
                <p className="mt-3 text-[15px] font-semibold">Verification is limited to the office network</p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                  {state.message || 'Open this link from a computer or phone connected to the LGU Laoag network.'}
                </p>
              </div>
              <div className="px-5 py-5 text-center text-[11.5px] leading-relaxed text-[var(--ink-3)]">
                The plain-text summary in the QR code still lists the document number, owner and date.
              </div>
            </>
          ) : null}
        </div>

        <p className="mt-5 text-center text-[10.5px] leading-relaxed text-[var(--ink-3)]">
          Official verification page · LGU Laoag, Laoag City, Ilocos Norte
        </p>
      </div>
    </div>
  )
}
