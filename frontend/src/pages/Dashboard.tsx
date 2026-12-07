import { Activity, Boxes, CheckCircle2, Clock, Cpu, Gauge, PackageCheck, SquareStack, Truck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { Dashboard } from '../api/types'
import OrderDetailModal, { OrderProgress } from '../components/OrderDetail'
import { Badge, Empty, ErrorNote, PageHeader, Spinner, StatusBadge } from '../components/ui'
import { dt, eur, LOCATION_STATUS, time } from '../lib/format'
import { useLiveQuery } from '../lib/useRefetch'

function Kpi({ label, value, sub, icon, accent }: { label: string; value: ReactNode; sub?: ReactNode; icon: ReactNode; accent?: string }) {
  return (
    <div className="panel relative overflow-hidden p-4">
      <div className="flex items-start justify-between">
        <span className="label">{label}</span>
        <span className="text-ink-500">{icon}</span>
      </div>
      <div className={`num mt-3 text-3xl font-semibold tracking-tight ${accent ?? ''}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-ink-400">{sub}</div>}
    </div>
  )
}

function LocationBar({ data }: { data: Dashboard }) {
  const order: (keyof typeof LOCATION_STATUS)[] = ['occupied', 'reserved', 'empty', 'error']
  const total = data.location_count || 1
  return (
    <div>
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full bg-ink-800" role="img" aria-label="Verteilung der Lagerplatzstatus">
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
      <PageHeader title="Dashboard" subtitle="Lagerzustand, Aufträge und Anlagen in Echtzeit" />
      <ErrorNote text={error} />
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Produkte" value={data.active_product_count} sub={`${data.stock_units} Einheiten auf Lager`} icon={<Boxes size={18} />} />
            <Kpi label="Lagerauslastung" value={`${data.utilization_percent.toLocaleString('de-DE')} %`} sub={`${data.location_count - data.locations_free} von ${data.location_count} Plätzen genutzt`} icon={<Gauge size={18} />} />
            <Kpi label="Freie Lagerplätze" value={data.locations_free} sub={`${data.locations_by_status.error ?? 0} gesperrt / Fehler`} icon={<SquareStack size={18} />} />
            <Kpi label="Offene Aufträge" value={data.orders_open} sub="reserviert, wartet auf Wagen" icon={<Clock size={18} />} accent={data.orders_open ? 'text-sky-300' : ''} />
            <Kpi label="In Bearbeitung" value={data.orders_in_progress} sub={`${data.vehicles_busy}/${data.vehicles_total} Transportwagen aktiv`} icon={<Activity size={18} />} accent={data.orders_in_progress ? 'text-signal' : ''} />
            <Kpi label="Abgeschlossen" value={data.orders_completed} sub={`${eur(data.revenue_completed)} Umsatz`} icon={<CheckCircle2 size={18} />} accent="text-emerald-300" />
            <Kpi label="ESP32-Verbindung" value={<span className={data.esp32_online ? 'text-emerald-300' : 'text-ink-400'}>{data.esp32_online ? 'Online' : 'Offline'}</span>}
              sub={data.devices[0] ? `${data.devices[0].device_id} · zuletzt ${time(data.devices[0].last_seen_at)}` : 'kein Gerät registriert'} icon={<Cpu size={18} />} />
            <Kpi label="Kommissionierstation" value={<span className="text-xl">{data.packing_station_current ?? 'Bereit'}</span>}
              sub={`${data.packing_station?.name ?? '–'} · ${data.packing_station_waiting} wartend`} icon={<PackageCheck size={18} />} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-5">
            <section className="panel lg:col-span-2">
              <div className="panel-head"><h2 className="font-semibold">Lagerplätze</h2><Link to="/warehouse" className="text-xs text-signal hover:underline">3D-Ansicht →</Link></div>
              <div className="p-4"><LocationBar data={data} /></div>
              <div className="border-t border-ink-800 p-4">
                <div className="label mb-3">Geräte</div>
                {data.devices.length === 0 && <div className="text-sm text-ink-400">Kein ESP32 registriert – unter Verwaltung → Geräte anlegen.</div>}
                <div className="space-y-2">
                  {data.devices.map((d) => (
                    <div key={d.id} className="flex items-center gap-3 text-sm">
                      <Cpu size={16} className="text-ink-400" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{d.name}</div>
                        <div className="num truncate text-xs text-ink-400">{d.device_id} · {d.station_code ?? '–'} · {d.last_ip ?? 'keine IP'} · FW {d.firmware ?? '?'}</div>
                      </div>
                      <Badge tone={d.online ? 'ok' : 'muted'} pulse={d.online}>{d.online ? 'online' : 'offline'}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            </section>
            <section className="panel lg:col-span-3">
              <div className="panel-head"><h2 className="font-semibold">Aktuelle Aufträge</h2><Link to="/orders" className="text-xs text-signal hover:underline">Alle →</Link></div>
              {data.recent_orders.length === 0 ? <Empty icon={<Truck size={28} />} title="Noch keine Aufträge" text="Bestellungen aus dem Shop erscheinen hier sofort." /> : (
                <div className="divide-y divide-ink-800">
                  {data.recent_orders.map((o) => (
                    <button key={o.id} onClick={() => setOpenOrder(o.id)} className="block w-full px-4 py-3 text-left hover:bg-ink-850/60">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="num font-medium">{o.order_number}</span>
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
