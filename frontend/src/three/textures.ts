/**
 * Prozedurale Materialtexturen für die Lagerhalle (keine externen Dateien nötig).
 * Werden einmal erzeugt und zwischengespeichert.
 */
import * as THREE from 'three'

const cache = new Map<string, THREE.Texture>()

function make(key: string, size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat: [number, number] = [1, 1], srgb = true) {
  const hit = cache.get(key)
  if (hit) return hit
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  draw(g, size)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(...repeat)
  t.anisotropy = 8
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  cache.set(key, t)
  return t
}

function rng(seed: number) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
}

/** Geschliffener Industrie-Betonboden mit Fugenschnitten. */
export function concreteTexture() {
  return make('concrete', 1024, (g, s) => {
    const r = rng(11)
    g.fillStyle = '#a9abaa'
    g.fillRect(0, 0, s, s)
    for (let i = 0; i < 26; i++) {
      const x = r() * s, y = r() * s, rad = 60 + r() * 220
      const grad = g.createRadialGradient(x, y, 0, x, y, rad)
      const tone = r() > 0.5 ? '255,255,255' : '60,60,58'
      grad.addColorStop(0, `rgba(${tone},${0.03 + r() * 0.05})`)
      grad.addColorStop(1, `rgba(${tone},0)`)
      g.fillStyle = grad
      g.fillRect(0, 0, s, s)
    }
    const img = g.getImageData(0, 0, s, s)
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (r() - 0.5) * 16
      img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n
    }
    g.putImageData(img, 0, 0)
    g.strokeStyle = 'rgba(70,72,72,0.55)'
    g.lineWidth = 2
    g.beginPath(); g.moveTo(0, 1); g.lineTo(s, 1); g.moveTo(1, 0); g.lineTo(1, s); g.stroke()
  }, [8, 6])
}

/** Wellpappe mit Klebeband. */
export function cardboardTexture() {
  return make('cardboard', 256, (g, s) => {
    const r = rng(3)
    g.fillStyle = '#b48a5a'
    g.fillRect(0, 0, s, s)
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(${r() > 0.5 ? '90,60,30' : '230,200,150'},${r() * 0.12})`
      g.fillRect(r() * s, r() * s, 1 + r() * 10, 1)
    }
    g.fillStyle = 'rgba(205,170,120,0.75)'
    g.fillRect(s * 0.44, 0, s * 0.12, s)
    g.fillStyle = 'rgba(255,255,255,0.12)'
    g.fillRect(s * 0.44, 0, s * 0.02, s)
  })
}

/** Kiefernholz für Europaletten. */
export function woodTexture() {
  return make('wood', 256, (g, s) => {
    const r = rng(5)
    g.fillStyle = '#c9a675'
    g.fillRect(0, 0, s, s)
    for (let i = 0; i < 70; i++) {
      g.strokeStyle = `rgba(120,85,45,${0.08 + r() * 0.15})`
      g.lineWidth = 1 + r() * 2
      const y = r() * s
      g.beginPath()
      g.moveTo(0, y)
      g.bezierCurveTo(s * 0.3, y + (r() - 0.5) * 12, s * 0.7, y + (r() - 0.5) * 12, s, y + (r() - 0.5) * 6)
      g.stroke()
    }
  })
}

/** Lochung der Regalstützen. */
export function uprightTexture() {
  return make('upright', 64, (g, s) => {
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, s, s)
    g.fillStyle = '#1b1d20'
    for (let y = 4; y < s; y += 16) g.fillRect(s * 0.35, y, s * 0.3, 8)
  }, [1, 24])
}

/** Sandwich-Wandpaneel mit Sicken. */
export function wallTexture() {
  return make('wall', 256, (g, s) => {
    g.fillStyle = '#d6d9dc'
    g.fillRect(0, 0, s, s)
    for (let x = 0; x < s; x += 32) {
      g.fillStyle = 'rgba(0,0,0,0.07)'
      g.fillRect(x, 0, 3, s)
      g.fillStyle = 'rgba(255,255,255,0.35)'
      g.fillRect(x + 3, 0, 2, s)
    }
    g.fillStyle = 'rgba(0,0,0,0.12)'
    g.fillRect(0, 0, s, 2)
  }, [24, 1])
}

/** Gelb-schwarze Sicherheitsschraffur. */
export function hatchTexture() {
  return make('hatch', 128, (g, s) => {
    g.fillStyle = '#1d1e20'
    g.fillRect(0, 0, s, s)
    g.strokeStyle = '#e0b31d'
    g.lineWidth = s / 5
    for (let i = -s; i < s * 2; i += s / 2) {
      g.beginPath(); g.moveTo(i, s); g.lineTo(i + s, 0); g.stroke()
    }
  })
}
