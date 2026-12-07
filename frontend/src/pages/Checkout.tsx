import { Banknote, CheckCircle2, Hand, Package, PackageOpen, Send, Truck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { api } from '../api/client'
import type { Order } from '../api/types'
import OrderDetailModal from '../components/OrderDetail'
import { ErrorNote, PageHeader, ProductImage, StatusBadge, toast } from '../components/ui'
import { eur, FULFILLMENT, time } from '../lib/format'
import { useLiveQuery } from '../lib/useRefetch'

function Column({ title, icon, count, children }: { title: string; icon: ReactNode; count: number; children: ReactNode }) {
  return (
    <section className="panel flex min-h-[200px] flex-col">
      <div className="panel-head"><h2 className="flex items-center gap-2 font-semibold">{icon}{title}</h2><span className="num rounded-sm bg-ink-800 px-2 py-0.5 text-xs text-ink-300">{count}</span></div>
      <div className="flex-1 space-y-3 p-3">{children}</div>
    </section>
  )
}

export default function CheckoutPage() {
  const queue = useLiveQuery(() => api<Order[]>('/api/checkout/queue'), ['order'])
  const done = useLiveQuery(() => api<Order[]>('/api/checkout/completed?limit=12'), ['order'])
  const [busy, setBusy] = useState<number | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [note, setNote] = useState<Record<number, string>>({})
  const list = queue.data ?? []
  const onBelt = list.filter((o) => o.status === 'packing_confirmed' || o.status === 'conveying')
  const atDesk = list.filter((o) => o.status === 'at_checkout')
  const shipping = list.filter((o) => o.status === 'shipping_prepared')

  async function act(o: Order, action: string, label: string) {
    setBusy(o.id)
    try {
      await api(`/api/checkout/orders/${o.id}/action`, { body: { action, note: note[o.id] ?? '' } })
      toast(`${o.order_number}: ${label}`)
    } catch (e) { toast((e as Error).message, 'crit') } finally { setBusy(null) }
  }

  const card = (o: Order, actions?: ReactNode) => (
    <div key={o.id} className="rounded border border-ink-700 bg-ink-850 p-3">
      <div className="flex items-center justify-between gap-2">
        <button className="code font-medium text-ink-100 hover:text-sky-300 hover:underline" onClick={() => setOpen(o.id)}>{o.order_number}</button>
        <StatusBadge status={o.status} />
      </div>
      <div className="mt-2 space-y-1.5">
        {o.items.map((i) => (
          <div key={i.id} className="flex items-center gap-2 text-sm">
            <ProductImage src={i.image_url} alt={i.name} className="h-8 w-8 rounded" />
            <span className="min-w-0 flex-1 truncate">{i.quantity}× {i.name}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-ink-400"><span>{o.user_name}</span><span className="num text-ink-100">{eur(o.total_amount)}</span></div>
      {actions && (
        <div className="mt-3 space-y-2 border-t border-ink-700 pt-3">
          <input className="input py-1.5 text-xs" placeholder="Notiz (optional, z. B. Sendungsnummer)" value={note[o.id] ?? ''} onChange={(e) => setNote({ ...note, [o.id]: e.target.value })} maxLength={500} />
          <div className="grid grid-cols-2 gap-2">{actions}</div>
        </div>
      )}
    </div>
  )

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <PageHeader title="Kasse & Versand" subtitle="Pakete kommen über das Förderband an – Verkauf, Abholung oder Versand buchen" />
      <ErrorNote text={queue.error} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Column title="Auf dem Förderband" icon={<Truck size={16} />} count={onBelt.length}>
          {onBelt.length === 0 && <div className="text-sm text-ink-400">Keine Pakete unterwegs.</div>}
          {onBelt.map((o) => card(o))}
        </Column>
        <Column title="An der Kasse" icon={<PackageOpen size={16} />} count={atDesk.length}>
          {atDesk.length === 0 && <div className="text-sm text-ink-400">Keine Pakete an der Kasse.</div>}
          {atDesk.map((o) => card(o, <>
            <button className="btn-primary px-2 text-xs" disabled={busy === o.id} onClick={() => act(o, 'sold', 'als verkauft markiert')}><Banknote size={14} />Verkauft</button>
            <button className="btn-ghost px-2 text-xs" disabled={busy === o.id} onClick={() => act(o, 'picked_up', 'als abgeholt markiert')}><Hand size={14} />Abgeholt</button>
            <button className="btn-ghost col-span-2 px-2 text-xs" disabled={busy === o.id} onClick={() => act(o, 'prepare_shipping', 'Versand vorbereitet')}><Package size={14} />Versand vorbereiten</button>
          </>))}
        </Column>
        <Column title="Versandbereit" icon={<Send size={16} />} count={shipping.length}>
          {shipping.length === 0 && <div className="text-sm text-ink-400">Keine Sendungen in Vorbereitung.</div>}
          {shipping.map((o) => card(o, <button className="btn-primary col-span-2 px-2 text-xs" disabled={busy === o.id} onClick={() => act(o, 'shipped', 'als versendet markiert')}><Send size={14} />Als versendet markieren</button>))}
        </Column>
      </div>
      <section className="panel mt-4">
        <div className="panel-head"><h2 className="flex items-center gap-2 font-semibold"><CheckCircle2 size={16} /> Zuletzt abgeschlossen</h2></div>
        <div className="overflow-x-auto">
          <table className="table min-w-[520px]">
            <thead><tr><th>Auftrag</th><th>Abschluss</th><th>Zeit</th><th className="text-right">Summe</th></tr></thead>
            <tbody>
              {(done.data ?? []).map((o) => (
                <tr key={o.id} className="cursor-pointer" onClick={() => setOpen(o.id)}>
                  <td className="code">{o.order_number}</td><td>{o.fulfillment ? FULFILLMENT[o.fulfillment] : '–'}</td>
                  <td className="num text-xs text-ink-400">{time(o.completed_at)}</td><td className="num text-right">{eur(o.total_amount)}</td>
                </tr>
              ))}
              {!done.data?.length && <tr><td colSpan={4} className="text-center text-ink-400">Noch keine abgeschlossenen Aufträge.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      <OrderDetailModal orderId={open} onClose={() => setOpen(null)} />
    </div>
  )
}
