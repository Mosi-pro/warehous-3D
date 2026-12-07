import { Boxes, Camera, MapPin, Truck, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Task } from '../api/types'
import OrderDetailModal from '../components/OrderDetail'
import { Badge, ProductImage, Spinner, StatusBadge } from '../components/ui'
import { eur, LOCATION_STATUS, PHASE_LABEL, phaseProgress } from '../lib/format'
import { serverNow, useLive } from '../store/live'
import WarehouseScene, { type CameraPreset } from '../three/WarehouseScene'

function useTicker(ms = 200) {
  const [, set] = useState(0)
  useEffect(() => {
    const i = window.setInterval(() => set((x) => x + 1), ms)
    return () => window.clearInterval(i)
  }, [ms])
}

function TaskLine({ t }: { t: Task }) {
  useTicker()
  const p = phaseProgress(t.phase_started_at, t.phase_duration_ms, serverNow())
  return (
    <div className="text-[11px]">
      <div className="flex justify-between text-ink-300">
        <span className="truncate">{t.type === 'pick' ? `${t.location_code} · ${PHASE_LABEL[t.phase ?? '']}` : PHASE_LABEL[t.phase ?? '']}</span>
        <span className="num">{Math.round(p * 100)}%</span>
      </div>
      <div className="mt-0.5 h-1 overflow-hidden rounded bg-ink-700"><div className="h-full bg-sky-400" style={{ width: `${p * 100}%` }} /></div>
    </div>
  )
}

const PRESET_LABELS: [CameraPreset, string][] = [['overview', 'Übersicht'], ['racks', 'Regale'], ['packing', 'Packstation'], ['conveyor', 'Förderband']]

export default function WarehousePage() {
  const loaded = useLive((s) => s.loaded)
  const locations = useLive((s) => s.locations)
  const orders = useLive((s) => s.orders)
  const tasks = useLive((s) => s.tasks)
  const vehicles = useLive((s) => s.vehicles)
  const [selected, setSelected] = useState<number | null>(null)
  const [preset, setPreset] = useState<CameraPreset>('overview')
  const [nonce, setNonce] = useState(0)
  const [openOrder, setOpenOrder] = useState<number | null>(null)

  const active = useMemo(
    () => Object.values(orders).filter((o) => !['completed', 'cancelled'].includes(o.status)).sort((a, b) => a.id - b.id),
    [orders],
  )
  const loc = selected ? locations[selected] : null
  const locTasks = loc ? Object.values(tasks).filter((t) => t.location_id === loc.id && (t.status === 'active' || t.status === 'queued')) : []
  const counts = Object.values(locations).reduce<Record<string, number>>((a, l) => ({ ...a, [l.status]: (a[l.status] ?? 0) + 1 }), {})

  if (!loaded) return <div className="flex h-full items-center justify-center"><Spinner /></div>
  return (
    <div className="relative h-full min-h-[560px]">
      <WarehouseScene selected={selected} onSelect={setSelected} preset={preset} presetNonce={nonce} />

      {/* Legende */}
      <div className="panel absolute left-3 top-3 z-30 hidden w-52 p-3 sm:block">
        <div className="label mb-2">Lagerplatzstatus</div>
        {(Object.keys(LOCATION_STATUS) as (keyof typeof LOCATION_STATUS)[]).map((k) => (
          <div key={k} className="flex items-center gap-2 py-0.5 text-sm">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: LOCATION_STATUS[k].color }} />
            <span className="text-ink-300">{LOCATION_STATUS[k].label}</span>
            <span className="num ml-auto">{counts[k] ?? 0}</span>
          </div>
        ))}
        <div className="mt-2 border-t border-ink-700 pt-2 text-[11px] leading-relaxed text-ink-400">Linke Maustaste drehen, rechte verschieben, Mausrad zoomen. Lagerplatz anklicken für Details.</div>
      </div>

      {/* Kamera-Presets */}
      <div className="panel absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 gap-1 p-1">
        <Camera size={16} className="mx-1.5 self-center text-ink-400" />
        {PRESET_LABELS.map(([k, label]) => (
          <button key={k} onClick={() => { setPreset(k); setNonce((n) => n + 1) }}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${preset === k ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:bg-ink-800'}`}>{label}</button>
        ))}
      </div>

      {/* Rechte Spalte: Lagerplatz / Aufträge / Fahrzeuge */}
      <div className="absolute right-3 top-3 z-30 flex max-h-[calc(100%-5rem)] w-[min(20rem,calc(100%-1.5rem))] flex-col gap-3 overflow-y-auto">
        {loc && (
          <section className="panel">
            <div className="panel-head">
              <h2 className="flex items-center gap-2 font-semibold"><MapPin size={16} /> Lagerplatz <span className="code">{loc.code}</span></h2>
              <button onClick={() => setSelected(null)} className="rounded p-1 hover:bg-ink-700" aria-label="Schließen"><X size={16} /></button>
            </div>
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-sm"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: LOCATION_STATUS[loc.status].color }} />{LOCATION_STATUS[loc.status].label}</span>
                <span className="num text-xs text-ink-400">Reihe {loc.rack_row} · Platz {loc.slot} · Ebene {loc.level}</span>
              </div>
              {loc.product ? (
                <div className="flex gap-3">
                  <ProductImage src={loc.product.image_url} alt={loc.product.name} className="h-16 w-16 rounded-lg" />
                  <div className="min-w-0">
                    <div className="font-medium leading-snug">{loc.product.name}</div>
                    <div className="num text-xs text-ink-400">{loc.product.sku} · {eur(loc.product.price)}</div>
                  </div>
                </div>
              ) : <div className="text-sm text-ink-400">Kein Produkt zugeordnet.</div>}
              <div>
                <div className="flex justify-between text-xs text-ink-300"><span>Bestand</span><span className="num">{loc.quantity} / {loc.capacity}</span></div>
                <div className="mt-1 flex h-2 gap-[2px] overflow-hidden rounded-sm bg-ink-700">
                  <div className="bg-emerald-500" style={{ width: `${((loc.quantity - loc.reserved_quantity) / loc.capacity) * 100}%` }} />
                  <div className="bg-orange-500" style={{ width: `${(loc.reserved_quantity / loc.capacity) * 100}%` }} />
                </div>
                <div className="mt-1 text-xs text-ink-400">{loc.reserved_quantity} reserviert · {loc.quantity - loc.reserved_quantity} verfügbar</div>
              </div>
              {loc.note && <div className="text-xs text-ink-300">Notiz: {loc.note}</div>}
              {locTasks.length > 0 && (
                <div className="space-y-2 border-t border-ink-700 pt-3">
                  <div className="label">Aufgaben an diesem Platz</div>
                  {locTasks.map((t) => <div key={t.id}><div className="num mb-0.5 text-[11px] text-ink-400">{t.order_number}</div>{t.status === 'queued' ? <div className="text-[11px] text-ink-400">wartet auf Wagen</div> : <TaskLine t={t} />}</div>)}
                </div>
              )}
              <div className="num text-[10px] text-ink-500">x {loc.x.toFixed(1)} · y {loc.y.toFixed(2)} · z {loc.z.toFixed(1)}</div>
            </div>
          </section>
        )}

        <section className="panel">
          <div className="panel-head"><h2 className="flex items-center gap-2 font-semibold"><Boxes size={16} /> Aktive Aufträge</h2><span className="num text-xs text-ink-400">{active.length}</span></div>
          {active.length === 0 ? <div className="p-4 text-sm text-ink-400">Keine aktiven Aufträge. Im Shop bestellen, um den Prozess zu starten.</div> : (
            <div className="divide-y divide-ink-800">
              {active.map((o) => {
                const ts = o.tasks.map((t) => tasks[t.id] ?? t).filter((t) => t.status === 'active' && t.phase !== 'returning')
                return (
                  <button key={o.id} className="block w-full space-y-1.5 px-4 py-3 text-left hover:bg-ink-850" onClick={() => setOpenOrder(o.id)}>
                    <div className="flex items-center justify-between gap-2"><span className="code text-sm font-medium">{o.order_number}</span><StatusBadge status={o.status} /></div>
                    <div className="truncate text-xs text-ink-400">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</div>
                    {ts.map((t) => <TaskLine key={t.id} t={t} />)}
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head"><h2 className="flex items-center gap-2 font-semibold"><Truck size={16} /> Transportwagen</h2></div>
          <div className="divide-y divide-ink-800">
            {Object.values(vehicles).map((v) => {
              const t = Object.values(tasks).find((x) => x.vehicle_id === v.id && x.status === 'active')
              return (
                <div key={v.id} className="space-y-1.5 px-4 py-2.5">
                  <div className="flex items-center justify-between text-sm"><span>{v.name} <span className="num text-xs text-ink-400">{v.code}</span></span><Badge tone={v.status === 'busy' ? 'signal' : 'muted'} pulse={v.status === 'busy'}>{v.status === 'busy' ? 'aktiv' : 'bereit'}</Badge></div>
                  {t && <TaskLine t={t} />}
                </div>
              )
            })}
          </div>
        </section>
      </div>
      <OrderDetailModal orderId={openOrder} onClose={() => setOpenOrder(null)} />
    </div>
  )
}
