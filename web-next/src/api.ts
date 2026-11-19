const TOKEN_KEY = 'newbonk-token'
const BOT_KEY = 'newbonk-bot'

export function readBotId (): string {
  return sessionStorage.getItem(BOT_KEY) || 'main'
}

export function rememberBotId (id: string) {
  sessionStorage.setItem(BOT_KEY, id || 'main')
}

export function readToken (): string {
  const fromUrl = new URLSearchParams(location.search).get('token')
  if (fromUrl != null) {
    const url = new URL(location.href)
    url.searchParams.delete('token')
    history.replaceState(null, '', url.pathname + url.search)
    return fromUrl
  }
  return sessionStorage.getItem(TOKEN_KEY) || ''
}

export function rememberToken (token: string) {
  if (token) sessionStorage.setItem(TOKEN_KEY, token)
}

export function authQuery (token: string, includeBot = true) {
  const params = new URLSearchParams()
  if (token) params.set('token', token)
  const bot = includeBot ? readBotId() : 'main'
  if (bot && bot !== 'main') params.set('bot', bot)
  const q = params.toString()
  return q ? '?' + q : ''
}

export function authHeaders (token: string): HeadersInit {
  const out: Record<string, string> = {}
  if (token) out.Authorization = 'Bearer ' + token
  const bot = readBotId()
  if (bot && bot !== 'main') out['X-Bot-Id'] = bot
  return out
}

export async function api<T> (token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', 'Bearer ' + token)
  const bot = readBotId()
  if (bot && bot !== 'main' && !path.startsWith('/api/fleet')) {
    headers.set('X-Bot-Id', bot)
  }
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const res = await fetch(path, { ...init, headers, cache: 'no-store' })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error((data as { error?: string }).error || 'Request failed') as Error & { status: number }
    err.status = res.status
    throw err
  }
  return data as T
}
