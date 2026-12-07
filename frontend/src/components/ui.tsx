import { X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { create } from 'zustand'
import type { OrderStatus } from '../api/types'
import { ORDER_STATUS, type Tone } from '../lib/format'

const toneCls: Record<Tone, string> = {
  ok: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
  info: 'bg-sky-500/10 text-sky-300 ring-sky-500/30',
  signal: 'bg-amber-500/10 text-amber-300 ring-amber-500/35',
  crit: 'bg-red-500/10 text-red-300 ring-red-500/35',
  muted: 'bg-ink-800 text-ink-300 ring-ink-600',
}
const dotCls: Record<Tone, string> = { ok: 'bg-emerald-400', info: 'bg-sky-400', signal: 'bg-amber-400', crit: 'bg-red-400', muted: 'bg-ink-400' }

export function Badge({ tone = 'muted', children, pulse }: { tone?: Tone; children: ReactNode; pulse?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap ${toneCls[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotCls[tone]} ${pulse ? 'animate-pulse-soft' : ''}`} />
      {children}
    </span>
  )
}

export function StatusBadge({ status }: { status: OrderStatus }) {
  const s = ORDER_STATUS[status]
  return <Badge tone={s.tone} pulse={['picking', 'conveying', 'awaiting_packing'].includes(status)}>{s.label}</Badge>
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[22px] font-semibold leading-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-300">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Empty({ icon, title, text }: { icon?: ReactNode; title: string; text?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="text-ink-500">{icon}</div>}
      <div className="font-medium text-ink-200">{title}</div>
      {text && <div className="max-w-sm text-sm text-ink-400">{text}</div>}
    </div>
  )
}

export function ProductImage({ src, alt, className = '' }: { src: string | null; alt: string; className?: string }) {
  if (!src) {
    return (
      <div className={`flex items-center justify-center bg-ink-800 text-ink-500 ${className}`}>
        <svg viewBox="0 0 24 24" className="h-1/3 w-1/3" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M21 8 12 3 3 8v8l9 5 9-5V8Z M3 8l9 5 9-5 M12 13v8" /></svg>
      </div>
    )
  }
  return <img src={src} alt={alt} loading="lazy" className={`bg-[#eceef0] object-cover ${className}`} />
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/65 p-4 sm:items-center" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={`panel w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} bg-ink-900 shadow-2xl`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2 className="font-semibold">{title}</h2>
          <button className="rounded p-1 text-ink-300 hover:bg-ink-700" onClick={onClose} aria-label="Schließen"><X size={18} /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  )
}

/* ---------- Toasts ---------- */
interface Toast { id: number; tone: Tone; text: string }
const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }))
let tid = 0
export function toast(text: string, tone: Tone = 'ok') {
  const id = ++tid
  useToasts.setState((s) => ({ items: [...s.items, { id, tone, text }] }))
  window.setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) })), 4500)
}
export function Toasts() {
  const items = useToasts((s) => s.items)
  return (
    <div className="pointer-events-none fixed bottom-20 right-4 z-[60] flex flex-col gap-2 md:bottom-4" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`pointer-events-auto max-w-sm rounded border-l-4 border-current px-4 py-3 text-sm shadow-lg shadow-black/40 ring-1 ${toneCls[t.tone]} bg-ink-850`}>
          {t.text}
        </div>
      ))}
    </div>
  )
}

export function Spinner() {
  return <div className="h-5 w-5 animate-spin rounded-full border-2 border-ink-600 border-t-signal" aria-label="Lädt" />
}

export function ErrorNote({ text }: { text: string | null }) {
  if (!text) return null
  return <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{text}</div>
}
