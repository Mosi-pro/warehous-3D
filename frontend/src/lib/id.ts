/**
 * Zufällige UUID (v4) – funktioniert auch ohne HTTPS.
 *
 * `crypto.randomUUID()` gibt es nur in „sicheren Kontexten“ (HTTPS oder localhost).
 * Wird WAREFLOW per http://<IP> aufgerufen, fehlt die Funktion. `crypto.getRandomValues()`
 * ist dagegen überall verfügbar und kryptografisch sicher.
 */
export function uuid(): string {
  if (typeof crypto.randomUUID === 'function' && window.isSecureContext) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** In die Zwischenablage kopieren – mit Fallback für HTTP ohne Clipboard-API. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text)
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  const ok = document.execCommand('copy')
  ta.remove()
  if (!ok) throw new Error('Kopieren nicht möglich – bitte manuell markieren')
}
