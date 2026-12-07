import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { User } from '../api/types'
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
    <div className="relative flex min-h-full items-center justify-center overflow-hidden p-4">
      <div className="pointer-events-none absolute inset-0 opacity-40"
        style={{ backgroundImage: 'linear-gradient(#1e2632 1px, transparent 1px), linear-gradient(90deg, #1e2632 1px, transparent 1px)', backgroundSize: '48px 48px', maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)' }} />
      <form onSubmit={submit} className="panel relative w-full max-w-sm space-y-5 p-7 shadow-2xl">
        <div className="flex items-center gap-3">
          <svg viewBox="0 0 64 64" className="h-11 w-11"><rect width="64" height="64" rx="14" fill="#151b25" /><path d="M12 20 L22 44 L32 26 L42 44 L52 20" fill="none" stroke="#f5a524" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div>
            <div className="text-xl font-bold tracking-[0.18em]">WAREFLOW</div>
            <div className="text-xs text-ink-400">Warehouse Automation System</div>
          </div>
        </div>
        <div className="space-y-3">
          <label className="block">
            <span className="label">E-Mail</span>
            <input className="input mt-1" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <label className="block">
            <span className="label">Passwort</span>
            <input className="input mt-1" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
        </div>
        <ErrorNote text={error} />
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Anmelden…' : 'Anmelden'}</button>
        <p className="text-center text-xs text-ink-500">Konten werden von einem Administrator verwaltet.</p>
      </form>
    </div>
  )
}
