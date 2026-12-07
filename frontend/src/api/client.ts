import { useAuth } from '../store/auth'

export class ApiError extends Error {
  status: number
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

type Opts = { method?: string; body?: unknown; headers?: Record<string, string>; form?: FormData }

export async function api<T>(path: string, opts: Opts = {}): Promise<T> {
  const token = useAuth.getState().token
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) }
  if (token) headers.Authorization = `Bearer ${token}`
  let body: BodyInit | undefined
  if (opts.form) body = opts.form
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  let res: Response
  try {
    res = await fetch(path, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body })
  } catch {
    throw new ApiError(0, 'Server nicht erreichbar – bitte Verbindung prüfen')
  }
  if (res.status === 401 && token) {
    useAuth.getState().logout()
  }
  const text = await res.text()
  const data = text ? safeJson(text) : null
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && 'detail' in data && typeof data.detail === 'string')
      ? data.detail : `Fehler ${res.status}`
    throw new ApiError(res.status, msg, (data as { code?: string } | null)?.code)
  }
  return data as T
}

function safeJson(t: string): unknown {
  try { return JSON.parse(t) } catch { return t }
}
