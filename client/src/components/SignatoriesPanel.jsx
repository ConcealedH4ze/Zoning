import { useEffect, useState } from 'react'
import { Check, Plus, Trash2, Upload } from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { Alert, Button, Field, Input, SectionCard, Select, SkeletonBlock, Textarea } from './ui.jsx'
import { ConfirmDialog, Modal } from './Modal.jsx'

const ACTING_MODES = [
  { key: 'none', label: 'Regular' },
  { key: 'acting', label: 'Acting' },
  { key: 'oic', label: 'Officer-in-Charge (OIC)' },
]

const emptyForm = (officeKey) => ({
  office_key: officeKey || 'zoning_officer',
  full_name: '',
  position: '',
  acting_mode: 'none',
  status: 'active',
  signature_asset_hash: '',
  notes: '',
})

const addButtonLabel = (officeKey) =>
  officeKey === 'cpdc' ? 'Add CPDC coordinator' : 'Add officer'

export default function SignatoriesPanel() {
  const toast = useToast()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [busy, setBusy] = useState('')

  const load = async () => {
    try {
      setError('')
      setData(await api.get('/signatories'))
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  useEffect(() => {
    load()
  }, [])

  useLiveRefresh(['settings'], () => {
    load()
  })

  const startAdd = (officeKey) => {
    setEditing(null)
    setForm(emptyForm(officeKey))
  }

  const startEdit = (term) => {
    setEditing(term)
    setForm({
      office_key: term.officeKey,
      full_name: term.fullName,
      position: term.position,
      acting_mode: term.actingMode || 'none',
      status: 'active',
      signature_asset_hash: term.signatureAssetHash || '',
      notes: term.notes || '',
    })
  }

  const uploadSignature = async (file) => {
    const body = new FormData()
    body.append('file', file)
    body.append('notes', `Signature for ${form?.full_name || 'signatory'}`)
    const result = await api.upload('/assets', body)
    setForm((current) => ({ ...current, signature_asset_hash: result.asset.hash }))
    toast('Signature image ready. Save to apply it.', 'success')
  }

  const save = async () => {
    if (!form) return
    setBusy('save')
    try {
      if (editing) await api.patch(`/signatories/${editing.id}`, form)
      else await api.post('/signatories', form)
      toast(editing ? 'Officer updated.' : 'Officer added.', 'success')
      setForm(null)
      setEditing(null)
      await load()
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const activate = async (term) => {
    setBusy(`activate-${term.id}`)
    try {
      await api.patch(`/signatories/${term.id}`, { status: 'active' })
      toast(`${term.fullName} is now active for printed certificates.`, 'success')
      await load()
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const activateAllDrafts = async () => {
    const drafts = data?.offices?.flatMap((office) => office.terms.filter((term) => term.status === 'draft')) || []
    if (!drafts.length) return
    setBusy('activate-all')
    try {
      for (const term of drafts) {
        await api.patch(`/signatories/${term.id}`, { status: 'active' })
      }
      toast(`${drafts.length} ${drafts.length === 1 ? 'signatory' : 'signatories'} activated.`, 'success')
      await load()
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const confirmRemove = async () => {
    if (!removing) return
    setBusy('remove')
    try {
      await api.del(`/signatories/${removing.id}`)
      toast(`${removing.fullName} was removed from the list.`, 'success')
      setRemoving(null)
      await load()
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  if (error) {
    return (
      <Alert tone="danger" title="Signatories could not be opened">
        {error}
      </Alert>
    )
  }
  if (!data) {
    return <SkeletonBlock className="h-72 w-full" />
  }

  const draftCount = data.offices.reduce(
    (sum, office) => sum + office.terms.filter((term) => term.status === 'draft').length,
    0,
  )

  return (
    <div className="space-y-4">
      {draftCount > 0 ? (
        <Alert
          tone="warn"
          title={`${draftCount} ${draftCount === 1 ? 'signatory is' : 'signatories are'} still in draft`}
          action={
            <Button size="sm" variant="primary" onClick={activateAllDrafts} loading={busy === 'activate-all'}>
              <Check size={14} /> Activate all
            </Button>
          }
        >
          Draft signatories do not appear on printed certificates until activated. Confirm each name and position below,
          then click Activate.
        </Alert>
      ) : null}

      <Alert tone="info" title="Officers and CPDC coordinators">
        Add the officers and CPDC coordinators who sign certificates. If an employee retires or leaves, remove them from
        the list here so they no longer appear when printing.
      </Alert>

      {data.offices.map((office) => (
        <SectionCard
          key={office.key}
          title={office.label}
          description={office.help}
          actions={
            <Button size="sm" variant="secondary" onClick={() => startAdd(office.key)}>
              <Plus size={14} /> {addButtonLabel(office.key)}
            </Button>
          }
        >
          {office.terms.length === 0 ? (
            <p className="text-[13px] text-[var(--ink-3)]">No officers added yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Position</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {office.terms.map((term) => (
                    <tr key={term.id}>
                      <td>
                        <p className="font-medium">
                          {term.fullName}
                          {term.status === 'draft' ? (
                            <span className="ml-2 rounded border border-[var(--warn-border)] bg-[var(--warn-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--warn)]">
                              Draft
                            </span>
                          ) : term.status === 'retired' ? (
                            <span className="ml-2 rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-3)]">
                              Retired
                            </span>
                          ) : null}
                          {term.actingMode !== 'none' ? (
                            <span className="ml-2 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] text-[var(--accent)]">
                              {term.actingMode === 'oic' ? 'OIC' : 'Acting'}
                            </span>
                          ) : null}
                        </p>
                      </td>
                      <td className="text-[12.5px]">{term.position}</td>
                      <td className="text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {term.status !== 'active' ? (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => activate(term)}
                              loading={busy === `activate-${term.id}`}
                            >
                              <Check size={13} /> Activate
                            </Button>
                          ) : null}
                          <Button size="sm" variant="secondary" onClick={() => startEdit(term)}>
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="text-[var(--danger)]"
                            onClick={() => setRemoving(term)}
                            aria-label={`Remove ${term.fullName}`}
                            title="Remove from list"
                          >
                            <Trash2 size={13} /> Remove
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ))}

      <Modal
        open={Boolean(form)}
        onClose={() => setForm(null)}
        title={editing ? 'Edit officer / CPDC coordinator' : 'Add officer / CPDC coordinator'}
        description="The name and position print under the signature line on certificates."
        footer={
          <>
            <Button variant="secondary" onClick={() => setForm(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} loading={busy === 'save'}>
              Save
            </Button>
          </>
        }
      >
        {form ? (
          <div className="space-y-3">
            <Field label="Office" htmlFor="sig-office">
              <Select
                id="sig-office"
                value={form.office_key}
                onChange={(event) => setForm((current) => ({ ...current, office_key: event.target.value }))}
              >
                {data.offices.map((office) => (
                  <option key={office.key} value={office.key}>
                    {office.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name" htmlFor="sig-name" required>
                <Input
                  id="sig-name"
                  value={form.full_name}
                  onChange={(event) => setForm((current) => ({ ...current, full_name: event.target.value }))}
                  placeholder="e.g. ENGR. JUAN C. DELA CRUZ"
                />
              </Field>
              <Field label="Position" htmlFor="sig-position" required hint="Printed under the name, e.g. Zoning Officer II.">
                <Input
                  id="sig-position"
                  value={form.position}
                  onChange={(event) => setForm((current) => ({ ...current, position: event.target.value }))}
                />
              </Field>
              <Field label="Role type" htmlFor="sig-acting">
                <Select
                  id="sig-acting"
                  value={form.acting_mode}
                  onChange={(event) => setForm((current) => ({ ...current, acting_mode: event.target.value }))}
                >
                  {ACTING_MODES.map((mode) => (
                    <option key={mode.key} value={mode.key}>
                      {mode.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Signature image" htmlFor="sig-signature" hint="Optional PNG, JPEG or WebP, up to 2 MB.">
              <div className="flex items-center gap-2">
                <input
                  id="sig-signature"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="input"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) uploadSignature(file).catch((requestError) => toast(requestError.message, 'error'))
                  }}
                />
                {form.signature_asset_hash ? (
                  <img
                    src={`/api/assets/${form.signature_asset_hash}`}
                    alt="Signature"
                    className="h-10 w-24 object-contain"
                  />
                ) : (
                  <Upload size={14} className="text-[var(--ink-3)]" />
                )}
              </div>
            </Field>
            <Field label="Notes" htmlFor="sig-notes">
              <Textarea
                id="sig-notes"
                rows={2}
                value={form.notes}
                onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
              />
            </Field>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(removing)}
        title={`Remove ${removing?.fullName || 'officer'}?`}
        description="They will be removed from the signatories list. Previously printed certificates keep their own print log."
        confirmLabel="Remove"
        tone="danger"
        loading={busy === 'remove'}
        onConfirm={confirmRemove}
        onClose={() => setRemoving(null)}
      />
    </div>
  )
}
