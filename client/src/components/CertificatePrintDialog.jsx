import { useEffect, useMemo, useState } from 'react'
import { Printer, Ruler, Save } from 'lucide-react'
import { api, downloadFile, downloadFilePost, saveBlob } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { Alert, Button, Field, Input, Select, SkeletonBlock } from './ui.jsx'
import { Modal } from './Modal.jsx'
import { MODULES } from '../modules.js'
import { formatDateTime } from '../lib/format.js'

export default function CertificatePrintDialog({ open, onClose, moduleKey, recordId, onPrinted }) {
  const config = MODULES[moduleKey]
  const toast = useToast()
  const { user } = useAuth()
  const isZa = user?.role === 'za'
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [printerId, setPrinterId] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState('')
  const [edits, setEdits] = useState({})
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!open) return undefined
    let alive = true
    setError('')
    api
      .get(`/printing/${moduleKey}/${recordId}/preview${printerId ? `?printer=${printerId}` : ''}`)
      .then((result) => {
        if (!alive) return
        setData(result)
        if (!printerId) setPrinterId(String(result.printer.id))
      })
      .catch((requestError) => alive && setError(requestError.message))
    return () => {
      alive = false
    }
  }, [open, moduleKey, recordId, printerId, reloadKey])

  const background = data?.hasBackground ? `/api/printing/layouts/${moduleKey}/background` : ''
  const printCount = data?.printCount || 0
  const isReprint = printCount > 0
  const record = data?.record

  const pageStyle = useMemo(
    () => ({
      aspectRatio: `${data?.layout?.pageWidthMm || 210} / ${data?.layout?.pageHeightMm || 297}`,
      position: 'relative',
      background: '#fff',
      width: '100%',
      boxShadow: '0 8px 26px rgba(28,27,23,.12)',
      overflow: 'hidden',
    }),
    [data],
  )

  const print = async () => {
    setBusy('pdf')
    try {
      const result = await downloadFilePost(`/printing/${moduleKey}/${recordId}/pdf`, { printer: printerId, reason })
      saveBlob(result.blob, result.filename)
      toast('The certificate PDF is ready.', 'success')
      setReloadKey((value) => value + 1)
      onPrinted?.()
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const calibration = async () => {
    setBusy('calibration')
    try {
      const result = await downloadFile(`/printing/${moduleKey}/${recordId}/calibration?printer=${printerId}`)
      saveBlob(result.blob, result.filename || `calibration-${moduleKey}.pdf`)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const saveField = async (index) => {
    const patch = edits[index]
    if (!patch) return
    setBusy(`field-${index}`)
    try {
      await api.patch(`/printing/layouts/${moduleKey}/fields/${index}`, patch)
      toast('Field position saved.', 'success')
      setEdits((current) => ({ ...current, [index]: undefined }))
      setReloadKey((value) => value + 1)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={record?.doc_no ? `Print certificate — ${record.doc_no}` : 'Print certificate'}
      description={
        data
          ? `${config.label} · ${data.printer.name} · page ${data.layout.pageWidthMm} × ${data.layout.pageHeightMm} mm`
          : 'Preparing the certificate…'
      }
      width="max-w-[1200px]"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button variant="secondary" onClick={calibration} loading={busy === 'calibration'}>
            <Ruler size={14} /> Calibration sheet
          </Button>
          <Button variant="primary" onClick={print} loading={busy === 'pdf'} disabled={!data || (isReprint && !isZa)}>
            <Printer size={15} /> {isReprint ? 'Reprint PDF' : 'Print PDF'}
          </Button>
        </>
      }
    >
      {error ? (
        <Alert tone="danger" title="The print preview could not be opened">
          {error}
        </Alert>
      ) : !data ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <SkeletonBlock className="h-[460px] w-full" />
          <SkeletonBlock className="h-[300px] w-full" />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
              <div style={pageStyle}>
                {background ? (
                  <img
                    src={background}
                    alt="Blank form"
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
                  />
                ) : (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'grid',
                      placeContent: 'center',
                      color: 'var(--ink-3)',
                      fontSize: 12,
                      textAlign: 'center',
                      backgroundImage:
                        'linear-gradient(var(--border) 1px, transparent 1px), linear-gradient(90deg, var(--border) 1px, transparent 1px)',
                      backgroundSize: '10% 10%',
                    }}
                  >
                    No form image uploaded — positions still apply.
                  </div>
                )}
                {data.fields.map((field) => (
                  <div
                    key={field.key}
                    title={`${field.label} · ${field.xMm} mm, ${field.yMm} mm`}
                    style={{
                      position: 'absolute',
                      ...field.style,
                      color: '#16324a',
                      lineHeight: 1.2,
                      overflow: 'hidden',
                      outline: field.isQr ? 'none' : '1px dashed rgba(13,90,73,.3)',
                      display: 'flex',
                      alignItems: 'flex-start',
                      padding: '0 1px',
                    }}
                  >
                    {field.isQr ? (
                      <img
                        src={`/api/qr/${moduleKey}/${recordId}/image`}
                        alt="QR code position"
                        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                      />
                    ) : (
                      field.value || <span style={{ color: '#b5bdc7', fontStyle: 'italic' }}>{field.label}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--ink-3)]">
              The PDF contains only the values and the QR code. Print at 100%, no fit-to-page. The form scan is a guide
              only and is never printed.
            </p>
          </div>

          <div className="space-y-3">
            <section className="rounded-lg border border-[var(--border)] p-3">
              <p className="text-[12.5px] font-medium text-[var(--ink-2)]">Printer</p>
              <Select className="mt-1.5" value={printerId} onChange={(event) => setPrinterId(event.target.value)}>
                {data.printers.map((printer) => (
                  <option key={printer.id} value={printer.id}>
                    {printer.name} (X {Number(printer.offset_x_mm).toFixed(2)}, Y {Number(printer.offset_y_mm).toFixed(2)})
                  </option>
                ))}
              </Select>
            </section>

            {isReprint ? (
              <Alert tone="warn" title={`Printed ${printCount} time${printCount === 1 ? '' : 's'} already`}>
                {data.lastPrint ? (
                  <p>
                    Last: {formatDateTime(data.lastPrint.printed_at)} by {data.lastPrint.printed_by_name || '—'}
                    {data.lastPrint.reason ? ` — “${data.lastPrint.reason}”` : ''}.
                  </p>
                ) : null}
                {isZa ? (
                  <Field label="Reason for reprint" htmlFor="cert-reprint-reason" required className="mt-2">
                    <Input
                      id="cert-reprint-reason"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="e.g. damaged copy, wrong paper feed, ZA request"
                    />
                  </Field>
                ) : (
                  <p className="mt-1">Only the Zoning Administrator can print it again.</p>
                )}
              </Alert>
            ) : null}

            {data.canTune ? (
            <section>
              <p className="text-[12.5px] font-medium text-[var(--ink-2)]">Fields <span className="font-normal text-[var(--ink-3)]">· office template</span></p>
              <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">Millimetres from the top-left, printer offset applied.</p>
              <div className="mt-2 max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                {data.fields.map((field, index) => (
                  <div key={field.key} className="rounded-lg border border-[var(--border)] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[12px] font-medium text-[var(--ink)]">{field.label}</p>
                      <span className="text-[11px] text-[var(--ink-3)]">
                        {field.xMm}, {field.yMm} · {field.widthMm} mm · {field.size} pt
                      </span>
                    </div>
                    {data.canTune ? (
                      <div className="mt-2 grid grid-cols-4 gap-1.5">
                        {['x', 'y', 'width', 'size'].map((name) => {
                          const current = edits[index]?.[name] ?? field[`${name}Mm`] ?? field.size
                          return (
                            <label key={name} className="block">
                              <span className="mb-0.5 block text-[10.5px] uppercase tracking-wide text-[var(--ink-3)]">
                                {name}
                              </span>
                              <Input
                                inputMode="decimal"
                                value={current ?? ''}
                                onChange={(event) =>
                                  setEdits((existing) => ({
                                    ...existing,
                                    [index]: { ...(existing[index] || {}), [name]: event.target.value },
                                  }))
                                }
                                className="h-8 px-1.5 text-[12px]"
                              />
                            </label>
                          )
                        })}
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm col-span-4 mt-1"
                          onClick={() => saveField(index)}
                          disabled={!edits[index]}
                        >
                          <Save size={12} /> Save position
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  )
}
