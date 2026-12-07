/** Positionsbestimmung entlang einer vom Backend geplanten Route. */
export type P2 = [number, number]

export function routeLength(r: P2[]) {
  let l = 0
  for (let i = 0; i < r.length - 1; i++) l += Math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1])
  return l
}

/** Liefert Position und Fahrtrichtung (Yaw) bei Anteil f (0..1). */
export function along(r: P2[], f: number): { x: number; z: number; yaw: number | null } {
  if (!r.length) return { x: 0, z: 0, yaw: null }
  if (r.length === 1) return { x: r[0][0], z: r[0][1], yaw: null }
  const total = routeLength(r)
  const target = total * Math.min(1, Math.max(0, f))
  let acc = 0
  for (let i = 0; i < r.length - 1; i++) {
    const [ax, az] = r[i]
    const [bx, bz] = r[i + 1]
    const seg = Math.hypot(bx - ax, bz - az)
    if (seg === 0) continue
    if (acc + seg >= target || i === r.length - 2) {
      const t = Math.min(1, (target - acc) / seg)
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, yaw: Math.atan2(bx - ax, bz - az) }
    }
    acc += seg
  }
  const l = r[r.length - 1]
  return { x: l[0], z: l[1], yaw: null }
}

export const progress = (startedAt: string | null, durationMs: number, now: number) =>
  !startedAt || durationMs <= 0 ? 1 : Math.min(1, Math.max(0, (now - Date.parse(startedAt)) / durationMs))

export const smooth = (t: number) => t * t * (3 - 2 * t)
