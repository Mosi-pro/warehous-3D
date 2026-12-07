import { Check, Cpu, Hand, MapPin, PackageCheck, Truck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { Order, StationMonitor } from '../api/types'
import { Badge, Empty, ErrorNote, ProductImage, Spinner, StatusBadge, toast } from '../components/ui'
import { PHASE_LABEL, phaseProgress, time } from '../lib/format'
import { useLiveQuery } from '../lib/useRefetch'
import { serverNow, useLive } from '../store/live'

const STEPS = [
  { key: 'waiting_for_product', label: 'Wartet auf Produkt' },
  { key: 'product_arrived', label: 'Produkt angekommen' },
  { key: 'packing_pending', label: 'Verpackung ausstehend' },
  { key: 'packing_confirmed', label: 'Verpackung bestätigt' },
  { key: 'forwarding', label: 'Weitertransport' },
  { key: 'done', label: 'Abgeschlossen' },
]

function useNow(ms = 250) {
  const [, setT] = useState(0)
  useEffect(() => {
    const i = window.setInterval(() => setT((x) => x + 1), ms)
    return () => window.clearInterval(i)
  }, [ms])
  return serverNow()
}

function TransportInfo({ order }: { order: Order }) {
  const live = useLive((s) => s.tasks)
  const now = useNow()
  const tasks = order.tasks.map((t) => live[t.id] ?? t).filter((t) => t.status === 'active' && t.phase !== 'returning')
  if (!tasks.length) return null
  return (
    <div className="space-y-2">
      {tasks.map((t) => {
        const p = phaseProgress(t.phase_started_at, t.phase_duration_ms, now)
        return (
          <div key={t.id} className="text-xs">
            <div className="flex justify-between text-ink-300"><span>{PHASE_LABEL[t.phase ?? '']}{t.location_code ? ` · ${t.location_code}` : ''}</span><span className="num">{Math.round(p * 100)} %</span></div>
            <div className="mt-1 h-1 overflow-hidden rounded-sm bg-ink-700"><div className="h-full bg-sky-400 transition-[width] duration-200" style={{ width: `${p * 100}%` }} /></div>
          </div>
        )
      })}
    </div>
  )
}

export default function StationPage() {
  const [code] = useState('packing-01')
  const { data, error, loading } = useLiveQuery(() => api<StationMonitor>(`/api/stations/${code}/monitor`), ['order', 'device', 'task'], [code], 15000)
  const lastEv = useLive((s) => s.lastDeviceEvent)
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState(false)

  useEffect(() => {
    if (!lastEv) return
    if (lastEv.result === 'accepted') { setFlash(true); const t = window.setTimeout(() => setFlash(false), 1200); return () => window.clearTimeout(t) }
    if (lastEv.result === 'rejected') toast(`ESP32-Tastendruck abgelehnt: ${lastEv.message}`, 'crit')
  }, [lastEv])

  async function virtualConfirm() {
    setBusy(true)
    try {
      const o = await api<Order>(`/api/stations/${code}/confirm`, { method: 'POST' })
      toast(`Verpackung für ${o.order_number} bestätigt (virtuell)`)
    } catch (e) { toast((e as Error).message, 'crit') } finally { setBusy(false) }
  }

  if (loading && !data) return <div className="flex h-full items-center justify-center"><Spinner /></div>
  const cur = data?.current ?? null
  const stepIdx = cur ? STEPS.findIndex((s) => s.key === data?.current_station_status) : -1
  const device = data?.devices[0]
  const waiting = data?.current_station_status === 'packing_pending'

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs text-ink-400">Packstation</div>
          <h1 className="text-[22px] font-semibold leading-tight">{data?.station.name ?? code}</h1>
        </div>
        <div className="flex items-center gap-3">
          {device ? (
            <div className="flex items-center gap-2 rounded border border-ink-700 bg-ink-900 px-3 py-1.5 text-sm">
              <Cpu size={16} className={device.online ? 'text-emerald-400' : 'text-ink-500'} />
              <span className="text-ink-300">Taster</span> <span className="code">{device.device_id}</span>
              <Badge tone={device.online ? 'ok' : 'muted'} pulse={device.online}>{device.online ? 'verbunden' : 'getrennt'}</Badge>
            </div>
          ) : <Badge tone="crit">Kein ESP32 zugeordnet</Badge>}
        </div>
      </div>
      <ErrorNote text={error} />

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <section className={`panel overflow-hidden border-l-4 transition-colors ${flash ? 'border-l-emerald-500' : waiting ? 'border-l-amber-500' : 'border-l-ink-700'}`}>
          {!cur ? (
            <Empty icon={<PackageCheck size={40} />} title="Kein Auftrag an der Station" text="Sobald ein Transportwagen einen Auftrag bringt, erscheint er hier automatisch." />
          ) : (
            <div className="p-5 sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="label">Bestellnummer</div>
                  <div className="code mt-1 text-3xl font-medium text-ink-100 sm:text-4xl">{cur.order_number}</div>
                  <div className="mt-2 flex items-center gap-2"><StatusBadge status={cur.status} /><span className="text-sm text-ink-400">{cur.user_name}</span></div>
                </div>
                {waiting && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-amber-200">
                    <div className="flex items-center gap-2 font-semibold"><Hand size={18} /> Bitte verpacken</div>
                    <div className="mt-1 text-sm text-ink-200">Danach den Taster an der Station drücken</div>
                  </div>
                )}
              </div>

              <ol className="mt-6 grid grid-cols-3 gap-x-2 gap-y-3 sm:grid-cols-6" aria-label="Bearbeitungsstatus">
                {STEPS.map((s, i) => (
                  <li key={s.key} className={`border-t-2 px-1 pt-2 text-[11px] leading-tight sm:text-xs ${i < stepIdx ? 'border-emerald-500 text-ink-200' : i === stepIdx ? 'border-signal font-medium text-ink-100' : 'border-ink-700 text-ink-400'}`}>
                    <span className="flex items-start gap-1">{i < stepIdx && <Check size={12} className="mt-px shrink-0 text-emerald-400" />}{s.label}</span>
                  </li>
                ))}
              </ol>

              <div className="mt-6 space-y-3">
                {cur.items.map((it) => (
                  <div key={it.id} className="flex flex-col gap-4 rounded border border-ink-700 bg-ink-850 p-4 sm:flex-row sm:items-center">
                    <ProductImage src={it.image_url} alt={it.name} className="h-28 w-28 shrink-0 rounded-sm bg-[#eceef0]" />
                    <div className="min-w-0 flex-1">
                      <div className="text-lg font-semibold">{it.name}</div>
                      <div className="code mt-1 text-sm text-ink-400">Art.-Nr. {it.sku}</div>
                      <div className="mt-2 flex items-center gap-1.5 text-sm text-ink-300"><MapPin size={14} /> Lagerplatz <span className="code font-medium text-ink-100">{it.location_codes.join(', ')}</span></div>
                    </div>
                    <div className="text-center">
                      <div className="label">Menge</div>
                      <div className="num text-5xl font-semibold text-ink-100">{it.quantity}</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-5"><TransportInfo order={cur} /></div>
            </div>
          )}
          {data?.virtual_confirm_enabled && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-700 bg-ink-850 px-5 py-3">
              <div className="text-xs text-ink-300">Ohne Taster: Dieser Knopf bestätigt die Verpackung genauso wie der Taster an der Station.</div>
              <button className="btn-primary" disabled={busy || !waiting} onClick={virtualConfirm}><PackageCheck size={16} /> Verpackung bestätigen</button>
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <section className="panel">
            <div className="panel-head"><h2 className="flex items-center gap-2 font-semibold"><Truck size={16} /> Warteschlange</h2><span className="num text-xs text-ink-400">{data?.queue.length ?? 0}</span></div>
            {!data?.queue.length ? <div className="p-4 text-sm text-ink-400">Keine weiteren Aufträge.</div> : (
              <div className="divide-y divide-ink-800">
                {data.queue.map((o) => (
                  <div key={o.id} className="px-4 py-3">
                    <div className="flex items-center justify-between gap-2"><span className="code text-sm">{o.order_number}</span><StatusBadge status={o.status} /></div>
                    <div className="mt-1 text-xs text-ink-400">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</div>
                    <div className="mt-2"><TransportInfo order={o} /></div>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="panel">
            <div className="panel-head"><h2 className="font-semibold">Zuletzt verpackt</h2></div>
            {!data?.recent.length ? <div className="p-4 text-sm text-ink-400">Noch nichts verpackt.</div> : (
              <div className="divide-y divide-ink-800">
                {data.recent.map((o) => (
                  <div key={o.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                    <span className="code">{o.order_number}</span><span className="num text-xs text-ink-400">{time(o.packed_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
          {lastEv && (
            <section className="panel p-4 text-xs">
              <div className="label mb-1">Letzter Tastendruck</div>
              <div className="num">{lastEv.event} · {lastEv.device_id}</div>
              <div className={lastEv.result === 'accepted' ? 'text-emerald-300' : 'text-red-300'}>{lastEv.result}: {lastEv.message}</div>
              <div className="num text-ink-500">{time(lastEv.received_at)}</div>
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
