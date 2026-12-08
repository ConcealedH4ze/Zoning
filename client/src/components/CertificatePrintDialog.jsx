import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Printer } from 'lucide-react'
import { api, downloadFile, downloadFilePost, saveBlob } from '../lib/api.js'
import { useToast } from '../lib/toast.jsx'
import { cx } from '../lib/format.js'
import { Alert, Button, Select, SkeletonBlock, Spinner } from './ui.jsx'
import { Modal } from './Modal.jsx'
import { MODULES } from '../modules.js'
import { formatDate } from '../lib/format.js'

export default function CertificatePrintDialog({ open, onClose, moduleKey, recordId, onPrinted }) {
  const config = MODULES[moduleKey]
  const toast = useToast()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [overrides, setOverrides] = useState({})
  const [pdfUrl, setPdfUrl] = useState('')
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfError, setPdfError] = useState('')

  const supportsDocument = moduleKey === 'lc' || moduleKey === 'zc'

  useEffect(() => {
    if (!open) return undefined
    let alive = true
    setError('')
    api
      .get(`/printing/${moduleKey}/${recordId}/preview`)
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((requestError) => alive && setError(requestError.message))
    return () => {
      alive = false
    }
  }, [open, moduleKey, recordId, reloadKey])

  useEffect(() => {
    if (!open) return
    setOverrides({})
    setPdfUrl('')
    setPdfError('')
  }, [open, moduleKey, recordId])

  useEffect(
    () => () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl)
    },
    [pdfUrl],
  )

  const printCount = data?.printCount || 0
  const isReprint = printCount > 0
  const record = data?.record
  const canTune = Boolean(data?.canTune)
  const documentInfo = data?.document || null

  const requiredSlots = documentInfo?.slots?.filter((slot) => slot.required) || []
  const unresolved = requiredSlots.filter((slot) => !slot.term && !overrides[slot.slot])
  const decisionBlocked = Boolean(documentInfo?.blockers?.some((entry) => /LC Decision/i.test(entry)))
  const documentReady = Boolean(documentInfo) && !decisionBlocked && unresolved.length === 0
  const canPrintNow = Boolean(data) && (!supportsDocument || documentReady)

  const optionFor = useMemo(() => {
    const map = new Map()
    for (const entry of documentInfo?.options || []) map.set(entry.slot, entry)
    return map
  }, [documentInfo])

  useEffect(() => {
    if (!open || !data || !supportsDocument || !documentReady) {
      setPdfUrl('')
      setPdfError('')
      setPdfBusy(false)
      return undefined
    }
    let alive = true
    let createdUrl = ''
    const params = new URLSearchParams()
    for (const [slot, value] of Object.entries(overrides)) {
      if (value) params.set(slot, value)
    }
    const query = params.toString()
    setPdfBusy(true)
    setPdfError('')
    downloadFile(`/printing/${moduleKey}/${recordId}/preview.pdf${query ? `?${query}` : ''}`)
      .then(({ blob }) => {
        if (!alive) return
        createdUrl = URL.createObjectURL(blob)
        setPdfUrl(createdUrl)
      })
      .catch((requestError) => {
        if (alive) setPdfError(requestError.message)
      })
      .finally(() => {
        if (alive) setPdfBusy(false)
      })
    return () => {
      alive = false
      if (createdUrl) URL.revokeObjectURL(createdUrl)
    }
  }, [open, data, supportsDocument, documentReady, moduleKey, recordId, overrides])

  const print = async () => {
    setBusy('pdf')
    try {
      const body = { mode: supportsDocument ? 'document' : 'full' }
      if (supportsDocument) {
        body.signatories = Object.fromEntries(
          Object.entries(overrides).filter(([, value]) => Boolean(value)),
        )
      }
      const result = await downloadFilePost(`/printing/${moduleKey}/${recordId}/pdf`, body)
      saveBlob(result.blob, result.filename)
      toast('The certificate PDF is ready.', 'success')
      setReloadKey((value) => value + 1)
      onPrinted?.()
    } catch (requestError) {
      toast(requestError.message, 'error')
      if (requestError.status === 409) setReloadKey((value) => value + 1)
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
          ? `${config.label} · ${
              supportsDocument && documentInfo
                ? `${documentInfo.page.widthMm} × ${documentInfo.page.heightMm} mm`
                : `${data.layout.pageWidthMm} × ${data.layout.pageHeightMm} mm`
            }`
          : 'Preparing the certificate…'
      }
      width="max-w-[1200px]"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            onClick={print}
            loading={busy === 'pdf'}
            disabled={!canPrintNow}
            title={!canPrintNow ? 'Resolve the signatory or the LC decision first.' : undefined}
          >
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
              {supportsDocument ? (
                <div className="pdf-stage overflow-hidden rounded border border-[var(--border)] bg-white">
                  {pdfError ? (
                    <div className="p-3">
                      <Alert tone="danger" title="The certificate cannot be printed yet">
                        {pdfError}
                      </Alert>
                    </div>
                  ) : (
                    <>
                      {pdfUrl ? (
                        <iframe
                          key={pdfUrl}
                          title="Full certificate preview"
                          src={pdfUrl}
                          className="h-[70vh] w-full"
                        />
                      ) : (
                        <div className="grid h-[70vh] w-full place-items-center bg-white">
                          <div className="pdf-veil-card">
                            <Spinner size={14} /> Rendering the certificate…
                          </div>
                        </div>
                      )}
                      {pdfUrl ? (
                        <div className={cx('pdf-veil', pdfBusy && 'is-busy')} aria-hidden={!pdfBusy}>
                          <div className="pdf-veil-card">
                            <Spinner size={14} />
                            <span>Updating preview…</span>
                            <span className="pdf-progress" />
                          </div>
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              ) : (
                <div className="rounded border border-[var(--border)] bg-white p-6 text-center text-[13px] text-[var(--ink-2)]">
                  Click <strong>{isReprint ? 'Reprint PDF' : 'Print PDF'}</strong> to generate the {config.label} PDF.
                </div>
              )}
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--ink-3)]">
              {supportsDocument
                ? 'This preview is the actual PDF. Print at 100%, no fit-to-page. The signatories are resolved from the certificate date, and every print records them in the print log.'
                : 'Print at 100%, no fit-to-page.'}
            </p>
          </div>

          <div className="space-y-3">
            {documentInfo ? (
              <section className="rounded-lg border border-[var(--border)] p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-[12.5px] font-medium text-[var(--ink-2)]">Signatories</p>
                  <p className="text-[11px] text-[var(--ink-3)]">as of {formatDate(documentInfo.date)}</p>
                </div>

                {decisionBlocked || unresolved.length ? (
                  <Alert tone="danger" title="Cannot print yet" className="mt-2">
                    <ul className="list-disc space-y-1 pl-4">
                      {decisionBlocked ? (
                        <li>Set the LC Decision (Granted or Denied) before printing the full certificate.</li>
                      ) : null}
                      {unresolved.map((slot) => (
                        <li key={`unresolved-${slot.slot}`}>
                          {slot.hasDraft
                            ? `No active ${slot.officeLabel} for ${formatDate(documentInfo.date)} — activate the draft in Signatories.`
                            : `No ${slot.officeLabel} is on file for ${formatDate(documentInfo.date)}.`}
                        </li>
                      ))}
                    </ul>
                    {canTune && unresolved.length ? (
                      <div className="mt-2">
                        <Link to="/signatories" onClick={onClose} className="btn btn-secondary btn-sm">
                          Open Signatories
                        </Link>
                      </div>
                    ) : null}
                  </Alert>
                ) : null}

                <div className="mt-2 space-y-2">
                  {documentInfo.slots.map((slot) => (
                    <div key={slot.slot} className="rounded border border-[var(--border)] p-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)]">
                        {slot.label}
                      </p>
                      {slot.term ? (
                        <>
                          <p className="mt-0.5 text-[12.5px] font-medium">{slot.term.fullName}</p>
                          <p className="text-[11.5px] text-[var(--ink-2)]">{slot.term.position}</p>
                          {slot.overridden ? (
                            <p className="text-[11px] text-[var(--accent)]">ZA chose this term for this print</p>
                          ) : null}
                        </>
                      ) : (
                        <p className="mt-0.5 text-[12px] text-[var(--danger)]">
                          {slot.hasDraft ? 'Draft term waiting in Signatories — activate it first.' : 'No term on file for this date.'}
                        </p>
                      )}
                      {canTune && optionFor.get(slot.slot)?.terms?.length ? (
                        <Select
                          className="mt-1.5"
                          value={overrides[slot.slot] || ''}
                          onChange={(event) =>
                            setOverrides((current) => ({ ...current, [slot.slot]: event.target.value }))
                          }
                        >
                          <option value="">As of {formatDate(documentInfo.date)}</option>
                          {optionFor.get(slot.slot).terms.map((term) => (
                            <option key={term.id} value={term.id}>
                              {term.fullName} — {term.position} ({term.effectiveFrom}
                              {term.effectiveTo ? ` – ${term.effectiveTo}` : ''})
                            </option>
                          ))}
                        </Select>
                      ) : null}
                    </div>
                  ))}
                </div>

                {!canTune && unresolved.length ? (
                  <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--ink-3)]">
                    Ask the Zoning Administrator to add or activate the signatory term for this date.
                  </p>
                ) : null}

                {documentInfo.warnings?.length ? (
                  <Alert tone="warn" title="Check before printing" className="mt-2">
                    <ul className="list-disc space-y-1 pl-4">
                      {documentInfo.warnings.map((entry, index) => (
                        <li key={`warning-${index}`}>{entry}</li>
                      ))}
                    </ul>
                  </Alert>
                ) : null}
              </section>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  )
}
