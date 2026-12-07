/**
 * 3D-Digital-Twin des Lagers.
 *
 * Sämtliche Bewegungen (Transportwagen, Ladung, Pakete auf dem Förderband) werden
 * in jedem Frame aus den vom Backend gespeicherten Task-Phasen berechnet:
 * Route + Phasenstart + Phasendauer, abgeglichen mit der Serverzeit. Ohne aktiven
 * Prozesszustand bewegt sich nichts.
 */
import { Environment, Html, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { Task, Vehicle, WarehouseLocation } from '../api/types'
import { LOCATION_STATUS, skuColor } from '../lib/format'
import { deviceOnline, serverNow, useLive } from '../store/live'
import { along, progress, smooth, type P2 } from './route'
import { cardboardTexture, concreteTexture, hatchTexture, uprightTexture, wallTexture, woodTexture } from './textures'

const RACK_DEPTH = 1.1
const SLOT_W = 3.6
const DECKS = [0.3, 1.7, 3.1]
const RACK_H = 4.4
const CART_TOP = 0.42
const TABLE_TOP: [number, number, number] = [16.2, 0.95, 10]
const PALLET_H = 0.14

/** Hallenmaße (Innenkante) */
const HALL = { x0: -13.5, x1: 35.5, z0: -15.5, z1: 21, h: 7.5 }

export type CameraPreset = 'overview' | 'packing' | 'conveyor' | 'racks'
export const PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  overview: { pos: [11, 29, 37], target: [11.5, 0, 1.5] },
  racks: { pos: [6, 6.5, 13], target: [0, 1.6, -2] },
  packing: { pos: [10.5, 5, 17], target: [16, 1, 10] },
  conveyor: { pos: [22, 6, 19], target: [24, 0.8, 11] },
}

/* ------------------------------------------------------------------ Gemeinsame Materialien */
function useMaterials() {
  return useMemo(() => {
    const up = uprightTexture()
    return {
      upright: new THREE.MeshStandardMaterial({ color: '#1f4f8f', metalness: 0.55, roughness: 0.45, alphaMap: up, alphaTest: 0.5 }),
      uprightBack: new THREE.MeshStandardMaterial({ color: '#1f4f8f', metalness: 0.55, roughness: 0.45 }),
      beam: new THREE.MeshStandardMaterial({ color: '#e0661b', metalness: 0.45, roughness: 0.42 }),
      brace: new THREE.MeshStandardMaterial({ color: '#2a5a9c', metalness: 0.5, roughness: 0.5 }),
      plate: new THREE.MeshStandardMaterial({ color: '#8a9096', metalness: 0.7, roughness: 0.45 }),
      carton: new THREE.MeshStandardMaterial({ map: cardboardTexture(), roughness: 0.88 }),
      wood: new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.85 }),
      steelGrey: new THREE.MeshStandardMaterial({ color: '#a6abb0', metalness: 0.65, roughness: 0.4 }),
      ral7035: new THREE.MeshStandardMaterial({ color: '#c9ccc9', metalness: 0.2, roughness: 0.55 }),
      dark: new THREE.MeshStandardMaterial({ color: '#2a2d31', metalness: 0.3, roughness: 0.6 }),
    }
  }, [])
}
type Mats = ReturnType<typeof useMaterials>

/* ------------------------------------------------------------------ Halle */
function Hall() {
  const lanes = useLive((s) => s.layout)
  const floorTex = useMemo(() => concreteTexture(), [])
  const wall = useMemo(() => wallTexture(), [])
  const W = HALL.x1 - HALL.x0
  const D = HALL.z1 - HALL.z0
  const cx = (HALL.x0 + HALL.x1) / 2
  const cz = (HALL.z0 + HALL.z1) / 2
  const yellow = '#d9ab17'
  return (
    <group>
      {/* Boden */}
      <mesh rotation-x={-Math.PI / 2} position={[cx, 0, cz]} receiveShadow>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial map={floorTex} roughness={0.62} metalness={0.05} />
      </mesh>
      {/* Wände (vorne offen für den Blick hinein) */}
      <mesh position={[cx, HALL.h / 2, HALL.z0]} receiveShadow>
        <planeGeometry args={[W, HALL.h]} />
        <meshStandardMaterial map={wall} roughness={0.7} />
      </mesh>
      <mesh position={[HALL.x0, HALL.h / 2, cz]} rotation-y={Math.PI / 2} receiveShadow>
        <planeGeometry args={[D, HALL.h]} />
        <meshStandardMaterial map={wall} roughness={0.7} />
      </mesh>
      <mesh position={[HALL.x1, HALL.h / 2, cz]} rotation-y={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[D, HALL.h]} />
        <meshStandardMaterial map={wall} roughness={0.7} />
      </mesh>
      {/* Sockel und Stahlstützen */}
      {[[cx, HALL.z0 + 0.15, W, 0.3, 0], [HALL.x0 + 0.15, cz, 0.3, D, 0], [HALL.x1 - 0.15, cz, 0.3, D, 0]].map(([x, z, w, d], i) => (
        <mesh key={i} position={[x, 0.3, z]} receiveShadow>
          <boxGeometry args={[w, 0.6, d]} />
          <meshStandardMaterial color="#8e9194" roughness={0.9} />
        </mesh>
      ))}
      {[-7, 5, 17, 29].map((x) => (
        <mesh key={x} position={[x, HALL.h / 2, HALL.z0 + 0.25]} castShadow>
          <boxGeometry args={[0.4, HALL.h, 0.4]} />
          <meshStandardMaterial color="#7f8790" metalness={0.5} roughness={0.5} />
        </mesh>
      ))}
      {/* Rolltore an der Versandseite */}
      {[13.5, 18.5].map((z) => (
        <group key={z} position={[HALL.x1 - 0.05, 0, z]}>
          <mesh position={[0, 2.1, 0]}>
            <boxGeometry args={[0.1, 4.2, 3.6]} />
            <meshStandardMaterial color="#9aa1a8" metalness={0.5} roughness={0.45} />
          </mesh>
          {Array.from({ length: 14 }).map((_, i) => (
            <mesh key={i} position={[-0.06, 0.2 + i * 0.3, 0]}>
              <boxGeometry args={[0.02, 0.03, 3.6]} />
              <meshStandardMaterial color="#7d848b" />
            </mesh>
          ))}
          <mesh rotation-x={-Math.PI / 2} position={[-1.2, 0.006, 0]}>
            <planeGeometry args={[2.4, 3.6]} />
            <meshStandardMaterial map={hatchTexture()} roughness={0.8} transparent opacity={0.85} />
          </mesh>
        </group>
      ))}
      {/* Bodenmarkierungen */}
      {lanes && (
        <>
          {[-1.3, 1.3].map((dx) => (
            <mesh key={dx} rotation-x={-Math.PI / 2} position={[lanes.main_lane_x + dx, 0.004, 2.5]}>
              <planeGeometry args={[0.1, 33]} />
              <meshStandardMaterial color={yellow} roughness={0.6} />
            </mesh>
          ))}
          {[4, -1, -6, -11].map((z) => (
            <mesh key={z} rotation-x={-Math.PI / 2} position={[0, 0.004, z + RACK_DEPTH / 2 + 0.25]}>
              <planeGeometry args={[21, 0.08]} />
              <meshStandardMaterial color={yellow} roughness={0.6} />
            </mesh>
          ))}
          {/* Fußgängerweg */}
          <mesh rotation-x={-Math.PI / 2} position={[cx, 0.004, HALL.z1 - 1]}>
            <planeGeometry args={[W - 1, 1.4]} />
            <meshStandardMaterial color="#3f8d5c" roughness={0.7} transparent opacity={0.55} />
          </mesh>
          <HatchFrame x={16.1} z={10} w={4.4} d={3.6} />
          <HatchFrame x={30.8} z={10} w={3.8} d={4} />
          <HatchFrame x={30.5} z={16} w={4.8} d={4.2} />
        </>
      )}
    </group>
  )
}

function HatchFrame({ x, z, w, d }: { x: number; z: number; w: number; d: number }) {
  const tex = useMemo(() => {
    const t = hatchTexture().clone()
    t.needsUpdate = true
    t.repeat.set(w * 2.5, 0.5)
    return t
  }, [w])
  return (
    <group position={[x, 0.005, z]}>
      {[-d / 2, d / 2].map((pz) => (
        <mesh key={pz} rotation-x={-Math.PI / 2} position={[0, 0, pz]}>
          <planeGeometry args={[w, 0.2]} />
          <meshStandardMaterial map={tex} roughness={0.7} />
        </mesh>
      ))}
    </group>
  )
}

/* ------------------------------------------------------------------ Palettenregale */
function RackRow({ row, locs, mats }: { row: number; locs: WarehouseLocation[]; mats: Mats }) {
  const xs = locs.map((l) => l.x)
  const z = locs[0].z
  const minX = Math.min(...xs) - 2
  const maxX = Math.max(...xs) + 2
  const uprights: number[] = []
  for (let x = minX; x <= maxX + 0.01; x += 4) uprights.push(x)
  const len = maxX - minX
  const braceLen = Math.hypot(RACK_DEPTH, 0.9)
  const braceAng = Math.atan2(0.9, RACK_DEPTH)
  return (
    <group>
      {uprights.map((x) => (
        <group key={x} position={[x, 0, z]}>
          {[-1, 1].map((s) => (
            <group key={s} position={[0, 0, (s * RACK_DEPTH) / 2]}>
              <mesh position={[0, RACK_H / 2, 0]} castShadow material={mats.upright}>
                <boxGeometry args={[0.1, RACK_H, 0.08]} />
              </mesh>
              <mesh position={[0, 0.01, 0]} material={mats.plate}>
                <boxGeometry args={[0.2, 0.02, 0.18]} />
              </mesh>
            </group>
          ))}
          {/* Rahmenverband */}
          {Array.from({ length: 4 }).map((_, i) => (
            <mesh key={i} position={[0, 0.55 + i * 0.95, 0]} rotation-x={i % 2 ? braceAng : -braceAng} material={mats.brace}>
              <boxGeometry args={[0.04, 0.035, braceLen]} />
            </mesh>
          ))}
          {[0.12, RACK_H - 0.15].map((y) => (
            <mesh key={y} position={[0, y, 0]} material={mats.brace}>
              <boxGeometry args={[0.04, 0.04, RACK_DEPTH]} />
            </mesh>
          ))}
        </group>
      ))}
      {DECKS.map((y) => (
        <group key={y}>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[(minX + maxX) / 2, y - 0.06, z + (s * (RACK_DEPTH - 0.02)) / 2]} castShadow receiveShadow material={mats.beam}>
              <boxGeometry args={[len, 0.13, 0.05]} />
            </mesh>
          ))}
        </group>
      ))}
      {/* Fachbeschriftung am Träger */}
      <Html position={[minX - 0.4, RACK_H + 0.25, z]} center zIndexRange={[10, 0]}>
        <div className="pointer-events-none whitespace-nowrap rounded-sm bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#1d1f22] shadow">Reihe {row}</div>
      </Html>
    </group>
  )
}

function Pallet({ mats, w = 0.95, d = 0.85 }: { mats: Mats; w?: number; d?: number }) {
  return (
    <group>
      {[-1, 0, 1].map((i) => (
        <mesh key={`t${i}`} position={[0, PALLET_H - 0.012, (i * (d - 0.12)) / 2]} castShadow receiveShadow material={mats.wood}>
          <boxGeometry args={[w, 0.024, 0.12]} />
        </mesh>
      ))}
      {[-1, 0, 1].map((i) => [-1, 0, 1].map((j) => (
        <mesh key={`b${i}${j}`} position={[(i * (w - 0.12)) / 2, 0.06, (j * (d - 0.12)) / 2]} castShadow material={mats.wood}>
          <boxGeometry args={[0.12, 0.1, 0.12]} />
        </mesh>
      )))}
      {[-1, 1].map((i) => (
        <mesh key={`r${i}`} position={[(i * (w - 0.12)) / 2, 0.11, 0]} material={mats.wood}>
          <boxGeometry args={[0.12, 0.02, d]} />
        </mesh>
      ))}
    </group>
  )
}

function Carton({ mats, size, labelColor, highlight }: { mats: Mats; size: [number, number, number]; labelColor: string; highlight?: boolean }) {
  const [w, h, d] = size
  return (
    <group>
      <mesh castShadow receiveShadow material={mats.carton}>
        <boxGeometry args={[w, h, d]} />
      </mesh>
      <mesh position={[w * 0.22, h * 0.05, d / 2 + 0.002]}>
        <planeGeometry args={[w * 0.32, h * 0.36]} />
        <meshStandardMaterial color="#f4f3ef" roughness={0.6} />
      </mesh>
      <mesh position={[w * 0.22, h * 0.17, d / 2 + 0.003]}>
        <planeGeometry args={[w * 0.32, h * 0.1]} />
        <meshStandardMaterial color={labelColor} roughness={0.6} emissive={highlight ? '#ffffff' : '#000000'} emissiveIntensity={highlight ? 0.15 : 0} />
      </mesh>
    </group>
  )
}

function Slot({ loc, selected, onSelect, mats }: { loc: WarehouseLocation; selected: boolean; onSelect: (id: number) => void; mats: Mats }) {
  const [hover, setHover] = useState(false)
  const color = LOCATION_STATUS[loc.status].color
  const deckY = DECKS.reduce((best, y) => (Math.abs(y - loc.y) < Math.abs(best - loc.y) ? y : best), DECKS[0]) + 0.01
  const fill = loc.quantity > 0 ? Math.max(1, Math.min(6, Math.ceil((loc.quantity / loc.capacity) * 6))) : 0
  const pcol = loc.product ? skuColor(loc.product.sku) : '#888'
  const reservedBoxes = loc.reserved_quantity > 0 ? Math.max(1, Math.ceil(fill * (loc.reserved_quantity / Math.max(1, loc.quantity)))) : 0
  const cols = useMemo(() => {
    const out: number[] = [0, 0, 0]
    for (let i = 0; i < fill; i++) out[i % 3]++
    return out
  }, [fill])
  return (
    <group position={[loc.x, 0, loc.z]}>
      {/* Fachetikett mit Status-LED am Träger */}
      <mesh position={[-SLOT_W / 2 + 0.45, deckY - 0.06, RACK_DEPTH / 2 + 0.02]}>
        <planeGeometry args={[0.5, 0.1]} />
        <meshStandardMaterial color="#f4f4f1" roughness={0.6} />
      </mesh>
      <mesh position={[-SLOT_W / 2 + 0.8, deckY - 0.06, RACK_DEPTH / 2 + 0.03]}>
        <boxGeometry args={[0.1, 0.06, 0.02]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={loc.status === 'empty' ? 0.2 : 1.6} toneMapped={false} />
      </mesh>
      {/* Ware: Europaletten mit Kartons */}
      <group position={[0, deckY, 0]}>
        {cols.map((n, c) => n > 0 && (
          <group key={c} position={[(c - 1) * 1.1, 0, 0]}>
            <Pallet mats={mats} />
            {Array.from({ length: n }).map((_, k) => {
              const idx = k * 3 + c
              return (
                <group key={k} position={[0, PALLET_H + 0.24 + k * 0.49, 0]} rotation-y={(idx % 2 ? 0.015 : -0.01)}>
                  <Carton mats={mats} size={[0.9, 0.47, 0.8]} labelColor={idx >= fill - reservedBoxes ? '#cf8a2e' : pcol} highlight={hover || selected} />
                </group>
              )
            })}
          </group>
        ))}
        {loc.status === 'error' && (
          <group position={[0, 0.7, RACK_DEPTH / 2 + 0.03]}>
            {[-1, 1].map((s) => (
              <mesh key={s} rotation-z={s * 0.35}>
                <boxGeometry args={[SLOT_W - 0.4, 0.06, 0.02]} />
                <meshStandardMaterial color="#cc4a45" />
              </mesh>
            ))}
          </group>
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
          <lineBasicMaterial color={selected ? '#4c82c3' : '#ffffff'} />
        </lineSegments>
      )}
      {/* Html bleibt gemountet (nur ein-/ausgeblendet), um unnötige React-Roots zu vermeiden */}
      <Html position={[0, deckY + 1.55, 0]} center zIndexRange={[20, 0]}>
        <div className={`pointer-events-none whitespace-nowrap rounded-sm bg-ink-900/95 px-2 py-1 text-[11px] ring-1 ring-ink-600 ${hover || selected ? '' : 'hidden'}`}>
          <span className="code font-medium text-ink-100">{loc.code}</span>
          <span className="ml-1.5 text-ink-300">{loc.product ? `${loc.product.sku}, ${loc.quantity} von ${loc.capacity}` : 'leer'}</span>
        </div>
      </Html>
    </group>
  )
}

/* ------------------------------------------------------------------ Fahrerloses Transportfahrzeug */
function activeTaskFor(vehicleId: number, tasks: Record<number, Task>): Task | null {
  for (const t of Object.values(tasks)) if (t.vehicle_id === vehicleId && t.status === 'active') return t
  return null
}

function Cart({ vehicle, mats }: { vehicle: Vehicle; mats: Mats }) {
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
    let carry = 0 // 0 = keine Ladung, 1 = auf Fahrzeug, 2 = wird aufgenommen, 3 = wird abgegeben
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
    if (beacon.current) beacon.current.emissiveIntensity = t ? 1.2 + Math.sin(now / 160) * 1.0 : 0.25
  })

  return (
    <group ref={group} position={[vehicle.x, 0, vehicle.z]}>
      {/* Chassis */}
      <RoundedBox args={[0.9, 0.26, 1.3]} radius={0.05} smoothness={3} position={[0, 0.17, 0]} castShadow receiveShadow>
        <meshStandardMaterial color="#d7d9db" metalness={0.15} roughness={0.5} />
      </RoundedBox>
      {/* Stoßleiste */}
      <mesh position={[0, 0.07, 0]}>
        <boxGeometry args={[0.93, 0.07, 1.33]} />
        <meshStandardMaterial color="#202226" roughness={0.8} />
      </mesh>
      {/* Warnstreifen vorn und hinten */}
      {[0.66, -0.66].map((zz) => (
        <mesh key={zz} position={[0, 0.2, zz]} rotation-y={zz > 0 ? 0 : Math.PI}>
          <planeGeometry args={[0.8, 0.1]} />
          <meshStandardMaterial map={hatchTexture()} roughness={0.7} />
        </mesh>
      ))}
      {/* Hubplatte */}
      <mesh position={[0, 0.32, 0]} castShadow>
        <boxGeometry args={[0.8, 0.04, 1.1]} />
        <meshStandardMaterial color="#62686f" metalness={0.5} roughness={0.5} />
      </mesh>
      {/* Laserscanner */}
      <mesh position={[0.3, 0.33, 0.5]}>
        <cylinderGeometry args={[0.06, 0.06, 0.08, 20]} />
        <meshStandardMaterial color="#111" roughness={0.3} />
      </mesh>
      <mesh position={[-0.3, 0.33, -0.5]}>
        <cylinderGeometry args={[0.06, 0.06, 0.08, 20]} />
        <meshStandardMaterial color="#111" roughness={0.3} />
      </mesh>
      {/* Signalleuchte */}
      <mesh position={[-0.33, 0.37, 0.52]}>
        <cylinderGeometry args={[0.035, 0.035, 0.07, 16]} />
        <meshStandardMaterial ref={beacon} color="#e8962d" emissive="#e8962d" emissiveIntensity={0.25} toneMapped={false} />
      </mesh>
      <group ref={cargo} visible={false}>
        <group position={[0, 0.21, 0]}>
          <Carton mats={mats} size={[0.62, 0.42, 0.55]} labelColor="#f4f3ef" />
        </group>
      </group>
      <Html position={[0, 1.0, 0]} center zIndexRange={[15, 0]}>
        <div className={`pointer-events-none whitespace-nowrap rounded-sm px-1.5 py-0.5 text-[10px] font-medium ring-1 ${busy ? 'bg-ink-900/95 text-amber-300 ring-amber-500/50' : 'bg-ink-900/90 text-ink-300 ring-ink-600'}`}>{vehicle.code}</div>
      </Html>
    </group>
  )
}

/* ------------------------------------------------------------------ Rollenförderer */
function Conveyor({ mats }: { mats: Mats }) {
  const layout = useLive((s) => s.layout)
  const rollers = useRef<THREE.InstancedMesh>(null)
  const [sx, sz] = layout?.conveyor_start ?? [17.6, 10]
  const [ex] = layout?.conveyor_end ?? [29, 10]
  const len = ex - sx
  const count = Math.floor(len / 0.16)
  const H = 0.78
  useEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0))
    for (let i = 0; i < count; i++) {
      m.compose(new THREE.Vector3(sx + 0.08 + i * 0.16, H, sz), q, new THREE.Vector3(1, 1, 1))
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
      m.compose(new THREE.Vector3(sx + 0.08 + i * 0.16, H, sz), q, new THREE.Vector3(1, 1, 1))
      rollers.current.setMatrixAt(i, m)
    }
    rollers.current.instanceMatrix.needsUpdate = true
  })
  return (
    <group>
      <instancedMesh ref={rollers} args={[undefined, undefined, count]} castShadow receiveShadow>
        <cylinderGeometry args={[0.04, 0.04, 0.84, 14]} />
        <meshStandardMaterial color="#c3c8cc" metalness={0.85} roughness={0.28} />
      </instancedMesh>
      {[-0.46, 0.46].map((dz) => (
        <mesh key={dz} position={[sx + len / 2, H + 0.02, sz + dz]} castShadow material={mats.ral7035}>
          <boxGeometry args={[len, 0.16, 0.06]} />
        </mesh>
      ))}
      {/* Seitenführung */}
      {[-0.5, 0.5].map((dz) => (
        <mesh key={`g${dz}`} position={[sx + len / 2, H + 0.2, sz + dz]} material={mats.steelGrey}>
          <boxGeometry args={[len, 0.03, 0.03]} />
        </mesh>
      ))}
      {Array.from({ length: Math.floor(len / 1.9) + 1 }).map((_, i) => (
        <group key={i} position={[sx + 0.2 + i * 1.9, 0, sz]}>
          {[-0.42, 0.42].map((dz) => (
            <mesh key={dz} position={[0, H / 2, dz]} castShadow material={mats.ral7035}>
              <boxGeometry args={[0.06, H, 0.06]} />
            </mesh>
          ))}
          <mesh position={[0, 0.25, 0]} material={mats.ral7035}>
            <boxGeometry args={[0.05, 0.05, 0.84]} />
          </mesh>
        </group>
      ))}
      {/* Antriebsmotor */}
      <mesh position={[ex - 0.6, H - 0.22, sz - 0.6]} rotation-x={Math.PI / 2} castShadow>
        <cylinderGeometry args={[0.12, 0.12, 0.32, 20]} />
        <meshStandardMaterial color="#3d5a80" metalness={0.4} roughness={0.5} />
      </mesh>
    </group>
  )
}

function ConveyParcel({ task, mats }: { task: Task; mats: Mats }) {
  const ref = useRef<THREE.Group>(null)
  useFrame(() => {
    const t = useLive.getState().tasks[task.id] ?? task
    const g = ref.current
    if (!g) return
    const p = progress(t.phase_started_at, t.phase_duration_ms, serverNow())
    if (t.phase === 'placing') {
      const e = smooth(p)
      const [sx, sz] = t.route[0] ?? [17.6, 10]
      g.position.set(TABLE_TOP[0] + (sx + 0.4 - TABLE_TOP[0]) * e, TABLE_TOP[1] + (0.82 - TABLE_TOP[1]) * e + Math.sin(e * Math.PI) * 0.35, TABLE_TOP[2] + (sz - TABLE_TOP[2]) * e)
    } else {
      const pos = along(t.route as P2[], p)
      g.position.set(pos.x, 0.82, pos.z)
    }
  })
  return (
    <group ref={ref}>
      <Parcel mats={mats} />
    </group>
  )
}

/** Versandfertiges Paket mit Klebeband und Versandetikett. */
function Parcel({ mats, open = false }: { mats: Mats; open?: boolean }) {
  return (
    <group position={[0, 0.2, 0]}>
      <Carton mats={mats} size={[0.6, 0.4, 0.5]} labelColor="#f4f3ef" />
      {!open && (
        <mesh position={[0, 0.202, 0]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[0.6, 0.08]} />
          <meshStandardMaterial color="#c9a46c" roughness={0.35} />
        </mesh>
      )}
    </group>
  )
}

/* ------------------------------------------------------------------ Stationen */
function Label({ pos, text, active = false }: { pos: [number, number, number]; text: string; active?: boolean }) {
  return (
    <Html position={pos} center zIndexRange={[10, 0]}>
      <div className={`pointer-events-none whitespace-nowrap rounded-sm px-2 py-0.5 text-[11px] font-medium ring-1 ${active ? 'bg-ink-900/95 text-amber-300 ring-amber-500/60' : 'bg-ink-900/90 text-ink-200 ring-ink-600'}`}>{text}</div>
    </Html>
  )
}

function PackingStation({ mats }: { mats: Mats }) {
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
    const c = confirmed ? '#3e9c62' : waiting ? '#cf8a2e' : '#4c82c3'
    screen.current.color.set(c)
    screen.current.emissive.set(c)
    screen.current.emissiveIntensity = waiting ? 0.8 + Math.sin(serverNow() / 250) * 0.3 : 0.55
  })
  const [x, z] = [16.2, 10]
  return (
    <group>
      <group position={[x, 0, z]}>
        {/* Packtisch: Stahlgestell, Buchenplatte */}
        {[[-0.95, -0.7], [0.95, -0.7], [-0.95, 0.7], [0.95, 0.7]].map(([lx, lz]) => (
          <mesh key={`${lx}${lz}`} position={[lx, 0.45, lz]} castShadow material={mats.ral7035}>
            <boxGeometry args={[0.06, 0.9, 0.06]} />
          </mesh>
        ))}
        <mesh position={[0, 0.2, 0]} material={mats.ral7035}>
          <boxGeometry args={[1.9, 0.04, 1.4]} />
        </mesh>
        <mesh position={[0, 0.915, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.1, 0.04, 1.6]} />
          <meshStandardMaterial color="#c8a77c" roughness={0.65} />
        </mesh>
        {/* Aufbau mit Ablage und Kartonvorrat */}
        {[-0.95, 0.95].map((lx) => (
          <mesh key={lx} position={[lx, 1.6, -0.72]} material={mats.ral7035}>
            <boxGeometry args={[0.05, 1.4, 0.05]} />
          </mesh>
        ))}
        <mesh position={[0, 2.25, -0.6]} castShadow material={mats.ral7035}>
          <boxGeometry args={[2.0, 0.03, 0.35]} />
        </mesh>
        {[-0.6, -0.15].map((bx) => (
          <mesh key={bx} position={[bx, 2.4, -0.6]} material={mats.carton}>
            <boxGeometry args={[0.4, 0.25, 0.3]} />
          </mesh>
        ))}
        {/* Monitor */}
        <mesh position={[0.6, 1.55, -0.58]} material={mats.dark}>
          <boxGeometry args={[0.05, 0.4, 0.05]} />
        </mesh>
        <mesh position={[0.6, 1.8, -0.55]} rotation-x={-0.08}>
          <boxGeometry args={[0.8, 0.5, 0.04]} />
          <meshStandardMaterial color="#1a1c1f" roughness={0.5} />
        </mesh>
        <mesh position={[0.6, 1.8, -0.528]} rotation-x={-0.08}>
          <planeGeometry args={[0.74, 0.43]} />
          <meshStandardMaterial ref={screen} color="#4c82c3" emissive="#4c82c3" emissiveIntensity={0.55} toneMapped={false} />
        </mesh>
        {/* Klebebandabroller */}
        <mesh position={[0.75, 1.0, 0.45]} castShadow>
          <boxGeometry args={[0.3, 0.12, 0.12]} />
          <meshStandardMaterial color="#c0392b" roughness={0.5} />
        </mesh>
        {/* ESP32-Taster in Gehäuse mit Status-LED */}
        <mesh position={[-0.7, 0.97, 0.5]} castShadow>
          <boxGeometry args={[0.22, 0.08, 0.16]} />
          <meshStandardMaterial color="#d4d7da" roughness={0.5} />
        </mesh>
        <mesh position={[-0.74, 1.02, 0.5]}>
          <cylinderGeometry args={[0.04, 0.04, 0.03, 20]} />
          <meshStandardMaterial color="#2f63b0" roughness={0.4} />
        </mesh>
        <mesh position={[-0.63, 1.02, 0.5]}>
          <sphereGeometry args={[0.018, 10, 10]} />
          <meshStandardMaterial color={online ? '#3e9c62' : '#cc4a45'} emissive={online ? '#3e9c62' : '#cc4a45'} emissiveIntensity={2} toneMapped={false} />
        </mesh>
        {here.map((o, i) => (
          <group key={o.id} position={[-0.3 + (i % 2) * 0.65, 0.94 + Math.floor(i / 2) * 0.42, 0.05]}>
            <Parcel mats={mats} open />
          </group>
        ))}
      </group>
      <Label pos={[x, 3.0, z]} text="Kommissionierstation" active={waiting} />
    </group>
  )
}

function RollCage({ mats }: { mats: Mats }) {
  const W = 0.8, D = 1.0, H = 1.7
  const bars: [number, number, number, number, number, number][] = []
  for (let i = 0; i <= 5; i++) bars.push([-W / 2 + (i * W) / 5, H / 2 + 0.15, -D / 2, 0.02, H, 0.02])
  for (let i = 0; i <= 6; i++) bars.push([W / 2, H / 2 + 0.15, -D / 2 + (i * D) / 6, 0.02, H, 0.02], [-W / 2, H / 2 + 0.15, -D / 2 + (i * D) / 6, 0.02, H, 0.02])
  for (const y of [0.15, 0.6, 1.1, H + 0.15]) bars.push([0, y, -D / 2, W, 0.025, 0.025], [W / 2, y, 0, 0.025, 0.025, D], [-W / 2, y, 0, 0.025, 0.025, D])
  return (
    <group>
      <mesh position={[0, 0.12, 0]} castShadow material={mats.steelGrey}>
        <boxGeometry args={[W, 0.04, D]} />
      </mesh>
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => (
        <mesh key={`${a}${b}`} position={[(a * W) / 2.3, 0.05, (b * D) / 2.3]}>
          <cylinderGeometry args={[0.05, 0.05, 0.08, 12]} />
          <meshStandardMaterial color="#1c1d1f" />
        </mesh>
      ))}
      {bars.map(([x, y, z, w, h, d], i) => (
        <mesh key={i} position={[x, y, z]} material={mats.steelGrey}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
      ))}
    </group>
  )
}

function CheckoutAndShipping({ mats }: { mats: Mats }) {
  const layout = useLive((s) => s.layout)
  const orders = useLive((s) => s.orders)
  const atDesk = Object.values(orders).filter((o) => o.status === 'at_checkout')
  const shipping = Object.values(orders).filter((o) => o.status === 'shipping_prepared')
  const [cx, cz] = layout?.checkout ?? [30.8, 10]
  const [shx, shz] = layout?.shipping ?? [30.5, 16]
  return (
    <group>
      <group position={[cx, 0, cz]}>
        {/* Ausgabetheke */}
        <mesh position={[0.3, 0.5, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.4, 1.0, 2.6]} />
          <meshStandardMaterial color="#5c6670" roughness={0.6} />
        </mesh>
        <mesh position={[0.3, 1.02, 0]} castShadow>
          <boxGeometry args={[1.55, 0.04, 2.75]} />
          <meshStandardMaterial color="#e2e0da" roughness={0.5} />
        </mesh>
        {/* Kassenterminal */}
        <mesh position={[0.7, 1.12, 0.95]} rotation-y={-Math.PI / 2} material={mats.dark}>
          <boxGeometry args={[0.3, 0.14, 0.22]} />
        </mesh>
        <mesh position={[0.7, 1.32, 0.95]} rotation={[0, -Math.PI / 2, -0.25]}>
          <boxGeometry args={[0.4, 0.28, 0.03]} />
          <meshStandardMaterial color="#1a1c1f" emissive="#4c82c3" emissiveIntensity={atDesk.length ? 0.5 : 0.12} />
        </mesh>
        {atDesk.map((o, i) => (
          <group key={o.id} position={[0.2, 1.04 + Math.floor(i / 3) * 0.42, -0.8 + (i % 3) * 0.65]}><Parcel mats={mats} /></group>
        ))}
      </group>
      <Label pos={[cx, 2.3, cz]} text="Kasse" active={atDesk.length > 0} />
      <group position={[shx, 0, shz]}>
        <group scale={[1.25, 1, 1.9]}><Pallet mats={mats} /></group>
        <group position={[1.7, 0, 0]}><RollCage mats={mats} /></group>
        {shipping.map((o, i) => (
          <group key={o.id} position={[-0.3 + (i % 2) * 0.62, PALLET_H + Math.floor(i / 4) * 0.42, -0.4 + (Math.floor(i / 2) % 2) * 0.8]}><Parcel mats={mats} /></group>
        ))}
      </group>
      <Label pos={[shx, 2.5, shz]} text="Versand" active={shipping.length > 0} />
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
function SceneContent({ selected, onSelect }: { selected: number | null; onSelect: (id: number | null) => void }) {
  const mats = useMaterials()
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
    <>
      <Hall />
      {rows.map(([row, locs]) => <RackRow key={row} row={row} locs={locs} mats={mats} />)}
      {Object.values(locations).map((l) => <Slot key={l.id} loc={l} selected={selected === l.id} onSelect={onSelect} mats={mats} />)}
      {Object.values(vehicles).map((v) => <Cart key={v.id} vehicle={v} mats={mats} />)}
      <Conveyor mats={mats} />
      {conveyTasks.map((t) => <ConveyParcel key={t.id} task={t} mats={mats} />)}
      <PackingStation mats={mats} />
      <CheckoutAndShipping mats={mats} />
    </>
  )
}

function WarehouseScene({ selected, onSelect, preset, presetNonce }: {
  selected: number | null; onSelect: (id: number | null) => void; preset: CameraPreset; presetNonce: number
}) {
  return (
    <Canvas shadows={{ type: THREE.PCFSoftShadowMap }} dpr={[1, 2]} camera={{ position: PRESETS.overview.pos, fov: 40, near: 0.1, far: 300 }}
      gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.0 }} onPointerMissed={() => onSelect(null)}>
      <color attach="background" args={['#aeb3b8']} />
      <fog attach="fog" args={['#aeb3b8', 70, 130]} />
      <hemisphereLight args={['#f2f4f7', '#8a8d90', 0.9]} />
      {/* Tageslicht durch Lichtbänder im Dach */}
      <directionalLight position={[14, 34, 18]} intensity={1.6} color="#fffaf0" castShadow shadow-mapSize={[4096, 4096]}
        shadow-camera-left={-32} shadow-camera-right={32} shadow-camera-top={26} shadow-camera-bottom={-26} shadow-bias={-0.0003} shadow-normalBias={0.02} />
      <Environment resolution={256}>
        {[-8, 4, 16, 28].map((x) => (
          <Lightformer key={x} form="rect" intensity={1.6} position={[x, 9, 2]} rotation-x={Math.PI / 2} scale={[1.2, 30, 1]} />
        ))}
        <Lightformer form="rect" intensity={0.5} color="#dfe6ee" position={[0, 4, -20]} scale={[60, 8, 1]} />
        <Lightformer form="rect" intensity={0.35} color="#ffffff" position={[0, 4, 30]} rotation-y={Math.PI} scale={[60, 8, 1]} />
      </Environment>

      <SceneContent selected={selected} onSelect={onSelect} />

      <OrbitControls makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={Math.PI / 2.1} minDistance={3} maxDistance={75} target={PRESETS.overview.target} />
      <CameraRig preset={preset} nonce={presetNonce} />
    </Canvas>
  )
}

export default memo(WarehouseScene)
