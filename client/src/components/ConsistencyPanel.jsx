import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { SectionCard } from './ui.jsx'

export default function ConsistencyPanel({ moduleKey, recordId }) {
  const { user } = useAuth()
  const toast = useToast()
  const [items, setItems] = useState([])
  const [busy, setBusy] = useState(false)
  const isZa = user?.role === 'za'

  const load = () => {
    if (!isZa) return
    api
      .get(`/checks?module=${moduleKey}&recordId=${recordId}`)
      .then((result) => setItems(result.items || []))
      .catch(() => setItems([]))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleKey, recordId, isZa])

  if (!isZa || items.length === 0) return null

  const refresh = async () => {
    setBusy(true)
    try {
      const result = await api.post(`/checks/op/${recordId}/refresh`, {})
      toast(`Refreshed ${result.changed} field${result.changed === 1 ? '' : 's'} from the linked clearance.`, 'success')
      load()
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard
      title="Consistency notes"
      description="This record disagrees with itself or with its linked clearance."
      className="mt-4"
    >
      <ul className="space-y-2">
        {items.map((item, index) => (
          <li key={`${item.kind}-${index}`} className="flex flex-wrap items-start justify-between gap-2 text-[13px]">
            <span className="text-[var(--ink-2)]">{item.message}</span>
            {item.action === 'refresh_op' ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={refresh} loading={busy}>
                <RefreshCw size={13} /> Refresh from LC
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </SectionCard>
  )
}
