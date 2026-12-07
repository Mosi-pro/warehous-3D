import { Minus, PackageSearch, Plus, Search, ShoppingCart, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { api } from '../api/client'
import type { Order } from '../api/types'
import OrderDetailModal from '../components/OrderDetail'
import { Empty, PageHeader, ProductImage, Spinner, StatusBadge, toast } from '../components/ui'
import { dt, eur } from '../lib/format'
import { useLiveQuery } from '../lib/useRefetch'
import { useLive } from '../store/live'
import { uuid } from '../lib/id'

export default function ShopPage() {
  const productsMap = useLive((s) => s.products)
  const loaded = useLive((s) => s.loaded)
  const [q, setQ] = useState('')
  const [cart, setCart] = useState<Record<number, number>>({})
  const [busy, setBusy] = useState(false)
  const [openOrder, setOpenOrder] = useState<number | null>(null)
  // Idempotency-Key: bleibt für denselben Warenkorb gleich, damit Wiederholungen (Doppelklick,
  // Netzwerkfehler) keine zweite Bestellung erzeugen.
  const keyRef = useRef<string | null>(null)
  const mine = useLiveQuery(() => api<Order[]>('/api/orders?scope=mine&limit=10'), ['order'])

  const products = useMemo(
    () => Object.values(productsMap).filter((p) => p.is_active)
      .filter((p) => !q || `${p.name} ${p.sku}`.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => a.sku.localeCompare(b.sku)),
    [productsMap, q],
  )
  const lines = Object.entries(cart).map(([id, qty]) => ({ p: productsMap[+id], qty })).filter((l) => l.p)
  const total = lines.reduce((a, l) => a + l.p.price * l.qty, 0)

  function setQty(id: number, qty: number) {
    keyRef.current = null
    setCart((c) => {
      const n = { ...c }
      if (qty <= 0) delete n[id]
      else n[id] = qty
      return n
    })
  }

  async function order() {
    if (!lines.length) return
    keyRef.current ??= uuid()
    setBusy(true)
    try {
      const o = await api<Order>('/api/orders', {
        body: { items: lines.map((l) => ({ product_id: l.p.id, quantity: l.qty })) },
        headers: { 'Idempotency-Key': keyRef.current },
      })
      toast(`Bestellung ${o.order_number} angelegt – Transportwagen wird disponiert`)
      setCart({})
      keyRef.current = null
      setOpenOrder(o.id)
    } catch (e) {
      toast((e as Error).message, 'crit')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <PageHeader title="Shop" subtitle="Produkte bestellen – die Ware wird automatisch kommissioniert"
        actions={<div className="relative"><Search size={16} className="absolute left-3 top-2.5 text-ink-400" /><input className="input w-64 pl-9" placeholder="Produkt oder Artikelnummer" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Suche" /></div>} />
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div>
          {!loaded && <div className="flex justify-center p-10"><Spinner /></div>}
          {loaded && products.length === 0 && <Empty icon={<PackageSearch size={28} />} title="Keine Produkte gefunden" />}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {products.map((p) => {
              const inCart = cart[p.id] ?? 0
              const left = p.stock_available - inCart
              return (
                <article key={p.id} className="panel group flex flex-col overflow-hidden transition-colors hover:border-ink-500">
                  <ProductImage src={p.image_url} alt={p.name} className="aspect-[4/3] w-full" />
                  <div className="flex flex-1 flex-col p-4">
                    <div className="num text-xs text-ink-400">{p.sku}</div>
                    <h3 className="mt-0.5 font-semibold leading-snug">{p.name}</h3>
                    <p className="mt-1 line-clamp-2 text-xs text-ink-400">{p.description}</p>
                    <div className="mt-auto flex items-end justify-between pt-4">
                      <div>
                        <div className="num text-lg font-semibold">{eur(p.price)}</div>
                        <div className={`text-xs ${p.stock_available === 0 ? 'text-red-300' : p.stock_available < 5 ? 'text-amber-300' : 'text-emerald-300'}`}>
                          {p.stock_available === 0 ? 'Nicht verfügbar' : `${p.stock_available} verfügbar`}
                          {p.stock_reserved > 0 && <span className="text-ink-400"> · {p.stock_reserved} reserviert</span>}
                        </div>
                        <div className="num text-[11px] text-ink-500">{p.locations.map((l) => l.code).join(' · ')}</div>
                      </div>
                      <button className="btn-primary px-3" disabled={left <= 0} onClick={() => setQty(p.id, inCart + 1)} aria-label={`${p.name} in den Warenkorb`}>
                        <Plus size={16} /> {inCart > 0 ? inCart : ''}
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <section className="panel">
            <div className="panel-head"><h2 className="flex items-center gap-2 font-semibold"><ShoppingCart size={16} /> Warenkorb</h2><span className="num text-xs text-ink-400">{lines.reduce((a, l) => a + l.qty, 0)} Artikel</span></div>
            {lines.length === 0 ? <div className="p-6 text-center text-sm text-ink-400">Der Warenkorb ist leer.</div> : (
              <div className="divide-y divide-ink-800">
                {lines.map(({ p, qty }) => (
                  <div key={p.id} className="flex items-center gap-3 p-3">
                    <ProductImage src={p.image_url} alt={p.name} className="h-10 w-10 rounded" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm">{p.name}</div>
                      <div className="num text-xs text-ink-400">{eur(p.price * qty)}</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button className="rounded p-1 hover:bg-ink-700" onClick={() => setQty(p.id, qty - 1)} aria-label="weniger">{qty === 1 ? <Trash2 size={14} /> : <Minus size={14} />}</button>
                      <span className="num w-6 text-center text-sm">{qty}</span>
                      <button className="rounded p-1 hover:bg-ink-700 disabled:opacity-30" disabled={qty >= p.stock_available} onClick={() => setQty(p.id, qty + 1)} aria-label="mehr"><Plus size={14} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="border-t border-ink-700 p-4">
              <div className="mb-3 flex justify-between"><span className="text-ink-300">Summe</span><span className="num text-lg font-semibold">{eur(total)}</span></div>
              <button className="btn-primary w-full" disabled={!lines.length || busy} onClick={order}>{busy ? 'Wird bestellt…' : 'Jetzt bestellen'}</button>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head"><h2 className="font-semibold">Meine Bestellungen</h2></div>
            {(mine.data ?? []).length === 0 ? <div className="p-4 text-sm text-ink-400">Noch keine Bestellungen.</div> : (
              <div className="divide-y divide-ink-800">
                {mine.data!.map((o) => (
                  <button key={o.id} className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-ink-850" onClick={() => setOpenOrder(o.id)}>
                    <div className="min-w-0 flex-1">
                      <div className="num text-sm">{o.order_number}</div>
                      <div className="text-xs text-ink-400">{dt(o.created_at)} · {eur(o.total_amount)}</div>
                    </div>
                    <StatusBadge status={o.status} />
                  </button>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
      <OrderDetailModal orderId={openOrder} onClose={() => setOpenOrder(null)} />
    </div>
  )
}
