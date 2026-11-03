import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth.jsx'
import { api } from '../lib/api.js'
import AuthLayout from '../components/AuthLayout.jsx'
import { Alert, Button, Field, Input, Select } from '../components/ui.jsx'

export default function Register() {
  const { user, loading, register } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ name: '', username: '', password: '', confirm: '', role: '' })
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [setup, setSetup] = useState(null)

  useEffect(() => {
    let alive = true
    api
      .get('/auth/setup')
      .then((data) => {
        if (!alive) return
        setSetup(data)
        if (data?.roles?.length) {
          setForm((current) => (current.role ? current : { ...current, role: data.roles[0].slug }))
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  if (!loading && user) return <Navigate to="/" replace />

  const change = (key) => (event) => {
    setForm({ ...form, [key]: event.target.value })
    setErrors((current) => ({ ...current, [key]: undefined }))
  }

  const submit = async (event) => {
    event.preventDefault()
    const next = {}
    if (form.name.trim().length < 2) next.name = 'Enter your full name.'
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(form.username.trim())) {
      next.username = 'Use 3–40 letters, numbers, dots, dashes or underscores.'
    }
    if (form.password.length < 8) next.password = 'Use at least 8 characters.'
    if (form.confirm !== form.password) next.confirm = 'Passwords do not match.'
    if (!setup?.needsSetup && !form.role) next.role = 'Choose the role you perform.'
    setErrors(next)
    setError('')
    if (Object.keys(next).length) return
    setBusy(true)
    try {
      const data = await register({
        name: form.name.trim(),
        username: form.username.trim(),
        password: form.password,
        role: setup?.needsSetup ? 'it_admin' : (form.role || undefined),
      })
      if (data.user) {
        navigate('/', { replace: true })
      } else {
        navigate('/login', { replace: true, state: { notice: data.message } })
      }
    } catch (requestError) {
      setError(requestError.message)
      setErrors(requestError.data?.fieldErrors || {})
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title={setup?.needsSetup ? 'Set up the IT Administrator' : 'Create an account'}
      description={
        setup?.needsSetup
          ? 'This first account becomes the IT Administrator. You will be able to approve staff accounts and manage the system.'
          : 'Register with your real name and the role you perform. An administrator or IT Administrator approves the account.'
      }
    >
      <div className="mt-4 space-y-3">
        {setup?.needsSetup ? (
          <Alert tone="info">You will be signed in immediately as the IT Administrator.</Alert>
        ) : (
          <Alert tone="info">
            Accounts start pending. You cannot sign in until the account is approved with the role you chose below.
          </Alert>
        )}
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
        <Field label="Full name" htmlFor="name" required error={errors.name}>
          <Input
            id="name"
            autoFocus
            autoComplete="name"
            placeholder="e.g. Juan Dela Cruz"
            value={form.name}
            invalid={Boolean(errors.name)}
            onChange={change('name')}
          />
        </Field>
        {setup && !setup.needsSetup ? (
          <Field
            label="Role"
            htmlFor="role"
            required
            error={errors.role}
            hint="Pick the job you do. The approver cannot change this afterwards; an Administrator or IT Administrator can."
          >
            <Select
              id="role"
              value={form.role}
              invalid={Boolean(errors.role)}
              onChange={change('role')}
            >
              {(setup?.roles || []).map((option) => (
                <option key={option.slug} value={option.slug}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="Username" htmlFor="username" required error={errors.username} hint="Used to sign in. No spaces.">
          <Input
            id="username"
            autoComplete="username"
            placeholder="e.g. jdelacruz"
            value={form.username}
            invalid={Boolean(errors.username)}
            onChange={change('username')}
          />
        </Field>
        <Field label="Password" htmlFor="password" required error={errors.password} hint="At least 8 characters.">
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            value={form.password}
            invalid={Boolean(errors.password)}
            onChange={change('password')}
          />
        </Field>
        <Field label="Confirm password" htmlFor="confirm" required error={errors.confirm}>
          <Input
            id="confirm"
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            invalid={Boolean(errors.confirm)}
            onChange={change('confirm')}
          />
        </Field>
        <Button variant="primary" type="submit" className="w-full" loading={busy}>
          {setup?.needsSetup ? 'Create IT Administrator' : 'Create account'}
        </Button>
      </form>

      <div className="mt-5 border-t border-[var(--border)] pt-4 text-[13.5px] text-[var(--ink-2)]">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-[var(--accent)] hover:underline">
          Sign in
        </Link>
      </div>
    </AuthLayout>
  )
}
