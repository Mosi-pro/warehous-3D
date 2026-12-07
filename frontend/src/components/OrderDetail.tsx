import { Cpu, Server, User as UserIcon } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api/client'
import type { OrderDetail as OD } from '../api/types'
import { dt, eur, FULFILLMENT, ORDER_STATUS, PHASE_LABEL } from '../lib/format'
import { useLiveQuery } from '../lib/useRefetch'
import { useAuth } from '../store/auth'
import { ErrorNote, Modal, ProductImage, Spinner, StatusBadge, toast } from './ui'

const FLOW = ['reserved', 'picking', 'arrived', 'awaiting_packing', 'packing_confirmed', 'conveying', 'at_checkout', 'completed'] as const

export function OrderProgress({ status }: { status: string }) {
  const idx = status === 'shipping_prepared' ? FLOW.indexOf('at_checkout') : FLOW.indexOf(status as (typeof FLOW)[number])
  return (
    <div className="flex gap-1" aria-label="Fortschritt">
      {FLOW.map((s, i) => (
        <div key={s} title={ORDER_STATUS[s].label}
          className={`h-1.5 flex-1 rounded-full ${status === 'cancelled' ? 'bg-ink-700' : i < idx ? 'bg-emerald-500/70' : i === idx ? 'bg-signal' : 'bg-ink-700'}`} />
      ))}
    </div>
  )
}

export default function OrderDetailModal({ orderId, onClose }: { orderId: number | null; onClose: () => void }) {
  const user = useAuth((s) => s.user)
  const { data, error, loading } = useLiveQuery(
    () => (orderId ? api<OD>(`/api/orders/${orderId}`) : Promise.resolve(null)), ['order', 'task'], [orderId],
  )
  const [busy, setBusy] = useState(false)
  const o = data && data.id === orderId ? data : null

  async function cancel() {
    if (!o || !confirm(`Auftrag ${o.order_number} wirklich stornieren?`)) return
    setBusy(true)
    try {
      await api(`/api/orders/${o.id}/cancel`, { method: 'POST' })
      toast(`Auftrag ${o.order_number} storniert`)
    } catch (e) { toast((e as Error).message, 'crit') } finally { setBusy(false) }
  }

  return (
    <Modal open={orderId !== null} onClose={onClose} title={o ? `Auftrag ${o.order_number}` : 'Auftrag'} wide>
      {loading && !o && <div className="flex justify-center p-8"><Spinner /></div>}
      <ErrorNote text={error} />
      {o && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={o.status} />
            {o.fulfillment && <span className="text-sm text-ink-300">{FULFILLMENT[o.fulfillment]}</span>}
            <span className="text-sm text-ink-400">von {o.user_name} · {dt(o.created_at)}</span>
            <span className="num ml-auto text-lg font-semibold">{eur(o.total_amount)}</span>
          </div>
          <OrderProgress status={o.status} />

          <div>
            <div className="label mb-2">Positionen</div>
            <div className="divide-y divide-ink-800 rounded-lg border border-ink-800">
              {o.items.map((it) => (
                <div key={it.id} className="flex items-center gap-3 p-2.5">
                  <ProductImage src={it.image_url} alt={it.name} className="h-11 w-11 rounded-md" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{it.name}</div>
                    <div className="num text-xs text-ink-400">{it.sku} · Lagerplatz {it.location_codes.join(', ') || '–'}</div>
                  </div>
                  <div className="num text-sm">{it.quantity} × {eur(it.unit_price)}</div>
                </div>
              ))}
            </div>
          </div>

          {o.tasks.length > 0 && (
            <div>
              <div className="label mb-2">Lageraufgaben</div>
              <div className="grid gap-2 sm:grid-cols-2">
                {o.tasks.map((t) => (
                  <div key={t.id} className="rounded-lg border border-ink-800 bg-ink-850/50 px-3 py-2 text-xs">
                    <div className="flex justify-between"><span className="font-medium">{t.type === 'pick' ? `Kommissionierung ${t.location_code}` : 'Förderband'}</span><span className="text-ink-400">#{t.id}</span></div>
                    <div className="mt-1 text-ink-300">{t.status === 'active' ? PHASE_LABEL[t.phase ?? ''] : t.status === 'queued' ? 'Wartet auf freien Wagen' : t.status === 'completed' ? 'Erledigt' : 'Storniert'}{t.vehicle_id ? ` · Wagen ${t.vehicle_id}` : ''}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="label mb-2">Auftragshistorie</div>
            <ol className="relative space-y-3 border-l border-ink-700 pl-5">
              {o.history.map((h) => (
                <li key={h.id} className="relative">
                  <span className="absolute -left-[27px] top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-ink-800 ring-2 ring-ink-900 text-ink-300">
                    {h.actor_type === 'device' ? <Cpu size={10} /> : h.actor_type === 'user' ? <UserIcon size={10} /> : <Server size={10} />}
                  </span>
                  <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-medium text-ink-100">{h.message}</span>
                  </div>
                  <div className="num mt-0.5 text-xs text-ink-400">
                    {dt(h.created_at)} · {h.event}{h.actor_name ? ` · ${h.actor_name}` : ''}
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {['reserved', 'awaiting_packing'].includes(o.status) && (user?.role === 'admin' || user?.id === o.user_id) && (
            <div className="flex justify-end">
              <button className="btn-danger" disabled={busy} onClick={cancel}>Auftrag stornieren</button>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
