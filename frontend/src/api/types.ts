export type Role = 'admin' | 'employee'
export interface User { id: number; email: string; name: string; role: Role; is_active: boolean; created_at: string }

export interface ProductLocation { location_id: number; code: string; quantity: number; reserved_quantity: number }
export interface Product {
  id: number; sku: string; name: string; description: string; price: number; image_url: string | null; is_active: boolean
  stock_total: number; stock_reserved: number; stock_available: number; locations: ProductLocation[]
}

export type LocationStatus = 'empty' | 'occupied' | 'reserved' | 'error'
export interface WarehouseLocation {
  id: number; code: string; rack_row: number; slot: number; level: number; x: number; y: number; z: number
  capacity: number; status: LocationStatus; is_blocked: boolean; note: string; quantity: number; reserved_quantity: number
  product: { id: number; sku: string; name: string; image_url: string | null; price: number } | null
}

export interface Station { id: number; code: string; name: string; type: 'packing' | 'checkout' | 'shipping'; x: number; y: number; z: number; is_active: boolean }
export interface Vehicle { id: number; code: string; name: string; status: 'idle' | 'busy' | 'error'; x: number; z: number; home_x: number; home_z: number }

export type OrderStatus =
  | 'reserved' | 'picking' | 'arrived' | 'awaiting_packing' | 'packing_confirmed'
  | 'conveying' | 'at_checkout' | 'shipping_prepared' | 'completed' | 'cancelled'

export type TaskPhase = 'to_location' | 'loading' | 'to_station' | 'unloading' | 'returning' | 'placing' | 'conveying'
export interface Task {
  id: number; order_id: number; order_number: string; type: 'pick' | 'convey'; status: 'queued' | 'active' | 'completed' | 'cancelled'
  phase: TaskPhase | null; location_id: number | null; location_code: string | null; station_id: number | null; vehicle_id: number | null
  quantity: number; product_sku: string | null; product_name: string | null; route: [number, number][]
  phase_started_at: string | null; phase_duration_ms: number; delivered_at: string | null; created_at: string; completed_at: string | null
}

export interface OrderItem { id: number; product_id: number; sku: string; name: string; quantity: number; unit_price: number; image_url: string | null; location_codes: string[] }
export interface Order {
  id: number; order_number: string; status: OrderStatus; fulfillment: 'sold' | 'picked_up' | 'shipped' | null
  user_id: number; user_name: string; packing_station_id: number | null; packing_station_code: string | null
  total_amount: number; note: string; created_at: string; updated_at: string; arrived_at: string | null; packed_at: string | null; completed_at: string | null
  items: OrderItem[]; tasks: Task[]
}
export interface HistoryEntry { id: number; from_status: string | null; to_status: string; event: string; message: string; actor_type: 'user' | 'device' | 'system'; actor_name: string | null; created_at: string }
export interface OrderDetail extends Order { history: HistoryEntry[] }

export interface Device {
  id: number; device_id: string; name: string; station_id: number | null; station_code: string | null; is_active: boolean; online: boolean
  last_seen_at: string | null; last_ip: string | null; firmware: string | null; created_at: string
}
export interface DeviceWithToken extends Device { token: string }
export interface DeviceEvent { id: number; device_id: string; event_uid: string; event: string; station_code: string; result: string; message: string; order_id: number | null; received_at: string }

export interface Layout {
  main_lane_x: number; packing_dock: [number, number]; packing_station: [number, number]; conveyor_start: [number, number]
  conveyor_end: [number, number]; checkout: [number, number]; shipping: [number, number]; aisle_offset: number; level_height: number
}
export interface WarehouseState {
  server_time: string; layout: Layout; locations: WarehouseLocation[]; vehicles: Vehicle[]; stations: Station[]; tasks: Task[]; orders: Order[]
  devices: Device[]; device_online_seconds: number
}

export interface Dashboard {
  product_count: number; active_product_count: number; location_count: number; locations_free: number
  locations_by_status: Record<string, number>; utilization_percent: number; stock_units: number; capacity_units: number
  orders_open: number; orders_in_progress: number; orders_completed: number; orders_cancelled: number
  orders_by_status: Record<string, number>; revenue_completed: number; vehicles_busy: number; vehicles_total: number
  devices: Device[]; esp32_online: boolean; packing_station: Station | null; packing_station_current: string | null
  packing_station_waiting: number; recent_orders: Order[]
}

export interface StationMonitor {
  station: Station; current: Order | null; current_station_status: string | null; queue: Order[]; recent: Order[]
  devices: Device[]; virtual_confirm_enabled: boolean
}

export interface AppConfig { app_name: string; environment: string; virtual_confirm_enabled: boolean; device_online_seconds: number }
