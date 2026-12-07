import type { OrderStatus } from '../api/types'

export const eur = (v: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(v)
export const dt = (s: string | null) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' }) : '–')
export const time = (s: string | null) => (s ? new Date(s).toLocaleTimeString('de-DE') : '–')

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  reserved: { label: 'Reserviert', tone: 'info' },
  picking: { label: 'Kommissionierung', tone: 'info' },
  arrived: { label: 'Produkt angekommen', tone: 'signal' },
  awaiting_packing: { label: 'Verpackung ausstehend', tone: 'signal' },
  packing_confirmed: { label: 'Verpackung bestätigt', tone: 'ok' },
  conveying: { label: 'Weitertransport', tone: 'info' },
  at_checkout: { label: 'An Kasse / Versand', tone: 'signal' },
  shipping_prepared: { label: 'Versand vorbereitet', tone: 'info' },
  completed: { label: 'Abgeschlossen', tone: 'ok' },
  cancelled: { label: 'Storniert', tone: 'muted' },
}

export const FULFILLMENT: Record<string, string> = { sold: 'Verkauft', picked_up: 'Abgeholt', shipped: 'Versendet' }

export const LOCATION_STATUS = {
  occupied: { label: 'Belegt', color: '#22c55e' },
  empty: { label: 'Leer', color: '#6b7280' },
  reserved: { label: 'Reserviert', color: '#f97316' },
  error: { label: 'Fehler', color: '#ef4444' },
} as const

export const PHASE_LABEL: Record<string, string> = {
  to_location: 'Fahrt zum Lagerplatz', loading: 'Produkt wird aufgenommen', to_station: 'Fahrt zur Packstation',
  unloading: 'Übergabe an Packstation', returning: 'Rückfahrt', placing: 'Auf Förderband setzen', conveying: 'Förderband',
}

export type Tone = 'ok' | 'info' | 'signal' | 'crit' | 'muted'

/** Fortschritt einer Phase (0..1) anhand der Backend-Zeitstempel. */
export function phaseProgress(startedAt: string | null, durationMs: number, nowMs: number) {
  if (!startedAt || durationMs <= 0) return 1
  return Math.min(1, Math.max(0, (nowMs - Date.parse(startedAt)) / durationMs))
}

/** Stabile Produktfarbe aus der Artikelnummer. */
export function skuColor(sku: string) {
  let h = 0
  for (const c of sku) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const hues = [28, 200, 145, 265, 340, 48, 182, 12, 225, 95]
  return `hsl(${hues[h % hues.length]}, 58%, 48%)`
}
