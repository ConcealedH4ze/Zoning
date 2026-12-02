import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Eye, EyeOff } from 'lucide-react'
import { useAuth } from '../lib/auth.jsx'
import { api } from '../lib/api.js'
import AuthLayout from '../components/AuthLayout.jsx'
import { Alert, Button, Field, Input, Spinner } from '../components/ui.jsx'

const REMEMBER_KEY = 'laoag-remembered-username'

function rememberedUsername() {
  try {
    return localStorage.getItem(REMEMBER_KEY) || ''
  } catch {
    return ''
  }
}

export default function Login() {
  const { user, loading, expired, login } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [form, setForm] = useState({ username: rememberedUsername(), password: '' })
  const [remember, setRemember] = useState(() => Boolean(rememberedUsername()))
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [setup, setSetup] = useState(null)
  const notice = location.state?.notice || ''
  // A password screen left over from a previous user must not become this
  // user's landing page; only real app pages are worth returning to.
  const requested = location.state?.from
  const from = requested && !requested.startsWith('/change-password') ? requested : '/'

  useEffect(() => {
    let alive = true
    api
      .get('/auth/setup')
      .then((data) => {
        if (alive) setSetup(data)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg)]">
        <Spinner size={20} className="text-[var(--ink-3)]" />
      </div>
    )
  }
  if (user) return <Navigate to={user.mustChangePassword ? '/change-password' : from} replace />

  const submit = async (event) => {
    event.preventDefault()
    const next = {}
    if (!form.username.trim()) next.username = 'Enter your username.'
    if (!form.password) next.password = 'Enter your password.'
    setErrors(next)
    setError('')
    if (Object.keys(next).length) return
    setBusy(true)
    try {
      const nextUser = await login(form.username.trim(), form.password)
      try {
        if (remember) localStorage.setItem(REMEMBER_KEY, form.username.trim())
        else localStorage.removeItem(REMEMBER_KEY)
      } catch {
        /* storage can be unavailable in locked-down browsers */
      }
      navigate(nextUser.mustChangePassword ? '/change-password' : from, { replace: true })
    } catch (requestError) {
      setError(requestError.message)
      setErrors(requestError.data?.fieldErrors || {})
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title="Sign in"
      description="Use your office account to encode and verify zoning documents."
    >
      <div className="mt-4 space-y-3">
        {notice ? <Alert tone="success">{notice}</Alert> : null}
        {expired ? (
          <Alert tone="warn">Your session ended after a period of inactivity. Sign in again to continue.</Alert>
        ) : null}
        {setup?.needsSetup ? (
          <Alert tone="info" title="First-time setup">
            No account exists yet.{' '}
            <Link to="/register" className="font-medium text-[var(--accent)] underline underline-offset-2">
              Create the Zoning Administrator account
            </Link>
            .
          </Alert>
        ) : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
        <Field label="Username" htmlFor="username" required error={errors.username}>
          <Input
            id="username"
            name="username"
            autoComplete="username"
            autoFocus
            value={form.username}
            invalid={Boolean(errors.username)}
            onChange={(event) => {
              setForm({ ...form, username: event.target.value })
              setErrors((current) => ({ ...current, username: undefined }))
            }}
            placeholder="e.g. jdelacruz"
          />
        </Field>
        <Field label="Password" htmlFor="password" required error={errors.password}>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              className="pr-12"
              value={form.password}
              invalid={Boolean(errors.password)}
              onChange={(event) => {
                setForm({ ...form, password: event.target.value })
                setErrors((current) => ({ ...current, password: undefined }))
              }}
            />
            <button
              type="button"
              className="icon-btn absolute right-0.5 top-1/2 -translate-y-1/2"
              onClick={() => setShowPassword((current) => !current)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              title={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </Field>

        <label className="flex cursor-pointer items-center gap-2.5 text-[13.5px] text-[var(--ink-2)]">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--accent)]"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
          />
          Remember my username on this computer
        </label>

        <Button variant="primary" type="submit" className="w-full" loading={busy}>
          Sign in
        </Button>
      </form>

      <p className="mt-3 text-[13px] leading-relaxed text-[var(--ink-3)]">
        Forgot your password? Ask your Administrator to reset it. You will choose a new one when you sign in.
      </p>

      <div className="mt-5 border-t border-[var(--border)] pt-4 text-[13.5px] text-[var(--ink-2)]">
        New staff member?{' '}
        <Link to="/register" className="font-medium text-[var(--accent)] hover:underline">
          Create an account
        </Link>
      </div>
    </AuthLayout>
  )
}
