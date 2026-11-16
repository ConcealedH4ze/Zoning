import { useEffect, useRef, useState } from 'react'
import { Download, QrCode, Upload } from 'lucide-react'
import { api, downloadFile, saveBlob } from '../lib/api.js'
import { useToast } from '../lib/toast.jsx'
import { Alert, Button, Field, Input, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'
import { MODULES } from '../modules.js'
import { formatDateTime } from '../lib/format.js'

const MODULE_KEYS = ['lc', 'zc', 'op']

export default function PrintSettings() {
  const toast = useToast()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [active, setActive] = useState('lc')
  const [offsets, setOffsets] = useState({})
  const [busy, setBusy] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const fileRef = useRef(null)

  useEffect(() => {
    let alive = true
    api
      .get('/printing/layouts')
      .then((result) => {
        if (!alive) return
        setData(result)
        setOffsets(
          Object.fromEntries(
            result.printers.map((printer) => [
              printer.id,
              { offset_x_mm: printer.offset_x_mm, offset_y_mm: printer.offset_y_mm, name: printer.name },
            ]),
          ),
        )
      })
      .catch((requestError) => alive && setError(requestError.message))
    return () => {
      alive = false
    }
  }, [reloadKey])

  const layout = data?.layouts.find((item) => item.kind === active)

  const savePrinter = async (printer) => {
    const values = offsets[printer.id] || {}
    setBusy(`printer-${printer.id}`)
    try {
      await api.patch(`/printing/printers/${printer.id}`, {
        name: values.name,
        offset_x_mm: values.offset_x_mm,
        offset_y_mm: values.offset_y_mm,
      })
      toast(`Saved the offsets for ${values.name || printer.name}.`, 'success')
      setReloadKey((value) => value + 1)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const uploadBackground = async (event) => {
    event.preventDefault()
    const file = fileRef.current?.files?.[0]
    if (!file) {
      toast('Choose an image of the blank form first.', 'error')
      return
    }
    const form = new FormData()
    form.append('background', file)
    setBusy('background')
    try {
      await api.upload(`/printing/layouts/${active}/background`, form)
      toast('Form image uploaded. It is preview-only and never printed.', 'success')
      if (fileRef.current) fileRef.current.value = ''
      setReloadKey((value) => value + 1)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const bulkQr = async () => {
    setBusy('bulk')
    try {
      const result = await downloadFile(`/qr/bulk${active ? `?module=${active}` : ''}`)
      saveBlob(result.blob, result.filename || 'QR_codes.zip')
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  if (error) return <Alert tone="danger" title="Printing settings could not be opened">{error}</Alert>
  if (!data) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-7 w-56" />
        <SkeletonBlock className="h-72 w-full" />
      </div>
    )
  }

  return (
    <div className="page-in">
      <PageHeader
        eyebrow="Printing"
        title="Certificate layouts and printers"
        description="One office-wide template per document type. What the Zoning Administrator saves here is the layout every encoder, monitoring staff member and ZA prints with. Coordinates are millimetres from the top-left of the paper; print the calibration sheet at 100% and correct the printer offset rather than every field."
        actions={
          <Button variant="secondary" onClick={bulkQr} loading={busy === 'bulk'}>
            <QrCode size={14} /> QR codes (.zip)
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {MODULE_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={`btn ${active === key ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setActive(key)}
          >
            {MODULES[key].label}
          </button>
        ))}
      </div>

      {layout ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <SectionCard
            title={`${MODULES[layout.kind].label} layout`}
            description={`Page ${layout.pageWidthMm} × ${layout.pageHeightMm} mm`}
          >
            <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
              <table className="table">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th className="text-right">x</th>
                    <th className="text-right">y</th>
                    <th className="text-right">width</th>
                    <th className="text-right">pt</th>
                  </tr>
                </thead>
                <tbody>
                  {layout.fields.map((field, index) => (
                    <tr key={`${field.key}-${index}`}>
                      <td>
                        <p className="font-medium">{field.label}</p>
                        <p className="text-[11.5px] text-[var(--ink-3)]">
                          {field.key}
                          {field.wrap ? ' · wraps' : ''}
                          {field.za ? ' · ZA only' : ''}
                        </p>
                      </td>
                      <td className="text-right tabular-nums">{Number(field.x).toFixed(2)}</td>
                      <td className="text-right tabular-nums">{Number(field.y).toFixed(2)}</td>
                      <td className="text-right tabular-nums">{Number(field.width).toFixed(2)}</td>
                      <td className="text-right tabular-nums">{Number(field.size).toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[12px] text-[var(--ink-3)]">
              Open any record and choose Certificate to move a field inline or print. Only the Zoning Administrator can change
              printer offsets.
            </p>

            <form className="mt-4 flex flex-wrap items-end gap-2 border-t border-[var(--border)] pt-4" onSubmit={uploadBackground}>
              <Field label="Blank form image" htmlFor="form-image" hint="PNG, JPEG or WebP. Preview only, never printed.">
                <input ref={fileRef} id="form-image" type="file" accept="image/png,image/jpeg,image/webp" className="input" />
              </Field>
              <Button type="submit" variant="secondary" loading={busy === 'background'}>
                <Upload size={14} /> Upload image
              </Button>
            </form>
          </SectionCard>

          <aside className="space-y-4">
            {data.printers.map((printer) => (
              <SectionCard key={printer.id} title={printer.name} description={printer.is_default ? 'Default printer' : ''}>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="X offset (mm)" htmlFor={`x-${printer.id}`}>
                    <Input
                      id={`x-${printer.id}`}
                      inputMode="decimal"
                      value={offsets[printer.id]?.offset_x_mm ?? ''}
                      onChange={(event) =>
                        setOffsets((current) => ({
                          ...current,
                          [printer.id]: { ...current[printer.id], offset_x_mm: event.target.value },
                        }))
                      }
                    />
                  </Field>
                  <Field label="Y offset (mm)" htmlFor={`y-${printer.id}`}>
                    <Input
                      id={`y-${printer.id}`}
                      inputMode="decimal"
                      value={offsets[printer.id]?.offset_y_mm ?? ''}
                      onChange={(event) =>
                        setOffsets((current) => ({
                          ...current,
                          [printer.id]: { ...current[printer.id], offset_y_mm: event.target.value },
                        }))
                      }
                    />
                  </Field>
                </div>
                <Button
                  className="mt-3"
                  variant="secondary"
                  onClick={() => savePrinter(printer)}
                  loading={busy === `printer-${printer.id}`}
                  disabled={!data.canManage}
                >
                  Save offsets
                </Button>
                {!data.canManage ? (
                  <p className="mt-2 text-[12px] text-[var(--ink-3)]">Only the Zoning Administrator can change printer offsets.</p>
                ) : null}
              </SectionCard>
            ))}

            {data.logs?.length ? (
              <SectionCard title="Recent prints" description="Who printed what, with the layout used at the time.">
                <ul className="space-y-2 text-[12.5px]">
                  {data.logs.map((log) => (
                    <li key={log.id} className="border-b border-[var(--border)] pb-2 last:border-0">
                      <p className="font-medium">
                        {String(log.module).toUpperCase()} record #{log.record_id}
                        {log.is_reprint ? ' · reprint' : ''}
                      </p>
                      <p className="text-[var(--ink-3)]">
                        {formatDateTime(log.printed_at)} · {log.printed_by_name || '—'} · {log.printer_name}
                        {log.reason ? ` — “${log.reason}”` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            ) : null}

            <SectionCard title="Bulk QR codes" description={`Download every active ${MODULES[active].short} code as PNG files in a ZIP.`}>
              <Button variant="secondary" onClick={bulkQr} loading={busy === 'bulk'}>
                <Download size={14} /> Download ZIP
              </Button>
            </SectionCard>
          </aside>
        </div>
      ) : null}
    </div>
  )
}
