// Rendert die Demo-Produktfotos nach backend/app/assets/products/<SKU>.jpg
//   cd frontend && npm ci   (für three.js)
//   node tools/product-renders/render.cjs           (benötigt Playwright + Chromium)
const http = require('http')
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const ROOT = path.resolve(__dirname, '../..')
const OUT = path.join(ROOT, 'backend/app/assets/products')
const MOUNTS = {
  '/three/': path.join(ROOT, 'frontend/node_modules/three/'),
  '/fonts/': path.join(ROOT, 'frontend/node_modules/@fontsource/ibm-plex-sans/files/'),
  '/': __dirname + '/',
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.woff2': 'font/woff2' }
const SKUS = Array.from({ length: 12 }, (_, i) => `WF-${1001 + i}`)

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0])
  const [prefix, dir] = Object.entries(MOUNTS).find(([p]) => url.startsWith(p))
  const file = path.join(dir, url.slice(prefix.length) || 'index.html')
  if (!file.startsWith(dir) || !fs.existsSync(file)) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})

server.listen(0, async () => {
  const port = server.address().port
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const page = await browser.newPage()
  page.on('console', (m) => m.type() === 'error' && console.error('[page]', m.text()))
  page.on('pageerror', (e) => console.error('[page]', e.message))
  await page.goto(`http://127.0.0.1:${port}/index.html`)
  await page.waitForFunction(() => window.ready === true)
  fs.mkdirSync(OUT, { recursive: true })
  const only = process.argv.slice(2)
  for (const sku of only.length ? only : SKUS) {
    const data = await page.evaluate((s) => window.renderProduct(s), sku)
    fs.writeFileSync(path.join(OUT, `${sku}.jpg`), Buffer.from(data.split(',')[1], 'base64'))
    console.log('gerendert', sku)
  }
  await browser.close()
  server.close()
})
