import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { User } from '../api/types'
import { LogoMark } from '../components/Layout'
import { ErrorNote } from '../components/ui'
import { useAuth } from '../store/auth'

export default function LoginPage() {
  const token = useAuth((s) => s.token)
  const setSession = useAuth((s) => s.setSession)
  const nav = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (token) return <Navigate to="/" replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ access_token: string; user: User }>('/api/auth/login', { body: { email, password } })
      setSession(r.access_token, r.user)
      nav('/')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-full">
      <div className="flex w-full flex-col justify-center px-6 py-12 sm:px-12 lg:w-[460px] lg:shrink-0 lg:border-r lg:border-ink-800 lg:bg-ink-900">
        <form onSubmit={submit} className="mx-auto w-full max-w-sm space-y-6">
          <div className="flex items-center gap-3">
            <LogoMark className="h-10 w-10" />
            <div className="leading-tight">
              <div className="text-lg font-semibold">Wareflow</div>
              <div className="text-xs text-ink-400">Lagersteuerung</div>
            </div>
          </div>
          <div>
            <h1 className="text-xl font-semibold">Anmelden</h1>
            <p className="mt-1 text-sm text-ink-300">Mit Ihrem Mitarbeiterkonto.</p>
          </div>
          <div className="space-y-4">
            <label className="block">
              <span className="label">E-Mail</span>
              <input className="input mt-1.5" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </label>
            <label className="block">
              <span className="label">Passwort</span>
              <input className="input mt-1.5" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
          </div>
          <ErrorNote text={error} />
          <button className="btn-primary w-full py-2.5" disabled={busy}>{busy ? 'Anmelden …' : 'Anmelden'}</button>
          <p className="text-xs text-ink-400">Zugänge vergibt die Lagerleitung unter Verwaltung → Benutzer.</p>
        </form>
      </div>
      <div className="relative hidden flex-1 overflow-hidden lg:block" aria-hidden="true">
        <img src="/login-hall.jpg" alt="" className="absolute inset-0 h-full w-full object-cover" />
      </div>
    </div>
  )
}
