import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Printer, QrCode, RefreshCw } from 'lucide-react'
import { api } from '../lib/api.js'
import { useToast } from '../lib/toast.jsx'
import { downloadQrImage } from '../lib/qr.js'
import { Badge, Button, Spinner } from './ui.jsx'
import { cx } from '../lib/format.js'

const OPTIONS = [
  {
    value: 'on_complete',
    label: 'When completed',
    hint: 'Generate the QR code when this record is marked complete.',
  },
  {
    value: 'during_draft',
    label: 'During drafting',
    hint: 'Make a QR code available while this record is still a draft. The QR will not make the record valid.',
  },
]

function DraftQrPreview({ moduleKey, recordId, docNo }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState({ status: 'idle' })

  const load = async () => {
    setState({ status: 'loading' })
    try {
      const qr = await api.get(`/${moduleKey}/${recordId}/qr`)
      setState({ status: 'ready', qr })
    } catch (error) {
      setState({ status: 'error', message: error.message || 'The QR code could not be generated.' })
    }
  }

  useEffect(() => {
    if (open && state.status === 'idle') load()
    // Only load again when the preview is opened for the first time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink-2)]">
          <QrCode size={14} /> Draft QR preview
        </p>
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={open}
          onClick={() => {
            if (!open) load()
            setOpen((value) => !value)
          }}
        >
          {open ? 'Hide preview' : 'Show preview'}
        </Button>
      </div>

      {open ? (
        <div className="mt-3 rounded-lg border border-[var(--warn-border)] bg-[var(--surface)] p-3">
          {state.status === 'loading' ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--ink-3)]">
              <Spinner size={14} /> Generating the draft QR code…
            </div>
          ) : null}

          {state.status === 'error' ? (
            <div className="py-4 text-center">
              <p className="text-[13px] text-[var(--danger)]">{state.message}</p>
              <Button size="sm" variant="secondary" className="mt-3" onClick={load}>
                <RefreshCw size={13} /> Retry
              </Button>
            </div>
          ) : null}

          {state.status === 'ready' ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
              <div className="mx-auto shrink-0 rounded-md border border-[var(--border)] bg-white p-2 sm:mx-0">
                {state.qr?.dataUrl ? (
                  <img src={state.qr.dataUrl} alt="Draft QR code" className="h-[132px] w-[132px]" />
                ) : (
                  <div className="skeleton h-[132px] w-[132px]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <Badge tone="warn">DRAFT</Badge>
                <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--warn)]">
                  This QR does not indicate an approved or valid document.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      downloadQrImage(state.qr?.dataUrl, docNo, { draft: true })
                      toast('Draft QR image downloaded.', 'info')
                    }}
                    disabled={!state.qr?.dataUrl}
                  >
                    <Download size={13} /> Download PNG
                  </Button>
                  <Link to={`/print/${moduleKey}/${recordId}`} className="btn btn-secondary btn-sm">
                    <Printer size={13} /> Print draft label
                  </Link>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Two-option QR preference for the record forms. It is a preference only: the
 * record stays a draft until someone marks it complete.
 */
export default function QrPreference({ value, onChange, moduleKey, recordId, status, docNo }) {
  const mode = value || 'on_complete'
  const isDraft = status === 'draft'

  return (
    <fieldset>
      <legend className="label">QR code generation</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {OPTIONS.map((option) => {
          const selected = mode === option.value
          return (
            <label
              key={option.value}
              className={cx(
                'flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors',
                selected
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]',
              )}
            >
              <input
                type="radio"
                name={`qr-generation-mode-${moduleKey}`}
                value={option.value}
                checked={selected}
                onChange={() => onChange(option.value)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span className="min-w-0">
                <span className="block text-[13.5px] font-medium text-[var(--ink)]">{option.label}</span>
                <span className="mt-0.5 block text-[12.5px] leading-relaxed text-[var(--ink-3)]">{option.hint}</span>
              </span>
            </label>
          )
        })}
      </div>

      <p className="hint">
        A QR code only locates the verification page. The record stays a draft until it is explicitly marked complete.
      </p>

      {mode === 'during_draft' && !recordId ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--warn)]">
          <QrCode size={14} className="mt-0.5 shrink-0" />
          QR will be available after this draft is saved.
        </p>
      ) : null}

      {mode === 'during_draft' && recordId && isDraft ? (
        <div className="mt-3">
          <DraftQrPreview key={recordId} moduleKey={moduleKey} recordId={recordId} docNo={docNo} />
        </div>
      ) : null}

      {mode === 'during_draft' && recordId && status === 'complete' ? (
        <p className="mt-3 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
          This record is complete. View the QR code and print label on the{' '}
          <Link to={`/${moduleKey}/${recordId}`} className="font-medium text-[var(--accent)] hover:underline">
            record page
          </Link>
          .
        </p>
      ) : null}
    </fieldset>
  )
}
