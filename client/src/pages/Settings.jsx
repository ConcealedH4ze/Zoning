import { useEffect, useState } from 'react'
import { Check, DatabaseBackup, HardDriveDownload, Pencil, Plus, ShieldCheck, X } from 'lucide-react'
import { api, downloadFile, saveBlob } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { formatDateTime } from '../lib/format.js'
import { Alert, Badge, Button, Field, Input, PageHeader, SectionCard, Spinner } from '../components/ui.jsx'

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
  const [classificationBusy, setClassificationBusy] = useState(false)
  const [classificationError, setClassificationError] = useState('')
  const [editingClassification, setEditingClassification] = useState(null)
  const [backups, setBackups] = useState(null)
  const [backupBusy, setBackupBusy] = useState('')

  const loadLookups = async () => {
    try {
      setLookups(await api.get('/lookups'))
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
    if (canManageBackups) loadBackups()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageClassifications, canManageBackups])

  const addClassification = async (event) => {
    event.preventDefault()
    setClassificationBusy(true)
    setClassificationError('')
    try {
      await api.post('/classifications', { name: classificationName })
      setClassificationName('')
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
      await api.patch(`/classifications/${item.id}`, { name: item.name })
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
          description="Used by the LC zoning field, the ZC existing classification and the area rows. Deactivating hides a value from new entries without touching saved records."
        >
          <div className="overflow-hidden rounded-lg border border-[var(--border)]">
            <table className="table">
              <thead>
                <tr>
                  <th>Classification</th>
                  <th className="w-28">Status</th>
                  <th className="w-32 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={3} className="py-8 text-center">
                      <Spinner className="mx-auto" />
                    </td>
                  </tr>
                ) : (
                  lookups.classifications.map((item) => (
                    <tr key={item.id}>
                      <td>
                        {editingClassification?.id === item.id ? (
                          <Input
                            className="input-sm"
                            value={editingClassification.name}
                            onChange={(event) =>
                              setEditingClassification({ ...editingClassification, name: event.target.value })
                            }
                            aria-label="Classification name"
                          />
                        ) : (
                          <span className="font-medium">{item.name}</span>
                        )}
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
              <div className="grid gap-3 sm:grid-cols-3">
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
                Automatic backups run at 2:00 AM daily. Set <code className="text-[12px]">BACKUP_DIR</code> in{' '}
                <code className="text-[12px]">.env</code> to the second drive chosen by LGU IT.
              </p>
            </>
          )}
        </SectionCard>
        ) : null}

        <p className="px-1 pb-2 text-[12px] leading-relaxed text-[var(--ink-3)]">
          Employees choose their role at registration; an Administrator or IT Administrator can change it on the Users page.{' '}
          {canManageClassifications
            ? 'The Zoning Administrator role unlocks the restricted remark fields.'
            : 'Zoning classifications are maintained by an Administrator or Zoning Administrator.'}{' '}
          Barangays are managed from the LC and ZC forms.
        </p>
      </div>
    </>
  )
}
