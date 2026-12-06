import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, Download, Link2, Printer, RotateCw, ShieldOff } from 'lucide-react'
import { api } from '../lib/api.js'
import { Badge, SectionCard } from './ui.jsx'
import { useToast } from '../lib/toast.jsx'
import { downloadQrImage } from '../lib/qr.js'

export default function QrPanel({
  qr,
  docNo,
  moduleKey,
  recordId,
  draft = false,
  canRevoke = false,
  canPrintLabel = true,
  onChanged,
}) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState('')
  const [confirming, setConfirming] = useState('')

  const download = () => {
    if (!qr?.dataUrl) return
    downloadQrImage(qr.dataUrl, docNo, { draft })
  }

  const copy = async () => {
    if (!qr?.content) return
    try {
      await navigator.clipboard.writeText(qr.content)
      toast('QR content copied to the clipboard.', 'info')
    } catch {
      const area = document.createElement('textarea')
      area.value = qr.content
      document.body.appendChild(area)
      area.select()
      try {
        document.execCommand('copy')
        toast('QR content copied to the clipboard.', 'info')
      } catch {
        toast('Copying is blocked by this browser.', 'error')
      }
      area.remove()
    }
  }

  const revoke = async () => {
    setBusy('revoke')
    try {
      await api.post(`/qr/${moduleKey}/${recordId}/revoke`, { reason })
      toast('The QR code is withdrawn. Scanning it now shows a withdrawn notice.', 'success')
      setReason('')
      setConfirming('')
      onChanged?.()
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const replace = async () => {
    setBusy('replace')
    try {
      await api.post(`/qr/${moduleKey}/${recordId}/replace`, { reason: reason || 'Reissued a new QR code.' })
      toast('A new QR code was issued. The old one now reports that it was replaced.', 'success')
      setReason('')
      setConfirming('')
      onChanged?.()
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const statusBadge = draft ? (
    <Badge tone="warn">Scans as Not valid yet</Badge>
  ) : qr?.status === 'revoked' ? (
    <Badge tone="danger">Withdrawn</Badge>
  ) : qr?.status === 'superseded' ? (
    <Badge tone="warn">Replaced</Badge>
  ) : null

  return (
    <SectionCard
      title="QR code"
      description={
        draft
          ? 'Draft locator. This code does not make the record valid.'
          : 'Scan to open the public verification page.'
      }
      actions={statusBadge}
    >
      <div className="flex justify-center rounded-lg border border-[var(--border)] bg-white p-3">
        {qr?.dataUrl ? (
          <img src={qr.dataUrl} alt={`QR code for ${docNo}`} className="h-[188px] w-[188px]" />
        ) : (
          <div className="skeleton h-[188px] w-[188px]" />
        )}
      </div>
      {qr?.content && !/^https?:\/\//i.test(qr.content) ? (
        <p className="mt-1 rounded-md bg-[var(--warn-soft)] px-2.5 py-2 text-center text-[11.5px] leading-relaxed text-[var(--warn)]">
          This QR code does not start with http:// or https://, so a phone will copy it as text instead of opening the
          verification page. Set BASE_URL in .env to a full address (e.g. http://192.168.1.20:8080) or leave it blank
          to auto-detect, then restart.
        </p>
      ) : qr?.content && /\/\/(localhost|127\.)/.test(qr.content) ? (
        <p className="mt-1 rounded-md bg-[var(--warn-soft)] px-2.5 py-2 text-center text-[11.5px] leading-relaxed text-[var(--warn)]">
          This link points at localhost, so a phone cannot open it. Set BASE_URL in .env to this server's LAN address
          and restart.
        </p>
      ) : null}
      {draft ? (
        <p className="mt-3 rounded-md bg-[var(--warn-soft)] px-2.5 py-2 text-center text-[12px] leading-relaxed text-[var(--warn)]">
          This QR does not indicate an approved or valid document.
        </p>
      ) : null}

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={download} disabled={!qr?.dataUrl}>
          <Download size={13} /> PNG
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={copy} disabled={!qr?.content}>
          <Copy size={13} /> Copy
        </button>
        {canPrintLabel ? (
          <Link to={`/print/${moduleKey}/${recordId}`} className="btn btn-secondary btn-sm">
            <Printer size={13} /> Print label
          </Link>
        ) : null}
        {qr?.token ? (
          <a href={`/v/${qr.token}`} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
            <Link2 size={13} /> Open link
          </a>
        ) : null}
      </div>

      {canRevoke && !draft ? (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <p className="text-[12px] font-medium text-[var(--ink-2)]">Reissue or withdraw</p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--ink-3)]">
            Withdrawing keeps the record and its history; the printed code simply stops verifying. Reissuing creates a new
            code and marks this one replaced.
          </p>
          {confirming ? (
            <div className="mt-2 space-y-2">
              <input
                className="input h-9 text-[12.5px]"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={`Reason to ${confirming === 'revoke' ? 'withdraw' : 'reissue'}`}
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  className={`btn ${confirming === 'revoke' ? 'btn-danger' : 'btn-primary'} btn-sm flex-1`}
                  onClick={confirming === 'revoke' ? revoke : replace}
                  disabled={busy !== '' || (confirming === 'revoke' && reason.trim().length < 3)}
                >
                  {confirming === 'revoke' ? <ShieldOff size={13} /> : <RotateCw size={13} />}
                  {busy ? 'Working…' : confirming === 'revoke' ? 'Withdraw code' : 'Issue new code'}
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirming('')} disabled={busy !== ''}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn btn-secondary btn-sm flex-1" onClick={() => setConfirming('replace')}>
                <RotateCw size={13} /> Reissue
              </button>
              <button type="button" className="btn btn-secondary btn-sm flex-1" onClick={() => setConfirming('revoke')}>
                <ShieldOff size={13} /> Withdraw
              </button>
            </div>
          )}
        </div>
      ) : null}
    </SectionCard>
  )
}
