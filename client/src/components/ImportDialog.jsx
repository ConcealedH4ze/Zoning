import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react'
import { api } from '../lib/api.js'
import { useToast } from '../lib/toast.jsx'
import { Modal } from './Modal.jsx'
import { Alert, Button, Spinner } from './ui.jsx'
import { cx } from '../lib/format.js'

export default function ImportDialog({ open, onClose, moduleKey, module, onDone }) {
  const [step, setStep] = useState('file')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  const [mapping, setMapping] = useState({})
  const [result, setResult] = useState(null)
  const [fileName, setFileName] = useState('')
  const inputRef = useRef(null)
  const toast = useToast()

  useEffect(() => {
    if (!open) return
    setStep('file')
    setBusy(false)
    setError('')
    setPreview(null)
    setMapping({})
    setResult(null)
    setFileName('')
    if (inputRef.current) inputRef.current.value = ''
  }, [open])

  const readFile = async (file) => {
    if (!file) return
    setBusy(true)
    setError('')
    const formData = new FormData()
    formData.append('file', file)
    try {
      const data = await api.upload(`/${moduleKey}/import/preview`, formData)
      setPreview(data)
      setMapping(data.suggested || {})
      setFileName(file.name)
      setStep('map')
    } catch (requestError) {
      setError(requestError.message)
      if (inputRef.current) inputRef.current.value = ''
    } finally {
      setBusy(false)
    }
  }

  const changeSheet = async (sheet) => {
    if (!preview?.token) return
    setBusy(true)
    setError('')
    try {
      const data = await api.post(`/${moduleKey}/import/preview`, { token: preview.token, sheet })
      setPreview(data)
      setMapping(data.suggested || {})
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const commit = async () => {
    setBusy(true)
    setError('')
    try {
      const data = await api.post(`/${moduleKey}/import/commit`, {
        token: preview.token,
        sheet: preview.sheet,
        mapping,
      })
      setResult(data)
      setStep('result')
      if (data.imported > 0) {
        toast(`${data.imported} ${data.imported === 1 ? 'record' : 'records'} imported.`)
        onDone?.()
      }
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const fields = preview?.fields || []
  const missingRequired = fields.filter((field) => field.required && mapping[field.key] === undefined)
  const usedColumns = new Set(Object.values(mapping).filter((value) => value !== undefined && value !== null))

  const footer =
    step === 'file' ? (
      <Button variant="secondary" onClick={onClose} disabled={busy}>
        Cancel
      </Button>
    ) : step === 'map' ? (
      <>
        <Button variant="ghost" onClick={() => setStep('file')} disabled={busy}>
          Choose another file
        </Button>
        <Button
          variant="primary"
          onClick={commit}
          loading={busy}
          disabled={missingRequired.length > 0 || preview?.rowCount === 0}
        >
          Import {preview?.rowCount || 0} {preview?.rowCount === 1 ? 'row' : 'rows'}
        </Button>
      </>
    ) : (
      <>
        <Button variant="secondary" onClick={() => setStep('file')}>
          Import another file
        </Button>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </>
    )

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      width="max-w-3xl"
      title={
        step === 'file'
          ? `Import ${module.plural.toLowerCase()}`
          : step === 'map'
            ? 'Map the columns'
            : 'Import finished'
      }
      description={
        step === 'file'
          ? 'Bring in rows from the existing Excel file. Nothing is saved until you confirm the mapping.'
          : step === 'map'
            ? `${fileName} · sheet “${preview?.sheet}” · ${preview?.rowCount || 0} rows`
            : 'Review what was added. Rows with problems were left out and are listed below.'
      }
      footer={footer}
    >
      <div className="space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}

        {step === 'file' ? (
          <>
            <label
              className={cx(
                'flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)] px-6 py-10 text-center transition-colors hover:border-[var(--accent)]',
                busy && 'pointer-events-none opacity-60',
              )}
            >
              <span className="mb-3 grid h-11 w-11 place-items-center rounded-full bg-[var(--surface)] text-[var(--accent)] shadow-[var(--shadow-sm)]">
                {busy ? <Spinner size={18} /> : <FileSpreadsheet size={20} strokeWidth={1.7} />}
              </span>
              <span className="text-[14px] font-medium text-[var(--ink)]">
                {busy ? 'Reading the file…' : 'Choose an Excel file'}
              </span>
              <span className="mt-1 text-[12.5px] text-[var(--ink-3)]">.xlsx or .xlsm · up to 15 MB</span>
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xlsm"
                className="sr-only"
                onChange={(event) => readFile(event.target.files?.[0])}
              />
            </label>
            <ul className="space-y-1.5 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
              <li>· The header row is detected automatically; you can map each column in the next step.</li>
              <li>· Unknown barangays are added automatically; zoning classifications must already exist in Settings.</li>
              <li>· A document number that already exists is skipped, never overwritten.</li>
              <li>· ZA Remarks are imported only when the Zoning Administrator performs the import.</li>
            </ul>
          </>
        ) : null}

        {step === 'map' ? (
          <>
            {preview.newBarangays > 0 ? (
              <Alert tone="info" title={`${preview.newBarangays} new barangay${preview.newBarangays === 1 ? '' : 's'} will be added`}>
                {preview.newBarangayExamples?.length ? `${preview.newBarangayExamples.join(', ')}. ` : ''}
                Review the location column before importing.
              </Alert>
            ) : null}

            {preview.sheets.length > 1 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] text-[var(--ink-3)]">Sheet</span>
                <select
                  className="input input-sm w-auto min-w-[160px]"
                  value={preview.sheet}
                  onChange={(event) => changeSheet(event.target.value)}
                  disabled={busy}
                >
                  {preview.sheets.map((sheet) => (
                    <option key={sheet} value={sheet}>
                      {sheet}
                    </option>
                  ))}
                </select>
                {busy ? <Spinner /> : null}
              </div>
            ) : null}

            <div>
              <div className="mb-2 flex items-end justify-between gap-3">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--ink)]">Column mapping</p>
                  <p className="text-[12px] text-[var(--ink-3)]">
                    Header row {preview.headerRow}. Unmapped fields stay blank.
                  </p>
                </div>
                {missingRequired.length ? (
                  <span className="text-[12px] font-medium text-[var(--danger)]">
                    {missingRequired.length} required column{missingRequired.length === 1 ? '' : 's'} missing
                  </span>
                ) : null}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {fields.map((field) => (
                  <label key={field.key} className="flex items-center gap-2 rounded-md border border-[var(--border)] px-2.5 py-1.5">
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--ink-2)]" title={field.label}>
                      {field.label}
                      {field.required ? <span className="ml-0.5 text-[var(--accent)]">*</span> : null}
                    </span>
                    <select
                      className="h-8 w-[142px] shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1 text-[12.5px]"
                      value={mapping[field.key] ?? ''}
                      onChange={(event) => {
                        const value = event.target.value
                        setMapping((current) => {
                          const next = { ...current }
                          if (value === '') delete next[field.key]
                          else next[field.key] = Number(value)
                          return next
                        })
                      }}
                    >
                      <option value="">— Not imported —</option>
                      {preview.headers.map((header, index) => (
                        <option
                          key={`${header}-${index}`}
                          value={index}
                          disabled={usedColumns.has(index) && mapping[field.key] !== index}
                        >
                          {header}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-[13px] font-semibold text-[var(--ink)]">Preview · first rows</p>
              <div className="max-h-[220px] overflow-auto rounded-lg border border-[var(--border)]">
                <table className="min-w-full text-[12px]">
                  <thead className="sticky top-0 bg-[var(--surface-2)]">
                    <tr>
                      {preview.headers.map((header, index) => (
                        <th key={`${header}-${index}`} className="whitespace-nowrap px-2.5 py-2 text-left font-medium text-[var(--ink-2)]">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.previewRows.map((row, rowIndex) => (
                      <tr key={rowIndex} className="border-t border-[var(--border)]">
                        {preview.headers.map((_, columnIndex) => (
                          <td key={columnIndex} className="max-w-[180px] truncate whitespace-nowrap px-2.5 py-1.5 text-[var(--ink-2)]">
                            {row[columnIndex] === '' || row[columnIndex] === undefined ? '—' : String(row[columnIndex])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.truncated ? (
                <p className="mt-1.5 text-[12px] text-[var(--warn)]">Only the first 5,000 rows will be imported.</p>
              ) : null}
            </div>
          </>
        ) : null}

        {step === 'result' && result ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-soft)] p-3">
                <p className="text-[11.5px] font-medium uppercase tracking-wide text-[var(--ok)]">Imported</p>
                <p className="mt-1 text-[23px] font-semibold tabular-nums text-[var(--ok)]">{result.imported}</p>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
                <p className="text-[11.5px] font-medium uppercase tracking-wide text-[var(--ink-3)]">Duplicates</p>
                <p className="mt-1 text-[23px] font-semibold tabular-nums text-[var(--ink)]">{result.duplicates}</p>
              </div>
              <div className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] p-3">
                <p className="text-[11.5px] font-medium uppercase tracking-wide text-[var(--warn)]">Needs attention</p>
                <p className="mt-1 text-[23px] font-semibold tabular-nums text-[var(--warn)]">{result.errorCount}</p>
              </div>
            </div>

            {result.imported > 0 ? (
              <div className="flex items-start gap-2 text-[13px] text-[var(--ink-2)]">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[var(--ok)]" />
                The imported records are now in the registry and have QR codes.
                {result.drafts > 0 ? ` ${result.drafts} row${result.drafts === 1 ? ' is' : 's are'} saved as draft.` : ''}
                {result.barangaysCreated > 0
                  ? ` ${result.barangaysCreated} new barangay${result.barangaysCreated === 1 ? '' : 's'} added.`
                  : ''}
              </div>
            ) : null}

            {result.errors.length ? (
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ink)]">
                  <AlertTriangle size={14} className="text-[var(--warn)]" /> Rows left out
                </p>
                <ul className="max-h-[220px] space-y-1.5 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[12.5px]">
                  {result.errors.map((item, index) => (
                    <li key={index} className="flex gap-2">
                      <span className="shrink-0 font-medium text-[var(--ink-2)]">Row {item.row}</span>
                      <span className="text-[var(--ink-3)]">{item.message}</span>
                    </li>
                  ))}
                  {result.errorCount > result.errors.length ? (
                    <li className="text-[var(--ink-3)]">
                      … and {result.errorCount - result.errors.length} more row(s).
                    </li>
                  ) : null}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  )
}
