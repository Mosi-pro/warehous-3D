import { ClipboardList } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api/client'
import type { Order } from '../api/types'
import OrderDetailModal, { OrderProgress } from '../components/OrderDetail'
import { Empty, ErrorNote, PageHeader, Spinner, StatusBadge } from '../components/ui'
import { dt, eur, FULFILLMENT } from '../lib/format'
import { useLiveQuery } from '../lib/useRefetch'

const SCOPES = [
  { id: 'active', label: 'Aktiv' },
  { id: 'all', label: 'Alle' },
  { id: 'mine', label: 'Meine' },
] as const

export default function OrdersPage() {
  const [scope, setScope] = useState<(typeof SCOPES)[number]['id']>('active')
  const [open, setOpen] = useState<number | null>(null)
  const { data, error, loading } = useLiveQuery(() => api<Order[]>(`/api/orders?scope=${scope}&limit=200`), ['order'], [scope])
  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <PageHeader title="Aufträge" subtitle="Bestellübersicht mit Status, Fortschritt und Historie"
        actions={
          <div className="flex rounded-lg border border-ink-700 bg-ink-850 p-0.5" role="tablist">
            {SCOPES.map((s) => (
              <button key={s.id} role="tab" aria-selected={scope === s.id} onClick={() => setScope(s.id)}
                className={`rounded-md px-3 py-1.5 text-sm ${scope === s.id ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}>{s.label}</button>
            ))}
          </div>
        } />
      <ErrorNote text={error} />
      <div className="panel overflow-x-auto">
        {loading && !data ? <div className="flex justify-center p-10"><Spinner /></div> : !data?.length ? (
          <Empty icon={<ClipboardList size={28} />} title="Keine Aufträge" text="In dieser Ansicht gibt es derzeit keine Aufträge." />
        ) : (
          <table className="table min-w-[760px]">
            <thead><tr><th>Auftrag</th><th>Status</th><th className="w-48">Fortschritt</th><th>Positionen</th><th>Besteller</th><th>Erstellt</th><th className="text-right">Summe</th></tr></thead>
            <tbody>
              {data.map((o) => (
                <tr key={o.id} className="cursor-pointer" onClick={() => setOpen(o.id)}>
                  <td className="code font-medium">{o.order_number}</td>
                  <td><StatusBadge status={o.status} />{o.fulfillment && <span className="ml-2 text-xs text-ink-400">{FULFILLMENT[o.fulfillment]}</span>}</td>
                  <td><OrderProgress status={o.status} /></td>
                  <td className="text-ink-300">{o.items.map((i) => `${i.quantity}× ${i.sku}`).join(', ')}</td>
                  <td className="text-ink-300">{o.user_name}</td>
                  <td className="num text-xs text-ink-400">{dt(o.created_at)}</td>
                  <td className="num text-right">{eur(o.total_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <OrderDetailModal orderId={open} onClose={() => setOpen(null)} />
    </div>
  )
}
