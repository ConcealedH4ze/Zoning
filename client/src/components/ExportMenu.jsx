import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Download } from 'lucide-react'
import { downloadFile, saveBlob } from '../lib/api.js'
import { useToast } from '../lib/toast.jsx'
import { Spinner } from './ui.jsx'

export default function ExportMenu({ moduleKey, params }) {
  const [open, setOpen] = useState(false)
  const [includeDrafts, setIncludeDrafts] = useState(false)
  const [busy, setBusy] = useState('')
  const wrapper = useRef(null)
  const toast = useToast()

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => {
      if (!wrapper.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const run = async (format) => {
    setBusy(format)
    try {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(params || {})) {
        if (value !== '' && value !== null && value !== undefined) query.set(key, value)
      }
      query.set('format', format)
      if (includeDrafts) query.set('includeDrafts', '1')
      const { blob, filename } = await downloadFile(`/${moduleKey}/export?${query.toString()}`)
      saveBlob(blob, filename)
      toast(`Exported ${filename}.`)
      setOpen(false)
    } catch (error) {
      toast(error.message || 'The export failed.', 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="relative" ref={wrapper}>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {busy ? <Spinner /> : <Download size={15} />}
        Export
        <ChevronDown size={13} className="text-[var(--ink-3)]" />
      </button>
      {open ? (
        <div
          className="absolute right-0 z-30 mt-1 w-52 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 shadow-[var(--shadow-md)]"
          role="menu"
        >
          <button
            type="button"
            className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[12.5px] hover:bg-[var(--surface-2)]"
            onClick={() => run('xlsx')}
            disabled={Boolean(busy)}
            role="menuitem"
          >
            Excel workbook
            <span className="text-[10.5px] text-[var(--ink-3)]">.xlsx</span>
          </button>
          <button
            type="button"
            className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[12.5px] hover:bg-[var(--surface-2)]"
            onClick={() => run('csv')}
            disabled={Boolean(busy)}
            role="menuitem"
          >
            Comma separated
            <span className="text-[10.5px] text-[var(--ink-3)]">.csv</span>
          </button>
          <label className="mt-1 flex cursor-pointer items-center gap-2 border-t border-[var(--border)] px-3 py-2.5 text-[11.5px] text-[var(--ink-2)]">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-[var(--accent)]"
              checked={includeDrafts}
              onChange={(event) => setIncludeDrafts(event.target.checked)}
            />
            Include drafts
          </label>
        </div>
      ) : null}
    </div>
  )
}
