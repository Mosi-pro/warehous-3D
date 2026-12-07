// Produktmodelle für die Demo-Produktfotos (Studio-Renderings mit three.js).
// Maßstab: 1 Einheit ≈ 10 cm. Alle Modelle stehen auf y = 0.
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export const mat = (color, roughness = 0.5, metalness = 0, extra = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness, metalness, ...extra })

function mesh(geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material)
  m.position.set(x, y, z)
  m.castShadow = true
  m.receiveShadow = true
  return m
}
const rbox = (w, h, d, r, material, x, y, z) => mesh(new RoundedBoxGeometry(w, h, d, 4, r), material, x, y, z)
const box = (w, h, d, material, x, y, z) => mesh(new THREE.BoxGeometry(w, h, d), material, x, y, z)
const cyl = (rt, rb, h, material, x, y, z, seg = 48) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material, x, y, z)

/** Bedrucktes Etikett als Textur. lines: [text, px, weight, color?] */
function label(w, h, bg, lines, { barcode = false } = {}) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  g.fillStyle = bg
  g.fillRect(0, 0, w, h)
  let y = 0
  for (const [text, px, weight, color] of lines) {
    y += px * 1.25
    g.fillStyle = color ?? '#1d1f22'
    g.font = `${weight} ${px}px "IBM Plex Sans", Arial, sans-serif`
    g.fillText(text, px * 0.6, y)
  }
  if (barcode) {
    g.fillStyle = '#111'
    let x = w * 0.08
    let seed = 7
    while (x < w * 0.92) {
      seed = (seed * 9301 + 49297) % 233280
      const bw = 2 + (seed % 4) * 2
      g.fillRect(x, h * 0.62, bw, h * 0.28)
      x += bw + 2 + (seed % 3) * 2
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}
const sticker = (w, h, tex, x, y, z, ry = 0) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }))
  m.position.set(x, y, z)
  m.rotation.y = ry
  return m
}

function extrudeShape(points, depth, bevel, material) {
  const s = new THREE.Shape()
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)))
  s.closePath()
  const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 6, curveSegments: 24 })
  geo.translate(0, 0, -depth / 2)
  return mesh(geo, material)
}

function smoothShape(points, depth, bevel, material) {
  // Punkte über eine geschlossene Kurve glätten
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), true, 'centripetal')
  const pts = curve.getPoints(160).map((v) => [v.x, v.y])
  return extrudeShape(pts, depth, bevel, material)
}

function cable(points, radius, material) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)))
  return mesh(new THREE.TubeGeometry(curve, 120, radius, 16, false), material)
}

/* ---------------------------------------------------------------- Produkte */
const M = {
  steel: () => mat('#c3c7cc', 0.28, 1),
  darkSteel: () => mat('#6d7279', 0.35, 1),
  blackPlastic: () => mat('#1c1e21', 0.45, 0, { clearcoat: 0.2 }),
  greyPlastic: () => mat('#9aa0a6', 0.55),
  rubber: () => mat('#141516', 0.8),
}

export const MODELS = {
  // Induktiver/IR-Näherungssensor M18 mit Kabel
  'WF-1001'() {
    const g = new THREE.Group()
    const barrel = new THREE.Group()
    const steel = M.steel()
    for (let i = 0; i < 40; i++) barrel.add(cyl(i % 2 ? 0.178 : 0.186, i % 2 ? 0.178 : 0.186, 0.03, steel, 0, i * 0.03, 0, 40))
    barrel.add(cyl(0.17, 0.17, 0.12, mat('#4a1210', 0.15, 0, { clearcoat: 1 }), 0, -0.07, 0))
    barrel.add(cyl(0.26, 0.26, 0.1, steel, 0, 0.18, 0, 6))
    barrel.add(cyl(0.26, 0.26, 0.1, steel, 0, 0.9, 0, 6))
    barrel.add(cyl(0.16, 0.18, 0.18, mat('#3a3d42', 0.4, 0.6), 0, 1.28, 0))
    barrel.add(cyl(0.165, 0.165, 0.05, mat('#f2b21b', 0.3, 0, { emissive: '#d08000', emissiveIntensity: 0.6, transmission: 0.3 }), 0, 1.2, 0))
    barrel.rotation.z = Math.PI / 2
    barrel.position.set(0.55, 0.27, 0)
    g.add(barrel)
    g.add(cable([[-0.8, 0.27, 0], [-1.3, 0.25, 0.05], [-1.6, 0.12, 0.4], [-1.2, 0.07, 0.9], [-0.4, 0.07, 0.8], [0.1, 0.07, 1.1]], 0.065, mat('#2b2d30', 0.6)))
    return g
  },

  // Servomotor mit Montagelaschen, Servohorn und Anschlusskabel
  'WF-1002'() {
    const g = new THREE.Group()
    const body = mat('#1d1f22', 0.42)
    g.add(rbox(1.6, 0.9, 0.8, 0.05, body, 0, 0.45, 0))
    g.add(rbox(2.2, 0.08, 0.8, 0.02, body, 0, 0.62, 0))
    for (const x of [-0.98, 0.98]) for (const z of [-0.22, 0.22]) g.add(cyl(0.05, 0.05, 0.1, mat('#8d9299', 0.3, 1), x, 0.64, z, 20))
    g.add(rbox(1.6, 0.25, 0.8, 0.05, body, 0, 1.03, 0))
    g.add(cyl(0.26, 0.26, 0.12, body, -0.45, 1.2, 0))
    g.add(cyl(0.08, 0.08, 0.14, mat('#c9a646', 0.3, 1), -0.45, 1.28, 0, 24))
    const horn = mat('#f4f4f2', 0.5)
    g.add(cyl(0.14, 0.14, 0.08, horn, -0.45, 1.33, 0))
    g.add(rbox(0.9, 0.06, 0.12, 0.03, horn, -0.45, 1.35, 0))
    g.add(rbox(0.12, 0.06, 0.6, 0.03, horn, -0.45, 1.35, 0))
    g.add(sticker(1.4, 0.55, label(560, 220, '#e9ecef', [['SM-12', 64, 600], ['Servo · 12 kg·cm · 4,8–6 V', 28, 400, '#444']]), 0, 0.5, 0.401))
    const colors = ['#5b3a1e', '#b8261f', '#e2862b']
    colors.forEach((c, i) => g.add(cable([[0.8, 0.25, -0.12 + i * 0.07], [1.2, 0.2, -0.12 + i * 0.07], [1.6, 0.05, 0.3 + i * 0.05], [1.4, 0.04, 0.9 + i * 0.04]], 0.03, mat(c, 0.5))))
    return g
  },

  // Bündel Kabelbinder mit Papier-Banderole
  'WF-1003'() {
    const g = new THREE.Group()
    const tie = mat('#1a1b1d', 0.55)
    for (let i = 0; i < 26; i++) {
      const t = new THREE.Group()
      t.add(box(3.2, 0.012, 0.075, tie, 0, 0, 0))
      t.add(rbox(0.11, 0.07, 0.12, 0.01, tie, -1.62, 0.02, 0))
      t.position.set(0, 0.03 + (i % 5) * 0.014, (i - 13) * 0.025)
      t.rotation.y = (i - 13) * 0.02
      t.rotation.x = (i % 3) * 0.04
      g.add(t)
    }
    const band = label(700, 300, '#f3f1ea', [['Kabelbinder', 58, 600], ['200 × 4,8 mm · 500 Stück', 34, 400, '#444'], ['UV-beständig, schwarz', 30, 400, '#666']])
    const card = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.2, 0.9), [
      mat('#f3f1ea', 0.7), mat('#f3f1ea', 0.7), new THREE.MeshStandardMaterial({ map: band, roughness: 0.6 }), mat('#f3f1ea', 0.7), mat('#f3f1ea', 0.7), mat('#f3f1ea', 0.7),
    ])
    card.rotation.y = Math.PI / 2
    card.scale.set(1, 0.8, 0.5)
    card.position.set(0.2, 0.08, 0)
    card.castShadow = true
    g.add(card)
    return g
  },

  // Signalsäule rot/gelb/grün
  'WF-1004'() {
    const g = new THREE.Group()
    g.add(cyl(0.42, 0.45, 0.08, mat('#2c2f33', 0.5), 0, 0.04, 0))
    g.add(cyl(0.05, 0.05, 0.9, M.steel(), 0, 0.5, 0, 24))
    g.add(cyl(0.3, 0.32, 0.4, mat('#2c2f33', 0.5), 0, 1.1, 0))
    const seg = (c, y) => {
      g.add(cyl(0.3, 0.3, 0.46, mat(c, 0.25, 0, { transmission: 0.25, thickness: 0.3, emissive: c, emissiveIntensity: 0.18, clearcoat: 1 }), 0, y, 0))
      g.add(cyl(0.31, 0.31, 0.04, mat('#d8dadc', 0.4, 0.2), 0, y + 0.25, 0))
    }
    seg('#2a9d4b', 1.55)
    seg('#f0a51c', 2.05)
    seg('#d12b2b', 2.55)
    g.add(cyl(0.26, 0.31, 0.16, mat('#2c2f33', 0.5), 0, 2.88, 0))
    return g
  },

  // Hutschienen-Netzteil
  'WF-1005'() {
    const g = new THREE.Group()
    const shell = mat('#c5c9cd', 0.42, 0.7)
    g.add(rbox(0.75, 1.5, 1.4, 0.03, shell, 0, 0.75, 0))
    for (let i = 0; i < 9; i++) g.add(box(0.5, 0.012, 0.06, mat('#2b2e32', 0.6), 0, 1.505, -0.55 + i * 0.13))
    const front = mat('#3a3e44', 0.5)
    g.add(box(0.76, 1.4, 0.04, front, 0, 0.75, 0.7))
    for (const y of [1.32, 0.18]) {
      for (let i = 0; i < 3; i++) {
        const x = -0.22 + i * 0.22
        g.add(box(0.2, 0.16, 0.06, mat('#2f8a4a', 0.55), x, y, 0.72))
        g.add(cyl(0.05, 0.05, 0.03, M.steel(), x, y, 0.76, 20).rotateX(Math.PI / 2))
      }
    }
    g.add(sticker(0.62, 0.8, label(300, 390, '#e9ecef', [['PS-24', 46, 600], ['24 V DC', 34, 500], ['5 A · 120 W', 30, 400, '#444'], ['Input 100–240 V AC', 22, 400, '#555']]), 0, 0.78, 0.725))
    g.add(cyl(0.025, 0.025, 0.02, mat('#2bd45a', 0.2, 0, { emissive: '#2bd45a', emissiveIntensity: 2 }), 0.25, 1.12, 0.73, 16).rotateX(Math.PI / 2))
    return g
  },

  // Schnittschutzhandschuhe, ein Paar
  'WF-1006'() {
    const g = new THREE.Group()
    const outline = [[-0.5, 0], [0.5, 0], [0.55, 0.9], [0.62, 1.0], [0.62, 1.75], [0.5, 1.8], [0.42, 1.1], [0.36, 1.15], [0.35, 2.05], [0.22, 2.1], [0.14, 1.2], [0.08, 1.2], [0.05, 2.15], [-0.08, 2.15], [-0.14, 1.18], [-0.2, 1.18], [-0.26, 1.95], [-0.4, 1.9], [-0.45, 1.05], [-0.62, 1.25], [-0.95, 1.05], [-0.62, 0.65], [-0.55, 0.35]]
    const glove = (x, ry, z) => {
      const gl = new THREE.Group()
      gl.add(smoothShape(outline, 0.08, 0.06, mat('#e7e8e4', 0.85)))
      const coat = smoothShape(outline.map(([a, b]) => [a * 0.97, Math.max(0.45, b * 0.99)]), 0.02, 0.04, mat('#4d545c', 0.6, 0, { clearcoat: 0.3 }))
      coat.position.z = 0.1
      gl.add(coat)
      gl.add(box(1.02, 0.28, 0.2, mat('#2f63b0', 0.8), 0, 0.14, 0))
      gl.rotation.x = -Math.PI / 2
      gl.rotation.z = ry
      gl.position.set(x, 0.1 + z, 0.9)
      return gl
    }
    g.add(glove(-0.5, 0.18, 0))
    const second = glove(0.55, -0.12, 0.16)
    second.scale.x = -1
    g.add(second)
    return g
  },

  // 2D-Handscanner mit Ladestation
  'WF-1007'() {
    const g = new THREE.Group()
    const body = mat('#2a2d31', 0.45, 0, { clearcoat: 0.25 })
    const scanner = smoothShape([[-0.2, 0], [0.25, 0], [0.32, 0.6], [0.45, 1.05], [1.4, 1.2], [1.55, 1.45], [1.45, 1.7], [0.2, 1.65], [-0.15, 1.45], [-0.25, 0.9]], 0.32, 0.08, body)
    scanner.position.set(-0.3, 0.42, 0)
    g.add(scanner)
    g.add(rbox(0.12, 0.34, 0.2, 0.05, mat('#f2b705', 0.5), 0.38, 1.62, 0))
    g.add(rbox(0.08, 0.58, 0.5, 0.03, mat('#f2b705', 0.5), 0.95, 1.86, 0))
    g.add(rbox(0.12, 0.42, 0.34, 0.04, mat('#6a1414', 0.1, 0, { clearcoat: 1, emissive: '#5a0000', emissiveIntensity: 0.3 }), 1.23, 1.98, 0))
    g.add(rbox(1.2, 0.42, 0.9, 0.12, mat('#2a2d31', 0.5), -0.15, 0.21, 0))
    g.add(cyl(0.035, 0.035, 0.02, mat('#2bd45a', 0.2, 0, { emissive: '#2bd45a', emissiveIntensity: 2 }), 0.3, 0.42, 0.38, 16))
    return g
  },

  // Eurobehälter 60 × 40 × 22 cm
  'WF-1008'() {
    const g = new THREE.Group()
    const pp = mat('#5b6b7c', 0.62)
    const W = 6, H = 2.2, D = 4, t = 0.06
    g.add(rbox(W, t * 2, D, 0.03, pp, 0, t, 0))
    g.add(rbox(W, H, t, 0.02, pp, 0, H / 2, D / 2))
    g.add(rbox(W, H, t, 0.02, pp, 0, H / 2, -D / 2))
    g.add(rbox(t, H, D, 0.02, pp, W / 2, H / 2, 0))
    g.add(rbox(t, H, D, 0.02, pp, -W / 2, H / 2, 0))
    g.add(rbox(W + 0.16, 0.1, D + 0.16, 0.03, pp, 0, H - 0.05, 0))
    for (let i = 0; i < 9; i++) for (const s of [1, -1]) g.add(box(0.06, H - 0.35, 0.08, pp, -2.6 + i * 0.65, H / 2 - 0.05, s * (D / 2 + 0.05)))
    for (let i = 0; i < 5; i++) for (const s of [1, -1]) g.add(box(0.08, H - 0.35, 0.06, pp, s * (W / 2 + 0.05), H / 2 - 0.05, -1.6 + i * 0.8))
    for (const s of [1, -1]) g.add(rbox(0.1, 0.28, 1.3, 0.12, mat('#111316', 0.9), s * (W / 2 + 0.01), H - 0.45, 0))
    g.add(sticker(1.4, 0.7, label(420, 210, '#f4f4f1', [['EB 6422', 46, 600], ['600 × 400 × 220', 30, 400, '#444']], { barcode: true }), 1.3, 1.2, D / 2 + 0.1))
    g.scale.setScalar(0.42)
    return g
  },

  // ESP32-S3 Entwicklungsboard
  'WF-1009'() {
    const g = new THREE.Group()
    g.add(box(2.6, 0.06, 1.0, mat('#1b1d20', 0.35, 0, { clearcoat: 0.6 }), 0, 0.2, 0))
    g.add(box(0.75, 0.08, 0.68, mat('#c9ccd0', 0.25, 1), 0.45, 0.27, 0))
    g.add(box(0.35, 0.065, 0.68, mat('#1b1d20', 0.35), 0.98, 0.235, 0))
    const hdr = mat('#151618', 0.6)
    const gold = mat('#d4a94a', 0.25, 1)
    for (const z of [0.44, -0.44]) {
      g.add(box(2.3, 0.1, 0.1, hdr, -0.05, 0.28, z))
      g.add(box(2.3, 0.2, 0.1, hdr, -0.05, 0.08, z))
      for (let i = 0; i < 22; i++) g.add(box(0.025, 0.42, 0.025, gold, -1.15 + i * 0.105, 0.12, z))
    }
    for (const z of [0.22, -0.22]) g.add(rbox(0.18, 0.1, 0.28, 0.04, M.steel(), -1.25, 0.28, z))
    for (const z of [0.25, -0.25]) {
      g.add(box(0.14, 0.06, 0.14, mat('#c0c3c7', 0.3, 1), -0.75, 0.26, z))
      g.add(cyl(0.045, 0.045, 0.05, mat('#1a1a1a', 0.5), -0.75, 0.3, z, 20))
    }
    g.add(box(0.08, 0.04, 0.08, mat('#f6f6f6', 0.2, 0, { emissive: '#4c82ff', emissiveIntensity: 0.6 }), -0.3, 0.25, 0.25))
    g.add(box(0.28, 0.05, 0.28, mat('#121315', 0.5), -0.3, 0.25, -0.15))
    return g
  },

  // Thermo-Etikettendrucker mit Etikett
  'WF-1010'() {
    const g = new THREE.Group()
    g.add(rbox(1.9, 1.0, 2.2, 0.12, mat('#2e3136', 0.5), 0, 0.5, 0))
    g.add(rbox(1.82, 0.5, 1.5, 0.2, mat('#4a4f57', 0.4, 0, { clearcoat: 0.3 }), 0, 1.05, -0.3))
    g.add(box(1.3, 0.05, 0.08, mat('#0d0e10', 0.8), 0, 0.9, 1.1))
    const lbl = label(400, 520, '#fbfbf8', [['VERSAND', 44, 600], ['WF-000123', 36, 500], ['Lager 1 → Kunde', 28, 400, '#444']], { barcode: true })
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.3), new THREE.MeshStandardMaterial({ map: lbl, roughness: 0.6, side: THREE.DoubleSide }))
    paper.position.set(0, 0.82, 1.55)
    paper.rotation.x = -1.05
    paper.castShadow = true
    g.add(paper)
    g.add(cyl(0.08, 0.08, 0.04, mat('#4c82c3', 0.3), 0.7, 1.0, 1.0, 24))
    g.add(cyl(0.025, 0.025, 0.02, mat('#2bd45a', 0.2, 0, { emissive: '#2bd45a', emissiveIntensity: 2 }), 0.5, 1.0, 1.05, 16))
    return g
  },

  // Handstretchfolie auf Papphülse
  'WF-1011'() {
    const g = new THREE.Group()
    const film = mat('#dfe8ea', 0.12, 0, { transmission: 0.55, thickness: 0.6, transparent: true, opacity: 0.92, clearcoat: 1 })
    const roll = new THREE.Group()
    roll.add(cyl(0.55, 0.55, 2.2, film, 0, 0, 0, 64))
    roll.add(cyl(0.2, 0.2, 2.32, mat('#a57b4e', 0.85), 0, 0, 0, 40))
    roll.add(cyl(0.16, 0.16, 2.34, mat('#3a2a1a', 0.9), 0, 0, 0, 40))
    roll.rotation.z = Math.PI / 2
    roll.position.y = 0.56
    g.add(roll)
    const tail = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.2, 1, 12), film)
    const pos = tail.geometry.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i)
      pos.setZ(i, Math.pow(Math.max(0, 0.6 - y), 2) * 0.6)
    }
    tail.geometry.computeVertexNormals()
    tail.position.set(0, 0.6, 0.55)
    tail.rotation.x = -0.9
    g.add(tail)
    return g
  },

  // 18-V-Akkuschrauber
  'WF-1012'() {
    const g = new THREE.Group()
    const shell = mat('#2f3338', 0.45, 0, { clearcoat: 0.2 })
    const accent = mat('#d9661c', 0.45)
    const housing = mesh(new THREE.CapsuleGeometry(0.36, 1.0, 12, 32), shell)
    housing.rotation.z = Math.PI / 2
    housing.position.set(0, 1.7, 0)
    g.add(housing)
    for (let i = 0; i < 5; i++) g.add(box(0.04, 0.02, 0.4, mat('#121315', 0.7), -0.55 + i * 0.09, 2.05, 0))
    g.add(cyl(0.34, 0.34, 0.12, accent, 0.45, 1.7, 0).rotateZ(Math.PI / 2))
    const handle = rbox(0.46, 1.2, 0.48, 0.18, accent, -0.12, 1.0, 0)
    handle.rotation.z = 0.18
    g.add(handle)
    g.add(rbox(0.14, 0.3, 0.26, 0.06, mat('#1c1e21', 0.5), 0.22, 1.28, 0))
    const chuck = new THREE.Group()
    chuck.add(cyl(0.3, 0.3, 0.22, mat('#18191b', 0.55), 0, 0, 0))
    chuck.add(cyl(0.2, 0.28, 0.4, mat('#18191b', 0.55), 0, 0.3, 0))
    chuck.add(cyl(0.1, 0.18, 0.16, M.steel(), 0, 0.58, 0))
    chuck.add(cyl(0.035, 0.035, 0.5, M.steel(), 0, 0.9, 0, 12))
    chuck.rotation.z = -Math.PI / 2
    chuck.position.set(0.9, 1.7, 0)
    g.add(chuck)
    g.add(rbox(1.2, 0.5, 0.9, 0.08, mat('#1c1e21', 0.5), -0.25, 0.25, 0))
    g.add(rbox(1.22, 0.07, 0.92, 0.03, accent, -0.25, 0.5, 0))
    return g
  },
}
