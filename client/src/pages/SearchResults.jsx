import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { QrCode, Search } from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useToast } from '../lib/toast.jsx'
import { Alert, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'
import { formatDate } from '../lib/format.js'

export default function SearchResults() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const initial = params.get('q') || ''
  const [query, setQuery] = useState(initial)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [scan, setScan] = useState('')
  const [scanBusy, setScanBusy] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['records'], () => setReloadKey((key) => key + 1), { enabled: Boolean(initial.trim()) })

  useEffect(() => {
    setQuery(initial)
    if (!initial.trim()) {
      setData({ q: '', groups: [], total: 0 })
      return
    }
    let alive = true
    setError('')
    api
      .get(`/search?q=${encodeURIComponent(initial)}`)
      .then((result) => alive && setData(result))
      .catch((requestError) => alive && setError(requestError.message))
    return () => {
      alive = false
    }
  }, [initial, reloadKey])

  const submit = (event) => {
    event.preventDefault()
    setParams(query.trim() ? { q: query.trim() } : {})
  }

  const scanCode = async (event) => {
    event.preventDefault()
    if (!scan.trim()) return
    setScanBusy(true)
    try {
      const result = await api.post('/qr/scan', { code: scan })
      if (result.token) navigate(`/v/${result.token}`)
      else navigate(`/${result.module}/${result.recordId}`)
    } catch (requestError) {
      toast(requestError.message, 'error')
    } finally {
      setScanBusy(false)
    }
  }

  return (
    <div className="page-in">
      <PageHeader
        eyebrow="Search"
        title="Find a record or scan a code"
        description="Search by document number, owner, lot, OR number or barangay. Old formats such as 26-001 and 2026--ZC-43 are matched too."
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <form onSubmit={submit} className="card flex flex-wrap gap-2 p-3">
            <label className="min-w-0 flex-1">
              <span className="sr-only">Search records</span>
              <input
                className="input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Number, owner, lot, OR no. or barangay"
                autoFocus
              />
            </label>
            <button type="submit" className="btn btn-primary">
              <Search size={15} /> Search
            </button>
          </form>

          {error ? <Alert tone="danger" title="Search failed">{error}</Alert> : null}

          {!data ? (
            <SkeletonBlock className="h-40 w-full" />
          ) : !data.groups?.length ? (
            <div className="card px-6 py-16 text-center">
              <p className="text-[15px] font-semibold">{data.q ? 'No records match' : 'Type something to search'}</p>
              <p className="mt-1 text-[13px] text-[var(--ink-3)]">
                {data.q ? 'Try the printed number, the owner name, or the OR number.' : 'Results are grouped by record type.'}
              </p>
            </div>
          ) : (
            data.groups.map((group) => (
              <SectionCard key={group.module} title={`${group.moduleLabel} (${group.rows.length})`}>
                <ul className="divide-y divide-[var(--border)]">
                  {group.rows.map((row) => (
                    <li key={`${group.module}-${row.id}`} className="py-2.5 first:pt-0 last:pb-0">
                      <Link to={`/${group.module}/${row.id}`} className="flex flex-wrap items-baseline justify-between gap-2 hover:underline">
                        <span className="font-medium">
                          {group.module === 'monitoring'
                            ? row.business_name || 'Untitled draft'
                            : row.doc_no || 'Untitled draft'}
                        </span>
                        <span className="text-[12.5px] text-[var(--ink-3)]">
                          {row.owner || '—'} · {formatDate(row.date)} {row.location ? `· ${row.location}` : ''}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            ))
          )}
        </div>

        <aside className="space-y-4">
          <SectionCard title="Scan or paste a code" description="Accepts a bare token or a full verification link.">
            <form onSubmit={scanCode} className="space-y-2">
              <input
                className="input"
                value={scan}
                onChange={(event) => setScan(event.target.value)}
                placeholder="https://…/v/AbCdEf123 or AbCdEf123"
              />
              <button type="submit" className="btn btn-secondary w-full" disabled={scanBusy}>
                <QrCode size={14} /> {scanBusy ? 'Checking…' : 'Open the record'}
              </button>
            </form>
          </SectionCard>
          <SectionCard title="Reports">
            <Link to="/reports" className="text-[13.5px] font-medium text-[var(--accent)] hover:underline">
              Open monthly and yearly reports →
            </Link>
          </SectionCard>
        </aside>
      </div>
    </div>
  )
}
