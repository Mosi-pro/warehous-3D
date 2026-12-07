import { Cpu, PackageCheck, Truck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { Dashboard } from '../api/types'
import OrderDetailModal, { OrderProgress } from '../components/OrderDetail'
import { Badge, Empty, ErrorNote, PageHeader, Spinner, StatusBadge } from '../components/ui'
import { dt, eur, LOCATION_STATUS, time } from '../lib/format'
import { useLiveQuery } from '../lib/useRefetch'

function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="px-4 py-4 sm:px-5">
      <div className="label">{label}</div>
      <div className="num mt-1.5 text-[28px] font-semibold leading-none text-ink-100">{value}</div>
      {sub && <div className="mt-2 text-xs text-ink-400">{sub}</div>}
    </div>
  )
}

function Facility({ icon, name, detail, state, tone }: { icon: ReactNode; name: string; detail: ReactNode; state: string; tone: 'ok' | 'info' | 'signal' | 'muted' | 'crit' }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <span className="text-ink-400">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{name}</div>
        <div className="truncate text-xs text-ink-400">{detail}</div>
      </div>
      <Badge tone={tone}>{state}</Badge>
    </div>
  )
}

function LocationBar({ data }: { data: Dashboard }) {
  const order: (keyof typeof LOCATION_STATUS)[] = ['occupied', 'reserved', 'empty', 'error']
  const total = data.location_count || 1
  return (
    <div>
      <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-sm bg-ink-800" role="img" aria-label="Verteilung der Lagerplatzstatus">
        {order.map((k) => {
          const n = data.locations_by_status[k] ?? 0
          if (!n) return null
          return <div key={k} title={`${LOCATION_STATUS[k].label}: ${n}`} style={{ width: `${(n / total) * 100}%`, background: LOCATION_STATUS[k].color }} />
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2">
        {order.map((k) => (
          <div key={k} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: LOCATION_STATUS[k].color }} />
            <span className="text-ink-300">{LOCATION_STATUS[k].label}</span>
            <span className="num ml-auto font-medium text-ink-100">{data.locations_by_status[k] ?? 0}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function DashboardPage() {
  const { data, error, loading } = useLiveQuery(() => api<Dashboard>('/api/dashboard'), ['order', 'location', 'device', 'product', 'vehicle'], [], 15000)
  const [openOrder, setOpenOrder] = useState<number | null>(null)
  if (loading && !data) return <div className="flex h-full items-center justify-center"><Spinner /></div>
  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <PageHeader title="Übersicht" subtitle="Lagerzustand, Aufträge und Anlagen – aktualisiert sich automatisch" />
      <ErrorNote text={error} />
      {data && (
        <>
          <section className="panel grid grid-cols-2 divide-ink-700 sm:grid-cols-3 lg:grid-cols-6 [&>*]:border-ink-700 [&>*:not(:last-child)]:border-r max-sm:[&>*:nth-child(2n)]:border-r-0 max-lg:[&>*]:border-b">
            <Kpi label="Lagerauslastung" value={`${data.utilization_percent.toLocaleString('de-DE')} %`} sub={`${data.location_count - data.locations_free} von ${data.location_count} Plätzen belegt`} />
            <Kpi label="Freie Lagerplätze" value={data.locations_free} sub={`${data.locations_by_status.error ?? 0} gesperrt`} />
            <Kpi label="Bestand" value={data.stock_units.toLocaleString('de-DE')} sub={`${data.active_product_count} aktive Artikel`} />
            <Kpi label="Offene Aufträge" value={data.orders_open} sub="warten auf Transportwagen" />
            <Kpi label="In Bearbeitung" value={data.orders_in_progress} sub={`${data.vehicles_busy} von ${data.vehicles_total} Wagen unterwegs`} />
            <Kpi label="Abgeschlossen" value={data.orders_completed} sub={`${eur(data.revenue_completed)} Umsatz`} />
          </section>

          <div className="mt-4 grid gap-4 lg:grid-cols-5">
            <div className="space-y-4 lg:col-span-2">
              <section className="panel">
                <div className="panel-head"><h2 className="font-semibold">Anlagen</h2></div>
                <div className="divide-y divide-ink-800">
                  <Facility icon={<PackageCheck size={17} />} name={data.packing_station?.name ?? 'Kommissionierstation'}
                    detail={data.packing_station_current ? `Auftrag ${data.packing_station_current} · ${data.packing_station_waiting} in der Warteschlange` : 'Kein Auftrag an der Station'}
                    state={data.packing_station_current ? 'Belegt' : 'Frei'} tone={data.packing_station_current ? 'signal' : 'muted'} />
                  <Facility icon={<Truck size={17} />} name="Transportwagen" detail={`${data.vehicles_busy} von ${data.vehicles_total} im Einsatz`}
                    state={data.vehicles_busy ? 'Im Einsatz' : 'Bereit'} tone={data.vehicles_busy ? 'info' : 'muted'} />
                  {data.devices.length === 0 && <Facility icon={<Cpu size={17} />} name="Bestätigungstaster" detail="Kein Gerät registriert" state="Fehlt" tone="muted" />}
                  {data.devices.map((d) => (
                    <Facility key={d.id} icon={<Cpu size={17} />} name={d.name}
                      detail={<><span className="code text-ink-300">{d.device_id}</span>{d.last_seen_at ? ` · zuletzt ${time(d.last_seen_at)}` : ' · noch nie verbunden'}</>}
                      state={d.online ? 'Online' : 'Offline'} tone={d.online ? 'ok' : 'muted'} />
                  ))}
                </div>
              </section>
              <section className="panel">
                <div className="panel-head"><h2 className="font-semibold">Lagerplätze</h2><Link to="/warehouse" className="text-xs text-sky-300 hover:underline">Im 3D-Lager ansehen</Link></div>
                <div className="p-4"><LocationBar data={data} /></div>
              </section>
            </div>
            <section className="panel lg:col-span-3">
              <div className="panel-head"><h2 className="font-semibold">Aktuelle Aufträge</h2><Link to="/orders" className="text-xs text-sky-300 hover:underline">Alle Aufträge</Link></div>
              {data.recent_orders.length === 0 ? <Empty icon={<Truck size={28} />} title="Noch keine Aufträge" text="Bestellungen aus dem Shop erscheinen hier sofort." /> : (
                <div className="divide-y divide-ink-800">
                  {data.recent_orders.map((o) => (
                    <button key={o.id} onClick={() => setOpenOrder(o.id)} className="block w-full px-4 py-3 text-left hover:bg-ink-850">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="code font-medium text-ink-100">{o.order_number}</span>
                        <StatusBadge status={o.status} />
                        <span className="ml-auto text-xs text-ink-400">{o.user_name} · {dt(o.created_at)}</span>
                      </div>
                      <div className="mt-2"><OrderProgress status={o.status} /></div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
      <OrderDetailModal orderId={openOrder} onClose={() => setOpenOrder(null)} />
    </div>
  )
}
