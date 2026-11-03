import { Link } from 'react-router-dom'
import { Copy, Download, Printer } from 'lucide-react'
import { Badge, SectionCard } from './ui.jsx'
import { useToast } from '../lib/toast.jsx'
import { downloadQrImage } from '../lib/qr.js'

export default function QrPanel({ qr, docNo, moduleKey, recordId, draft = false, qrGenerationMode = 'on_complete' }) {
  const toast = useToast()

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

  if (draft && qrGenerationMode !== 'during_draft') {
    return (
      <SectionCard title="QR code" description="Available once the record is complete.">
        <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)] px-3.5 py-8 text-center">
          <p className="text-[13.5px] font-medium text-[var(--ink-2)]">QR available once completed</p>
          <p className="mx-auto mt-1 max-w-[34ch] text-[12.5px] leading-relaxed text-[var(--ink-3)]">
            A draft is not a valid document. Mark it complete to generate the verification code and print label, or
            enable <span className="font-medium">During drafting</span> in the form.
          </p>
        </div>
      </SectionCard>
    )
  }

  if (draft) {
    return (
      <SectionCard
        title="QR code"
        description="Draft locator. This code does not make the record valid."
        actions={<Badge tone="warn">DRAFT</Badge>}
      >
        <div className="flex justify-center rounded-lg border border-[var(--warn-border)] bg-white p-3">
          {qr?.dataUrl ? (
            <img src={qr.dataUrl} alt="Draft QR code" className="h-[188px] w-[188px]" />
          ) : (
            <div className="skeleton h-[188px] w-[188px]" />
          )}
        </div>
        <p className="mt-3 rounded-md bg-[var(--warn-soft)] px-2.5 py-2 text-center text-[12px] leading-relaxed text-[var(--warn)]">
          This QR does not indicate an approved or valid document.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={download} disabled={!qr?.dataUrl}>
            <Download size={13} /> PNG
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={copy} disabled={!qr?.content}>
            <Copy size={13} /> Copy
          </button>
          <Link to={`/print/${moduleKey}/${recordId}`} className="btn btn-secondary btn-sm col-span-2">
            <Printer size={13} /> Print draft label
          </Link>
        </div>
      </SectionCard>
    )
  }

  return (
    <SectionCard title="QR code" description="Scan to open the staff verification page.">
      <div className="flex justify-center rounded-lg border border-[var(--border)] bg-white p-3">
        {qr?.dataUrl ? (
          <img src={qr.dataUrl} alt={`QR code for ${docNo}`} className="h-[188px] w-[188px]" />
        ) : (
          <div className="skeleton h-[188px] w-[188px]" />
        )}
      </div>
      <p className="mt-3 break-words text-center text-[11.5px] leading-relaxed text-[var(--ink-3)]">
        {qr?.content ? 'Contains the verification link and a plain-text summary for scans outside the network.' : 'Generating…'}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={download} disabled={!qr?.dataUrl}>
          <Download size={13} /> PNG
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={copy} disabled={!qr?.content}>
          <Copy size={13} /> Copy
        </button>
        <Link to={`/print/${moduleKey}/${recordId}`} className="btn btn-secondary btn-sm col-span-2">
          <Printer size={13} /> Print label
        </Link>
      </div>
    </SectionCard>
  )
}
