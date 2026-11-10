const TOKEN_KEY = 'newbonk-token'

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

export function authQuery (token: string) {
  return token ? '?token=' + encodeURIComponent(token) : ''
}

export function authHeaders (token: string): HeadersInit {
  return token ? { Authorization: 'Bearer ' + token } : {}
}

export async function api<T> (token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', 'Bearer ' + token)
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
