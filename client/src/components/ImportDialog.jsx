import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  Filter,
  Info,
  RotateCcw,
  SlidersHorizontal,
  Upload,
  XCircle,
} from 'lucide-react'
import { api, downloadFilePost, saveBlob } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { Modal } from './Modal.jsx'
import { Alert, Badge, Button, Spinner } from './ui.jsx'
import { cx, formatDate, formatDateTime } from '../lib/format.js'

export default function ImportDialog({ open, onClose, moduleKey, module, onDone }) {
  const { user } = useAuth()
  const isZa = user?.role === 'za'
  const toast = useToast()

  const [step, setStep] = useState('file') // 'file' | 'map' | 'review' | 'confirm' | 'result' | 'history'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  const [mapping, setMapping] = useState({})
  const [fileName, setFileName] = useState('')
  const [result, setResult] = useState(null)

  // Review & selection state
  const [reviewTab, setReviewTab] = useState('ready')
  const [excludedRows, setExcludedRows] = useState(new Set())
  const [approvedBarangays, setApprovedBarangays] = useState(new Set()) // Set of "number|name"
  const [barangayMappings, setBarangayMappings] = useState({}) // { [pairKey]: existingId }
  const [existingBarangays, setExistingBarangays] = useState([])
  const [existingClassifications, setExistingClassifications] = useState([])
  const [isHeadsUpOpen, setIsHeadsUpOpen] = useState(false)
  const [showOnlyBlankRows, setShowOnlyBlankRows] = useState(false)
  const [showOnlyNeedsChecking, setShowOnlyNeedsChecking] = useState(false)
  const [expandedBlankField, setExpandedBlankField] = useState(null)

  // Salvage pipeline state (value mappings & column questions)
  const [valueMappings, setValueMappings] = useState({ classification: {}, decision: {} })
  const [columnAnswers, setColumnAnswers] = useState({})

  // Decisions mode state (Prompt 4 - ZA only)
  const [importMode, setImportMode] = useState('records') // 'records' | 'decisions'
  const [decisionsPreview, setDecisionsPreview] = useState(null)
  const [selectedDecisionRows, setSelectedDecisionRows] = useState(new Set())
  const [isUnmatchedOpen, setIsUnmatchedOpen] = useState(false)

  // Optional Fill-In State (Prompt 3)
  const [fillIns, setFillIns] = useState({}) // { [rowNum]: { [fieldKey]: value } }
  const [editingRow, setEditingRow] = useState(null)
  const [bulkFillField, setBulkFillField] = useState(null)
  const [bulkFillValue, setBulkFillValue] = useState('')
  const [bulkFillError, setBulkFillError] = useState('')
  const [rowErrors, setRowErrors] = useState({})

  // History state
  const [batches, setBatches] = useState([])
  const [undoingBatchId, setUndoingBatchId] = useState(null)
  const [batchActionMsg, setBatchActionMsg] = useState('')

  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setStep('file')
    setBusy(false)
    setError('')
    setPreview(null)
    setMapping({})
    setFileName('')
    setResult(null)
    setExcludedRows(new Set())
    setApprovedBarangays(new Set())
    setBarangayMappings({})
    setReviewTab('ready')
    setIsHeadsUpOpen(false)
    setShowOnlyBlankRows(false)
    setShowOnlyNeedsChecking(false)
    setExpandedBlankField(null)
    setValueMappings({ classification: {}, decision: {} })
    setColumnAnswers({})
    setImportMode('records')
    setDecisionsPreview(null)
    setSelectedDecisionRows(new Set())
    setIsUnmatchedOpen(false)
    setFillIns({})
    setEditingRow(null)
    setBulkFillField(null)
    setBulkFillValue('')
    setBulkFillError('')
    setRowErrors({})
    if (inputRef.current) inputRef.current.value = ''

    api
      .get('/lookups')
      .then((res) => {
        if (res?.barangays) setExistingBarangays(res.barangays)
        if (res?.classifications) setExistingClassifications(res.classifications)
      })
      .catch(() => {})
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
      // Default approve all valid new barangays
      const bSet = new Set()
      ;(data.analysis?.newBarangays || []).forEach((b) => {
        bSet.add(`${b.number}|${b.name.toLowerCase()}`)
      })
      setApprovedBarangays(bSet)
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
      const bSet = new Set()
      ;(data.analysis?.newBarangays || []).forEach((b) => {
        bSet.add(`${b.number}|${b.name.toLowerCase()}`)
      })
      setApprovedBarangays(bSet)
      setExcludedRows(new Set())
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const updateValueMapping = async (category, fromVal, toVal) => {
    const nextMappings = {
      ...valueMappings,
      [category]: {
        ...(valueMappings[category] || {}),
      },
    }
    if (!toVal) {
      delete nextMappings[category][fromVal]
    } else {
      nextMappings[category][fromVal] = toVal
    }
    setValueMappings(nextMappings)

    if (preview?.token) {
      try {
        const data = await api.post(`/${moduleKey}/import/preview`, {
          token: preview.token,
          sheet: preview.sheet,
          valueMappings: nextMappings,
          columnAnswers,
        })
        setPreview(data)
      } catch (err) {
        console.error('Failed to update preview on value mapping change', err)
      }
    }
  }

  const updateColumnAnswer = async (fieldKey, answer) => {
    const nextAnswers = {
      ...columnAnswers,
      [fieldKey]: answer,
    }
    setColumnAnswers(nextAnswers)

    if (preview?.token) {
      try {
        const data = await api.post(`/${moduleKey}/import/preview`, {
          token: preview.token,
          sheet: preview.sheet,
          valueMappings,
          columnAnswers: nextAnswers,
        })
        setPreview(data)
      } catch (err) {
        console.error('Failed to update preview on column answer change', err)
      }
    }
  }

  const loadBatches = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await api.get(`/${moduleKey}/import/batches`)
      setBatches(res.batches || [])
      setStep('history')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const readDecisionsFile = async (file, chosenSheet = null, curMappings = valueMappings) => {
    if (!file && !decisionsPreview?.token) return
    setBusy(true)
    setError('')
    try {
      let token = decisionsPreview?.token
      if (file) {
        setFileName(file.name)
        const formData = new FormData()
        formData.append('file', file)
        const initData = await api.upload(`/${moduleKey}/import/preview`, formData)
        token = initData.token
      }
      const data = await api.post(`/${moduleKey}/import/decisions/preview`, {
        token,
        sheet: chosenSheet,
        valueMappings: curMappings,
      })
      setDecisionsPreview(data)
      const initialSelected = new Set()
      ;(data.matched || []).forEach((m) => {
        if (m.applyByDefault) {
          initialSelected.add(m.row)
        }
      })
      setSelectedDecisionRows(initialSelected)
      setStep('decisions_review')
    } catch (err) {
      setError(err.message)
      if (inputRef.current) inputRef.current.value = ''
    } finally {
      setBusy(false)
    }
  }

  const commitDecisions = async () => {
    if (!decisionsPreview?.token) return
    setBusy(true)
    setError('')
    try {
      const res = await api.post(`/${moduleKey}/import/decisions/commit`, {
        token: decisionsPreview.token,
        sheet: decisionsPreview.sheet,
        selectedRows: Array.from(selectedDecisionRows),
        valueMappings,
      })
      setResult(res)
      setStep('decisions_result')
      toast(`Successfully updated ${res.updatedCount} records with decisions.`)
      onDone?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const undoBatch = async (batchId) => {
    setBusy(true)
    setError('')
    setUndoingBatchId(batchId)
    try {
      const res = await api.post(`/${moduleKey}/import/batches/${batchId}/undo`)
      const actionText = res.kind === 'decisions' ? 'decisions reverted' : 'records removed'
      toast(`Import #${batchId} undone: ${res.undoneCount} ${actionText}.`)
      setBatchActionMsg(
        `Batch #${batchId} undone: ${res.undoneCount} ${actionText}.${res.keptCount > 0 ? ` ${res.keptCount} edited record(s) were kept.` : ''}`,
      )
      const list = await api.get(`/${moduleKey}/import/batches`)
      setBatches(list.batches || [])
      if (step === 'result' || step === 'decisions_result') {
        setResult(null)
        setStep('history')
      }
      onDone?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
      setUndoingBatchId(null)
    }
  }

  const downloadProblems = async () => {
    if (!preview?.token) return
    setBusy(true)
    try {
      const { blob, filename } = await downloadFilePost(`/${moduleKey}/import/problem-rows`, {
        token: preview.token,
        sheet: preview.sheet,
        mapping,
      })
      saveBlob(blob, filename)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const downloadBlankRows = async () => {
    if (!preview?.token) return
    setBusy(true)
    try {
      const { blob, filename } = await downloadFilePost(`/${moduleKey}/import/blank-rows`, {
        token: preview.token,
        sheet: preview.sheet,
        mapping,
      })
      saveBlob(blob, filename)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const validateFieldValue = (fieldKey, val) => {
    if (val === '' || val === null || val === undefined) return ''
    const fieldDef = (preview?.fields || []).find((f) => f.key === fieldKey)
    if (!fieldDef) return ''
    if (fieldDef.type === 'number') {
      const clean = String(val).replace(/[₱,\s]/g, '')
      const num = Number(clean)
      if (!Number.isFinite(num)) return 'Numbers only (e.g. 150.00)'
      if (num < 0) return 'Must be 0 or more'
    } else if (fieldDef.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(val).trim())) {
        return 'Date should be YYYY-MM-DD'
      }
    } else if (fieldDef.options && Array.isArray(fieldDef.options)) {
      if (!fieldDef.options.includes(val)) {
        return 'Please choose a valid option'
      }
    }
    return ''
  }

  const handleRowFieldChange = (rowNum, fieldKey, val) => {
    const err = validateFieldValue(fieldKey, val)
    setRowErrors((prev) => {
      const next = { ...prev }
      if (err) next[`${rowNum}_${fieldKey}`] = err
      else delete next[`${rowNum}_${fieldKey}`]
      return next
    })
    setFillIns((prev) => {
      const next = { ...prev }
      const rowObj = { ...(next[rowNum] || {}) }
      if (val === '' || val === null || val === undefined) {
        delete rowObj[fieldKey]
      } else {
        rowObj[fieldKey] = val
      }
      if (Object.keys(rowObj).length === 0) {
        delete next[rowNum]
      } else {
        next[rowNum] = rowObj
      }
      return next
    })
  }

  const clearRowFillIns = (rowNum) => {
    setFillIns((prev) => {
      const next = { ...prev }
      delete next[rowNum]
      return next
    })
    setRowErrors((prev) => {
      const next = { ...prev }
      Object.keys(next).forEach((k) => {
        if (k.startsWith(`${rowNum}_`)) delete next[k]
      })
      return next
    })
  }

  const applyBulkFill = () => {
    if (!bulkFillField) return
    const err = validateFieldValue(bulkFillField.fieldKey, bulkFillValue)
    if (err) {
      setBulkFillError(err)
      return
    }
    const allRows = [...(analysis.readySample || []), ...(analysis.draftSample || [])]
    const targetRows = allRows.filter((r) =>
      r.blankFields?.some((bf) => bf.field === bulkFillField.fieldKey),
    )

    setFillIns((prev) => {
      const next = { ...prev }
      for (const r of targetRows) {
        const rowObj = { ...(next[r.row] || {}) }
        rowObj[bulkFillField.fieldKey] = bulkFillValue
        next[r.row] = rowObj
      }
      return next
    })

    toast(`Applied ${bulkFillField.label} to ${targetRows.length} blank rows.`)
    setBulkFillField(null)
    setBulkFillValue('')
    setBulkFillError('')
  }

  const clearBulkFill = (fieldKey) => {
    setFillIns((prev) => {
      const next = { ...prev }
      for (const [r, fields] of Object.entries(next)) {
        if (fields[fieldKey] !== undefined) {
          const rowObj = { ...fields }
          delete rowObj[fieldKey]
          if (Object.keys(rowObj).length === 0) delete next[r]
          else next[r] = rowObj
        }
      }
      return next
    })
    toast(`Cleared fill-ins for ${fieldKey}.`)
  }

  const countFilledForField = (fieldKey) => {
    let count = 0
    for (const fields of Object.values(fillIns)) {
      if (fields[fieldKey] !== undefined && fields[fieldKey] !== '') count += 1
    }
    return count
  }

  const isDraftReadyWithFillIns = (r) => {
    if (!r.missingFields || r.missingFields.length === 0) return true
    const rowObj = fillIns[r.row]
    if (!rowObj) return false
    return r.missingFields.every((f) => rowObj[f] !== undefined && rowObj[f] !== '' && rowObj[f] !== null)
  }

  const getFieldsForRow = (r) => {
    const list = []
    const seen = new Set()
    if (r.missingFields) {
      for (const mf of r.missingFields) {
        const fieldDef = (preview?.fields || []).find((f) => f.key === mf)
        if (fieldDef && !seen.has(mf)) {
          seen.add(mf)
          list.push({ ...fieldDef, isRequired: true })
        }
      }
    }
    if (r.blankFields) {
      for (const bf of r.blankFields) {
        const fieldDef = (preview?.fields || []).find((f) => f.key === bf.field) || bf
        if (!seen.has(bf.field)) {
          seen.add(bf.field)
          list.push({ ...fieldDef, key: bf.field, label: bf.label, isRequired: false })
        }
      }
    }
    return list
  }

  const commit = async () => {
    setBusy(true)
    setError('')
    try {
      const approvedList = []
      ;(preview.analysis?.newBarangays || []).forEach((b) => {
        const key = `${b.number}|${b.name.toLowerCase()}`
        if (approvedBarangays.has(key)) {
          approvedList.push({ number: b.number, name: b.name })
        }
      })

      const fillInsList = []
      for (const [rowNum, fields] of Object.entries(fillIns)) {
        for (const [field, value] of Object.entries(fields)) {
          if (value !== undefined && value !== null && value !== '') {
            fillInsList.push({ row: Number(rowNum), field, value })
          }
        }
      }

      const data = await api.post(`/${moduleKey}/import/commit`, {
        token: preview.token,
        sheet: preview.sheet,
        mapping,
        approvedBarangays: approvedList,
        barangayMappings,
        excludedRows: Array.from(excludedRows),
        fillIns: fillInsList,
        valueMappings,
        columnAnswers,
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

  // Column validations
  const fields = preview?.fields || []
  const requiredOwnerKey = moduleKey === 'zc' ? 'registered_owner' : 'owner_name'
  const isDocNoMapped = mapping.doc_no !== undefined && mapping.doc_no !== ''
  const isOwnerMapped = mapping[requiredOwnerKey] !== undefined && mapping[requiredOwnerKey] !== ''
  const missingRequired = fields.filter(
    (field) => field.required && (mapping[field.key] === undefined || mapping[field.key] === ''),
  )
  const isRequiredMappingComplete = isDocNoMapped && isOwnerMapped

  const usedColumns = new Set(Object.values(mapping).filter((v) => v !== undefined && v !== '' && v !== null))

  // Analysis summaries
  const analysis = preview?.analysis || {
    readyCount: 0,
    draftCount: 0,
    duplicateCount: 0,
    problemCount: 0,
    cleanedCount: 0,
    needsCheckingCount: 0,
    skippedCount: 0,
    newBarangayCount: 0,
    readySample: [],
    draftSample: [],
    duplicateSample: [],
    problemSample: [],
    cleanedSummary: [],
    needsCheckingSample: [],
    valueMappingCandidates: { classification: [], decision: [] },
    columnQuestions: [],
    newBarangays: [],
  }

  const totalSelectedToImport = Math.max(
    0,
    analysis.readyCount + analysis.draftCount - excludedRows.size,
  )

  const isSheetBlocked = preview?.fingerprint?.status === 'blocked'

  const banner = preview ? (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-[12.5px]">
      <div>
        Importing into: <strong className="text-[var(--ink)]">{module.label.toUpperCase()}</strong>
        <span className="mx-1 text-[var(--ink-3)]">·</span>
        sheet <span className="font-medium text-[var(--ink)]">“{preview.sheet}”</span>
        <span className="mx-1 text-[var(--ink-3)]">·</span>
        <span>{preview.rowCount} rows</span>
      </div>
      {step !== 'file' && step !== 'result' && step !== 'history' ? (
        <span className="text-[11.5px] font-medium text-[var(--ink-3)]">
          Step {step === 'map' ? '2 of 4' : step === 'review' ? '3 of 4' : '4 of 4'}
        </span>
      ) : null}
    </div>
  ) : decisionsPreview ? (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-[12.5px]">
      <div>
        Applying decisions to: <strong className="text-[var(--ink)]">{module.label.toUpperCase()}</strong>
        <span className="mx-1 text-[var(--ink-3)]">·</span>
        sheet <span className="font-medium text-[var(--ink)]">“{decisionsPreview.sheet}”</span>
        <span className="mx-1 text-[var(--ink-3)]">·</span>
        <span>{decisionsPreview.summary?.totalRows || 0} rows</span>
      </div>
      {step === 'decisions_review' ? (
        <span className="text-[11.5px] font-medium text-[var(--accent)]">
          Decisions Mode (Zoning Administrator)
        </span>
      ) : null}
    </div>
  ) : null

  // Footer buttons per step
  let footer = null
  if (step === 'file') {
    footer = (
      <>
        <Button variant="ghost" onClick={loadBatches} disabled={busy}>
          <Clock size={14} /> Import history
        </Button>
        <div className="flex-1" />
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        {preview ? (
          <Button
            variant="primary"
            onClick={() => setStep('map')}
            disabled={busy || isSheetBlocked}
          >
            Next: Check columns <ArrowRight size={14} />
          </Button>
        ) : null}
      </>
    )
  } else if (step === 'map') {
    footer = (
      <>
        <Button variant="secondary" onClick={() => setStep('file')} disabled={busy}>
          <ArrowLeft size={14} /> Back
        </Button>
        <div className="flex-1" />
        <Button
          variant="primary"
          onClick={() => setStep('review')}
          disabled={busy || !isRequiredMappingComplete}
        >
          Next: Review rows <ArrowRight size={14} />
        </Button>
      </>
    )
  } else if (step === 'review') {
    footer = (
      <>
        <Button variant="secondary" onClick={() => setStep('map')} disabled={busy}>
          <ArrowLeft size={14} /> Back to columns
        </Button>
        <div className="flex-1" />
        <Button
          variant="primary"
          onClick={() => setStep('confirm')}
          disabled={busy || totalSelectedToImport === 0}
        >
          Next: Confirm import ({totalSelectedToImport}) <ArrowRight size={14} />
        </Button>
      </>
    )
  } else if (step === 'confirm') {
    footer = (
      <>
        <Button variant="secondary" onClick={() => setStep('review')} disabled={busy}>
          <ArrowLeft size={14} /> Back to review
        </Button>
        <div className="flex-1" />
        <Button
          variant="primary"
          onClick={commit}
          loading={busy}
          disabled={totalSelectedToImport === 0}
        >
          Import {totalSelectedToImport} records into {module.label}
        </Button>
      </>
    )
  } else if (step === 'result') {
    footer = (
      <>
        {result?.batchId ? (
          <Button
            variant="secondary"
            onClick={() => undoBatch(result.batchId)}
            disabled={busy}
          >
            <RotateCcw size={14} /> Undo this import
          </Button>
        ) : null}
        <div className="flex-1" />
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </>
    )
  } else if (step === 'decisions_review') {
    footer = (
      <>
        <Button
          variant="secondary"
          onClick={() => {
            setStep('file')
            setDecisionsPreview(null)
          }}
          disabled={busy}
        >
          <ArrowLeft size={14} /> Back
        </Button>
        <div className="flex-1" />
        <Button
          variant="primary"
          onClick={commitDecisions}
          loading={busy}
          disabled={selectedDecisionRows.size === 0}
        >
          Apply decisions to {selectedDecisionRows.size} record{selectedDecisionRows.size === 1 ? '' : 's'} <ArrowRight size={14} />
        </Button>
      </>
    )
  } else if (step === 'decisions_result') {
    footer = (
      <>
        {result?.batchId ? (
          <Button
            variant="secondary"
            onClick={() => undoBatch(result.batchId)}
            disabled={busy}
          >
            <RotateCcw size={14} /> Undo this batch
          </Button>
        ) : null}
        <div className="flex-1" />
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </>
    )
  } else if (step === 'history') {
    footer = (
      <>
        <div className="flex-1" />
        <Button variant="secondary" onClick={() => setStep('file')}>
          Back to Import
        </Button>
      </>
    )
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      width="max-w-4xl"
      title={
        step === 'file'
          ? (importMode === 'decisions' ? `Apply decisions to ${module.plural}` : `Import ${module.plural}`)
          : step === 'map'
            ? 'Step 2: Check columns'
            : step === 'review'
              ? 'Step 3: Review rows before saving'
              : step === 'confirm'
                ? 'Step 4: Confirm import'
                : step === 'history'
                  ? 'Import History'
                  : step === 'decisions_review'
                    ? 'Review decisions from sheet'
                    : step === 'decisions_result'
                      ? 'Decisions applied'
                      : 'Import finished'
      }
      description={
        step === 'file'
          ? (importMode === 'decisions'
              ? 'Upload an Excel workbook (.xlsx) containing decisions or remarks to apply to existing records.'
              : 'Upload an Excel workbook (.xlsx). You will review rows and new barangays before anything is saved.')
          : step === 'map'
            ? 'Verify how columns map into the system. Required fields must be mapped.'
            : step === 'review'
              ? 'Check complete rows, drafts, skipped duplicates and approve new barangays.'
              : step === 'confirm'
                ? 'Confirm to create the batch and import records.'
                : step === 'history'
                  ? 'Recent import batches and batch rollback.'
                  : step === 'decisions_review'
                    ? 'Review matched records and choose which decisions to apply. Empty-only writes are enforced.'
                    : step === 'decisions_result'
                      ? 'The decisions have been applied to matching records.'
                      : 'Import complete. Review what was added below.'
      }
      footer={footer}
    >
      <div className="space-y-4">
        {banner}

        {error ? <Alert tone="danger">{error}</Alert> : null}
        {batchActionMsg ? <Alert tone="info">{batchActionMsg}</Alert> : null}

        {/* STEP 1: FILE & SHEET SELECTION */}
        {step === 'file' ? (
          <>
            {isZa ? (
              <div className="flex items-center gap-2 p-1 bg-[var(--surface-3)] rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setImportMode('records')
                    setPreview(null)
                    setDecisionsPreview(null)
                    if (inputRef.current) inputRef.current.value = ''
                  }}
                  className={cx(
                    'flex-1 py-1.5 px-3 text-[13px] font-medium rounded-md transition-colors',
                    importMode === 'records'
                      ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                      : 'text-[var(--ink-2)] hover:text-[var(--ink)]',
                  )}
                >
                  Import new records
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportMode('decisions')
                    setPreview(null)
                    setDecisionsPreview(null)
                    if (inputRef.current) inputRef.current.value = ''
                  }}
                  className={cx(
                    'flex-1 py-1.5 px-3 text-[13px] font-medium rounded-md transition-colors',
                    importMode === 'decisions'
                      ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                      : 'text-[var(--ink-2)] hover:text-[var(--ink)]',
                  )}
                >
                  Apply decisions from sheet
                </button>
              </div>
            ) : null}

            <label
              className={cx(
                'flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)] px-6 py-10 text-center transition-colors hover:border-[var(--accent)]',
                busy && 'pointer-events-none opacity-60',
              )}
            >
              <span className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-[var(--surface)] text-[var(--accent)] shadow-[var(--shadow-sm)]">
                {busy ? <Spinner size={20} /> : <FileSpreadsheet size={24} strokeWidth={1.8} />}
              </span>
              <span className="text-[14px] font-medium text-[var(--ink)]">
                {fileName
                  ? fileName
                  : importMode === 'decisions'
                    ? 'Choose an Excel file (.xlsx or .xlsm) with decisions'
                    : 'Choose an Excel file (.xlsx or .xlsm)'}
              </span>
              <span className="mt-1 text-[12px] text-[var(--ink-3)]">
                {importMode === 'decisions'
                  ? 'Matches rows by document number and applies decisions & remarks to existing records'
                  : 'Up to 15 MB · Up to 5,000 rows'}
              </span>
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xlsm"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (!file) return
                  if (importMode === 'decisions' && isZa) {
                    readDecisionsFile(file)
                  } else {
                    readFile(file)
                  }
                }}
              />
            </label>

            {preview?.fileReuse ? (
              <Alert tone="warn" title="File previously imported">
                {preview.fileReuse.warning}
              </Alert>
            ) : null}

            {preview?.fingerprint ? (
              preview.fingerprint.status === 'blocked' ? (
                <Alert tone="danger" title="Wrong sheet protection">
                  {preview.fingerprint.message}
                </Alert>
              ) : preview.fingerprint.status === 'warning' ? (
                <Alert tone="warn" title="Sheet check warning">
                  {preview.fingerprint.message}
                </Alert>
              ) : null
            ) : null}

            {preview?.sheets?.length > 1 ? (
              <div className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
                <span className="text-[13px] font-medium text-[var(--ink-2)]">Worksheet:</span>
                <select
                  className="input input-sm min-w-[200px]"
                  value={preview.sheet}
                  onChange={(e) => changeSheet(e.target.value)}
                  disabled={busy}
                >
                  {preview.sheets.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <span className="text-[12px] text-[var(--ink-3)]">
                  ({preview.rowCount} rows detected)
                </span>
              </div>
            ) : null}

            <ul className="space-y-1 text-[12.5px] text-[var(--ink-3)]">
              <li>• Header rows are detected automatically and verified against {module.label} signatures.</li>
              <li>• Decisions and remarks are reserved for the Zoning Administrator.</li>
              <li>• New barangays must be confirmed in Step 3 before they are added to the system.</li>
              <li>• Duplicates are detected by document number and safely skipped.</li>
            </ul>
          </>
        ) : null}

        {/* STEP 2: CHECK COLUMNS */}
        {step === 'map' && preview ? (
          <div className="space-y-3">
            {!isRequiredMappingComplete ? (
              <Alert tone="danger">
                Document number and Owner columns are required. Please map them before continuing.
              </Alert>
            ) : null}

            <div className="flex items-center justify-between text-[12.5px] text-[var(--ink-3)]">
              <span>Header row detected on row {preview.headerRow}.</span>
              {missingRequired.length > 0 ? (
                <span className="text-[var(--danger)] font-medium">
                  {missingRequired.length} required field(s) unmapped
                </span>
              ) : (
                <span className="text-[var(--ok)] font-medium">✓ Required columns mapped</span>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2 max-h-[360px] overflow-y-auto pr-1">
              {fields.map((field) => {
                const isMapped = mapping[field.key] !== undefined && mapping[field.key] !== ''
                return (
                  <label
                    key={field.key}
                    className={cx(
                      'flex items-center justify-between gap-2 rounded-md border p-2 text-[12.5px]',
                      field.required && !isMapped
                        ? 'border-[var(--danger)] bg-[var(--danger-soft)]'
                        : 'border-[var(--border)] bg-[var(--surface)]',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]">
                      {field.label}
                      {field.required ? <span className="text-[var(--danger)] ml-0.5">*</span> : null}
                    </span>
                    <select
                      className="input input-sm w-[150px] shrink-0 text-[12px]"
                      value={mapping[field.key] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value
                        setMapping((curr) => {
                          const next = { ...curr }
                          if (val === '') delete next[field.key]
                          else next[field.key] = Number(val)
                          return next
                        })
                      }}
                    >
                      <option value="">— Not imported —</option>
                      {preview.headers.map((h, idx) => (
                        <option
                          key={`${h}-${idx}`}
                          value={idx}
                          disabled={usedColumns.has(idx) && mapping[field.key] !== idx}
                        >
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                )
              })}
            </div>
          </div>
        ) : null}

        {/* STEP 3: REVIEW ROWS */}
        {step === 'review' && preview ? (
          <div className="space-y-3">
            {!isZa && moduleKey === 'lc' ? (
              <Alert tone="info">
                Decisions are entered by the Zoning Administrator. These Locational Clearances will show{' '}
                <em>Not valid yet</em> on verification until a decision is recorded.
              </Alert>
            ) : null}

            {isZa && moduleKey === 'lc' && analysis.decisionSummary ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[12.5px]">
                <div className="flex items-center gap-2 font-medium text-[var(--ink)]">
                  <CheckCircle2 size={16} className="text-[var(--accent)]" />
                  <span>Decisions detected from sheet</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
                  <Badge tone="ok">{analysis.decisionSummary.granted} Granted</Badge>
                  <Badge tone="danger">{analysis.decisionSummary.denied} Denied</Badge>
                  {analysis.decisionSummary.mapped > 0 ? (
                    <Badge tone="info">{analysis.decisionSummary.mapped} mapped from sheet values</Badge>
                  ) : null}
                  {analysis.decisionSummary.blank > 0 ? (
                    <Badge tone="neutral">{analysis.decisionSummary.blank} left blank</Badge>
                  ) : null}
                  {analysis.decisionSummary.unmapped > 0 ? (
                    <Badge tone="warn">{analysis.decisionSummary.unmapped} unmapped</Badge>
                  ) : null}
                </div>
                {analysis.decisionSummary.unmapped > 0 ? (
                  <p className="mt-2 text-[11.5px] text-[var(--warn)]">
                    ⚠️ Some rows have decision values that were not recognized. You can map them in Step 2 or they will be left blank.
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Non-blocking Heads-up Panel for Blank Optional Cells */}
            {analysis.blankSummary && analysis.blankSummary.length > 0 ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[12.5px] transition-all">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setIsHeadsUpOpen((prev) => !prev)}
                    className="flex items-center gap-2 font-medium text-[var(--ink)] hover:text-[var(--accent)] text-left"
                    aria-expanded={isHeadsUpOpen}
                  >
                    <span className="grid h-5 w-5 place-items-center rounded bg-[var(--surface-3)] text-[var(--ink-2)]">
                      {isHeadsUpOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </span>
                    <span>Some details are blank in your file (optional)</span>
                    <span className="rounded-full bg-[var(--surface-3)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                      {analysis.totalBlankRows || 0} row{analysis.totalBlankRows === 1 ? '' : 's'}
                    </span>
                  </button>

                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={downloadBlankRows}
                    disabled={busy}
                    title="Download spreadsheet of rows with blank optional fields"
                  >
                    <Download size={13} /> Download these rows to fix in Excel
                  </Button>
                </div>

                {isHeadsUpOpen ? (
                  <div className="mt-2.5 pt-2 border-t border-[var(--border)] space-y-2">
                    <p className="text-[12px] text-[var(--ink-2)]">
                      You can import now and fill these in later, or add them here first. These will not prevent your records from being imported.
                    </p>
                    <div className="space-y-1.5 pl-1">
                      {analysis.blankSummary.map((item) => {
                        const isFieldExpanded = expandedBlankField === item.fieldKey
                        return (
                          <div key={item.fieldKey} className="text-[12px] text-[var(--ink)]">
                            <div className="flex items-center gap-2">
                              <span className="font-medium">
                                {item.allBlank
                                  ? `Column “${item.headerLabel || item.label}” has no data in this sheet`
                                  : `${item.label} — blank in ${item.blankCount} of ${item.totalRows} rows`}
                              </span>
                              {item.placeholderCount > 0 ? (
                                <span className="text-[11px] text-[var(--ink-3)]">
                                  ({item.placeholderCount} with placeholder text)
                                </span>
                              ) : null}
                              {item.sampleRows && item.sampleRows.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => setExpandedBlankField(isFieldExpanded ? null : item.fieldKey)}
                                  className="text-[11px] text-[var(--accent)] hover:underline"
                                >
                                  {isFieldExpanded ? 'hide rows' : 'view rows'}
                                </button>
                              ) : null}
                              {preview?.bulkFillAllowed?.includes(item.fieldKey) ? (
                                <span className="inline-flex items-center gap-1 ml-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBulkFillField(item)
                                      setBulkFillValue('')
                                      setBulkFillError('')
                                    }}
                                    className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                                  >
                                    {countFilledForField(item.fieldKey) > 0
                                      ? `Bulk filled (${countFilledForField(item.fieldKey)} rows)`
                                      : `Bulk fill ${item.blankCount} rows`}
                                  </button>
                                  {countFilledForField(item.fieldKey) > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => clearBulkFill(item.fieldKey)}
                                      className="text-[10.5px] text-[var(--danger)] hover:underline"
                                      title="Clear bulk fill for this column"
                                    >
                                      (clear)
                                    </button>
                                  ) : null}
                                </span>
                              ) : null}
                            </div>

                            {isFieldExpanded && item.sampleRows && item.sampleRows.length > 0 ? (
                              <div className="mt-1 ml-3 rounded bg-[var(--surface)] p-2 border border-[var(--border)] space-y-1 text-[11.5px] text-[var(--ink-2)]">
                                <p className="font-medium text-[var(--ink)]">Sample rows where {item.label} is blank:</p>
                                <ul className="list-disc pl-4 space-y-0.5">
                                  {item.sampleRows.map((sr) => (
                                    <li key={sr.row}>
                                      Row {sr.row}: <span className="font-mono">{sr.docNo || 'No doc #'}</span>
                                      {sr.owner ? ` (${sr.owner})` : ''}
                                    </li>
                                  ))}
                                  {item.blankCount > item.sampleRows.length ? (
                                    <li className="list-none text-[var(--ink-3)] italic">
                                      … and {item.blankCount - item.sampleRows.length} more row(s)
                                    </li>
                                  ) : null}
                                </ul>
                              </div>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Bulk Fill Card (Prompt 3) */}
            {bulkFillField ? (
              <div className="rounded-lg border border-[var(--accent)] bg-[var(--surface)] p-3 text-[12.5px] shadow-sm space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[13px] text-[var(--ink)]">
                    Bulk fill for "{bulkFillField.label}"
                  </span>
                  <button
                    type="button"
                    onClick={() => setBulkFillField(null)}
                    className="text-[12px] text-[var(--ink-3)] hover:text-[var(--ink)]"
                  >
                    Cancel
                  </button>
                </div>
                <p className="text-[12px] text-[var(--ink-2)]">
                  This will fill <strong>{bulkFillField.blankCount}</strong> blank cells in your file. Existing values in the file will not be changed.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <div className="flex-1 max-w-sm">
                    {bulkFillField.options && Array.isArray(bulkFillField.options) ? (
                      <select
                        className="input w-full text-[12.5px]"
                        value={bulkFillValue}
                        onChange={(e) => {
                          setBulkFillValue(e.target.value)
                          setBulkFillError(validateFieldValue(bulkFillField.fieldKey, e.target.value))
                        }}
                      >
                        <option value="">Select option...</option>
                        {bulkFillField.options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={bulkFillField.type === 'number' ? 'text' : 'text'}
                        className="input w-full text-[12.5px]"
                        value={bulkFillValue}
                        placeholder={`Type shared ${bulkFillField.label}...`}
                        onChange={(e) => {
                          setBulkFillValue(e.target.value)
                          setBulkFillError(validateFieldValue(bulkFillField.fieldKey, e.target.value))
                        }}
                      />
                    )}
                    {bulkFillError ? (
                      <p className="text-[11px] text-[var(--danger)] mt-1">{bulkFillError}</p>
                    ) : null}
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!bulkFillValue || !!bulkFillError}
                    onClick={applyBulkFill}
                  >
                    Apply to {bulkFillField.blankCount} blank rows
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setBulkFillField(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}

            {/* Column Questions (e.g. ambiguous date format) */}
            {analysis.columnQuestions && analysis.columnQuestions.length > 0 ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[12.5px] space-y-2">
                <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                  <Info size={15} className="text-[var(--accent)]" />
                  <span>Column formatting question</span>
                </div>
                {analysis.columnQuestions.map((q) => (
                  <div key={q.field} className="space-y-1.5 pl-6">
                    <p className="text-[12px] text-[var(--ink-2)]">
                      Dates in column <strong>“{q.header}”</strong> could be month/day or day/month. How are dates written in this column?
                    </p>
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      {q.options.map((opt) => {
                        const currentAns = columnAnswers[q.field] || q.default
                        const isSelected = currentAns === opt.key
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => updateColumnAnswer(q.field, opt.key)}
                            className={cx(
                              'rounded-md px-3 py-1.5 text-[12px] font-medium border transition-colors',
                              isSelected
                                ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                                : 'bg-[var(--surface)] text-[var(--ink-2)] border-[var(--border)] hover:bg-[var(--surface-3)]',
                            )}
                          >
                            {opt.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Value Mapping Card for Unknown Classifications & Decisions */}
            {(analysis.valueMappingCandidates?.classification?.length > 0 ||
              (isZa && analysis.valueMappingCandidates?.decision?.length > 0)) ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[12.5px] space-y-2.5">
                <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                  <SlidersHorizontal size={14} className="text-[var(--accent)]" />
                  <span>Map unknown terms from spreadsheet</span>
                </div>
                <p className="text-[12px] text-[var(--ink-3)]">
                  Some terms in this sheet do not match our standard settings. You can map them to existing options for this import, or leave them blank to import as drafts.
                </p>

                {analysis.valueMappingCandidates?.classification?.length > 0 ? (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[12px] font-medium text-[var(--ink)]">Zoning Classifications:</p>
                    {analysis.valueMappingCandidates.classification.map((item) => {
                      const mappedTarget = valueMappings.classification?.[item.value] || ''
                      return (
                        <div
                          key={item.value}
                          className="flex flex-wrap items-center gap-2 rounded bg-[var(--surface)] p-2 border border-[var(--border)] text-[12px]"
                        >
                          <span className="font-mono font-medium text-[var(--ink)]">"{item.value}"</span>
                          <span className="text-[var(--ink-3)]">appears in {item.count} row(s)</span>
                          <span className="text-[var(--ink-3)]">→</span>
                          <select
                            className="input input-sm min-w-[200px] text-[12px]"
                            value={mappedTarget}
                            onChange={(e) => updateValueMapping('classification', item.value, e.target.value)}
                          >
                            <option value="">Leave blank (imports as draft)</option>
                            {existingClassifications.map((c) => (
                              <option key={c.id} value={c.name}>
                                Map to: {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )
                    })}
                  </div>
                ) : null}

                {isZa && analysis.valueMappingCandidates?.decision?.length > 0 ? (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[12px] font-medium text-[var(--ink)]">Decisions from sheet (ZA only):</p>
                    {analysis.valueMappingCandidates.decision.map((item) => {
                      const mappedTarget = valueMappings.decision?.[item.value] || ''
                      return (
                        <div
                          key={item.value}
                          className="flex flex-wrap items-center gap-2 rounded bg-[var(--surface)] p-2 border border-[var(--border)] text-[12px]"
                        >
                          <span className="font-mono font-medium text-[var(--ink)]">"{item.value}"</span>
                          <span className="text-[var(--ink-3)]">appears in {item.count} row(s)</span>
                          <span className="text-[var(--ink-3)]">→</span>
                          <select
                            className="input input-sm min-w-[160px] text-[12px]"
                            value={mappedTarget}
                            onChange={(e) => updateValueMapping('decision', item.value, e.target.value)}
                          >
                            <option value="">Leave blank (keep original)</option>
                            <option value="Granted">Map to: Granted</option>
                            <option value="Denied">Map to: Denied</option>
                          </select>
                        </div>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Review Tabs */}
            <div className="flex flex-wrap gap-1 border-b border-[var(--border)] pb-2 text-[13px]">
              <button
                type="button"
                className={cx(
                  'rounded-md px-3 py-1 font-medium transition-colors',
                  reviewTab === 'ready'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
                )}
                onClick={() => setReviewTab('ready')}
              >
                Ready ({analysis.readyCount})
              </button>
              <button
                type="button"
                className={cx(
                  'rounded-md px-3 py-1 font-medium transition-colors',
                  reviewTab === 'drafts'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
                )}
                onClick={() => setReviewTab('drafts')}
              >
                Will be drafts ({analysis.draftCount})
              </button>
              <button
                type="button"
                className={cx(
                  'rounded-md px-3 py-1 font-medium transition-colors',
                  reviewTab === 'cleaned'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
                )}
                onClick={() => setReviewTab('cleaned')}
              >
                Cleaned up ({analysis.cleanedCount || 0})
              </button>
              <button
                type="button"
                className={cx(
                  'rounded-md px-3 py-1 font-medium transition-colors',
                  reviewTab === 'duplicates'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
                )}
                onClick={() => setReviewTab('duplicates')}
              >
                Already in system ({analysis.duplicateCount})
              </button>
              <button
                type="button"
                className={cx(
                  'rounded-md px-3 py-1 font-medium transition-colors',
                  reviewTab === 'problems'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
                )}
                onClick={() => setReviewTab('problems')}
              >
                Problems ({analysis.problemCount})
              </button>
              {analysis.newBarangays?.length > 0 ? (
                <button
                  type="button"
                  className={cx(
                    'rounded-md px-3 py-1 font-medium transition-colors',
                    reviewTab === 'barangays'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
                  )}
                  onClick={() => setReviewTab('barangays')}
                >
                  New barangays ({analysis.newBarangays.length})
                </button>
              ) : null}
            </div>

            {/* TAB: READY */}
            {reviewTab === 'ready' ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <p className="text-[var(--ink-3)]">
                    These rows meet all requirements and will import as completed records. Uncheck any row to skip it.
                  </p>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {analysis.needsCheckingCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowOnlyNeedsChecking((prev) => !prev)}
                        className={cx(
                          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium border transition-colors shrink-0',
                          showOnlyNeedsChecking
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-[var(--surface)] text-[var(--ink-2)] border-[var(--border)] hover:bg-[var(--surface-2)]',
                        )}
                      >
                        <AlertTriangle size={12} />
                        <span>Needs checking</span>
                        <span
                          className={cx(
                            'rounded-full px-1.5 py-0.2 text-[10.5px]',
                            showOnlyNeedsChecking
                              ? 'bg-white/20 text-white'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
                          )}
                        >
                          {analysis.needsCheckingCount}
                        </span>
                      </button>
                    ) : null}

                    {analysis.totalBlankRows > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowOnlyBlankRows((prev) => !prev)}
                        className={cx(
                          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium border transition-colors shrink-0',
                          showOnlyBlankRows
                            ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                            : 'bg-[var(--surface)] text-[var(--ink-2)] border-[var(--border)] hover:bg-[var(--surface-2)]',
                        )}
                      >
                        <Filter size={12} />
                        <span>Has blank details</span>
                        <span
                          className={cx(
                            'rounded-full px-1.5 py-0.2 text-[10.5px]',
                            showOnlyBlankRows ? 'bg-white/20 text-white' : 'bg-[var(--surface-3)] text-[var(--ink)]',
                          )}
                        >
                          {analysis.totalBlankRows}
                        </span>
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="max-h-[260px] overflow-auto rounded border border-[var(--border)]">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[var(--surface-2)] sticky top-0">
                      <tr>
                        <th className="p-2 w-8">Import</th>
                        <th className="p-2">Row</th>
                        <th className="p-2">Doc No.</th>
                        <th className="p-2">Owner</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.readySample
                        .filter((r) => {
                          if (showOnlyBlankRows && !((r.blankFields && r.blankFields.length > 0) || (r.placeholderFields && r.placeholderFields.length > 0))) {
                            return false
                          }
                          if (showOnlyNeedsChecking && !(r.unreadableFields && r.unreadableFields.length > 0)) {
                            return false
                          }
                          return true
                        })
                        .map((r) => {
                        const isExcluded = excludedRows.has(r.row)
                        const rowFillCount = fillIns[r.row] ? Object.keys(fillIns[r.row]).length : 0
                        const isEditingThisRow = editingRow === r.row
                        const fieldsToEdit = getFieldsForRow(r)

                        return (
                          <Fragment key={r.row}>
                            <tr className="border-t border-[var(--border)]">
                              <td className="p-2">
                                <input
                                  type="checkbox"
                                  checked={!isExcluded}
                                  onChange={(e) => {
                                    setExcludedRows((curr) => {
                                      const next = new Set(curr)
                                      if (e.target.checked) next.delete(r.row)
                                      else next.add(r.row)
                                      return next
                                    })
                                  }}
                                />
                              </td>
                              <td className="p-2 text-[var(--ink-3)]">{r.row}</td>
                              <td className="p-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium">{r.docNo || '—'}</span>
                                  {r.warnings && r.warnings.length > 0 ? (
                                    <span
                                      className="rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-300/40 px-1.5 py-0.5 text-[10.5px] font-medium"
                                      title={r.warnings.join('\n')}
                                    >
                                      ⚠️ {r.warnings.length} warning{r.warnings.length === 1 ? '' : 's'}
                                    </span>
                                  ) : null}
                                  {r.unreadableFields && r.unreadableFields.length > 0 ? (
                                    <span
                                      className="rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-300/40 px-1.5 py-0.5 text-[10.5px] font-medium"
                                      title={r.unreadableFields.map((f) => `${f.label}: "${f.raw}" (${f.reason || 'unreadable'})`).join('\n')}
                                    >
                                      ⚠️ Needs checking ({r.unreadableFields.length})
                                    </span>
                                  ) : null}
                                  {r.blankFields && r.blankFields.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => setEditingRow(isEditingThisRow ? null : r.row)}
                                      className="rounded bg-[var(--surface-3)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
                                      title={`Blank optional details: ${r.blankFields.map((b) => b.label).join(', ')}`}
                                    >
                                      {r.blankFields.length} blank detail{r.blankFields.length === 1 ? '' : 's'}
                                    </button>
                                  ) : null}
                                  {rowFillCount > 0 ? (
                                    <span className="rounded bg-[var(--accent-soft)] text-[var(--accent)] px-1.5 py-0.5 text-[10.5px] font-semibold">
                                      {rowFillCount} filled
                                    </span>
                                  ) : null}
                                  {fieldsToEdit.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => setEditingRow(isEditingThisRow ? null : r.row)}
                                      className="text-[11px] text-[var(--accent)] hover:underline ml-1"
                                    >
                                      {isEditingThisRow ? 'Done' : 'Fill in'}
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                              <td className="p-2 truncate max-w-[200px]">{r.owner || '—'}</td>
                            </tr>

                            {isEditingThisRow && fieldsToEdit.length > 0 ? (
                              <tr className="bg-[var(--surface-2)] border-t border-b border-[var(--border)]">
                                <td colSpan={4} className="p-3">
                                  <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                      <span className="font-semibold text-[12.5px] text-[var(--ink)]">
                                        Fill in details for Row {r.row} — {r.docNo || 'Ready'}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setEditingRow(null)}
                                        className="text-[11.5px] text-[var(--ink-3)] hover:text-[var(--ink)] font-medium"
                                      >
                                        Done
                                      </button>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                                      {fieldsToEdit.map((fieldDef) => {
                                        const errKey = `${r.row}_${fieldDef.key}`
                                        const val = fillIns[r.row]?.[fieldDef.key] ?? ''
                                        return (
                                          <div key={fieldDef.key} className="space-y-1">
                                            <label className="text-[11.5px] font-medium text-[var(--ink-2)] flex items-center justify-between">
                                              <span>{fieldDef.label}</span>
                                              <span className="text-[10px] text-[var(--ink-3)]">Optional</span>
                                            </label>
                                            {fieldDef.options && Array.isArray(fieldDef.options) ? (
                                              <select
                                                className="input w-full text-[12px] py-1"
                                                value={val}
                                                onChange={(e) => handleRowFieldChange(r.row, fieldDef.key, e.target.value)}
                                              >
                                                <option value="">Leave blank</option>
                                                {fieldDef.options.map((opt) => (
                                                  <option key={opt} value={opt}>
                                                    {opt}
                                                  </option>
                                                ))}
                                              </select>
                                            ) : (
                                              <input
                                                type={fieldDef.type === 'number' ? 'text' : fieldDef.type === 'date' ? 'date' : 'text'}
                                                className="input w-full text-[12px] py-1"
                                                placeholder={`Enter ${fieldDef.label}...`}
                                                value={val}
                                                onChange={(e) => handleRowFieldChange(r.row, fieldDef.key, e.target.value)}
                                              />
                                            )}
                                            {rowErrors[errKey] ? (
                                              <p className="text-[11px] text-[var(--danger)]">{rowErrors[errKey]}</p>
                                            ) : null}
                                          </div>
                                        )
                                      })}
                                    </div>
                                    <div className="flex items-center gap-2 pt-2 border-t border-[var(--border)]">
                                      <Button size="sm" variant="primary" onClick={() => setEditingRow(null)}>
                                        Done
                                      </Button>
                                      {rowFillCount > 0 ? (
                                        <Button size="sm" variant="ghost" onClick={() => clearRowFillIns(r.row)}>
                                          Clear values for this row
                                        </Button>
                                      ) : null}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        )
                      })}
                      {analysis.readyCount > analysis.readySample.length ? (
                        <tr>
                          <td colSpan={4} className="p-2 text-center text-[var(--ink-3)]">
                            … and {analysis.readyCount - analysis.readySample.length} more ready row(s)
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {/* TAB: DRAFTS */}
            {reviewTab === 'drafts' ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <p className="text-[var(--ink-3)]">
                    These rows are missing required fields. They will import as unfinished drafts for staff to complete.
                  </p>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {analysis.needsCheckingCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowOnlyNeedsChecking((prev) => !prev)}
                        className={cx(
                          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium border transition-colors shrink-0',
                          showOnlyNeedsChecking
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-[var(--surface)] text-[var(--ink-2)] border-[var(--border)] hover:bg-[var(--surface-2)]',
                        )}
                      >
                        <AlertTriangle size={12} />
                        <span>Needs checking</span>
                        <span
                          className={cx(
                            'rounded-full px-1.5 py-0.2 text-[10.5px]',
                            showOnlyNeedsChecking
                              ? 'bg-white/20 text-white'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
                          )}
                        >
                          {analysis.needsCheckingCount}
                        </span>
                      </button>
                    ) : null}

                    {analysis.totalBlankRows > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowOnlyBlankRows((prev) => !prev)}
                        className={cx(
                          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium border transition-colors shrink-0',
                          showOnlyBlankRows
                            ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                            : 'bg-[var(--surface)] text-[var(--ink-2)] border-[var(--border)] hover:bg-[var(--surface-2)]',
                        )}
                      >
                        <Filter size={12} />
                        <span>Has blank details</span>
                        <span
                          className={cx(
                            'rounded-full px-1.5 py-0.2 text-[10.5px]',
                            showOnlyBlankRows ? 'bg-white/20 text-white' : 'bg-[var(--surface-3)] text-[var(--ink)]',
                          )}
                        >
                          {analysis.totalBlankRows}
                        </span>
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="max-h-[260px] overflow-auto rounded border border-[var(--border)]">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[var(--surface-2)] sticky top-0">
                      <tr>
                        <th className="p-2 w-8">Import</th>
                        <th className="p-2">Row</th>
                        <th className="p-2">Doc No.</th>
                        <th className="p-2">Owner</th>
                        <th className="p-2">Still to fill in</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.draftSample
                        .filter((r) => {
                          if (showOnlyBlankRows && !((r.blankFields && r.blankFields.length > 0) || (r.placeholderFields && r.placeholderFields.length > 0))) {
                            return false
                          }
                          if (showOnlyNeedsChecking && !(r.unreadableFields && r.unreadableFields.length > 0)) {
                            return false
                          }
                          return true
                        })
                        .map((r) => {
                        const isExcluded = excludedRows.has(r.row)
                        const rowFillCount = fillIns[r.row] ? Object.keys(fillIns[r.row]).length : 0
                        const isEditingThisRow = editingRow === r.row
                        const fieldsToEdit = getFieldsForRow(r)
                        const readyWithFillIns = isDraftReadyWithFillIns(r)

                        return (
                          <Fragment key={r.row}>
                            <tr className="border-t border-[var(--border)]">
                              <td className="p-2">
                                <input
                                  type="checkbox"
                                  checked={!isExcluded}
                                  onChange={(e) => {
                                    setExcludedRows((curr) => {
                                      const next = new Set(curr)
                                      if (e.target.checked) next.delete(r.row)
                                      else next.add(r.row)
                                      return next
                                    })
                                  }}
                                />
                              </td>
                              <td className="p-2 text-[var(--ink-3)]">{r.row}</td>
                              <td className="p-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium">{r.docNo || 'Untitled draft'}</span>
                                  {r.warnings && r.warnings.length > 0 ? (
                                    <span
                                      className="rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-300/40 px-1.5 py-0.5 text-[10.5px] font-medium"
                                      title={r.warnings.join('\n')}
                                    >
                                      ⚠️ {r.warnings.length} warning{r.warnings.length === 1 ? '' : 's'}
                                    </span>
                                  ) : null}
                                  {r.unreadableFields && r.unreadableFields.length > 0 ? (
                                    <span
                                      className="rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-300/40 px-1.5 py-0.5 text-[10.5px] font-medium"
                                      title={r.unreadableFields.map((f) => `${f.label}: "${f.raw}" (${f.reason || 'unreadable'})`).join('\n')}
                                    >
                                      ⚠️ Needs checking ({r.unreadableFields.length})
                                    </span>
                                  ) : null}
                                  {r.blankFields && r.blankFields.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => setEditingRow(isEditingThisRow ? null : r.row)}
                                      className="rounded bg-[var(--surface-3)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
                                      title={`Blank optional details: ${r.blankFields.map((b) => b.label).join(', ')}`}
                                    >
                                      {r.blankFields.length} blank detail{r.blankFields.length === 1 ? '' : 's'}
                                    </button>
                                  ) : null}
                                  {rowFillCount > 0 ? (
                                    <span className="rounded bg-[var(--accent-soft)] text-[var(--accent)] px-1.5 py-0.5 text-[10.5px] font-semibold">
                                      {rowFillCount} filled
                                    </span>
                                  ) : null}
                                  {readyWithFillIns ? (
                                    <span className="rounded bg-[var(--success-soft)] text-[var(--success)] px-1.5 py-0.5 text-[10.5px] font-semibold">
                                      ✓ Ready to import
                                    </span>
                                  ) : null}
                                  {fieldsToEdit.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => setEditingRow(isEditingThisRow ? null : r.row)}
                                      className="text-[11px] text-[var(--accent)] hover:underline ml-1"
                                    >
                                      {isEditingThisRow ? 'Done' : 'Fill details'}
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                              <td className="p-2 truncate max-w-[180px]">{r.owner || '—'}</td>
                              <td className="p-2">
                                {readyWithFillIns ? (
                                  <span className="text-[var(--success)] font-medium">All required fields provided</span>
                                ) : (
                                  <span className="text-[var(--warn)]">{(r.missingLabels || []).join(', ') || 'Draft'}</span>
                                )}
                              </td>
                            </tr>

                            {isEditingThisRow && fieldsToEdit.length > 0 ? (
                              <tr className="bg-[var(--surface-2)] border-t border-b border-[var(--border)]">
                                <td colSpan={5} className="p-3">
                                  <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                      <span className="font-semibold text-[12.5px] text-[var(--ink)]">
                                        Fill in details for Row {r.row} — {r.docNo || 'Draft'}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setEditingRow(null)}
                                        className="text-[11.5px] text-[var(--ink-3)] hover:text-[var(--ink)] font-medium"
                                      >
                                        Done
                                      </button>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                                      {fieldsToEdit.map((fieldDef) => {
                                        const errKey = `${r.row}_${fieldDef.key}`
                                        const val = fillIns[r.row]?.[fieldDef.key] ?? ''
                                        return (
                                          <div key={fieldDef.key} className="space-y-1">
                                            <label className="text-[11.5px] font-medium text-[var(--ink-2)] flex items-center justify-between">
                                              <span>{fieldDef.label}</span>
                                              {fieldDef.isRequired ? (
                                                <span className="text-[10px] text-[var(--warn)] font-bold">Required</span>
                                              ) : (
                                                <span className="text-[10px] text-[var(--ink-3)]">Optional</span>
                                              )}
                                            </label>
                                            {fieldDef.options && Array.isArray(fieldDef.options) ? (
                                              <select
                                                className="input w-full text-[12px] py-1"
                                                value={val}
                                                onChange={(e) => handleRowFieldChange(r.row, fieldDef.key, e.target.value)}
                                              >
                                                <option value="">Leave blank</option>
                                                {fieldDef.options.map((opt) => (
                                                  <option key={opt} value={opt}>
                                                    {opt}
                                                  </option>
                                                ))}
                                              </select>
                                            ) : (
                                              <input
                                                type={fieldDef.type === 'number' ? 'text' : fieldDef.type === 'date' ? 'date' : 'text'}
                                                className="input w-full text-[12px] py-1"
                                                placeholder={`Enter ${fieldDef.label}...`}
                                                value={val}
                                                onChange={(e) => handleRowFieldChange(r.row, fieldDef.key, e.target.value)}
                                              />
                                            )}
                                            {rowErrors[errKey] ? (
                                              <p className="text-[11px] text-[var(--danger)]">{rowErrors[errKey]}</p>
                                            ) : null}
                                          </div>
                                        )
                                      })}
                                    </div>
                                    <div className="flex items-center gap-2 pt-2 border-t border-[var(--border)]">
                                      <Button size="sm" variant="primary" onClick={() => setEditingRow(null)}>
                                        Done
                                      </Button>
                                      {rowFillCount > 0 ? (
                                        <Button size="sm" variant="ghost" onClick={() => clearRowFillIns(r.row)}>
                                          Clear values for this row
                                        </Button>
                                      ) : null}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        )
                      })}
                      {analysis.draftCount > analysis.draftSample.length ? (
                        <tr>
                          <td colSpan={5} className="p-2 text-center text-[var(--ink-3)]">
                            … and {analysis.draftCount - analysis.draftSample.length} more draft row(s)
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {/* TAB: CLEANED UP */}
            {reviewTab === 'cleaned' ? (
              <div className="space-y-3">
                <p className="text-[12px] text-[var(--ink-3)]">
                  These values were formatted unconventionally in the spreadsheet (such as units attached to numbers, currency symbols, or extra lines) and have been safely cleaned up without changing their meaning.
                </p>

                {(!analysis.cleanedSummary || analysis.cleanedSummary.length === 0) ? (
                  <div className="rounded border border-[var(--border)] p-4 text-center text-[12.5px] text-[var(--ink-3)]">
                    No values required cleaning in this sheet.
                  </div>
                ) : (
                  <div className="space-y-3 max-h-[320px] overflow-auto pr-1">
                    {analysis.cleanedSummary.map((item) => (
                      <div key={item.field} className="rounded border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[13px] text-[var(--ink)]">
                            {item.label}
                          </span>
                          <span className="text-[11.5px] text-[var(--ink-3)]">
                            {item.count} cell(s) cleaned
                          </span>
                        </div>
                        <table className="w-full text-left text-[12px]">
                          <thead className="bg-[var(--surface-2)]">
                            <tr>
                              <th className="p-1.5 w-16">Row</th>
                              <th className="p-1.5">Original in Excel</th>
                              <th className="p-1.5">Stored as</th>
                              <th className="p-1.5">Rule / Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(item.examples || []).map((ex, idx) => (
                              <tr key={idx} className="border-t border-[var(--border)]">
                                <td className="p-1.5 text-[var(--ink-3)]">Row {ex.row}</td>
                                <td className="p-1.5 font-mono text-[11.5px] text-[var(--ink-2)] truncate max-w-[140px]" title={ex.original}>
                                  {ex.original}
                                </td>
                                <td className="p-1.5 font-medium text-[var(--ink)] truncate max-w-[140px]">
                                  {String(ex.cleaned ?? '—')}
                                </td>
                                <td className="p-1.5 text-[11px] text-[var(--ink-3)]">
                                  {ex.rule || 'Normalized'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {/* TAB: DUPLICATES */}
            {reviewTab === 'duplicates' ? (
              <div className="space-y-2">
                <p className="text-[12px] text-[var(--ink-3)]">
                  These rows have document numbers that already exist in the system. They are automatically skipped.
                </p>
                <div className="max-h-[260px] overflow-auto rounded border border-[var(--border)]">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[var(--surface-2)] sticky top-0">
                      <tr>
                        <th className="p-2">Row</th>
                        <th className="p-2">Doc No.</th>
                        <th className="p-2">Owner</th>
                        <th className="p-2">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.duplicateSample.map((r, i) => (
                        <tr key={i} className="border-t border-[var(--border)]">
                          <td className="p-2 text-[var(--ink-3)]">{r.row}</td>
                          <td className="p-2 font-medium">{r.docNo}</td>
                          <td className="p-2 truncate max-w-[200px]">{r.owner || '—'}</td>
                          <td className="p-2 text-[var(--ink-3)]">{r.reason}</td>
                        </tr>
                      ))}
                      {analysis.duplicateCount > analysis.duplicateSample.length ? (
                        <tr>
                          <td colSpan={4} className="p-2 text-center text-[var(--ink-3)]">
                            … and {analysis.duplicateCount - analysis.duplicateSample.length} more duplicate(s)
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {/* TAB: PROBLEMS */}
            {reviewTab === 'problems' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[12px] text-[var(--ink-3)]">
                    These rows have invalid data (dates, numbers or unknown settings) and cannot be imported.
                  </p>
                  {analysis.problemCount > 0 ? (
                    <Button variant="secondary" size="sm" onClick={downloadProblems} disabled={busy}>
                      <Download size={13} /> Download problem rows (.xlsx)
                    </Button>
                  ) : null}
                </div>
                <div className="max-h-[260px] overflow-auto rounded border border-[var(--border)]">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[var(--surface-2)] sticky top-0">
                      <tr>
                        <th className="p-2">Row</th>
                        <th className="p-2">Doc No.</th>
                        <th className="p-2">Owner</th>
                        <th className="p-2">Problem Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.problemSample.map((r, i) => (
                        <tr key={i} className="border-t border-[var(--border)]">
                          <td className="p-2 text-[var(--ink-3)]">{r.row}</td>
                          <td className="p-2 font-medium">{r.docNo || '—'}</td>
                          <td className="p-2 truncate max-w-[180px]">{r.owner || '—'}</td>
                          <td className="p-2 text-[var(--danger)]">{r.message}</td>
                        </tr>
                      ))}
                      {analysis.problemCount > analysis.problemSample.length ? (
                        <tr>
                          <td colSpan={4} className="p-2 text-center text-[var(--ink-3)]">
                            … and {analysis.problemCount - analysis.problemSample.length} more problem row(s)
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {/* TAB: NEW BARANGAYS */}
            {reviewTab === 'barangays' ? (
              <div className="space-y-2">
                <p className="text-[12px] text-[var(--ink-3)]">
                  The following barangays were not found in the records. Approve them to create them, or map them to an existing barangay.
                </p>
                <div className="max-h-[260px] overflow-auto rounded border border-[var(--border)]">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[var(--surface-2)] sticky top-0">
                      <tr>
                        <th className="p-2">Approve</th>
                        <th className="p-2">New Barangay</th>
                        <th className="p-2">Occurrences</th>
                        <th className="p-2">Action / Mapping</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.newBarangays.map((b) => {
                        const key = `${b.number}|${b.name.toLowerCase()}`
                        const isApproved = approvedBarangays.has(key)
                        const mappedId = barangayMappings[key] || ''
                        return (
                          <tr key={key} className="border-t border-[var(--border)]">
                            <td className="p-2">
                              <input
                                type="checkbox"
                                checked={isApproved && !mappedId}
                                disabled={Boolean(mappedId)}
                                onChange={(e) => {
                                  setApprovedBarangays((curr) => {
                                    const next = new Set(curr)
                                    if (e.target.checked) next.add(key)
                                    else next.delete(key)
                                    return next
                                  })
                                }}
                              />
                            </td>
                            <td className="p-2 font-medium">
                              {b.label}
                              {b.suggestedMatch ? (
                                <p className="text-[11px] font-normal text-[var(--accent)] mt-0.5">
                                  {b.suggestedMatch.suggestion}
                                </p>
                              ) : null}
                            </td>
                            <td className="p-2 text-[var(--ink-3)]">
                              {b.count} row(s) (e.g. row {b.sampleRows?.join(', ')})
                            </td>
                            <td className="p-2">
                              <select
                                className="input input-sm text-[11.5px]"
                                value={mappedId}
                                onChange={(e) => {
                                  const val = e.target.value
                                  setBarangayMappings((curr) => {
                                    const next = { ...curr }
                                    if (!val) delete next[key]
                                    else next[key] = Number(val)
                                    return next
                                  })
                                }}
                              >
                                <option value="">Create as new barangay</option>
                                {existingBarangays.map((eb) => (
                                  <option key={eb.id} value={eb.id}>
                                    Map to: Brgy. {eb.number} – {eb.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* STEP 4: CONFIRM */}
        {step === 'confirm' ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-4 text-[13.5px]">
              <p className="font-semibold text-[var(--ink)]">
                Ready to import into {module.label}
              </p>
              <ul className="mt-2 space-y-1.5 text-[13px] text-[var(--ink-2)]">
                <li>
                  • <strong>{totalSelectedToImport}</strong> will import:{' '}
                  <span className="text-[var(--ok)] font-medium">{analysis.readyCount} complete</span>,{' '}
                  <span className="text-[var(--warn)] font-medium">{analysis.draftCount} drafts</span>
                  {analysis.needsCheckingCount > 0 ? (
                    <span className="ml-1 text-[var(--ink-3)] font-normal">
                      ({analysis.needsCheckingCount} need checking)
                    </span>
                  ) : null}.
                </li>
                {analysis.cleanedCount > 0 ? (
                  <li>
                    • <strong>{analysis.cleanedCount}</strong> row(s) had values safely cleaned up (units, currency, or extra lines).
                  </li>
                ) : null}
                {analysis.duplicateCount > 0 ? (
                  <li>• <strong>{analysis.duplicateCount}</strong> skipped as duplicates.</li>
                ) : null}
                {analysis.skippedCount > 0 ? (
                  <li>• <strong>{analysis.skippedCount}</strong> non-record rows ignored (titles, totals, or blank rows).</li>
                ) : null}
                {analysis.problemCount > 0 ? (
                  <li>• <strong>{analysis.problemCount}</strong> problem rows left out (no document number and no owner).</li>
                ) : null}
                {approvedBarangays.size > 0 ? (
                  <li>• <strong>{approvedBarangays.size}</strong> new barangays will be added.</li>
                ) : null}
                {isZa && moduleKey === 'lc' && analysis.decisionSummary ? (
                  <li>
                    • <strong>{analysis.decisionSummary.granted}</strong> Granted, <strong>{analysis.decisionSummary.denied}</strong> Denied decisions will be recorded.
                  </li>
                ) : null}
              </ul>
            </div>
            <p className="text-[12px] text-[var(--ink-3)]">
              This import will be recorded as a batch that can be undone if needed.
            </p>
          </div>
        ) : null}

        {/* STEP: DECISIONS REVIEW (ZA ONLY) */}
        {step === 'decisions_review' && decisionsPreview ? (
          <div className="space-y-4">
            {/* Sheet Selector */}
            {decisionsPreview.sheets?.length > 1 ? (
              <div className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
                <span className="text-[13px] font-medium text-[var(--ink-2)]">Worksheet:</span>
                <select
                  className="input input-sm min-w-[200px]"
                  value={decisionsPreview.sheet}
                  onChange={(e) => readDecisionsFile(null, e.target.value)}
                  disabled={busy}
                >
                  {decisionsPreview.sheets.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <span className="text-[12px] text-[var(--ink-3)]">
                  ({decisionsPreview.summary.totalRows} rows in sheet)
                </span>
              </div>
            ) : null}

            {/* Summary badges */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-center">
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-3)]">Sheet Rows</p>
                <p className="text-[20px] font-semibold text-[var(--ink)]">{decisionsPreview.summary.totalRows}</p>
              </div>
              <div className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-soft)] p-2.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ok)]">Ready to Apply</p>
                <p className="text-[20px] font-semibold text-[var(--ok)]">{selectedDecisionRows.size}</p>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-3)]">Matched in DB</p>
                <p className="text-[20px] font-semibold text-[var(--ink)]">{decisionsPreview.summary.matchedCount}</p>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-3)]">Unmatched</p>
                <p className="text-[20px] font-semibold text-[var(--ink-3)]">{decisionsPreview.summary.unmatchedCount}</p>
              </div>
            </div>

            {/* Owner mismatch warning */}
            {decisionsPreview.summary.mismatchedCount > 0 ? (
              <Alert tone="warn" title="Owner Name Mismatch Protection">
                {decisionsPreview.summary.mismatchedCount} row(s) have an owner name on the sheet that differs from the existing system record. For safety, these rows are <strong>unchecked by default</strong>. Review them below and check them only if verified.
              </Alert>
            ) : null}

            {/* Decision Value Mapping Card if non-standard decision values exist */}
            {decisionsPreview.valueMappingCandidates?.decision?.length > 0 ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--ink)]">
                  <SlidersHorizontal size={15} className="text-[var(--accent)]" />
                  <span>Map decision values from sheet</span>
                </div>
                <p className="text-[12px] text-[var(--ink-3)]">
                  The sheet uses non-standard terms for decisions. Choose whether each should become Granted or Denied:
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {decisionsPreview.valueMappingCandidates.decision.map((cand) => (
                    <div
                      key={cand.value}
                      className="flex items-center justify-between gap-2 rounded border border-[var(--border)] bg-[var(--surface)] p-2 text-[12px]"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-[var(--ink)]">“{cand.value}”</span>
                        <span className="ml-1 text-[11px] text-[var(--ink-3)]">({cand.count} row{cand.count === 1 ? '' : 's'})</span>
                      </div>
                      <select
                        className="input input-sm min-w-[120px]"
                        value={valueMappings?.decision?.[cand.value] || ''}
                        onChange={(e) => {
                          const nextMap = {
                            ...valueMappings,
                            decision: {
                              ...(valueMappings.decision || {}),
                              [cand.value]: e.target.value || undefined,
                            },
                          }
                          setValueMappings(nextMap)
                          readDecisionsFile(null, decisionsPreview.sheet, nextMap)
                        }}
                      >
                        <option value="">-- Choose --</option>
                        <option value="Granted">Granted</option>
                        <option value="Denied">Denied</option>
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Matched rows table */}
            <div className="rounded-lg border border-[var(--border)] overflow-hidden">
              <div className="flex items-center justify-between bg-[var(--surface-2)] px-3 py-2 border-b border-[var(--border)]">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={
                      selectedDecisionRows.size > 0 &&
                      selectedDecisionRows.size === decisionsPreview.matched.filter((m) => m.canApply).length
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        const allCanApply = new Set(
                          decisionsPreview.matched.filter((m) => m.canApply).map((m) => m.row),
                        )
                        setSelectedDecisionRows(allCanApply)
                      } else {
                        setSelectedDecisionRows(new Set())
                      }
                    }}
                  />
                  <span className="text-[12.5px] font-medium text-[var(--ink)]">
                    Matched Records ({decisionsPreview.matched.length})
                  </span>
                </div>
                <span className="text-[11.5px] text-[var(--ink-3)]">
                  {selectedDecisionRows.size} selected to apply
                </span>
              </div>

              <div className="max-h-[380px] overflow-auto">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[var(--surface-3)] sticky top-0 text-[11px] uppercase tracking-wider text-[var(--ink-3)]">
                    <tr>
                      <th className="p-2 w-8"></th>
                      <th className="p-2 w-14">Row</th>
                      <th className="p-2">Document #</th>
                      <th className="p-2">Owner (System vs Sheet)</th>
                      <th className="p-2">Decision</th>
                      <th className="p-2">Remarks</th>
                      <th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {decisionsPreview.matched.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-4 text-center text-[var(--ink-3)]">
                          No matching document numbers found in the sheet.
                        </td>
                      </tr>
                    ) : (
                      decisionsPreview.matched.map((m) => {
                        const isSelected = selectedDecisionRows.has(m.row)
                        return (
                          <tr
                            key={m.row}
                            className={cx(
                              'border-t border-[var(--border)] transition-colors',
                              m.ownerMismatch
                                ? 'bg-[var(--warn-soft)]/40 hover:bg-[var(--warn-soft)]/60'
                                : !m.canApply
                                  ? 'bg-[var(--surface-2)]/50 opacity-70'
                                  : isSelected
                                    ? 'bg-[var(--accent-soft)]/30'
                                    : 'hover:bg-[var(--surface-2)]',
                            )}
                          >
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                className="checkbox"
                                disabled={!m.canApply}
                                checked={isSelected}
                                onChange={(e) => {
                                  setSelectedDecisionRows((prev) => {
                                    const next = new Set(prev)
                                    if (e.target.checked) next.add(m.row)
                                    else next.delete(m.row)
                                    return next
                                  })
                                }}
                              />
                            </td>
                            <td className="p-2 font-mono text-[11px] text-[var(--ink-3)]">#{m.row}</td>
                            <td className="p-2 font-mono font-medium text-[var(--ink)]">{m.docNo}</td>
                            <td className="p-2">
                              <div className="text-[12px] font-medium text-[var(--ink)]">
                                {m.systemOwner || '—'}
                              </div>
                              {m.ownerMismatch ? (
                                <div className="mt-0.5 text-[11px] text-[var(--warn)] font-medium">
                                  ⚠️ Sheet: “{m.sheetOwner}”
                                </div>
                              ) : (
                                <div className="text-[11px] text-[var(--ink-3)]">
                                  Sheet: {m.sheetOwner}
                                </div>
                              )}
                            </td>
                            <td className="p-2">
                              {m.currentDecision ? (
                                <div className="text-[11.5px] text-[var(--ink-3)]">
                                  <span>Current: {m.currentDecision}</span>
                                </div>
                              ) : m.proposedDecision ? (
                                <span className={cx('font-semibold', m.proposedDecision === 'Granted' ? 'text-[var(--ok)]' : 'text-[var(--danger)]')}>
                                  Apply: {m.proposedDecision}
                                </span>
                              ) : (
                                <span className="text-[var(--ink-3)]">—</span>
                              )}
                            </td>
                            <td className="p-2 max-w-[200px] truncate" title={m.proposedRemarks || m.currentRemarks || ''}>
                              {m.currentRemarks ? (
                                <div className="text-[11.5px] text-[var(--ink-3)] truncate">
                                  Current: {m.currentRemarks}
                                </div>
                              ) : m.proposedRemarks ? (
                                <span className="text-[11.5px] text-[var(--ink)] font-medium truncate">
                                  Apply: {m.proposedRemarks}
                                </span>
                              ) : (
                                <span className="text-[var(--ink-3)]">—</span>
                              )}
                            </td>
                            <td className="p-2">
                              {m.ownerMismatch ? (
                                <Badge tone="warn">Owner mismatch</Badge>
                              ) : !m.canApply ? (
                                <Badge tone="neutral">Already decided</Badge>
                              ) : isSelected ? (
                                <Badge tone="ok">Will apply</Badge>
                              ) : (
                                <Badge tone="neutral">Skipped</Badge>
                              )}
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Unmatched Rows Collapsible */}
            {decisionsPreview.unmatched?.length > 0 ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[12px]">
                <button
                  type="button"
                  onClick={() => setIsUnmatchedOpen((prev) => !prev)}
                  className="flex items-center gap-2 font-medium text-[var(--ink)] hover:text-[var(--accent)] text-left w-full"
                >
                  <span className="grid h-5 w-5 place-items-center rounded bg-[var(--surface-3)] text-[var(--ink-2)]">
                    {isUnmatchedOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </span>
                  <span>Unmatched sheet rows ({decisionsPreview.unmatched.length})</span>
                  <span className="text-[11px] text-[var(--ink-3)] font-normal">
                    — rows that could not be matched to an existing record
                  </span>
                </button>

                {isUnmatchedOpen ? (
                  <div className="mt-2.5 pt-2 border-t border-[var(--border)] max-h-[220px] overflow-auto">
                    <table className="w-full text-left text-[11.5px]">
                      <thead className="bg-[var(--surface-3)] sticky top-0 text-[11px] text-[var(--ink-3)]">
                        <tr>
                          <th className="p-1.5 w-12">Row</th>
                          <th className="p-1.5">Document #</th>
                          <th className="p-1.5">Sheet Owner</th>
                          <th className="p-1.5">Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {decisionsPreview.unmatched.map((u, i) => (
                          <tr key={i} className="border-t border-[var(--border)]">
                            <td className="p-1.5 font-mono text-[var(--ink-3)]">#{u.row}</td>
                            <td className="p-1.5 font-mono font-medium">{u.docNo}</td>
                            <td className="p-1.5">{u.sheetOwner}</td>
                            <td className="p-1.5 text-[var(--ink-3)]">{u.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* STEP: DECISIONS RESULT */}
        {step === 'decisions_result' && result ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-soft)] p-4">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ok)]">Records Updated</p>
                <p className="text-[28px] font-bold text-[var(--ok)]">{result.updatedCount}</p>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-4">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-3)]">Rows Skipped</p>
                <p className="text-[28px] font-bold text-[var(--ink-3)]">{result.skippedCount}</p>
              </div>
            </div>

            <p className="text-[12.5px] text-[var(--ink-2)]">
              Decisions batch #{result.batchId} created. The decisions and remarks have been safely recorded in each record’s audit history and verification status.
            </p>

            {result.updatedRecords?.length > 0 ? (
              <div className="rounded-lg border border-[var(--border)] overflow-hidden">
                <div className="bg-[var(--surface-2)] px-3 py-2 text-[12px] font-medium text-[var(--ink)]">
                  Updated Records ({result.updatedRecords.length})
                </div>
                <div className="max-h-[200px] overflow-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[var(--surface-3)] text-[11px] uppercase tracking-wider text-[var(--ink-3)] sticky top-0">
                      <tr>
                        <th className="p-2">Document #</th>
                        <th className="p-2">Applied Fields</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.updatedRecords.map((r) => (
                        <tr key={r.id} className="border-t border-[var(--border)]">
                          <td className="p-2 font-mono font-medium">{r.doc_no}</td>
                          <td className="p-2">
                            {Object.entries(r.updates).map(([k, v]) => (
                              <Badge key={k} tone="ok" className="mr-1">
                                {k}: {v}
                              </Badge>
                            ))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* STEP 5: RESULT VIEW */}
        {step === 'result' && result ? (
          <div className="space-y-4">
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-soft)] p-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ok)]">Imported</p>
                <p className="text-[24px] font-semibold text-[var(--ok)]">{result.imported}</p>
              </div>
              <div className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] p-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--warn)]">Drafts</p>
                <p className="text-[24px] font-semibold text-[var(--warn)]">{result.drafts}</p>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-3)]">Duplicates</p>
                <p className="text-[24px] font-semibold text-[var(--ink)]">{result.duplicates}</p>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--ink-3)]">Barangays</p>
                <p className="text-[24px] font-semibold text-[var(--ink)]">{result.barangaysCreated}</p>
              </div>
            </div>

            <p className="text-[12.5px] text-[var(--ink-2)]">
              Batch #{result.batchId} created. You can find these records in the registry under the{' '}
              <strong>Imported</strong> filter.
            </p>

            {result.errors?.length > 0 ? (
              <div className="rounded border border-[var(--border)] bg-[var(--surface-2)] p-3">
                <p className="text-[12.5px] font-semibold text-[var(--danger)] mb-1">
                  Rows left out ({result.errorCount}):
                </p>
                <ul className="max-h-[140px] space-y-1 overflow-y-auto text-[12px] text-[var(--ink-2)]">
                  {result.errors.map((e, idx) => (
                    <li key={idx}>
                      Row {e.row}: {e.message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* STEP 6: HISTORY VIEW */}
        {step === 'history' ? (
          <div className="space-y-3">
            <p className="text-[12px] text-[var(--ink-3)]">
              Previous import batches for {module.label}. You can undo an import to remove unedited records.
            </p>
            <div className="max-h-[300px] overflow-auto rounded border border-[var(--border)]">
              <table className="w-full text-left text-[12px]">
                <thead className="bg-[var(--surface-2)] sticky top-0">
                  <tr>
                    <th className="p-2">Batch</th>
                    <th className="p-2">Date</th>
                    <th className="p-2">Importer</th>
                    <th className="p-2">Counts</th>
                    <th className="p-2">Status</th>
                    <th className="p-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-[var(--ink-3)]">
                        No previous imports recorded.
                      </td>
                    </tr>
                  ) : (
                    batches.map((b) => {
                      const canUndo = (b.user_id === user?.id || isZa) && !b.undone_at
                      return (
                        <tr key={b.id} className="border-t border-[var(--border)]">
                          <td className="p-2 font-medium">#{b.id}</td>
                          <td className="p-2 text-[var(--ink-3)]">{formatDateTime(b.created_at)}</td>
                          <td className="p-2">{b.user_name || '—'}</td>
                          <td className="p-2">
                            {b.kind === 'decisions'
                              ? `${b.imported_count} decisions applied`
                              : `${b.imported_count} imported (${b.draft_count} drafts)`}
                          </td>
                          <td className="p-2">
                            {b.undone_at ? (
                              <span className="text-[var(--danger)]">
                                Undone ({formatDate(b.undone_at)})
                              </span>
                            ) : (
                              <span className="text-[var(--ok)]">Active</span>
                            )}
                          </td>
                          <td className="p-2 text-right">
                            {canUndo ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                loading={busy && undoingBatchId === b.id}
                                onClick={() => undoBatch(b.id)}
                              >
                                Undo
                              </Button>
                            ) : (
                              <span className="text-[var(--ink-3)]">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
