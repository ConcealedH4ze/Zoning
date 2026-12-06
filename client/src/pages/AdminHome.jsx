import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { DatabaseBackup, KeyRound, ShieldCheck, UserCheck, Users } from 'lucide-react'
import { api } from '../lib/api.js'
import { useLiveRefresh } from '../lib/realtime.js'
import { useAuth } from '../lib/auth.jsx'
import { formatDateTime } from '../lib/format.js'
import { Alert, Badge, Button, PageHeader, SectionCard, SkeletonBlock } from '../components/ui.jsx'

function Stat({ label, value, hint, icon: Icon, to, accent = false }) {
  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-[12.5px] font-medium text-[var(--ink-2)]">{label}</span>
        <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--surface-2)] text-[var(--ink-3)]">
          <Icon size={15} strokeWidth={1.8} />
        </span>
      </div>
      <p className="mt-3 text-[27px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[var(--ink)]">
        {value}
      </p>
      <p className="mt-2 text-[12px] text-[var(--ink-3)]">{hint}</p>
    </>
  )
  const className = `card p-4 ${accent ? 'bg-[var(--accent-soft)]' : ''}`
  return to ? (
    <Link to={to} className={`${className} block transition-colors hover:border-[var(--border-strong)]`}>
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  )
}

export default function AdminHome() {
  const { permissions } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  useLiveRefresh(['users', 'backups', 'audit', 'settings'], () => setReloadKey((key) => key + 1))

  useEffect(() => {
    let alive = true
    setError('')
    api
      .get('/admin/overview')
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message)
      })
    return () => {
      alive = false
    }
  }, [reloadKey])

  return (
    <>
      <PageHeader
        eyebrow="System administration"
        title="Admin home"
        description="Accounts, security and backups. Zoning records are handled by the encoding team and are not available to this account."
        actions={
          <>
            <Link to="/users" className="btn btn-secondary">
              <Users size={15} /> Users
            </Link>
            <Link to="/settings" className="btn btn-primary">
              <DatabaseBackup size={15} /> Settings
            </Link>
          </>
        }
      />

      {error ? (
        <Alert
          tone="danger"
          className="mb-4"
          title="The admin overview could not load"
          action={
            <Button size="sm" variant="secondary" onClick={() => setReloadKey((key) => key + 1)}>
              Try again
            </Button>
          }
        >
          {error}
        </Alert>
      ) : null}

      {data?.pendingUsers > 0 ? (
        <Alert
          tone="warn"
          className="mb-4"
          title={`${data.pendingUsers} account${data.pendingUsers === 1 ? '' : 's'} waiting for approval`}
          action={
            <Link to="/users" className="btn btn-secondary btn-sm">
              Review accounts
            </Link>
          }
        >
          No one can sign in until you approve the account with the role they requested.
        </Alert>
      ) : null}

      {data?.backupHealth && (data.backupHealth.stale || data.backupHealth.error || data.backupHealth.mirrorError) ? (
        <Alert
          tone="warn"
          className="mb-4"
          title="Backups need attention"
          action={
            <Link to="/settings" className="btn btn-secondary btn-sm">
              Open backup settings
            </Link>
          }
        >
          {data.backupHealth.error
            ? `The last backup failed: ${data.backupHealth.error}.`
            : data.backupHealth.stale
              ? 'No verified backup is recent enough.'
              : 'The mirror copy failed.'}{' '}
          {data.backupHealth.lastOkAt
            ? `Last verified ${formatDateTime(data.backupHealth.lastOkAt)}.`
            : 'No backup has passed verification yet.'}
        </Alert>
      ) : null}

      {!data && !error ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((item) => (
            <SkeletonBlock key={item} className="h-28 w-full" />
          ))}
        </div>
      ) : null}

      {data ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Pending accounts" value={data.pendingUsers} hint="Waiting for approval" icon={UserCheck} to="/users" />
          <Stat label="Active users" value={data.activeUsers} hint={`${data.totalUsers} accounts in total`} icon={Users} to="/users" />
          <Stat
            label="Last backup"
            value={data.backupHealth?.error ? 'Failed' : data.backupHealth?.stale ? 'Stale' : data.lastBackupAt ? 'Verified' : 'None'}
            hint={data.backupHealth?.lastOkAt ? formatDateTime(data.backupHealth.lastOkAt) : 'No verified snapshot yet'}
            icon={DatabaseBackup}
            to="/settings"
            accent
          />
          <Stat label="Application version" value={`v${data.version}`} hint="OCPDC Zoning" icon={ShieldCheck} />
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <SectionCard title="Admin scope" description="What this account can and cannot do">
          <div className="space-y-3 text-[13.5px] leading-relaxed text-[var(--ink-2)]">
            <p className="flex items-start gap-2">
              <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--ok)]" />
              {permissions?.canManageClassifications
                ? 'Approve accounts, assign roles, disable users, reset passwords, manage backups and zoning classifications.'
                : 'Approve accounts, disable users, reset passwords and manage database backups. Roles are chosen by employees at registration.'}
            </p>
            <p className="flex items-start gap-2">
              <KeyRound size={15} className="mt-0.5 shrink-0 text-[var(--warn)]" />
              Zoning records, drafts, exports and QR codes are deliberately unavailable to Administrators. ZA-only
              remarks remain editable only by the Zoning Administrator.
            </p>
            <p>
              <Badge tone="neutral">Read-only administration audit</Badge>{' '}
              <Link to="/audit" className="font-medium text-[var(--accent)] hover:underline">
                Open the account audit log
              </Link>
            </p>
          </div>
        </SectionCard>

        {data ? (
          <SectionCard title="Backup folder" description="Automatic daily backups are written here">
            <p className="break-all font-mono text-[12.5px] text-[var(--ink-2)]">{data.backupFolder}</p>
            <p className="mt-3 text-[12.5px] leading-relaxed text-[var(--ink-3)]">
              Last daily backup: {data.lastDailyBackup || 'none yet'}. Keep this folder on a second drive and test a
              restore before relying on it.
            </p>
            <Link to="/settings" className="btn btn-secondary btn-sm mt-4">
              <DatabaseBackup size={13} /> Backup settings
            </Link>
          </SectionCard>
        ) : null}
      </div>
    </>
  )
}
