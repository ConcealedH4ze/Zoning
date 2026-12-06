import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, X } from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { Alert, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'
import { MODULES } from '../modules.js'
import { humanFieldLabel } from '../lib/format.js'

export default function ReviewQueue() {
  const { user } = useAuth()
  const toast = useToast()
  const canDecide = user?.role === 'za'
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('open')
  const [values, setValues] = useState({})
  const [reasons, setReasons] = useState({})
  const [busy, setBusy] = useState('')
  const [selected, setSelected] = useState([])
  const [bulkReason, setBulkReason] = useState('')
  const [bulkBusy, setBulkBusy] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['review', 'records'], () => setReloadKey((key) => key + 1))

  useEffect(() => {
    let alive = true
    setError('')
    api
      .get(`/review?status=${status}`)
      .then((result) => {
        if (!alive) return
        setData(result)
        const seeded = {}
        for (const item of result.items) {
          seeded[item.id] = item.suggested_fix && !/^(enter|check|confirm|review|ask)\b/i.test(item.suggested_fix) ? item.suggested_fix : ''
        }
        setValues(seeded)
      })
      .catch((requestError) => alive && setError(requestError.message))
    return () => {
      alive = false
    }
  }, [status, reloadKey])

  const act = async (item, action) => {
    setBusy(`${action}-${item.id}`)
    try {
      if (action === 'accept') {
        await api.post(`/review/${item.id}/accept`, { value: values[item.id] ?? item.suggested_fix })
        toast('Correction applied and recorded in the audit trail.', 'success')
      } else {
        await api.post(`/review/${item.id}/dismiss`, { reason: reasons[item.id] || '' })
        toast('Item dismissed with your reason.', 'info')
      }
      setReloadKey((value) => value + 1)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBusy('')
    }
  }

  const toggleSelected = (id) => {
    setSelected((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]))
  }

  const bulkAction = async (action) => {
    setBulkBusy(action)
    try {
      const result = await api.post('/review/bulk', { ids: selected, action, reason: bulkReason })
      toast(`${result.count} item${result.count === 1 ? '' : 's'} ${action === 'accept' ? 'accepted' : 'dismissed'}.`, 'success')
      setSelected([])
      setBulkReason('')
      setReloadKey((value) => value + 1)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setBulkBusy('')
    }
  }

  if (error) return <Alert tone="danger" title="The review queue could not be loaded">{error}</Alert>

  return (
    <div className="page-in">
      <PageHeader
        eyebrow="Review queue"
        title="Imported rows that need a decision"
        description="Every item came from the workbook import. Accepting applies the correction to the record and writes an audit entry; dismissing needs a reason. Nothing changes silently."
        actions={
          <div className="flex items-center gap-2">
            <label className="text-[13px] text-[var(--ink-2)]">
              Show
              <select
                className="ml-2 h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="open">Open</option>
                <option value="resolved">Resolved</option>
                <option value="dismissed">Dismissed</option>
                <option value="all">Everything</option>
              </select>
            </label>
          </div>
        }
      />

      {!data ? (
        <SkeletonBlock className="h-64 w-full" />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-4">
            {[
              ['Open', data.counts.open],
              ['Resolved', data.counts.resolved],
              ['Dismissed', data.counts.dismissed],
              ['Total', data.counts.total],
            ].map(([label, value]) => (
              <div key={label} className="card p-4">
                <p className="text-[12.5px] text-[var(--ink-2)]">{label}</p>
                <p className="mt-1 text-[22px] font-semibold tabular-nums">{value}</p>
              </div>
            ))}
          </div>

          {canDecide && selected.length ? (
            <div className="card mb-4 flex flex-wrap items-center gap-2 p-3">
              <span className="text-[13px] font-medium">{selected.length} selected</span>
              <input
                className="input h-9 w-[240px]"
                value={bulkReason}
                onChange={(event) => setBulkReason(event.target.value)}
                placeholder="Reason (required to dismiss)"
                aria-label="Reason for the selected items"
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => bulkAction('accept')}
                loading={bulkBusy === 'accept'}
              >
                <Check size={13} /> Accept selected
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => bulkAction('dismiss')}
                loading={bulkBusy === 'dismiss'}
              >
                <X size={13} /> Dismiss selected
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected([])}>
                Clear
              </button>
            </div>
          ) : null}

          {data.groups.length === 0 ? (
            <div className="card px-6 py-16 text-center">
              <p className="text-[15px] font-semibold">Nothing to review</p>
              <p className="mt-1 text-[13px] text-[var(--ink-3)]">This queue has no items with that status.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {data.groups.map((group) => (
                <SectionCard key={group.category} title={`${group.category} (${group.count})`}>
                  <ul className="divide-y divide-[var(--border)]">
                    {group.items.map((item) => (
                      <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            {item.status === 'open' && canDecide ? (
                              <label className="mb-1 flex items-center gap-1.5 text-[12px] text-[var(--ink-3)]">
                                <input
                                  type="checkbox"
                                  checked={selected.includes(item.id)}
                                  onChange={() => toggleSelected(item.id)}
                                  aria-label={`Select item ${item.id}`}
                                />
                                Select for bulk action
                              </label>
                            ) : null}
                            <p className="text-[13.5px] font-medium">{item.issue}</p>
                            <p className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                              {MODULES[item.module]?.short || item.module}
                              {item.record_doc_no ? (
                                <>
                                  {' · '}
                                  <Link to={`/${item.module}/${item.record_id}`} className="text-[var(--accent)] hover:underline">
                                    {item.record_doc_no}
                                  </Link>
                                </>
                              ) : (
                                ' · no linked record'
                              )}
                              {item.field ? ` · ${humanFieldLabel(item.field)}` : ''}
                              {item.raw_value ? ` · was “${item.raw_value}”` : ''}
                            </p>
                            {item.suggested_fix ? (
                              <p className="mt-1 text-[12px] text-[var(--ink-2)]">Suggestion: {item.suggested_fix}</p>
                            ) : null}
                            {item.status !== 'open' ? (
                              <p className="mt-1 text-[12px] font-medium text-[var(--ok)]">
                                {item.status === 'resolved' ? 'Resolved' : 'Dismissed'}
                                {item.notes ? ` — ${item.notes}` : ''}
                              </p>
                            ) : null}
                          </div>

                          {item.status === 'open' && canDecide ? (
                            <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
                              <input
                                className="input h-9 w-[180px]"
                                value={values[item.id] ?? ''}
                                onChange={(event) => setValues((current) => ({ ...current, [item.id]: event.target.value }))}
                                placeholder="Corrected value"
                                aria-label={`Corrected value for item ${item.id}`}
                                disabled={!item.record_id}
                              />
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => act(item, 'accept')}
                                loading={busy === `accept-${item.id}`}
                                disabled={!item.record_id}
                              >
                                <Check size={13} /> Accept
                              </button>
                              <input
                                className="input h-9 w-[180px]"
                                value={reasons[item.id] ?? ''}
                                onChange={(event) => setReasons((current) => ({ ...current, [item.id]: event.target.value }))}
                                placeholder="Reason to dismiss"
                                aria-label={`Dismissal reason for item ${item.id}`}
                              />
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => act(item, 'dismiss')}
                                loading={busy === `dismiss-${item.id}`}
                              >
                                <X size={13} /> Dismiss
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </SectionCard>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
