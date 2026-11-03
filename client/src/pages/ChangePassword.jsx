import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth.jsx'
import { formatDateTime } from '../lib/format.js'
import AuthLayout from '../components/AuthLayout.jsx'
import { ChangePasswordForm } from '../components/ChangePassword.jsx'
import { Alert } from '../components/ui.jsx'

export default function ChangePassword() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const forced = Boolean(user?.mustChangePassword)

  return (
    <AuthLayout
      title={forced ? 'Choose a new password' : 'Change password'}
      description={
        forced
          ? 'An administrator issued a temporary password. Choose your own password before continuing.'
          : 'Use your current password to choose a new one.'
      }
    >
      <div className="mt-4 space-y-3">
        {forced ? (
          <Alert tone="warn" title="Password reset required">
            {user.passwordResetBy ? (
              <>
                Your password was reset by <strong>{user.passwordResetBy}</strong>
                {user.passwordResetAt ? ` on ${formatDateTime(user.passwordResetAt)}` : ''}.
              </>
            ) : (
              'An administrator reset your password.'
            )}{' '}
            You must change it now.
          </Alert>
        ) : null}
      </div>

      <div className="mt-5">
        <ChangePasswordForm
          onSuccess={(updated) =>
            navigate(updated?.permissions?.canViewRecords ? '/' : '/admin', { replace: true })
          }
        />
      </div>

      <div className="mt-5 flex items-center justify-between border-t border-[var(--border)] pt-4 text-[13.5px] text-[var(--ink-2)]">
        {forced ? (
          <button type="button" className="font-medium text-[var(--accent)] hover:underline" onClick={logout}>
            Sign out
          </button>
        ) : (
          <Link to={user?.permissions?.canViewRecords ? '/' : '/admin'} className="hover:underline">
            Back to the app
          </Link>
        )}
        <span className="text-[12px] text-[var(--ink-3)]">@{user?.username}</span>
      </div>
    </AuthLayout>
  )
}
