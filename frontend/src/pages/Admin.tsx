import { Copy, Cpu, ImageUp, KeyRound, Plus, RefreshCw } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { api } from '../api/client'
import type { Device, DeviceEvent, DeviceWithToken, Product, Station, User, WarehouseLocation } from '../api/types'
import { Badge, ErrorNote, Modal, PageHeader, ProductImage, toast } from '../components/ui'
import { dt, eur, LOCATION_STATUS } from '../lib/format'
import { useLiveQuery } from '../lib/useRefetch'
import { copyText } from '../lib/id'

const TABS = [['products', 'Produkte'], ['locations', 'Lagerplätze'], ['devices', 'Geräte (ESP32)'], ['users', 'Benutzer']] as const
type TabId = (typeof TABS)[number][0]

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="label">{label}</span><div className="mt-1">{children}</div></label>
}

async function run(fn: () => Promise<unknown>, ok: string, setErr?: (e: string | null) => void) {
  try {
    await fn()
    toast(ok)
    setErr?.(null)
    return true
  } catch (e) {
    const msg = (e as Error).message
    if (setErr) setErr(msg)
    else toast(msg, 'crit')
    return false
  }
}

/* ---------------------------------------------------------------- Produkte */
function ProductsTab() {
  const { data } = useLiveQuery(() => api<Product[]>('/api/products?include_inactive=true'), ['product'])
  const locs = useLiveQuery(() => api<WarehouseLocation[]>('/api/locations'), ['location'])
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState<Product | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ sku: '', name: '', description: '', price: '', location_id: '', initial_stock: '0' })
  const freeLocs = (locs.data ?? []).filter((l) => !l.product && !l.is_blocked)

  async function create(e: FormEvent) {
    e.preventDefault()
    const ok = await run(() => api('/api/products', { body: {
      sku: f.sku.trim(), name: f.name.trim(), description: f.description, price: Number(f.price.replace(',', '.')),
      location_id: f.location_id ? Number(f.location_id) : null, initial_stock: Number(f.initial_stock || 0),
    } }), `Produkt ${f.sku} angelegt`, setErr)
    if (ok) { setOpen(false); setF({ sku: '', name: '', description: '', price: '', location_id: '', initial_stock: '0' }) }
  }

  async function upload(p: Product, file: File) {
    const form = new FormData()
    form.append('file', file)
    await run(() => api(`/api/products/${p.id}/image`, { method: 'POST', form }), 'Bild hochgeladen')
  }

  return (
    <div className="panel overflow-x-auto">
      <div className="panel-head"><h2 className="font-semibold">Produkte</h2><button className="btn-primary" onClick={() => { setErr(null); setOpen(true) }}><Plus size={16} />Neues Produkt</button></div>
      <table className="table min-w-[820px]">
        <thead><tr><th>Bild</th><th>Artikel</th><th>Preis</th><th>Bestand</th><th>Lagerplätze</th><th>Status</th><th /></tr></thead>
        <tbody>
          {(data ?? []).map((p) => (
            <tr key={p.id}>
              <td><ProductImage src={p.image_url} alt={p.name} className="h-10 w-10 rounded" /></td>
              <td><div className="font-medium">{p.name}</div><div className="num text-xs text-ink-400">{p.sku}</div></td>
              <td className="num">{eur(p.price)}</td>
              <td className="num">{p.stock_available} <span className="text-xs text-ink-400">/ {p.stock_total} ({p.stock_reserved} res.)</span></td>
              <td className="num text-xs">{p.locations.map((l) => l.code).join(', ') || '–'}</td>
              <td>{p.is_active ? <Badge tone="ok">aktiv</Badge> : <Badge>inaktiv</Badge>}</td>
              <td className="whitespace-nowrap text-right">
                <div className="inline-flex items-center gap-1.5">
                <label className="btn-ghost cursor-pointer px-2 py-1 text-xs" title="Bild hochladen (PNG/JPEG/WebP)" aria-label="Bild hochladen">
                  <ImageUp size={14} /><input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && upload(p, e.target.files[0])} />
                </label>
                <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEdit(p)}>Bearbeiten</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Modal open={open} onClose={() => setOpen(false)} title="Neues Produkt">
        <form onSubmit={create} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Artikelnummer"><input className="input" required pattern="[A-Za-z0-9][A-Za-z0-9\-_.]{1,63}" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
            <Field label="Preis (EUR)"><input className="input" required inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
          </div>
          <Field label="Produktname"><input className="input" required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Beschreibung"><textarea className="input" rows={3} maxLength={5000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Lagerplatz (optional)">
              <select className="input" value={f.location_id} onChange={(e) => setF({ ...f, location_id: e.target.value })}>
                <option value="">– keiner –</option>
                {freeLocs.map((l) => <option key={l.id} value={l.id}>{l.code} (Kap. {l.capacity})</option>)}
              </select>
            </Field>
            <Field label="Anfangsbestand"><input className="input" type="number" min={0} value={f.initial_stock} disabled={!f.location_id} onChange={(e) => setF({ ...f, initial_stock: e.target.value })} /></Field>
          </div>
          <ErrorNote text={err} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Abbrechen</button><button className="btn-primary">Anlegen</button></div>
        </form>
      </Modal>
      {edit && <EditProduct p={edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function EditProduct({ p, onClose }: { p: Product; onClose: () => void }) {
  const [f, setF] = useState({ name: p.name, description: p.description, price: String(p.price), is_active: p.is_active })
  const [err, setErr] = useState<string | null>(null)
  async function save(e: FormEvent) {
    e.preventDefault()
    if (await run(() => api(`/api/products/${p.id}`, { method: 'PATCH', body: { ...f, price: Number(f.price.replace(',', '.')) } }), 'Produkt gespeichert', setErr)) onClose()
  }
  return (
    <Modal open onClose={onClose} title={`${p.sku} bearbeiten`}>
      <form onSubmit={save} className="space-y-3">
        <Field label="Produktname"><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Beschreibung"><textarea className="input" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Preis (EUR)"><input className="input" required inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Im Shop sichtbar (aktiv)</label>
        <ErrorNote text={err} />
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Abbrechen</button><button className="btn-primary">Speichern</button></div>
      </form>
    </Modal>
  )
}

/* ---------------------------------------------------------------- Lagerplätze */
function LocationsTab() {
  const { data } = useLiveQuery(() => api<WarehouseLocation[]>('/api/locations'), ['location'])
  const products = useLiveQuery(() => api<Product[]>('/api/products?include_inactive=true'), ['product'])
  const [open, setOpen] = useState(false)
  const [stockFor, setStockFor] = useState<WarehouseLocation | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ rack_row: '5', slot: '1', level: '1', capacity: '50', x: '', z: '', note: '' })
  const [sf, setSf] = useState({ product_id: '', quantity: '0' })

  async function create(e: FormEvent) {
    e.preventDefault()
    const body: Record<string, unknown> = { rack_row: +f.rack_row, slot: +f.slot, level: +f.level, capacity: +f.capacity, note: f.note }
    if (f.x !== '') body.x = Number(f.x)
    if (f.z !== '') body.z = Number(f.z)
    if (await run(() => api('/api/locations', { body }), 'Lagerplatz angelegt', setErr)) setOpen(false)
  }
  async function saveStock(e: FormEvent) {
    e.preventDefault()
    if (!stockFor) return
    if (await run(() => api(`/api/locations/${stockFor.id}/stock`, { method: 'PUT', body: { product_id: +sf.product_id, quantity: +sf.quantity } }), 'Bestand gebucht', setErr)) setStockFor(null)
  }

  return (
    <div className="panel overflow-x-auto">
      <div className="panel-head"><h2 className="font-semibold">Lagerplätze</h2><button className="btn-primary" onClick={() => { setErr(null); setOpen(true) }}><Plus size={16} />Neuer Lagerplatz</button></div>
      <table className="table min-w-[820px]">
        <thead><tr><th>Platz</th><th>Status</th><th>Produkt</th><th>Bestand</th><th>Position</th><th>Notiz</th><th /></tr></thead>
        <tbody>
          {(data ?? []).map((l) => (
            <tr key={l.id}>
              <td className="num font-medium">{l.code}</td>
              <td><span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: LOCATION_STATUS[l.status].color }} />{LOCATION_STATUS[l.status].label}</span></td>
              <td>{l.product ? <><span>{l.product.name}</span> <span className="num text-xs text-ink-400">{l.product.sku}</span></> : <span className="text-ink-400">–</span>}</td>
              <td className="num">{l.quantity}/{l.capacity}{l.reserved_quantity > 0 && <span className="text-xs text-orange-300"> ({l.reserved_quantity} res.)</span>}</td>
              <td className="num text-xs text-ink-400">{l.x.toFixed(1)} / {l.z.toFixed(1)}</td>
              <td className="text-xs text-ink-300">{l.note}</td>
              <td className="whitespace-nowrap text-right">
                <button className="btn-ghost px-2 py-1 text-xs" onClick={() => { setErr(null); setSf({ product_id: String(l.product?.id ?? ''), quantity: String(l.quantity) }); setStockFor(l) }}>Bestand</button>{' '}
                <button className={l.is_blocked ? 'btn-ghost px-2 py-1 text-xs' : 'btn-danger px-2 py-1 text-xs'}
                  onClick={() => run(() => api(`/api/locations/${l.id}`, { method: 'PATCH', body: { is_blocked: !l.is_blocked, note: l.is_blocked ? '' : 'gesperrt' } }), l.is_blocked ? 'Platz freigegeben' : 'Platz gesperrt')}>
                  {l.is_blocked ? 'Freigeben' : 'Sperren'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Modal open={open} onClose={() => setOpen(false)} title="Neuer Lagerplatz">
        <form onSubmit={create} className="space-y-3">
          <div className="grid grid-cols-4 gap-3">
            <Field label="Regalreihe"><input className="input" type="number" min={1} max={99} required value={f.rack_row} onChange={(e) => setF({ ...f, rack_row: e.target.value })} /></Field>
            <Field label="Platz"><input className="input" type="number" min={1} max={99} required value={f.slot} onChange={(e) => setF({ ...f, slot: e.target.value })} /></Field>
            <Field label="Ebene"><input className="input" type="number" min={1} max={3} required value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })} /></Field>
            <Field label="Kapazität"><input className="input" type="number" min={1} required value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="x (optional)"><input className="input" type="number" step="0.1" value={f.x} onChange={(e) => setF({ ...f, x: e.target.value })} placeholder="automatisch" /></Field>
            <Field label="z (optional)"><input className="input" type="number" step="0.1" value={f.z} onChange={(e) => setF({ ...f, z: e.target.value })} placeholder="automatisch" /></Field>
          </div>
          <p className="text-xs text-ink-400">Ohne Koordinaten wird die Position aus Reihe/Platz berechnet (Raster 4 m, Reihen 5 m Abstand). Plätze 1–5 liegen links der Hauptfahrspur.</p>
          <Field label="Notiz"><input className="input" maxLength={255} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <ErrorNote text={err} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Abbrechen</button><button className="btn-primary">Anlegen</button></div>
        </form>
      </Modal>

      <Modal open={!!stockFor} onClose={() => setStockFor(null)} title={`Bestand ${stockFor?.code ?? ''}`}>
        <form onSubmit={saveStock} className="space-y-3">
          <Field label="Produkt">
            <select className="input" required value={sf.product_id} onChange={(e) => setSf({ ...sf, product_id: e.target.value })}>
              <option value="">– wählen –</option>
              {(products.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.sku} – {p.name}</option>)}
            </select>
          </Field>
          <Field label={`Physischer Bestand (max. ${stockFor?.capacity ?? ''})`}><input className="input" type="number" min={0} max={stockFor?.capacity} required value={sf.quantity} onChange={(e) => setSf({ ...sf, quantity: e.target.value })} /></Field>
          {stockFor && stockFor.reserved_quantity > 0 && <p className="text-xs text-orange-300">{stockFor.reserved_quantity} Einheiten sind reserviert – der Bestand kann nicht darunter gesetzt werden.</p>}
          <ErrorNote text={err} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setStockFor(null)}>Abbrechen</button><button className="btn-primary">Buchen</button></div>
        </form>
      </Modal>
    </div>
  )
}

/* ---------------------------------------------------------------- Geräte */
function DevicesTab() {
  const { data } = useLiveQuery(() => api<Device[]>('/api/devices'), ['device'], [], 15000)
  const events = useLiveQuery(() => api<DeviceEvent[]>('/api/devices/events?limit=30'), ['device_event'])
  const stations = useLiveQuery(() => api<Station[]>('/api/stations'), [])
  const [open, setOpen] = useState(false)
  const [token, setToken] = useState<DeviceWithToken | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ device_id: '', name: '', station_id: '' })
  const packing = (stations.data ?? []).filter((s) => s.type === 'packing')

  async function create(e: FormEvent) {
    e.preventDefault()
    try {
      const d = await api<DeviceWithToken>('/api/devices', { body: { device_id: f.device_id, name: f.name, station_id: f.station_id ? +f.station_id : null } })
      setOpen(false)
      setToken(d)
    } catch (e) { setErr((e as Error).message) }
  }
  async function rotate(d: Device) {
    if (!confirm(`Neuen Token für ${d.device_id} erzeugen? Der alte Token wird sofort ungültig.`)) return
    try { setToken(await api<DeviceWithToken>(`/api/devices/${d.id}/rotate-token`, { method: 'POST' })) } catch (e) { toast((e as Error).message, 'crit') }
  }

  return (
    <div className="space-y-4">
      <div className="panel overflow-x-auto">
        <div className="panel-head"><h2 className="font-semibold">Geräte</h2><button className="btn-primary" onClick={() => { setErr(null); setOpen(true) }}><Plus size={16} />Gerät registrieren</button></div>
        <table className="table min-w-[760px]">
          <thead><tr><th>Gerät</th><th>Station</th><th>Verbindung</th><th>Zuletzt gesehen</th><th>IP / Firmware</th><th /></tr></thead>
          <tbody>
            {(data ?? []).map((d) => (
              <tr key={d.id}>
                <td><div className="flex items-center gap-2 font-medium"><Cpu size={14} />{d.name}</div><div className="num text-xs text-ink-400">{d.device_id}</div></td>
                <td className="num text-sm">{d.station_code ?? '–'}</td>
                <td>{!d.is_active ? <Badge tone="crit">deaktiviert</Badge> : <Badge tone={d.online ? 'ok' : 'muted'} pulse={d.online}>{d.online ? 'online' : 'offline'}</Badge>}</td>
                <td className="num text-xs text-ink-400">{dt(d.last_seen_at)}</td>
                <td className="num text-xs text-ink-400">{d.last_ip ?? '–'} · {d.firmware ?? '–'}</td>
                <td className="whitespace-nowrap text-right">
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => rotate(d)}><KeyRound size={14} />Token</button>{' '}
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(() => api(`/api/devices/${d.id}`, { method: 'PATCH', body: { is_active: !d.is_active } }), d.is_active ? 'Gerät deaktiviert' : 'Gerät aktiviert')}>{d.is_active ? 'Deaktivieren' : 'Aktivieren'}</button>
                </td>
              </tr>
            ))}
            {!data?.length && <tr><td colSpan={6} className="text-center text-ink-400">Noch kein Gerät registriert.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="panel overflow-x-auto">
        <div className="panel-head"><h2 className="font-semibold">Geräte-Events</h2><button className="btn-ghost px-2 py-1 text-xs" onClick={events.reload}><RefreshCw size={14} /></button></div>
        <table className="table min-w-[760px]">
          <thead><tr><th>Zeit</th><th>Gerät</th><th>Event</th><th>Event-ID</th><th>Ergebnis</th><th>Meldung</th></tr></thead>
          <tbody>
            {(events.data ?? []).map((e) => (
              <tr key={e.id}>
                <td className="num text-xs">{dt(e.received_at)}</td><td className="num text-xs">{e.device_id}</td><td className="num text-xs">{e.event}</td>
                <td className="num max-w-[160px] truncate text-xs text-ink-400">{e.event_uid}</td>
                <td><Badge tone={e.result === 'accepted' ? 'ok' : 'crit'}>{e.result}</Badge></td><td className="text-xs text-ink-300">{e.message}</td>
              </tr>
            ))}
            {!events.data?.length && <tr><td colSpan={6} className="text-center text-ink-400">Noch keine Bestätigungs-Events.</td></tr>}
          </tbody>
        </table>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="ESP32 registrieren">
        <form onSubmit={create} className="space-y-3">
          <Field label="Geräte-ID"><input className="input" required pattern="[A-Za-z0-9\-_.]{3,64}" placeholder="packing-station-02" value={f.device_id} onChange={(e) => setF({ ...f, device_id: e.target.value })} /></Field>
          <Field label="Bezeichnung"><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Station">
            <select className="input" value={f.station_id} onChange={(e) => setF({ ...f, station_id: e.target.value })}>
              <option value="">– keine –</option>
              {packing.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
            </select>
          </Field>
          <ErrorNote text={err} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Abbrechen</button><button className="btn-primary">Registrieren</button></div>
        </form>
      </Modal>
      <Modal open={!!token} onClose={() => setToken(null)} title="Device-Token">
        {token && (
          <div className="space-y-3 text-sm">
            <p className="text-amber-200">Dieser Token wird <b>nur jetzt</b> angezeigt. Trage ihn in <code className="num">esp32/secrets.h</code> als <code className="num">DEVICE_TOKEN</code> ein.</p>
            <div className="flex items-center gap-2 rounded-lg border border-ink-600 bg-ink-950 p-3">
              <code className="num flex-1 break-all text-xs">{token.token}</code>
              <button className="btn-ghost px-2 py-1" onClick={() => copyText(token.token).then(() => toast('Token kopiert'), (e) => toast((e as Error).message, 'crit'))} aria-label="Kopieren"><Copy size={14} /></button>
            </div>
            <div className="num text-xs text-ink-400">DEVICE_ID = "{token.device_id}" · STATION_ID = "{token.station_code ?? '–'}"</div>
          </div>
        )}
      </Modal>
    </div>
  )
}

/* ---------------------------------------------------------------- Benutzer */
function UsersTab() {
  const { data, reload } = useLiveQuery(() => api<User[]>('/api/users'), [])
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ email: '', name: '', password: '', role: 'employee' })
  async function create(e: FormEvent) {
    e.preventDefault()
    if (await run(() => api('/api/users', { body: f }), 'Benutzer angelegt', setErr)) { setOpen(false); setF({ email: '', name: '', password: '', role: 'employee' }); reload() }
  }
  async function patch(u: User, body: Record<string, unknown>, msg: string) {
    if (await run(() => api(`/api/users/${u.id}`, { method: 'PATCH', body }), msg)) reload()
  }
  return (
    <div className="panel overflow-x-auto">
      <div className="panel-head"><h2 className="font-semibold">Benutzer</h2><button className="btn-primary" onClick={() => { setErr(null); setOpen(true) }}><Plus size={16} />Neuer Benutzer</button></div>
      <table className="table min-w-[640px]">
        <thead><tr><th>Name</th><th>E-Mail</th><th>Rolle</th><th>Status</th><th /></tr></thead>
        <tbody>
          {(data ?? []).map((u) => (
            <tr key={u.id}>
              <td className="font-medium">{u.name}</td><td className="text-ink-300">{u.email}</td>
              <td>{u.role === 'admin' ? <Badge tone="signal">Administrator</Badge> : <Badge tone="info">Mitarbeiter</Badge>}</td>
              <td>{u.is_active ? <Badge tone="ok">aktiv</Badge> : <Badge>gesperrt</Badge>}</td>
              <td className="whitespace-nowrap text-right">
                <button className="btn-ghost px-2 py-1 text-xs" onClick={() => patch(u, { role: u.role === 'admin' ? 'employee' : 'admin' }, 'Rolle geändert')}>{u.role === 'admin' ? 'Zu Mitarbeiter' : 'Zu Admin'}</button>{' '}
                <button className="btn-ghost px-2 py-1 text-xs" onClick={() => patch(u, { is_active: !u.is_active }, u.is_active ? 'Benutzer gesperrt' : 'Benutzer aktiviert')}>{u.is_active ? 'Sperren' : 'Aktivieren'}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Modal open={open} onClose={() => setOpen(false)} title="Neuer Benutzer">
        <form onSubmit={create} className="space-y-3">
          <Field label="Name"><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="E-Mail"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Passwort (min. 10 Zeichen)"><input className="input" type="password" minLength={10} required autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          <Field label="Rolle">
            <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="employee">Mitarbeiter</option><option value="admin">Administrator</option></select>
          </Field>
          <ErrorNote text={err} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Abbrechen</button><button className="btn-primary">Anlegen</button></div>
        </form>
      </Modal>
    </div>
  )
}

export default function AdminPage() {
  const [tab, setTab] = useState<TabId>('products')
  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <PageHeader title="Verwaltung" subtitle="Produkte, Lagerplätze, ESP32-Geräte und Benutzer" />
      <div className="mb-4 flex flex-wrap gap-1 border-b border-ink-800" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === id ? 'border-signal text-ink-100' : 'border-transparent text-ink-400 hover:text-ink-200'}`}>{label}</button>
        ))}
      </div>
      {tab === 'products' && <ProductsTab />}
      {tab === 'locations' && <LocationsTab />}
      {tab === 'devices' && <DevicesTab />}
      {tab === 'users' && <UsersTab />}
    </div>
  )
}
