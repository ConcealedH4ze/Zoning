import { useEffect, useState } from 'react'
import { Download, LogOut, ScrollText } from 'lucide-react'
import { api, downloadFile, saveBlob } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { formatDateTime } from '../lib/format.js'
import { Alert, Badge, Button, EmptyState, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'

function deviceLabel(value) {
  const agent = String(value || '')
  if (!agent) return ''
  if (agent === 'node') return 'API client'
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Chrome\//.test(agent)
      ? 'Chrome'
      : /Firefox\//.test(agent)
        ? 'Firefox'
        : /Safari\//.test(agent)
          ? 'Safari'
          : 'Browser'
  const system = /Windows/.test(agent)
    ? 'Windows'
    : /Android/.test(agent)
      ? 'Android'
      : /iPhone|iPad/.test(agent)
        ? 'iOS'
        : /Mac OS/.test(agent)
          ? 'macOS'
          : /Linux/.test(agent)
            ? 'Linux'
            : ''
  return system ? `${browser} on ${system}` : browser
}

const actionLabels = {
  register: 'Account registered',
  approve: 'Account approved',
  role_change: 'Role changed',
  enable: 'Account enabled',
  disable: 'Account disabled',
  password_reset: 'Password reset',
  password_change: 'Password changed',
  backup_create: 'Backup created',
  backup_download: 'Backup downloaded',
  login_failed: 'Sign-in failed',
  login_locked: 'Sign-in locked',
  logout_all: 'Signed out everywhere',
  session_revoke_all: 'Sessions revoked',
  signatory_create: 'Signatory added',
  signatory_update: 'Signatory updated',
  signatory_delete: 'Signatory removed',
  docx_template_save: 'Certificate template saved',
  docx_template_delete: 'Certificate template removed',
  za_check_resolve: 'Concern marked resolved',
  layout_save: 'Print layout saved',
  layout_restore: 'Print layout restored',
  printer_update: 'Printer settings updated',
}

function formatActionLabel(action) {
  if (actionLabels[action]) return actionLabels[action]
  const clean = String(action || '').replace(/_/g, ' ').trim()
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Action'
}

function formatAuditDetail(entry) {
  const oldVal = entry.old_value ? String(entry.old_value).trim() : ''
  const newVal = entry.new_value ? String(entry.new_value).trim() : ''

  if (entry.action === 'role_change' && oldVal && newVal) {
    return `Changed role from ${oldVal} to ${newVal}.`
  }
  if (entry.action === 'approve') return 'Account was approved for sign-in.'
  if (entry.action === 'enable') return 'Account was re-enabled.'
  if (entry.action === 'disable') return 'Account was disabled.'
  if (entry.action === 'password_reset') return 'Password was reset by an administrator.'
  if (entry.action === 'password_change') return 'User changed their own password.'
  if (entry.action === 'logout_all' || entry.action === 'session_revoke_all') {
    return 'Signed out of all active devices.'
  }
  if (entry.action === 'za_check_resolve') return 'Marked a consistency concern as resolved.'
  if (entry.action === 'signatory_delete' && oldVal) return `Removed ${oldVal} from signatories.`
  if (entry.action === 'signatory_create' && newVal) return `Added ${newVal} to signatories.`
  if (entry.action === 'backup_create' && newVal) return `Created backup ${newVal}.`
  if (entry.action === 'backup_download' && newVal) return `Downloaded backup ${newVal}.`

  const cleanText = (val) => val.replace(/\s*→\s*/g, ' to ').replace(/_/g, ' ')
  if (oldVal && newVal) return `Changed from "${cleanText(oldVal)}" to "${cleanText(newVal)}".`
  if (newVal) return cleanText(newVal)
  if (oldVal) return `Previously "${cleanText(oldVal)}".`
  return '—'
}

export default function AuditLog() {
  const { user } = useAuth()
  const toast = useToast()
  const [entries, setEntries] = useState(null)
  const [sessions, setSessions] = useState(null)
  const [integrity, setIntegrity] = useState(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const canManageSessions = user?.role === 'admin' || user?.role === 'za'
  useLiveRefresh(['audit'], () => setReloadKey((key) => key + 1))

  const loadSessions = () => {
    if (!canManageSessions) return
    api
      .get('/audit/sessions')
      .then((result) => setSessions(result.sessions || []))
      .catch(() => setSessions([]))
  }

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
    api
      .get('/audit/integrity')
      .then((result) => {
        if (alive) setIntegrity(result)
      })
      .catch(() => { })
    loadSessions()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageSessions, reloadKey])

  const exportAudit = async () => {
    try {
      const result = await downloadFile('/exports/audit')
      saveBlob(result.blob, result.filename || 'account-audit.xlsx')
    } catch (requestError) {
      toast(requestError.message, 'error')
    }
  }

  const revokeSessions = async (userId) => {
    try {
      await api.post(`/audit/sessions/${userId}/revoke`, {})
      toast('That account was signed out everywhere.', 'success')
      loadSessions()
    } catch (requestError) {
      toast(requestError.message, 'error')
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Account audit log"
        description="Read-only history of account, password and backup actions. Zoning record changes are audited separately on each record."
        actions={
          <Button size="sm" variant="secondary" onClick={exportAudit}>
            <Download size={14} /> Export Excel
          </Button>
        }
      />

      {error ? (
        <Alert tone="danger" className="mb-4">
          {error}
        </Alert>
      ) : null}

      {canManageSessions ? (
        <SectionCard
          title="Active sessions"
          description="Signed-in browsers per account. Revoking signs every device out; the user can sign in again."
          className="mb-4"
          bodyClassName="p-0"
        >
          {!sessions ? (
            <div className="space-y-3 p-4">
              {[0, 1].map((item) => (
                <SkeletonBlock key={item} className="h-10 w-full" />
              ))}
            </div>
          ) : sessions.length === 0 ? (
            <p className="p-4 text-[13px] text-[var(--ink-3)]">No active sessions.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Sessions</th>
                    <th className="hidden md:table-cell">Last seen</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((row) => (
                    <tr key={row.user_id}>
                      <td>
                        <p className="text-[13px] font-medium">{row.name}</p>
                        <p className="text-[11.5px] text-[var(--ink-3)]">
                          {row.username} · {row.role}
                        </p>
                        {row.last_ip || row.last_user_agent ? (
                          <p className="text-[11.5px] text-[var(--ink-3)]">
                            {[deviceLabel(row.last_user_agent), row.last_ip].filter(Boolean).join(' · ')}
                          </p>
                        ) : null}
                      </td>
                      <td className="text-[13px] tabular-nums text-[var(--ink-2)]">{row.sessions}</td>
                      <td className="hidden text-[13px] text-[var(--ink-2)] md:table-cell">
                        {formatDateTime(row.last_seen)}
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => revokeSessions(row.user_id)}
                        >
                          <LogOut size={13} /> Revoke
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ) : null}

      <SectionCard
        title="Account actions"
        bodyClassName="p-0"
        actions={
          integrity ? (
            <Badge tone={integrity.ok ? 'granted' : 'warn'}>
              {integrity.ok ? `Chain verified · ${integrity.checked}` : `Chain broken at #${integrity.brokenAt}`}
            </Badge>
          ) : null
        }
      >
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
                        {formatActionLabel(entry.action)}
                      </Badge>
                    </td>
                    <td className="text-[13px] text-[var(--ink-2)]">
                      {entry.entity_type === 'system' ? 'System' : `User #${entry.entity_id}`}
                    </td>
                    <td className="text-[13px] text-[var(--ink-2)]">{entry.user_name || '—'}</td>
                    <td className="hidden max-w-[360px] text-[13px] text-[var(--ink-3)] md:table-cell">
                      <span className="block truncate" title={formatAuditDetail(entry)}>
                        {formatAuditDetail(entry)}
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
