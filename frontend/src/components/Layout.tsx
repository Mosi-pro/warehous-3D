import { Boxes, ClipboardList, KeyRound, LayoutDashboard, LogOut, PackageCheck, Settings, ShoppingCart, Store, Warehouse, Wifi, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../store/auth'
import { useEffect, useState } from 'react'
import { deviceOnline, disconnectLive, useLive } from '../store/live'
import { ErrorNote, Modal, toast, Toasts } from './ui'
import { api } from '../api/client'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/shop', label: 'Shop', icon: Store },
  { to: '/orders', label: 'Aufträge', icon: ClipboardList },
  { to: '/warehouse', label: '3D-Lager', icon: Warehouse },
  { to: '/station', label: 'Packstation', icon: PackageCheck },
  { to: '/checkout', label: 'Kasse', icon: ShoppingCart },
]

function Logo() {
  return (
    <div className="flex items-center gap-2.5 px-2">
      <svg viewBox="0 0 64 64" className="h-8 w-8"><rect width="64" height="64" rx="14" fill="#151b25" /><path d="M12 20 L22 44 L32 26 L42 44 L52 20" fill="none" stroke="#f5a524" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <div className="leading-tight">
        <div className="text-[15px] font-bold tracking-[0.18em]">WAREFLOW</div>
        <div className="text-[10px] uppercase tracking-[0.2em] text-ink-400">Warehouse Twin</div>
      </div>
    </div>
  )
}

function Item({ to, label, icon: Icon, end }: { to: string; label: string; icon: typeof Boxes; end?: boolean }) {
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) =>
        `group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${isActive ? 'bg-signal-dim text-signal' : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100'}`}>
      <Icon size={18} strokeWidth={1.8} />
      <span>{label}</span>
    </NavLink>
  )
}

function ConnIndicator() {
  const conn = useLive((s) => s.conn)
  const devices = useLive((s) => s.devices)
  const [, tick] = useState(0)
  useEffect(() => { const i = window.setInterval(() => tick((x) => x + 1), 5000); return () => window.clearInterval(i) }, [])
  const esp = Object.values(devices).some(deviceOnline)
  const label = conn === 'live' ? 'Live' : conn === 'connecting' ? 'Verbinde…' : 'Offline'
  return (
    <div className="flex items-center gap-3 text-xs">
      <span className={`flex items-center gap-1.5 ${conn === 'live' ? 'text-emerald-300' : conn === 'connecting' ? 'text-amber-300' : 'text-red-300'}`} title="WebSocket-Verbindung zum Backend">
        {conn === 'offline' ? <WifiOff size={14} /> : <Wifi size={14} />} {label}
      </span>
      <span className={`hidden items-center gap-1.5 sm:flex ${esp ? 'text-emerald-300' : 'text-ink-400'}`} title="ESP32-Verbindung">
        <span className={`h-2 w-2 rounded-full ${esp ? 'bg-emerald-400' : 'bg-ink-500'}`} /> ESP32
      </span>
    </div>
  )
}

function PasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [err, setErr] = useState<string | null>(null)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    try {
      await api('/api/auth/password', { body: { current_password: cur, new_password: next } })
      toast('Passwort geändert')
      setCur(''); setNext(''); setErr(null); onClose()
    } catch (x) { setErr((x as Error).message) }
  }
  return (
    <Modal open={open} onClose={onClose} title="Passwort ändern">
      <form onSubmit={submit} className="space-y-3">
        <label className="block"><span className="label">Aktuelles Passwort</span><input className="input mt-1" type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></label>
        <label className="block"><span className="label">Neues Passwort (min. 10 Zeichen)</span><input className="input mt-1" type="password" autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} /></label>
        <ErrorNote text={err} />
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Abbrechen</button><button className="btn-primary">Speichern</button></div>
      </form>
    </Modal>
  )
}

export default function Layout(): ReactNode {
  const [pw, setPw] = useState(false)
  const user = useAuth((s) => s.user)
  const logout = useAuth((s) => s.logout)
  const nav = user?.role === 'admin' ? [...NAV, { to: '/admin', label: 'Verwaltung', icon: Settings }] : NAV
  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-ink-800 bg-ink-900/60 p-3 md:flex">
        <div className="py-3"><Logo /></div>
        <nav className="mt-4 flex flex-col gap-1">{nav.map((n) => <Item key={n.to} {...n} />)}</nav>
        <div className="mt-auto rounded-lg border border-ink-800 p-3">
          <div className="truncate text-sm font-medium">{user?.name}</div>
          <div className="truncate text-xs text-ink-400">{user?.email}</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="label">{user?.role === 'admin' ? 'Administrator' : 'Mitarbeiter'}</span>
            <button className="ml-auto mr-1 rounded p-1 text-ink-300 hover:bg-ink-700 hover:text-ink-100" title="Passwort ändern" aria-label="Passwort ändern" onClick={() => setPw(true)}><KeyRound size={16} /></button>
            <button className="rounded p-1 text-ink-300 hover:bg-ink-700 hover:text-ink-100" title="Abmelden" aria-label="Abmelden"
              onClick={() => { disconnectLive(); logout() }}><LogOut size={16} /></button>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-ink-800 bg-ink-900/40 px-4">
          <div className="md:hidden"><Logo /></div>
          <div className="hidden text-xs text-ink-400 md:block">Echtzeit-Lagersteuerung</div>
          <div className="flex items-center gap-3">
            <ConnIndicator />
            <button className="rounded p-1 text-ink-300 hover:bg-ink-700 md:hidden" aria-label="Abmelden" onClick={() => { disconnectLive(); logout() }}><LogOut size={16} /></button>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto pb-16 md:pb-0"><Outlet /></main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-40 flex justify-around border-t border-ink-800 bg-ink-900/95 py-1.5 backdrop-blur md:hidden">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end}
            className={({ isActive }) => `flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] ${isActive ? 'text-signal' : 'text-ink-400'}`}>
            <Icon size={18} /> {label}
          </NavLink>
        ))}
      </nav>
      <PasswordDialog open={pw} onClose={() => setPw(false)} />
      <Toasts />
    </div>
  )
}
