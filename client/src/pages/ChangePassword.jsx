import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth.jsx'
import { api } from '../lib/api.js'
import { formatDateTime } from '../lib/format.js'
import AuthLayout from '../components/AuthLayout.jsx'
import { Alert, Button, Field, Input } from '../components/ui.jsx'

export default function ChangePassword() {
  const { user, refresh, logout } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' })
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const change = (key) => (event) => {
    setForm((current) => ({ ...current, [key]: event.target.value }))
    setErrors((current) => ({ ...current, [key]: undefined }))
  }

  const submit = async (event) => {
    event.preventDefault()
    const next = {}
    if (!form.currentPassword) next.currentPassword = 'Enter your current password.'
    if (form.newPassword.length < 8) next.newPassword = 'Use at least 8 characters.'
    if (form.confirm !== form.newPassword) next.confirm = 'Passwords do not match.'
    setErrors(next)
    setError('')
    if (Object.keys(next).length) return
    setBusy(true)
    try {
      await api.post('/auth/change-password', {
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      })
      const updated = await refresh()
      navigate(updated?.permissions?.canViewRecords ? '/' : '/admin', { replace: true })
    } catch (requestError) {
      setError(requestError.message)
      setErrors(requestError.data?.fieldErrors || {})
    } finally {
      setBusy(false)
    }
  }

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
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
        <Field label="Current password" htmlFor="current-password" required error={errors.currentPassword}>
          <Input
            id="current-password"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={form.currentPassword}
            invalid={Boolean(errors.currentPassword)}
            onChange={change('currentPassword')}
          />
        </Field>
        <Field label="New password" htmlFor="new-password" required error={errors.newPassword} hint="At least 8 characters.">
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            value={form.newPassword}
            invalid={Boolean(errors.newPassword)}
            onChange={change('newPassword')}
          />
        </Field>
        <Field label="Confirm new password" htmlFor="confirm-password" required error={errors.confirm}>
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            invalid={Boolean(errors.confirm)}
            onChange={change('confirm')}
          />
        </Field>
        <Button variant="primary" type="submit" className="w-full" loading={busy}>
          Save new password
        </Button>
      </form>

      <div className="mt-5 flex items-center justify-between border-t border-[var(--border)] pt-4 text-[12.5px] text-[var(--ink-2)]">
        {forced ? (
          <button type="button" className="font-medium text-[var(--accent)] hover:underline" onClick={logout}>
            Sign out
          </button>
        ) : (
          <Link to={user?.permissions?.canViewRecords ? '/' : '/admin'} className="hover:underline">
            Back to the app
          </Link>
        )}
        <span className="text-[11px] text-[var(--ink-3)]">@{user?.username}</span>
      </div>
    </AuthLayout>
  )
}
