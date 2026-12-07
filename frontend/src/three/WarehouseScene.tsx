/**
 * 3D-Digital-Twin des Lagers.
 *
 * Sämtliche Bewegungen (Transportwagen, Ladung, Pakete auf dem Förderband) werden
 * in jedem Frame aus den vom Backend gespeicherten Task-Phasen berechnet:
 * Route + Phasenstart + Phasendauer, abgeglichen mit der Serverzeit. Ohne aktiven
 * Prozesszustand bewegt sich nichts.
 */
import { Environment, Grid, Html, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { Task, Vehicle, WarehouseLocation } from '../api/types'
import { LOCATION_STATUS, skuColor } from '../lib/format'
import { deviceOnline, serverNow, useLive } from '../store/live'
import { along, progress, smooth, type P2 } from './route'

const RACK_DEPTH = 1.1
const SLOT_W = 3.6
const DECKS = [0.3, 1.7, 3.1]
const RACK_H = 3.6
const CART_TOP = 0.62
const TABLE_TOP: [number, number, number] = [16.2, 0.95, 10]

export type CameraPreset = 'overview' | 'packing' | 'conveyor' | 'racks'
export const PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  overview: { pos: [9, 38, 42], target: [12, 0, 2] },
  racks: { pos: [0, 9, 18], target: [0, 1, -3] },
  packing: { pos: [11, 6, 18], target: [16, 1, 10] },
  conveyor: { pos: [23, 7, 20], target: [24, 0.8, 11] },
}

/* ------------------------------------------------------------------ Boden */
function Floor() {
  const lanes = useLive((s) => s.layout)
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[10, 0, 1]} receiveShadow>
        <planeGeometry args={[70, 50]} />
        <meshStandardMaterial color="#161b22" roughness={0.92} metalness={0.05} />
      </mesh>
      <Grid position={[10, 0.002, 1]} args={[70, 50]} cellSize={1} cellThickness={0.5} cellColor="#1f2630" sectionSize={4} sectionThickness={0.9} sectionColor="#2a3441" fadeDistance={70} fadeStrength={1.5} infiniteGrid={false} />
      {lanes && (
        <>
          {/* Hauptfahrspur mit Sicherheitsmarkierung */}
          {[-1.25, 1.25].map((dx) => (
            <mesh key={dx} rotation-x={-Math.PI / 2} position={[lanes.main_lane_x + dx, 0.006, 2]}>
              <planeGeometry args={[0.12, 34]} />
              <meshBasicMaterial color="#c99a1e" />
            </mesh>
          ))}
          <mesh rotation-x={-Math.PI / 2} position={[23.5, 0.005, 10]}>
            <planeGeometry args={[18, 3.4]} />
            <meshStandardMaterial color="#1b222c" roughness={1} />
          </mesh>
          <HatchZone x={16} z={10} w={4.4} d={3.4} />
          <HatchZone x={30.8} z={10} w={3.6} d={3.6} />
          <HatchZone x={30.5} z={16} w={4.6} d={4} />
        </>
      )}
    </group>
  )
}

function HatchZone({ x, z, w, d }: { x: number; z: number; w: number; d: number }) {
  const tex = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const g = c.getContext('2d')!
    g.fillStyle = '#00000000'
    g.fillRect(0, 0, 64, 64)
    g.strokeStyle = '#d4a017'
    g.lineWidth = 10
    for (let i = -64; i < 128; i += 32) { g.beginPath(); g.moveTo(i, 64); g.lineTo(i + 64, 0); g.stroke() }
    const t = new THREE.CanvasTexture(c)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(w * 2, 0.6)
    return t
  }, [w])
  return (
    <group position={[x, 0.007, z]}>
      {[[0, -d / 2, w, 0.3], [0, d / 2, w, 0.3]].map(([px, pz, ww, dd], i) => (
        <mesh key={i} rotation-x={-Math.PI / 2} position={[px, 0, pz]}>
          <planeGeometry args={[ww, dd]} />
          <meshBasicMaterial map={tex} transparent opacity={0.55} />
        </mesh>
      ))}
    </group>
  )
}

/* ------------------------------------------------------------------ Regale */
function RackRow({ row, locs }: { row: number; locs: WarehouseLocation[] }) {
  const xs = locs.map((l) => l.x)
  const z = locs[0].z
  const minX = Math.min(...xs) - 2
  const maxX = Math.max(...xs) + 2
  const uprights: number[] = []
  for (let x = minX; x <= maxX + 0.01; x += 4) uprights.push(x)
  return (
    <group>
      {uprights.flatMap((x) => [-1, 1].map((s) => (
        <mesh key={`${x}-${s}`} position={[x, RACK_H / 2, z + (s * RACK_DEPTH) / 2]} castShadow>
          <boxGeometry args={[0.09, RACK_H, 0.09]} />
          <meshStandardMaterial color="#2453a6" metalness={0.6} roughness={0.35} />
        </mesh>
      )))}
      {DECKS.map((y) => (
        <group key={y}>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[(minX + maxX) / 2, y, z + (s * RACK_DEPTH) / 2]} castShadow>
              <boxGeometry args={[maxX - minX, 0.12, 0.06]} />
              <meshStandardMaterial color="#e06a16" metalness={0.5} roughness={0.4} />
            </mesh>
          ))}
          <mesh position={[(minX + maxX) / 2, y + 0.04, z]} receiveShadow>
            <boxGeometry args={[maxX - minX, 0.03, RACK_DEPTH - 0.04]} />
            <meshStandardMaterial color="#3a424e" metalness={0.7} roughness={0.5} />
          </mesh>
        </group>
      ))}
      <Html position={[minX - 0.6, RACK_H + 0.3, z]} center distanceFactor={22} zIndexRange={[10, 0]}>
        <div className="pointer-events-none whitespace-nowrap rounded bg-ink-900/85 px-2 py-0.5 text-[11px] font-semibold tracking-wider text-ink-200 ring-1 ring-ink-600">REIHE {row}</div>
      </Html>
    </group>
  )
}

function Slot({ loc, selected, onSelect }: { loc: WarehouseLocation; selected: boolean; onSelect: (id: number) => void }) {
  const [hover, setHover] = useState(false)
  const color = LOCATION_STATUS[loc.status].color
  const deckY = DECKS.reduce((best, y) => (Math.abs(y - loc.y) < Math.abs(best - loc.y) ? y : best), DECKS[0]) + 0.06
  const fill = loc.quantity > 0 ? Math.max(1, Math.min(6, Math.ceil((loc.quantity / loc.capacity) * 6))) : 0
  const pcol = loc.product ? skuColor(loc.product.sku) : '#888'
  const boxes = useMemo(() => {
    const out: [number, number, number][] = []
    for (let i = 0; i < fill; i++) {
      const layer = Math.floor(i / 3)
      const col = i % 3
      out.push([(col - 1) * 1.05, layer * 0.52 + 0.25, 0])
    }
    return out
  }, [fill])
  const reservedShare = loc.quantity ? loc.reserved_quantity / loc.quantity : 0
  return (
    <group position={[loc.x, 0, loc.z]}>
      {/* Status-LED-Leiste am Frontträger */}
      <mesh position={[0, deckY - 0.17, RACK_DEPTH / 2 + 0.045]}>
        <boxGeometry args={[SLOT_W - 0.4, 0.05, 0.02]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={loc.status === 'empty' ? 0.4 : 2.2} toneMapped={false} />
      </mesh>
      {/* Bodenmarkierung in der Gasse */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, RACK_DEPTH / 2 + 0.55]}>
        <planeGeometry args={[SLOT_W - 0.6, 0.35]} />
        <meshBasicMaterial color={color} transparent opacity={hover || selected ? 0.75 : 0.28} />
      </mesh>
      {/* Ware */}
      <group position={[0, deckY, 0]}>
        {boxes.map((p, i) => (
          <RoundedBox key={i} args={[0.95, 0.48, 0.85]} radius={0.03} smoothness={2} position={p} castShadow receiveShadow>
            <meshStandardMaterial color={i >= fill - Math.ceil(fill * reservedShare) && reservedShare > 0 ? '#c2611d' : pcol}
              roughness={0.75} emissive={hover || selected ? '#ffffff' : '#000000'} emissiveIntensity={hover || selected ? 0.08 : 0} />
          </RoundedBox>
        ))}
        {loc.status === 'error' && (
          <mesh position={[0, 0.5, RACK_DEPTH / 2]}>
            <boxGeometry args={[SLOT_W - 0.3, 1.0, 0.02]} />
            <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={0.6} transparent opacity={0.25} />
          </mesh>
        )}
      </group>
      {/* Klickfläche */}
      <mesh position={[0, deckY + 0.65, 0]}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer' }}
        onPointerOut={() => { setHover(false); document.body.style.cursor = '' }}
        onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onSelect(loc.id) }}>
        <boxGeometry args={[SLOT_W, 1.3, RACK_DEPTH + 0.2]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {(selected || hover) && (
        <lineSegments position={[0, deckY + 0.65, 0]}>
          <edgesGeometry args={[new THREE.BoxGeometry(SLOT_W, 1.3, RACK_DEPTH + 0.2)]} />
          <lineBasicMaterial color={selected ? '#f5a524' : '#9fb3c8'} />
        </lineSegments>
      )}
      {/* Html bleibt gemountet (nur ein-/ausgeblendet), um unnötige React-Roots zu vermeiden */}
      <Html position={[0, deckY + 1.55, 0]} center distanceFactor={16} zIndexRange={[20, 0]}>
        <div className={`pointer-events-none whitespace-nowrap rounded-md bg-ink-900/90 px-2 py-1 text-[11px] ring-1 ring-ink-600 ${hover || selected ? '' : 'hidden'}`}>
          <span className="num font-semibold text-ink-100">{loc.code}</span>
          <span className="ml-1.5 text-ink-300">{loc.product ? `${loc.product.sku} · ${loc.quantity}/${loc.capacity}` : 'leer'}</span>
        </div>
      </Html>
    </group>
  )
}

/* ------------------------------------------------------------------ Transportwagen */
function activeTaskFor(vehicleId: number, tasks: Record<number, Task>): Task | null {
  for (const t of Object.values(tasks)) if (t.vehicle_id === vehicleId && t.status === 'active') return t
  return null
}

function Cart({ vehicle }: { vehicle: Vehicle }) {
  const group = useRef<THREE.Group>(null)
  const cargo = useRef<THREE.Group>(null)
  const beacon = useRef<THREE.MeshStandardMaterial>(null)
  const yaw = useRef(0)
  const [busy, setBusy] = useState(false)

  useFrame((_, dt) => {
    const s = useLive.getState()
    const v = s.vehicles[vehicle.id] ?? vehicle
    const t = activeTaskFor(v.id, s.tasks)
    const now = serverNow()
    let x = v.x
    let z = v.z
    let targetYaw: number | null = null
    let carry = 0 // 0 = keine Ladung, 1 = auf Wagen, 2 = wird aufgenommen, 3 = wird abgegeben
    let p = 0
    if (t && t.route.length) {
      p = progress(t.phase_started_at, t.phase_duration_ms, now)
      const pos = along(t.route as P2[], p)
      x = pos.x
      z = pos.z
      targetYaw = pos.yaw
      if (t.phase === 'loading') carry = 2
      else if (t.phase === 'to_station') carry = 1
      else if (t.phase === 'unloading') carry = 3
    }
    if (busy !== !!t) setBusy(!!t)
    const g = group.current
    if (!g) return
    g.position.set(x, 0, z)
    if (targetYaw !== null) {
      let d = targetYaw - yaw.current
      d = Math.atan2(Math.sin(d), Math.cos(d))
      yaw.current += d * Math.min(1, dt * 8)
    }
    g.rotation.y = yaw.current
    const c = cargo.current
    if (c) {
      c.visible = carry > 0
      if (carry === 1) c.position.set(0, CART_TOP, 0)
      if (carry === 2 && t?.location_id) {
        const loc = s.locations[t.location_id]
        const e = smooth(p)
        const local = g.worldToLocal(new THREE.Vector3(loc.x, loc.y + 0.3, loc.z))
        c.position.set(local.x * (1 - e), local.y * (1 - e) + CART_TOP * e + Math.sin(e * Math.PI) * 0.5, local.z * (1 - e))
      }
      if (carry === 3) {
        const e = smooth(p)
        const local = g.worldToLocal(new THREE.Vector3(...TABLE_TOP))
        c.position.set(local.x * e, CART_TOP * (1 - e) + local.y * e + Math.sin(e * Math.PI) * 0.4, local.z * e)
      }
    }
    if (beacon.current) beacon.current.emissiveIntensity = t ? 1.5 + Math.sin(now / 160) * 1.2 : 0.3
  })

  return (
    <group ref={group} position={[vehicle.x, 0, vehicle.z]}>
      <RoundedBox args={[0.95, 0.32, 1.35]} radius={0.06} position={[0, 0.26, 0]} castShadow>
        <meshStandardMaterial color="#d8dde3" metalness={0.3} roughness={0.45} />
      </RoundedBox>
      <mesh position={[0, 0.43, 0]} castShadow>
        <boxGeometry args={[0.9, 0.03, 1.3]} />
        <meshStandardMaterial color="#2a313b" roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.27, 0.68]}>
        <boxGeometry args={[0.97, 0.08, 0.02]} />
        <meshStandardMaterial color="#f5a524" emissive="#f5a524" emissiveIntensity={0.5} />
      </mesh>
      {[[-0.4, -0.5], [0.4, -0.5], [-0.4, 0.5], [0.4, 0.5]].map(([wx, wz], i) => (
        <mesh key={i} position={[wx, 0.1, wz]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.1, 0.1, 0.08, 16]} />
          <meshStandardMaterial color="#111" />
        </mesh>
      ))}
      <mesh position={[0, 0.52, 0.52]}>
        <cylinderGeometry args={[0.08, 0.08, 0.12, 16]} />
        <meshStandardMaterial color="#1a1f27" metalness={0.6} />
      </mesh>
      <mesh position={[0.36, 0.52, -0.55]}>
        <sphereGeometry args={[0.06, 12, 12]} />
        <meshStandardMaterial ref={beacon} color="#f97316" emissive="#f97316" emissiveIntensity={0.3} toneMapped={false} />
      </mesh>
      <group ref={cargo} visible={false}>
        <RoundedBox args={[0.7, 0.42, 0.6]} radius={0.03} position={[0, 0.21, 0]} castShadow>
          <meshStandardMaterial color="#b98a55" roughness={0.85} />
        </RoundedBox>
      </group>
      <Html position={[0, 1.15, 0]} center distanceFactor={18} zIndexRange={[15, 0]}>
        <div className={`pointer-events-none whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${busy ? 'bg-amber-500/20 text-amber-200 ring-amber-500/40' : 'bg-ink-900/80 text-ink-300 ring-ink-600'}`}>{vehicle.code}</div>
      </Html>
    </group>
  )
}

/* ------------------------------------------------------------------ Förderband */
function Conveyor() {
  const layout = useLive((s) => s.layout)
  const rollers = useRef<THREE.InstancedMesh>(null)
  const [sx, sz] = layout?.conveyor_start ?? [17.6, 10]
  const [ex] = layout?.conveyor_end ?? [29, 10]
  const len = ex - sx
  const count = Math.floor(len / 0.22)
  const H = 0.78
  useEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0))
    for (let i = 0; i < count; i++) {
      m.compose(new THREE.Vector3(sx + 0.11 + i * 0.22, H, sz), q, new THREE.Vector3(1, 1, 1))
      rollers.current?.setMatrixAt(i, m)
    }
    if (rollers.current) rollers.current.instanceMatrix.needsUpdate = true
  }, [count, sx, sz])
  const spin = useRef(0)
  useFrame((_, dt) => {
    const tasks = useLive.getState().tasks
    // Rollen drehen sich nur, wenn das Backend ein Paket im Status "conveying" führt
    const running = Object.values(tasks).some((t) => t.type === 'convey' && t.status === 'active' && t.phase === 'conveying')
    if (!running || !rollers.current) return
    spin.current += dt * 12
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, spin.current, 0))
    for (let i = 0; i < count; i++) {
      m.compose(new THREE.Vector3(sx + 0.11 + i * 0.22, H, sz), q, new THREE.Vector3(1, 1, 1))
      rollers.current.setMatrixAt(i, m)
    }
    rollers.current.instanceMatrix.needsUpdate = true
  })
  return (
    <group>
      <instancedMesh ref={rollers} args={[undefined, undefined, count]} castShadow>
        <cylinderGeometry args={[0.045, 0.045, 0.82, 10]} />
        <meshStandardMaterial color="#9aa5b1" metalness={0.85} roughness={0.25} />
      </instancedMesh>
      {[-0.46, 0.46].map((dz) => (
        <mesh key={dz} position={[sx + len / 2, H + 0.04, sz + dz]} castShadow>
          <boxGeometry args={[len, 0.16, 0.05]} />
          <meshStandardMaterial color="#3b4350" metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
      {Array.from({ length: Math.floor(len / 1.9) + 1 }).map((_, i) => (
        <group key={i} position={[sx + 0.2 + i * 1.9, 0, sz]}>
          {[-0.42, 0.42].map((dz) => (
            <mesh key={dz} position={[0, H / 2, dz]} castShadow>
              <boxGeometry args={[0.06, H, 0.06]} />
              <meshStandardMaterial color="#2a313b" metalness={0.5} />
            </mesh>
          ))}
        </group>
      ))}
      <Html position={[sx + len / 2, 1.6, sz - 0.9]} center distanceFactor={22} zIndexRange={[10, 0]}>
        <div className="pointer-events-none whitespace-nowrap rounded bg-ink-900/85 px-2 py-0.5 text-[11px] font-semibold tracking-wider text-ink-200 ring-1 ring-ink-600">FÖRDERBAND</div>
      </Html>
    </group>
  )
}

function ConveyParcel({ task }: { task: Task }) {
  const ref = useRef<THREE.Group>(null)
  useFrame(() => {
    const t = useLive.getState().tasks[task.id] ?? task
    const g = ref.current
    if (!g) return
    const p = progress(t.phase_started_at, t.phase_duration_ms, serverNow())
    if (t.phase === 'placing') {
      const e = smooth(p)
      const [sx, sz] = t.route[0] ?? [17.6, 10]
      g.position.set(TABLE_TOP[0] + (sx + 0.4 - TABLE_TOP[0]) * e, TABLE_TOP[1] + (0.86 - TABLE_TOP[1]) * e + Math.sin(e * Math.PI) * 0.35, TABLE_TOP[2] + (sz - TABLE_TOP[2]) * e)
    } else {
      const pos = along(t.route as P2[], p)
      g.position.set(pos.x, 0.86, pos.z)
    }
  })
  return (
    <group ref={ref}>
      <Parcel label={task.order_number} />
    </group>
  )
}

function Parcel({ closed = true }: { label?: string; closed?: boolean }) {
  return (
    <group>
      <RoundedBox args={[0.6, 0.4, 0.5]} radius={0.02} position={[0, 0.2, 0]} castShadow receiveShadow>
        <meshStandardMaterial color="#c49561" roughness={0.9} />
      </RoundedBox>
      {closed && (
        <mesh position={[0, 0.405, 0]}>
          <boxGeometry args={[0.62, 0.005, 0.1]} />
          <meshStandardMaterial color="#d9c7a3" />
        </mesh>
      )}
    </group>
  )
}

/* ------------------------------------------------------------------ Stationen */
function Label({ pos, text, tone = 'ink' }: { pos: [number, number, number]; text: string; tone?: 'ink' | 'signal' }) {
  return (
    <Html position={pos} center distanceFactor={22} zIndexRange={[10, 0]}>
      <div className={`pointer-events-none whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-semibold tracking-wider ring-1 ${tone === 'signal' ? 'bg-amber-500/20 text-amber-200 ring-amber-500/50' : 'bg-ink-900/85 text-ink-200 ring-ink-600'}`}>{text}</div>
    </Html>
  )
}

function PackingStation() {
  const orders = useLive((s) => s.orders)
  const devices = useLive((s) => s.devices)
  const [online, setOnline] = useState(false)
  useEffect(() => {
    const check = () => setOnline(Object.values(devices).some((d) => d.station_code === 'packing-01' && deviceOnline(d)))
    check()
    const i = window.setInterval(check, 3000)
    return () => window.clearInterval(i)
  }, [devices])
  const screen = useRef<THREE.MeshStandardMaterial>(null)
  const here = Object.values(orders).filter((o) => o.status === 'arrived' || o.status === 'awaiting_packing')
  const waiting = here.some((o) => o.status === 'awaiting_packing')
  const confirmed = Object.values(orders).some((o) => o.status === 'packing_confirmed')
  useFrame(() => {
    if (!screen.current) return
    const c = confirmed ? '#22c55e' : waiting ? '#f5a524' : '#38bdf8'
    screen.current.color.set(c)
    screen.current.emissive.set(c)
    screen.current.emissiveIntensity = waiting ? 0.9 + Math.sin(serverNow() / 250) * 0.4 : 0.6
  })
  const [x, , z] = [16.2, 0, 10]
  return (
    <group>
      <group position={[x, 0, z]}>
        <mesh position={[0, 0.45, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.0, 0.9, 1.5]} />
          <meshStandardMaterial color="#2b323d" metalness={0.4} roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.915, 0]} receiveShadow>
          <boxGeometry args={[2.1, 0.04, 1.6]} />
          <meshStandardMaterial color="#8a7a63" roughness={0.8} />
        </mesh>
        {/* Monitor */}
        <mesh position={[0.6, 1.5, -0.65]}>
          <boxGeometry args={[0.06, 1.1, 0.06]} />
          <meshStandardMaterial color="#1a1f27" />
        </mesh>
        <mesh position={[0.6, 1.9, -0.6]} rotation-x={-0.1}>
          <boxGeometry args={[0.95, 0.58, 0.05]} />
          <meshStandardMaterial color="#0b0f15" />
        </mesh>
        <mesh position={[0.6, 1.9, -0.572]} rotation-x={-0.1}>
          <planeGeometry args={[0.86, 0.5]} />
          <meshStandardMaterial ref={screen} color="#38bdf8" emissive="#38bdf8" emissiveIntensity={0.6} toneMapped={false} />
        </mesh>
        {/* ESP32-S3 mit Status-LED */}
        <mesh position={[-0.7, 0.95, 0.5]}>
          <boxGeometry args={[0.25, 0.03, 0.12]} />
          <meshStandardMaterial color="#14532d" />
        </mesh>
        <mesh position={[-0.62, 0.975, 0.5]}>
          <sphereGeometry args={[0.022, 10, 10]} />
          <meshStandardMaterial color={online ? '#22c55e' : '#ef4444'} emissive={online ? '#22c55e' : '#ef4444'} emissiveIntensity={2} toneMapped={false} />
        </mesh>
        {here.map((o, i) => (
          <group key={o.id} position={[-0.3 + (i % 2) * 0.65, 0.94 + Math.floor(i / 2) * 0.42, 0.05]}>
            <Parcel label={o.order_number} closed={false} />
          </group>
        ))}
      </group>
      <pointLight position={[x, 3, z + 1]} intensity={waiting ? 6 : 3} color={waiting ? '#f5a524' : '#9fd2ff'} distance={7} />
      <Label pos={[x, 2.9, z]} text="KOMMISSIONIERSTATION" tone={waiting ? 'signal' : 'ink'} />
    </group>
  )
}

function CheckoutAndShipping() {
  const layout = useLive((s) => s.layout)
  const orders = useLive((s) => s.orders)
  const atDesk = Object.values(orders).filter((o) => o.status === 'at_checkout')
  const shipping = Object.values(orders).filter((o) => o.status === 'shipping_prepared')
  const [cx, cz] = layout?.checkout ?? [30.8, 10]
  const [shx, shz] = layout?.shipping ?? [30.5, 16]
  return (
    <group>
      <group position={[cx, 0, cz]}>
        <mesh position={[0.3, 0.5, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.4, 1.0, 2.6]} />
          <meshStandardMaterial color="#2d3440" metalness={0.3} roughness={0.5} />
        </mesh>
        <mesh position={[0.3, 1.02, 0]}>
          <boxGeometry args={[1.5, 0.04, 2.7]} />
          <meshStandardMaterial color="#d6d3cc" roughness={0.6} />
        </mesh>
        <mesh position={[0.6, 1.35, 0.8]} rotation-y={-Math.PI / 2}>
          <boxGeometry args={[0.5, 0.35, 0.04]} />
          <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={atDesk.length ? 0.9 : 0.25} toneMapped={false} />
        </mesh>
        {atDesk.map((o, i) => (
          <group key={o.id} position={[0.2, 1.04 + Math.floor(i / 3) * 0.42, -0.8 + (i % 3) * 0.65]}><Parcel label={o.order_number} /></group>
        ))}
      </group>
      <Label pos={[cx, 2.3, cz]} text="KASSE" tone={atDesk.length ? 'signal' : 'ink'} />
      <group position={[shx, 0, shz]}>
        <mesh position={[0, 0.07, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.2, 0.14, 1.6]} />
          <meshStandardMaterial color="#9b7b52" roughness={0.9} />
        </mesh>
        <mesh position={[1.7, 0.9, 0]} castShadow>
          <boxGeometry args={[0.8, 1.8, 1.0]} />
          <meshStandardMaterial color="#5b6573" metalness={0.6} roughness={0.4} wireframe />
        </mesh>
        {shipping.map((o, i) => (
          <group key={o.id} position={[-0.3 + (i % 2) * 0.62, 0.14 + Math.floor(i / 4) * 0.42, -0.4 + (Math.floor(i / 2) % 2) * 0.8]}><Parcel label={o.order_number} /></group>
        ))}
      </group>
      <Label pos={[shx, 2.5, shz]} text="VERSAND" tone={shipping.length ? 'signal' : 'ink'} />
    </group>
  )
}

/* ------------------------------------------------------------------ Kamera */
function CameraRig({ preset, nonce }: { preset: CameraPreset; nonce: number }) {
  const { camera } = useThree()
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null
  const anim = useRef<{ t: number; fromP: THREE.Vector3; fromT: THREE.Vector3 } | null>(null)
  useEffect(() => {
    if (!controls) return
    anim.current = { t: 0, fromP: camera.position.clone(), fromT: controls.target.clone() }
  }, [preset, nonce, controls, camera])
  useFrame((_, dt) => {
    const a = anim.current
    if (!a || !controls) return
    a.t = Math.min(1, a.t + dt * 1.4)
    const e = smooth(a.t)
    const p = PRESETS[preset]
    camera.position.lerpVectors(a.fromP, new THREE.Vector3(...p.pos), e)
    controls.target.lerpVectors(a.fromT, new THREE.Vector3(...p.target), e)
    controls.update()
    if (a.t >= 1) anim.current = null
  })
  return null
}

/* ------------------------------------------------------------------ Szene */
function WarehouseScene({ selected, onSelect, preset, presetNonce }: {
  selected: number | null; onSelect: (id: number | null) => void; preset: CameraPreset; presetNonce: number
}) {
  const locations = useLive((s) => s.locations)
  const vehicles = useLive((s) => s.vehicles)
  const tasks = useLive((s) => s.tasks)
  const rows = useMemo(() => {
    const m = new Map<number, WarehouseLocation[]>()
    for (const l of Object.values(locations)) m.set(l.rack_row, [...(m.get(l.rack_row) ?? []), l])
    return [...m.entries()].sort((a, b) => a[0] - b[0])
  }, [locations])
  const conveyTasks = Object.values(tasks).filter((t) => t.type === 'convey' && t.status === 'active')

  return (
    <Canvas shadows={{ type: THREE.PCFShadowMap }} dpr={[1, 2]} camera={{ position: PRESETS.overview.pos, fov: 42, near: 0.1, far: 300 }}
      gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping }} onPointerMissed={() => onSelect(null)}>
      <color attach="background" args={['#0a0d12']} />
      <fog attach="fog" args={['#0a0d12', 45, 95]} />
      <hemisphereLight args={['#b7c7dc', '#1a1f27', 0.4]} />
      <directionalLight position={[18, 28, 16]} intensity={1.3} castShadow shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-30} shadow-camera-right={30} shadow-camera-top={25} shadow-camera-bottom={-25} shadow-bias={-0.0004} />
      <Environment resolution={128}>
        <Lightformer form="rect" intensity={0.8} position={[0, 10, 0]} rotation-x={Math.PI / 2} scale={[40, 10, 1]} />
        <Lightformer form="rect" intensity={0.5} color="#f5a524" position={[-20, 4, 0]} rotation-y={Math.PI / 2} scale={[20, 3, 1]} />
        <Lightformer form="rect" intensity={0.5} color="#38bdf8" position={[30, 4, 0]} rotation-y={-Math.PI / 2} scale={[20, 3, 1]} />
      </Environment>

      <Floor />
      {rows.map(([row, locs]) => <RackRow key={row} row={row} locs={locs} />)}
      {Object.values(locations).map((l) => <Slot key={l.id} loc={l} selected={selected === l.id} onSelect={onSelect} />)}
      {Object.values(vehicles).map((v) => <Cart key={v.id} vehicle={v} />)}
      <Conveyor />
      {conveyTasks.map((t) => <ConveyParcel key={t.id} task={t} />)}
      <PackingStation />
      <CheckoutAndShipping />

      <OrbitControls makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={Math.PI / 2.08} minDistance={4} maxDistance={80} target={PRESETS.overview.target} />
      <CameraRig preset={preset} nonce={presetNonce} />
    </Canvas>
  )
}

export default memo(WarehouseScene)
