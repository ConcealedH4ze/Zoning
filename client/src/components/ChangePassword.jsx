import { useState } from 'react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../lib/toast.jsx'
import { Alert, Button, Field, Input } from './ui.jsx'
import { Modal } from './Modal.jsx'

const emptyForm = { currentPassword: '', newPassword: '', confirm: '' }

export function ChangePasswordForm({ onSuccess }) {
  const { refresh } = useAuth()
  const [form, setForm] = useState(emptyForm)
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
    if (form.newPassword.length < 12) next.newPassword = 'Use at least 12 characters.'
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
      setForm(emptyForm)
      onSuccess?.(updated)
    } catch (requestError) {
      setError(requestError.message)
      setErrors(requestError.data?.fieldErrors || {})
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error ? <Alert tone="danger">{error}</Alert> : null}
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
      <Field label="New password" htmlFor="new-password" required error={errors.newPassword} hint="At least 12 characters.">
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
  )
}

export function ChangePasswordDialog({ open, onClose }) {
  const toast = useToast()
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Change password"
      description="Use your current password to choose a new one."
      width="max-w-md"
    >
      <ChangePasswordForm
        onSuccess={() => {
          toast('Password changed.')
          onClose()
        }}
      />
    </Modal>
  )
}
