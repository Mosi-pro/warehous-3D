/**
 * Live-Zustand der Anwendung. Wird beim Verbinden aus der REST-API geladen und
 * danach ausschließlich durch WebSocket-Ereignisse des Backends aktualisiert.
 */
import { create } from 'zustand'
import { api } from '../api/client'
import type {
  Device, DeviceEvent, Layout, Order, Product, Station, Task, Vehicle, WarehouseLocation, WarehouseState,
} from '../api/types'
import { useAuth } from './auth'

export type ConnState = 'connecting' | 'live' | 'offline'

type Map<T> = Record<number, T>

interface LiveState {
  conn: ConnState
  serverOffsetMs: number
  layout: Layout | null
  locations: Map<WarehouseLocation>
  vehicles: Map<Vehicle>
  stations: Map<Station>
  tasks: Map<Task>
  orders: Map<Order>
  products: Map<Product>
  devices: Map<Device>
  lastDeviceEvent: DeviceEvent | null
  /** Zähler je Ereignistyp – Seiten laden bei Änderung gezielt nach */
  rev: Record<string, number>
  loaded: boolean
  deviceOnlineSeconds: number
}

const initial: LiveState = {
  conn: 'offline', serverOffsetMs: 0, layout: null, locations: {}, vehicles: {}, stations: {}, tasks: {}, orders: {},
  products: {}, devices: {}, lastDeviceEvent: null, rev: {}, loaded: false, deviceOnlineSeconds: 45,
}

export const useLive = create<LiveState>(() => ({ ...initial }))

const byId = <T extends { id: number }>(arr: T[]): Map<T> => Object.fromEntries(arr.map((x) => [x.id, x]))

/** Online-Status eines Geräts aus dem letzten Lebenszeichen (veraltet ohne neue Events). */
export function deviceOnline(d: Device) {
  if (!d.is_active || !d.last_seen_at) return false
  return serverNow() - Date.parse(d.last_seen_at) <= useLive.getState().deviceOnlineSeconds * 1000
}

/** Aktuelle Serverzeit in ms (für zeitsynchrone Animationen). */
export const serverNow = () => Date.now() + useLive.getState().serverOffsetMs

function syncClock(serverTime?: string) {
  if (!serverTime) return
  const t = Date.parse(serverTime)
  if (!Number.isNaN(t)) useLive.setState({ serverOffsetMs: t - Date.now() })
}

export async function loadSnapshot() {
  const [state, products] = await Promise.all([
    api<WarehouseState>('/api/warehouse/state'),
    api<Product[]>('/api/products'),
  ])
  syncClock(state.server_time)
  useLive.setState((s) => {
    // Abgeschlossene Aufträge aus vorherigen Ereignissen behalten, aktive frisch übernehmen
    const orders = { ...s.orders }
    for (const o of state.orders) orders[o.id] = o
    for (const id of Object.keys(orders)) {
      const o = orders[+id]
      if (!state.orders.find((x) => x.id === o.id) && !['completed', 'cancelled'].includes(o.status)) delete orders[+id]
    }
    return {
      layout: state.layout,
      locations: byId(state.locations),
      vehicles: byId(state.vehicles),
      stations: byId(state.stations),
      tasks: byId(state.tasks),
      orders,
      products: byId(products),
      devices: byId(state.devices),
      deviceOnlineSeconds: state.device_online_seconds,
      loaded: true,
      rev: bumpAll(s.rev),
    }
  })
}

function bumpAll(rev: Record<string, number>) {
  const out: Record<string, number> = { ...rev }
  for (const k of ['order', 'task', 'location', 'vehicle', 'product', 'device', 'device_event']) out[k] = (out[k] ?? 0) + 1
  return out
}

interface WsMessage { type: string; data: any; server_time?: string }

function apply(msg: WsMessage) {
  syncClock(msg.server_time)
  const [kind] = msg.type.split('.')
  useLive.setState((s) => {
    const rev = { ...s.rev, [kind]: (s.rev[kind] ?? 0) + 1 }
    switch (kind) {
      case 'order': {
        const o = msg.data as Order
        const tasks = { ...s.tasks }
        for (const t of o.tasks) tasks[t.id] = t
        return { orders: { ...s.orders, [o.id]: o }, tasks, rev }
      }
      case 'task': {
        const t = msg.data as Task
        return { tasks: { ...s.tasks, [t.id]: t }, rev }
      }
      case 'location': return { locations: { ...s.locations, [msg.data.id]: msg.data }, rev }
      case 'vehicle': return { vehicles: { ...s.vehicles, [msg.data.id]: msg.data }, rev }
      case 'product': return { products: { ...s.products, [msg.data.id]: msg.data }, rev }
      case 'device': return { devices: { ...s.devices, [msg.data.id]: msg.data }, rev }
      case 'device_event': return { lastDeviceEvent: msg.data, rev }
      case 'station': return { stations: { ...s.stations, [msg.data.id]: msg.data }, rev }
      default: return { rev }
    }
  })
}

let socket: WebSocket | null = null
let retry = 0
let retryTimer: number | undefined
let pingTimer: number | undefined
let wanted = false

export function connectLive() {
  wanted = true
  const token = useAuth.getState().token
  if (!token || socket) return
  useLive.setState({ conn: 'connecting' })
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  const ws = new WebSocket(`${proto}://${location.host}/api/ws?token=${encodeURIComponent(token)}`)
  socket = ws
  ws.onopen = async () => {
    retry = 0
    try {
      await loadSnapshot() // nach (Wieder-)Verbindung vollständigen Zustand laden
      useLive.setState({ conn: 'live' })
    } catch {
      useLive.setState({ conn: 'offline' })
    }
    pingTimer = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), 20000)
  }
  ws.onmessage = (ev) => {
    try { apply(JSON.parse(ev.data)) } catch { /* ungültige Nachricht ignorieren */ }
  }
  ws.onclose = () => {
    socket = null
    window.clearInterval(pingTimer)
    useLive.setState({ conn: 'offline' })
    if (wanted && useAuth.getState().token) {
      const delay = Math.min(15000, 500 * 2 ** retry++)
      retryTimer = window.setTimeout(connectLive, delay)
    }
  }
}

export function disconnectLive() {
  wanted = false
  window.clearTimeout(retryTimer)
  socket?.close()
  socket = null
  useLive.setState({ ...initial })
}
