import { useEffect, useState } from 'react'
import { Check, DatabaseBackup, HardDriveDownload, Pencil, Plus, ShieldCheck, X } from 'lucide-react'
import { api, downloadFile, saveBlob } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { formatDateTime } from '../lib/format.js'
import { Alert, Badge, Button, Field, Input, PageHeader, SectionCard, Spinner, Textarea } from '../components/ui.jsx'

function formatSize(bytes) {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function Settings() {
  const toast = useToast()
  const { permissions } = useAuth()
  const canManageClassifications = Boolean(permissions?.canManageClassifications)
  const canManageBackups = Boolean(permissions?.canManageBackups)
  const [lookups, setLookups] = useState({ classifications: [] })
  const [loading, setLoading] = useState(true)
  const [classificationName, setClassificationName] = useState('')
  const [classificationCitation, setClassificationCitation] = useState('')
  const [classificationBusy, setClassificationBusy] = useState(false)
  const [classificationError, setClassificationError] = useState('')
  const [editingClassification, setEditingClassification] = useState(null)
  const [backups, setBackups] = useState(null)
  const [backupBusy, setBackupBusy] = useState('')
  const [usage, setUsage] = useState([])
  const [verification, setVerification] = useState(null)
  const [barangays, setBarangays] = useState([])
  const [merge, setMerge] = useState({ from: '', into: '' })
  const [mergePreview, setMergePreview] = useState(null)
  const [mergeBusy, setMergeBusy] = useState('')
  const [service, setService] = useState({ targets: { simple: 3, complex: 7, highly_technical: 20 }, holidays: [] })
  const [holiday, setHoliday] = useState({ date: '', name: '', recurs: false, kind: 'regular' })
  const [serviceBusy, setServiceBusy] = useState('')
  const [citationPanel, setCitationPanel] = useState(null)
  const [citationOverrides, setCitationOverrides] = useState([])
  const [citationDraft, setCitationDraft] = useState({ barangay_id: '', citation: '' })
  const [citationBusy, setCitationBusy] = useState('')

  const loadLookups = async () => {
    try {
      setLookups(await api.get('/lookups'))
      if (canManageClassifications) {
        const [usageResult, barangayResult] = await Promise.all([
          api.get('/classifications/usage'),
          api.get('/barangays'),
        ])
        setUsage(usageResult.usage || [])
        setBarangays(barangayResult.barangays || [])
      }
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setLoading(false)
    }
  }

  const loadBackups = async () => {
    try {
      setBackups(await api.get('/admin/backups'))
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  useEffect(() => {
    if (canManageClassifications) loadLookups()
    else setLoading(false)
    if (canManageBackups) {
      loadBackups()
      api
        .get('/verification')
        .then((result) => setVerification(result))
        .catch(() => {})
    }
    if (canManageClassifications) {
      api
        .get('/service/calendar')
        .then((result) => setService(result))
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageClassifications, canManageBackups])

  useLiveRefresh(
    ['settings', 'records'],
    () => {
      if (canManageClassifications) {
        loadLookups()
        api
          .get('/service/calendar')
          .then((result) => setService(result))
          .catch(() => {})
        if (citationPanel) {
          api
            .get(`/classifications/${citationPanel.id}/citations`)
            .then((result) => setCitationOverrides(result.citations || []))
            .catch(() => {})
        }
      }
      if (canManageBackups) {
        api
          .get('/verification')
          .then((result) => setVerification(result))
          .catch(() => {})
      }
    },
    { enabled: canManageClassifications || canManageBackups },
  )

  useLiveRefresh(['backups'], loadBackups, { enabled: canManageBackups })

  const loadService = async () => {
    try {
      setService(await api.get('/service/calendar'))
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  const saveServiceTargets = async (event) => {
    event.preventDefault()
    setServiceBusy('targets')
    try {
      const result = await api.put('/service/targets', service.targets)
      setService((current) => ({ ...current, targets: result.targets }))
      toast('Service durations saved.')
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setServiceBusy('')
    }
  }

  const addHoliday = async (event) => {
    event.preventDefault()
    setServiceBusy('holiday')
    try {
      const result = await api.post('/service/holidays', holiday)
      setService((current) => ({ ...current, holidays: result.holidays }))
      setHoliday({ date: '', name: '', recurs: false, kind: 'regular' })
      toast('Holiday added. Open due dates recalculate on the next save or on Recalculate.')
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setServiceBusy('')
    }
  }

  const removeHoliday = async (item) => {
    setServiceBusy(`holiday-${item.id}`)
    try {
      const result = await api.del(`/service/holidays/${item.id}`)
      setService((current) => ({ ...current, holidays: result.holidays }))
      toast('Holiday removed.')
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setServiceBusy('')
    }
  }

  const recalculateServices = async () => {
    setServiceBusy('recalculate')
    try {
      const result = await api.post('/service/recalculate', {})
      toast(
        result.changed
          ? `Due dates recalculated: ${result.changed} of ${result.checked} open record(s) changed.`
          : `Checked ${result.checked} open record(s); no due date changed.`,
      )
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setServiceBusy('')
    }
  }

  const addClassification = async (event) => {
    event.preventDefault()
    setClassificationBusy(true)
    setClassificationError('')
    try {
      await api.post('/classifications', { name: classificationName, citation: classificationCitation })
      setClassificationName('')
      setClassificationCitation('')
      toast('Classification added.')
      await loadLookups()
    } catch (error) {
      setClassificationError(error.message)
    } finally {
      setClassificationBusy(false)
    }
  }

  const saveClassification = async (item) => {
    try {
      await api.patch(`/classifications/${item.id}`, { name: item.name, citation: item.citation || '' })
      setEditingClassification(null)
      toast('Classification updated.')
      await loadLookups()
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  const toggleClassification = async (item) => {
    try {
      await api.patch(`/classifications/${item.id}`, { active: !item.active })
      toast(item.active ? 'Classification hidden from new entries.' : 'Classification available again.')
      await loadLookups()
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  const openCitationPanel = async (item) => {
    if (citationPanel?.id === item.id) {
      setCitationPanel(null)
      return
    }
    setCitationPanel(item)
    setCitationOverrides([])
    setCitationDraft({ barangay_id: '', citation: '' })
    try {
      const result = await api.get(`/classifications/${item.id}/citations`)
      setCitationOverrides(result.citations || [])
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  const saveCitationOverride = async (event) => {
    event.preventDefault()
    if (!citationPanel || !citationDraft.barangay_id) {
      toast('Choose a barangay for the override.', 'error')
      return
    }
    setCitationBusy('save')
    try {
      const result = await api.put(
        `/classifications/${citationPanel.id}/citations/${citationDraft.barangay_id}`,
        { citation: citationDraft.citation },
      )
      setCitationOverrides(result.citations || [])
      setCitationDraft({ barangay_id: '', citation: '' })
      toast('Barangay citation saved.')
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setCitationBusy('')
    }
  }

  const removeCitationOverride = async (barangayId) => {
    if (!citationPanel) return
    setCitationBusy(`remove-${barangayId}`)
    try {
      const result = await api.put(`/classifications/${citationPanel.id}/citations/${barangayId}`, {
        citation: '',
      })
      setCitationOverrides(result.citations || [])
      toast('Barangay citation removed; that barangay prints the classification citation again.')
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setCitationBusy('')
    }
  }

  const usageFor = (id) => usage.find((row) => row.id === id)

  const saveVerification = async (isPublic) => {
    try {
      const result = await api.patch('/verification', { public: isPublic })
      setVerification({ public: result.public, configured: true })
      toast(isPublic ? 'QR verification is public again.' : 'QR verification is limited to the office network.', 'success')
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  const previewMerge = async () => {
    if (!merge.from || !merge.into) {
      toast('Choose the barangay to remove and the one to keep.', 'error')
      return
    }
    setMergeBusy('preview')
    try {
      setMergePreview(await api.get(`/barangays/${merge.from}/merge-preview?into=${merge.into}`))
    } catch (error) {
      toast(error.message, 'error')
      setMergePreview(null)
    } finally {
      setMergeBusy('')
    }
  }

  const runMerge = async () => {
    setMergeBusy('merge')
    try {
      const result = await api.post(`/barangays/${merge.from}/merge`, {
        intoId: Number(merge.into),
        confirm: true,
      })
      toast(`Merged. ${result.counts.lc} clearance(s) and ${result.counts.zc} certificate(s) moved.`, 'success')
      setMerge({ from: '', into: '' })
      setMergePreview(null)
      await loadLookups()
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setMergeBusy('')
    }
  }

  const runBackup = async () => {
    setBackupBusy('now')
    try {
      const result = await api.post('/admin/backups', {})
      toast(`Backup written to ${result.backup.filename}.`)
      setBackups(result)
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setBackupBusy('')
    }
  }

  const downloadBackup = async () => {
    setBackupBusy('download')
    try {
      const { blob, filename } = await downloadFile('/admin/backups/download')
      saveBlob(blob, filename)
      toast('Backup downloaded.')
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setBackupBusy('')
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description={
          canManageClassifications && canManageBackups
            ? 'Classifications and backups. Barangays are added and renamed while encoding LC and ZC records.'
            : canManageClassifications
              ? 'Zoning classifications. Barangays are added and renamed while encoding LC and ZC records.'
              : 'Database snapshots and backups. Zoning classifications are maintained by an Administrator or Zoning Administrator.'
        }
      />

      <div className="space-y-4">
        {canManageClassifications ? (
        <SectionCard
          title="Zoning classifications"
          description="Used by the LC zoning field, the ZC existing classification and the area rows. The Evaluation citation prints under Evaluation of Facts on the LC certificate. Deactivating hides a value from new entries without touching saved records."
        >
          <div className="overflow-hidden rounded-lg border border-[var(--border)]">
            <table className="table">
              <thead>
                <tr>
                  <th>Classification</th>
                  <th className="w-28">Used by</th>
                  <th className="w-28">Status</th>
                  <th className="w-32 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center">
                      <Spinner className="mx-auto" />
                    </td>
                  </tr>
                ) : (
                  lookups.classifications.map((item) => (
                    <tr key={item.id}>
                      <td>
                        {editingClassification?.id === item.id ? (
                          <div className="space-y-1.5">
                            <Input
                              className="input-sm"
                              value={editingClassification.name}
                              onChange={(event) =>
                                setEditingClassification({ ...editingClassification, name: event.target.value })
                              }
                              aria-label="Classification name"
                            />
                            <Textarea
                              className="input-sm"
                              rows={2}
                              value={editingClassification.citation || ''}
                              onChange={(event) =>
                                setEditingClassification({ ...editingClassification, citation: event.target.value })
                              }
                              placeholder="Evaluation citation, e.g. ANNEX “C” I. URBAN CORE A. Residential-1 Zone (RZ-1) ITEM 12."
                              aria-label="Evaluation of Facts citation"
                            />
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="font-medium">{item.name}</span>
                            <p className="text-[11.5px] leading-snug text-[var(--ink-3)]">
                              {item.citation || 'No Evaluation of Facts citation yet.'}
                            </p>
                            <button
                              type="button"
                              className="text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                              onClick={() => openCitationPanel(item)}
                            >
                              {citationPanel?.id === item.id ? 'Hide barangay citations' : 'Barangay citations'}
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="text-[12.5px] tabular-nums text-[var(--ink-2)]">
                        {usageFor(item.id)?.total
                          ? `${usageFor(item.id).total} ${usageFor(item.id).total === 1 ? 'record' : 'records'}`
                          : '—'}
                      </td>
                      <td>
                        <Badge tone={item.active ? 'granted' : 'neutral'}>{item.active ? 'Active' : 'Inactive'}</Badge>
                      </td>
                      <td className="text-right">
                        <div className="flex justify-end gap-1">
                          {editingClassification?.id === item.id ? (
                            <>
                              <button
                                type="button"
                                className="icon-btn text-[var(--accent)]"
                                onClick={() => saveClassification(editingClassification)}
                                aria-label="Save classification"
                              >
                                <Check size={15} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                onClick={() => setEditingClassification(null)}
                                aria-label="Cancel edit"
                              >
                                <X size={15} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="icon-btn"
                                onClick={() => setEditingClassification({ ...item })}
                                aria-label={`Rename ${item.name}`}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                onClick={() => toggleClassification(item)}
                                aria-label={item.active ? `Deactivate ${item.name}` : `Activate ${item.name}`}
                                title={item.active ? 'Hide from new entries' : 'Make available'}
                              >
                                {item.active ? <X size={15} /> : <Check size={15} />}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {citationPanel ? (
            <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--ink)]">
                    Barangay citations for {citationPanel.name}
                  </p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--ink-2)]">
                    An override prints under Evaluation of Facts only for LCs in that barangay. Every other barangay keeps
                    the classification citation; released certificates are never changed.
                  </p>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Close barangay citations"
                  onClick={() => setCitationPanel(null)}
                >
                  <X size={15} />
                </button>
              </div>
              {citationOverrides.length ? (
                <ul className="mt-2 divide-y divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--surface)]">
                  {citationOverrides.map((row) => (
                    <li key={row.barangay_id} className="flex items-start justify-between gap-2 px-2.5 py-2">
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium text-[var(--ink)]">
                          {row.barangay_number
                            ? `Brgy. ${row.barangay_number} – ${row.barangay_name}`
                            : `Brgy. ${row.barangay_name}`}
                        </p>
                        <p className="text-[11.5px] leading-snug text-[var(--ink-2)]">{row.citation}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Edit citation for ${row.barangay_name}`}
                          onClick={() =>
                            setCitationDraft({ barangay_id: String(row.barangay_id), citation: row.citation })
                          }
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Remove citation for ${row.barangay_name}`}
                          disabled={citationBusy === `remove-${row.barangay_id}`}
                          onClick={() => removeCitationOverride(row.barangay_id)}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[12px] text-[var(--ink-3)]">No barangay overrides yet.</p>
              )}
              <form
                onSubmit={saveCitationOverride}
                className="mt-3 grid gap-2 sm:grid-cols-[minmax(150px,220px)_1fr_auto] sm:items-end"
              >
                <Field label="Barangay" htmlFor="citation-barangay">
                  <select
                    id="citation-barangay"
                    className="input input-sm"
                    value={citationDraft.barangay_id}
                    onChange={(event) =>
                      setCitationDraft((current) => ({ ...current, barangay_id: event.target.value }))
                    }
                  >
                    <option value="">Choose a barangay</option>
                    {barangays.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.number ? `${entry.number} – ${entry.name}` : entry.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Evaluation citation for that barangay" htmlFor="citation-text">
                  <Textarea
                    id="citation-text"
                    rows={2}
                    className="input-sm"
                    value={citationDraft.citation}
                    onChange={(event) =>
                      setCitationDraft((current) => ({ ...current, citation: event.target.value }))
                    }
                    placeholder="ANNEX “C” … ITEM 12. All lots 15 meters inward …"
                  />
                </Field>
                <Button type="submit" size="sm" loading={citationBusy === 'save'}>
                  Save override
                </Button>
              </form>
            </div>
          ) : null}
          <form onSubmit={addClassification} className="mt-3 flex flex-wrap items-end gap-2">
            <Field label="New classification" htmlFor="new-classification" className="min-w-[220px] flex-1">
              <Input
                id="new-classification"
                className="input-sm"
                value={classificationName}
                onChange={(event) => setClassificationName(event.target.value)}
                placeholder="e.g. Special Economic Zone"
              />
            </Field>
            <Field
              label="Evaluation citation"
              htmlFor="new-classification-citation"
              className="min-w-[280px] flex-[2]"
              hint="Optional. Prints under Evaluation of Facts on the LC certificate."
            >
              <Input
                id="new-classification-citation"
                className="input-sm"
                value={classificationCitation}
                onChange={(event) => setClassificationCitation(event.target.value)}
                placeholder="e.g. ANNEX “C” I. URBAN CORE A. Residential-1 Zone (RZ-1) ITEM 12."
              />
            </Field>
            <Button size="sm" type="submit" variant="secondary" loading={classificationBusy}>
              <Plus size={13} /> Add
            </Button>
          </form>
          {classificationError ? (
            <Alert tone="danger" className="mt-2">
              {classificationError}
            </Alert>
          ) : null}
        </SectionCard>
        ) : null}

        {canManageClassifications ? (
          <SectionCard
            title="Service standards & holidays"
            description="The ARTA processing time per transaction type, and the days the office is closed. Saturdays and Sundays are always excluded."
          >
            <form className="grid gap-3 sm:grid-cols-3" onSubmit={saveServiceTargets}>
              {[
                ['simple', 'Simple'],
                ['complex', 'Complex'],
                ['highly_technical', 'Highly technical'],
              ].map(([key, label]) => (
                <Field key={key} label={`${label} — working days`} htmlFor={`target-${key}`}>
                  <Input
                    id={`target-${key}`}
                    type="number"
                    min={1}
                    max={60}
                    value={service.targets?.[key] ?? ''}
                    onChange={(event) =>
                      setService((current) => ({
                        ...current,
                        targets: { ...current.targets, [key]: event.target.value },
                      }))
                    }
                  />
                </Field>
              ))}
              <div className="sm:col-span-3">
                <Button type="submit" size="sm" loading={serviceBusy === 'targets'}>
                  Save durations
                </Button>
              </div>
            </form>

            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <h3 className="text-[13px] font-semibold text-[var(--ink)]">Holidays</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-[var(--ink-3)]">
                A yearly holiday repeats on its month and day; a one-off applies only to its own date. Changing this list does
                not rewrite a due date already served.
              </p>
              {service.holidays?.length ? (
                <ul className="mt-2 divide-y divide-[var(--border)]">
                  {service.holidays.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="text-[12.5px]">
                        {item.date} — {item.name}
                        {item.recurs ? ' (yearly)' : ''}
                        <span className="text-[var(--ink-3)]"> · {item.kind}</span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost h-7 w-7 justify-center p-0"
                        aria-label={`Remove ${item.name}`}
                        disabled={serviceBusy === `holiday-${item.id}`}
                        onClick={() => removeHoliday(item)}
                      >
                        <X size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[12.5px] text-[var(--ink-3)]">No holidays yet; only weekends are excluded.</p>
              )}
              <form className="mt-3 grid gap-2 sm:grid-cols-4" onSubmit={addHoliday}>
                <Input
                  type="date"
                  aria-label="Holiday date"
                  value={holiday.date}
                  required
                  onChange={(event) => setHoliday((current) => ({ ...current, date: event.target.value }))}
                />
                <Input
                  aria-label="Holiday name"
                  placeholder="e.g. Laoag City Charter Day"
                  value={holiday.name}
                  required
                  onChange={(event) => setHoliday((current) => ({ ...current, name: event.target.value }))}
                />
                <select
                  className="input"
                  aria-label="Holiday type"
                  value={holiday.kind}
                  onChange={(event) => setHoliday((current) => ({ ...current, kind: event.target.value }))}
                >
                  <option value="regular">Regular holiday</option>
                  <option value="special">Special (non-working)</option>
                  <option value="local">Local holiday</option>
                </select>
                <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-2)]">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={holiday.recurs}
                    onChange={(event) => setHoliday((current) => ({ ...current, recurs: event.target.checked }))}
                  />
                  Repeats yearly
                </label>
                <div className="sm:col-span-4">
                  <Button type="submit" size="sm" variant="secondary" loading={serviceBusy === 'holiday'}>
                    <Plus size={14} /> Add holiday
                  </Button>
                </div>
              </form>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={serviceBusy === 'recalculate'}
                onClick={recalculateServices}
              >
                Recalculate open due dates
              </Button>
              <span className="text-[12px] text-[var(--ink-3)]">
                Applies the current calendar to records not yet released. Released due dates never change.
              </span>
            </div>
          </SectionCard>
        ) : null}

        {canManageClassifications ? (
          <SectionCard
            title="Merge barangays"
            description="Move every LC and ZC from a duplicate barangay into the one you keep, then remove the duplicate. Preview always comes first."
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Barangay to remove" htmlFor="merge-from">
                <select
                  id="merge-from"
                  className="input"
                  value={merge.from}
                  onChange={(event) => {
                    setMerge((current) => ({ ...current, from: event.target.value }))
                    setMergePreview(null)
                  }}
                >
                  <option value="">Choose a barangay</option>
                  {barangays.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.number} – {item.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Barangay to keep" htmlFor="merge-into">
                <select
                  id="merge-into"
                  className="input"
                  value={merge.into}
                  onChange={(event) => {
                    setMerge((current) => ({ ...current, into: event.target.value }))
                    setMergePreview(null)
                  }}
                >
                  <option value="">Choose a barangay</option>
                  {barangays
                    .filter((item) => String(item.id) !== String(merge.from))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.number} – {item.name}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={previewMerge} loading={mergeBusy === 'preview'}>
                Preview merge
              </Button>
              {mergePreview ? (
                <Button size="sm" variant="danger" onClick={runMerge} loading={mergeBusy === 'merge'}>
                  Merge and remove the duplicate
                </Button>
              ) : null}
            </div>
            {mergePreview ? (
              <Alert tone="warn" className="mt-3" title={`${mergePreview.counts.total} record(s) will move`}>
                {mergePreview.counts.lc} clearance(s) and {mergePreview.counts.zc} certificate(s) from “{mergePreview.source.name}”
                will point at “{mergePreview.target.name}”. The duplicate barangay is then removed.
              </Alert>
            ) : null}
          </SectionCard>
        ) : null}

        {canManageBackups ? (
        <SectionCard
          title="Database & backups"
          description="A snapshot of the database is written automatically once a day while the server is running. Keep the folder on a second drive."
          actions={
            <Badge tone="neutral">
              <ShieldCheck size={11} /> Administrator & IT
            </Badge>
          }
        >
          {!backups ? (
            <div className="py-6 text-center">
              <Spinner className="mx-auto" />
            </div>
          ) : (
            <>
              {backups.health?.stale ? (
                <Alert tone="warn" className="mb-3" title="No fresh verified backup">
                  {backups.health.lastOkAt
                    ? `The last verified backup is ${backups.health.ageHours} hours old (limit ${backups.health.maxAgeHours}).`
                    : 'No backup has passed verification yet.'}{' '}
                  {backups.health.error || ''} Run a backup now and keep a copy off this computer.
                </Alert>
              ) : null}
              {backups.health?.mirrorError ? (
                <Alert tone="warn" className="mb-3" title="The mirror copy failed">
                  The verified backup is on this computer only: {backups.health.mirrorError}
                </Alert>
              ) : null}
              {backups.health?.lowDisk ? (
                <Alert tone="warn" className="mb-3" title="The backup drive is nearly full">
                  Free space is below the configured minimum. Free space or move the backups to a larger drive.
                </Alert>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
                  <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
                    Backup folder
                  </p>
                  <p className="mt-1 break-all font-mono text-[12px] text-[var(--ink-2)]">{backups.folder}</p>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
                  <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
                    Last backup
                  </p>
                  <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                    {backups.lastBackupAt ? formatDateTime(backups.lastBackupAt) : 'No backup yet'}
                  </p>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
                  <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
                    Retention
                  </p>
                  <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">{backups.retention} backup files</p>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
                  <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
                    Verification
                  </p>
                  <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
                    {backups.health?.error
                      ? 'Failed — check the last run'
                      : backups.health?.lastOkAt
                        ? `Passed · ${backups.health.ageHours}h ago`
                        : 'Not checked yet'}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={runBackup} loading={backupBusy === 'now'}>
                  <DatabaseBackup size={13} /> Back up now
                </Button>
                <Button size="sm" variant="secondary" onClick={downloadBackup} loading={backupBusy === 'download'}>
                  <HardDriveDownload size={13} /> Download backup
                </Button>
              </div>

              {backups.files.length ? (
                <div className="mt-4 overflow-hidden rounded-lg border border-[var(--border)]">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Backup file</th>
                        <th>Written</th>
                        <th className="text-right">Size</th>
                      </tr>
                    </thead>
                    <tbody>
                      {backups.files.slice(0, 6).map((file) => (
                        <tr key={file.filename}>
                          <td className="font-mono text-[12px]">{file.filename}</td>
                          <td className="text-[13px] text-[var(--ink-2)]">{formatDateTime(file.at)}</td>
                          <td className="text-right text-[13px] tabular-nums text-[var(--ink-2)]">
                            {formatSize(file.size)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              <p className="hint">
                Automatic backups run at 2:00 AM daily. Every snapshot is read back and checked with SQLite's
                integrity check before it counts. Set <code className="text-[12px]">BACKUP_DIR</code> to the second
                drive and <code className="text-[12px]">BACKUP_MIRROR_DIR</code> to a third location; a verified copy
                is written to both. Test a restore with <code className="text-[12px]">npm run restore</code>.
                {backups.mirrorFolder ? ` Mirror: ${backups.mirrorFolder}.` : ' The mirror folder is not configured.'}
              </p>
            </>
          )}
        </SectionCard>
        ) : null}

        {canManageBackups ? (
          <SectionCard
            title="QR verification"
            description="A printed QR can be checked from any phone, or limited to the office network. The setting applies to both the token and legacy links."
          >
            {!verification ? (
              <div className="py-4 text-center">
                <Spinner className="mx-auto" />
              </div>
            ) : (
              <div className="space-y-2 text-[13px]">
                <label className="flex items-start gap-2">
                  <input
                    type="radio"
                    name="verify-public"
                    checked={verification.public}
                    onChange={() => saveVerification(true)}
                    className="mt-0.5"
                  />
                  <span>
                    Anyone with the link
                    <span className="block text-[11.5px] text-[var(--ink-3)]">
                      Works from phones outside the office; no owner or payment details are shown.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input
                    type="radio"
                    name="verify-public"
                    checked={!verification.public}
                    onChange={() => saveVerification(false)}
                    className="mt-0.5"
                  />
                  <span>
                    Office network only
                    <span className="block text-[11.5px] text-[var(--ink-3)]">
                      Requests from outside the LGU Laoag network are refused.
                    </span>
                  </span>
                </label>
              </div>
            )}
          </SectionCard>
        ) : null}

        <p className="px-1 pb-2 text-[12px] leading-relaxed text-[var(--ink-3)]">
          Employees choose their role at registration; an Administrator or Zoning Administrator can change it on the Users page.{' '}
          {canManageClassifications
            ? 'The Zoning Administrator role unlocks the restricted remark fields.'
            : 'Zoning classifications are maintained by an Administrator or Zoning Administrator.'}{' '}
          Barangays are added from the LC and ZC forms; duplicates can be merged above.
        </p>
      </div>
    </>
  )
}
