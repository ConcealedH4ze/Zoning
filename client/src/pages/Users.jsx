import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { CheckCircle2, KeyRound, ShieldCheck, UserCheck, UserX } from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { cx, formatDate, initials } from '../lib/format.js'
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Input,
  PageHeader,
  SectionCard,
  Select,
  Spinner,
  StatusBadge,
} from '../components/ui.jsx'
import { Modal } from '../components/Modal.jsx'

const ROLE_OPTIONS = [
  { value: 'encoder', label: 'Encoder' },
  { value: 'monitoring', label: 'Monitoring' },
  { value: 'za', label: 'Zoning Administrator' },
  { value: 'admin', label: 'Administrator' },
]

const roleTone = { admin: 'neutral', za: 'granted', encoder: 'neutral' }

function UserDialog({ target, onClose, onSaved }) {
  const toast = useToast()
  const { user, permissions } = useAuth()
  const [role, setRole] = useState('encoder')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [passwordNotice, setPasswordNotice] = useState('')
  const isSelf = target?.id === user?.id
  const isPending = target?.status === 'pending'
  const canAssignRoles = Boolean(permissions?.canAssignRoles)

  useEffect(() => {
    if (!target) return
    setRole(target.role || 'encoder')
    setPassword('')
    setError('')
    setPasswordNotice('')
    setBusy('')
  }, [target])

  if (!target) return null

  const run = async (key, action, successMessage) => {
    setBusy(key)
    setError('')
    try {
      await action()
      if (successMessage) toast(successMessage)
      await onSaved()
      return true
    } catch (requestError) {
      setError(requestError.message)
      return false
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal
      open={Boolean(target)}
      onClose={busy ? () => {} : onClose}
      width="max-w-lg"
      title={isPending ? 'Approve account' : 'Manage account'}
      description={
        isPending
          ? 'The employee chose this role at registration. Approving lets them sign in immediately.'
          : 'Account access, roles and passwords. Role changes take effect immediately.'
      }
      footer={
        <Button variant="secondary" onClick={onClose} disabled={Boolean(busy)}>
          Close
        </Button>
      }
    >
      <div className="space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {passwordNotice ? <Alert tone="success">{passwordNotice}</Alert> : null}

        <div className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[13px] font-semibold text-[var(--ink-2)]">
            {initials(target.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-medium">
              {target.name}
              {isSelf ? <span className="ml-2 text-[11.5px] text-[var(--ink-3)]">You</span> : null}
            </p>
            <p className="truncate text-[12.5px] text-[var(--ink-3)]">
              @{target.username} · registered {formatDate(target.createdAt)}
            </p>
          </div>
          <StatusBadge status={target.status === 'pending' ? 'Pending' : target.status === 'disabled' ? 'Disabled' : 'Active'} />
        </div>

        {isPending ? (
          <>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">Requested role</p>
              <p className="mt-1 text-[14px] font-medium">{target.roleLabel}</p>
              <p className="mt-1 text-[12.5px] text-[var(--ink-3)]">
                Chosen by the employee at registration. Approving keeps this role; an Administrator or Zoning
                Administrator can change it later.
              </p>
            </div>
            <Button
              variant="primary"
              className="w-full"
              loading={busy === 'approve'}
              onClick={async () => {
                const ok = await run('approve', () => api.post(`/users/${target.id}/approve`, {}), `${target.name} approved.`)
                if (ok) onClose()
              }}
            >
              <UserCheck size={15} /> Approve account
            </Button>
          </>
        ) : (
          <>
            {isSelf ? (
              <Alert tone="info">
                This is your own account. Another administrator must change your role or status.
              </Alert>
            ) : (
              <>
                <div>
                  <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">Role</p>
                  {canAssignRoles ? (
                    <>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <div className="min-w-[190px] flex-1">
                          <Select
                            value={role}
                            onChange={(event) => setRole(event.target.value)}
                            aria-label="Role for this user"
                          >
                            {ROLE_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={role === target.role}
                          loading={busy === 'role'}
                          onClick={async () => {
                            const ok = await run(
                              'role',
                              () => api.patch(`/users/${target.id}`, { role }),
                              `${target.name} is now ${ROLE_OPTIONS.find((option) => option.value === role)?.label}.`,
                            )
                            if (ok) onClose()
                          }}
                        >
                          <ShieldCheck size={13} /> Save role
                        </Button>
                      </div>
                      <p className="hint">
                        Employees choose their own role at registration. Monitoring can view records, complete drafts and
                        export. Zoning Administrator also unlocks Remarks, ZA Comment, import, the ZA history and the
                        office's accounts and backups. The Administrator role manages the system but has no access to
                        zoning records.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="mt-1.5">
                        <Badge tone={roleTone[target.role] || 'neutral'}>{target.roleLabel}</Badge>
                      </p>
                      <p className="hint">This role was chosen at registration. An Administrator or Zoning Administrator can change it.</p>
                    </>
                  )}
                </div>

                <div className="border-t border-[var(--border)] pt-4">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
                    Account access
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                    <p className="max-w-[34ch] text-[12.5px] text-[var(--ink-3)]">
                      {target.status === 'disabled'
                        ? 'This account cannot sign in. Enabling lets the user sign in again.'
                        : 'Disabling signs the user out everywhere and blocks new sign-ins.'}
                    </p>
                    <Button
                      size="sm"
                      variant={target.status === 'disabled' ? 'secondary' : 'danger'}
                      loading={busy === 'status'}
                      onClick={async () => {
                        const ok = await run(
                          'status',
                          () =>
                            api.patch(`/users/${target.id}`, { status: target.status === 'disabled' ? 'active' : 'disabled' }),
                          target.status === 'disabled' ? `${target.name} enabled.` : `${target.name} disabled.`,
                        )
                        if (ok) onClose()
                      }}
                    >
                      {target.status === 'disabled' ? <CheckCircle2 size={13} /> : <UserX size={13} />}
                      {target.status === 'disabled' ? 'Enable account' : 'Disable account'}
                    </Button>
                  </div>
                </div>
              </>
            )}

            {!isSelf ? (
              <div className="border-t border-[var(--border)] pt-4">
                <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">Reset password</p>
                <div className="mt-1.5 flex flex-wrap items-end gap-2">
                  <div className="min-w-[190px] flex-1">
                    <Input
                      type="password"
                      autoComplete="new-password"
                      placeholder="At least 12 characters"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      aria-label="New password"
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={password.length < 12}
                    loading={busy === 'password'}
                    onClick={() =>
                      run('password', async () => {
                        await api.post(`/users/${target.id}/password`, { password })
                        setPassword('')
                        setPasswordNotice(
                          'Temporary password set. The user is signed out and must choose a new password at next sign-in.',
                        )
                      })
                    }
                  >
                    <KeyRound size={13} /> Reset
                  </Button>
                </div>
                <p className="hint">
                  Give the temporary password to the staff member directly. They will be forced to replace it at next
                  sign-in. Do not use shared logins.
                </p>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Modal>
  )
}

export default function Users() {
  const { permissions } = useAuth()
  const toast = useToast()
  const [users, setUsers] = useState(null)
  const [tab, setTab] = useState('all')
  const [selected, setSelected] = useState(null)

  const load = async () => {
    try {
      const data = await api.get('/users')
      setUsers(data.users)
      window.dispatchEvent(new Event('zoning:users-changed'))
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  useEffect(() => {
    if (permissions?.canManageUsers) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permissions?.canManageUsers])

  useLiveRefresh(['users'], () => {
    if (permissions?.canManageUsers) load()
  }, { enabled: Boolean(permissions?.canManageUsers) })

  if (!permissions?.canManageUsers) return <Navigate to="/" replace />

  const all = users || []
  const pending = all.filter((item) => item.status === 'pending')
  const counts = {
    all: all.length,
    pending: pending.length,
    active: all.filter((item) => item.status === 'active').length,
    disabled: all.filter((item) => item.status === 'disabled').length,
  }
  const shown = all.filter((item) => (tab === 'all' ? true : item.status === tab))

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Users"
        description="Approve registrations. Employees choose their own role; new accounts stay pending until approved here."
      />

      {pending.length ? (
        <Alert
          tone="warn"
          className="mb-4"
          title={`${pending.length} account${pending.length === 1 ? '' : 's'} waiting for approval`}
        >
          Check the role each employee requested, then approve the account. Encoders cannot edit ZA-only fields.
        </Alert>
      ) : null}

      <div className="mb-4 flex flex-wrap gap-1.5">
        {[
          ['all', 'All'],
          ['pending', 'Pending'],
          ['active', 'Active'],
          ['disabled', 'Disabled'],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cx(
              'flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors',
              tab === key
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)] hover:bg-[var(--surface-2)]',
            )}
          >
            {label}
            <span className="tabular-nums opacity-70">{counts[key]}</span>
          </button>
        ))}
      </div>

      <SectionCard bodyClassName="p-0">
        {!users ? (
          <div className="py-16 text-center">
            <Spinner className="mx-auto" />
          </div>
        ) : shown.length === 0 ? (
          <EmptyState title="No accounts here" description="Nothing matches this filter." />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th className="hidden md:table-cell">Registered</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[11.5px] font-semibold text-[var(--ink-2)]">
                          {initials(item.name)}
                        </span>
                        <span className="font-medium">{item.name}</span>
                      </div>
                    </td>
                    <td className="text-[13px] text-[var(--ink-2)]">@{item.username}</td>
                    <td>
                      <Badge tone={roleTone[item.role] || 'neutral'}>{item.roleLabel}</Badge>
                    </td>
                    <td>
                      <StatusBadge
                        status={item.status === 'pending' ? 'Pending' : item.status === 'disabled' ? 'Disabled' : 'Active'}
                      />
                    </td>
                    <td className="hidden text-[13px] text-[var(--ink-3)] md:table-cell">{formatDate(item.createdAt)}</td>
                    <td className="text-right">
                      <Button
                        size="sm"
                        variant={item.status === 'pending' ? 'primary' : 'secondary'}
                        onClick={() => setSelected(item)}
                      >
                        {item.status === 'pending' ? 'Approve' : 'Manage'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <UserDialog
        target={selected}
        onClose={() => setSelected(null)}
        onSaved={async () => {
          await load()
        }}
      />
    </>
  )
}
