import { useEffect, useState } from 'react'
import { ScrollText } from 'lucide-react'
import { api } from '../lib/api.js'
import { formatDateTime } from '../lib/format.js'
import { Alert, Badge, Button, EmptyState, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'

const actionLabels = {
  register: 'Registered',
  approve: 'Approved',
  role_change: 'Role changed',
  enable: 'Enabled',
  disable: 'Disabled',
  password_reset: 'Password reset',
  password_change: 'Password changed',
  backup_create: 'Backup created',
  backup_download: 'Backup downloaded',
}

export default function AuditLog() {
  const [entries, setEntries] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    api
      .get('/audit')
      .then((result) => {
        if (alive) setEntries(result.entries || [])
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })
    return () => {
      alive = false
    }
  }, [])

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Account audit log"
        description="Read-only history of account, password and backup actions. Zoning record changes are audited separately on each record."
      />

      {error ? (
        <Alert tone="danger" className="mb-4">
          {error}
        </Alert>
      ) : null}

      <SectionCard bodyClassName="p-0">
        {!entries ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2, 3].map((item) => (
              <SkeletonBlock key={item} className="h-10 w-full" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="No account actions yet"
            description="Approvals, role changes, password resets and backup downloads will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>By</th>
                  <th className="hidden md:table-cell">Detail</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="whitespace-nowrap text-[13px] text-[var(--ink-2)]">
                      {formatDateTime(entry.created_at)}
                    </td>
                    <td>
                      <Badge tone={entry.entity_type === 'system' ? 'warn' : 'neutral'}>
                        {actionLabels[entry.action] || entry.action}
                      </Badge>
                    </td>
                    <td className="text-[13px] text-[var(--ink-2)]">
                      {entry.entity_type === 'system' ? 'System' : `User #${entry.entity_id}`}
                    </td>
                    <td className="text-[13px] text-[var(--ink-2)]">{entry.user_name || '—'}</td>
                    <td className="hidden max-w-[360px] text-[13px] text-[var(--ink-3)] md:table-cell">
                      <span className="block truncate">
                        {entry.old_value ? `${entry.old_value} → ` : ''}
                        {entry.new_value || '—'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </>
  )
}
