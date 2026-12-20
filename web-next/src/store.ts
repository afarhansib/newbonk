import { createSignal } from 'solid-js'
import { api, authQuery, readBotId, readToken, rememberBotId, rememberToken } from './api'
import { resetChat } from './chat-feed'
import type { ChatLine, DashState } from './types'

const [token, setToken] = createSignal(readToken())
const [activeBot, setActiveBot] = createSignal(readBotId())
const [state, setState] = createSignal<DashState | null>(null)
const [lockError, setLockError] = createSignal('')
const [unlocked, setUnlocked] = createSignal(false)
const [now, setNow] = createSignal(Date.now())
const [lastSyncAt, setLastSyncAt] = createSignal(0)
const [resyncing, setResyncing] = createSignal(false)

let source: EventSource | null = null
let lastResyncAttempt = 0
let lastTickAt = Date.now()

setInterval(() => {
  const t = Date.now()
  const jumped = t - lastTickAt > 5000
  lastTickAt = t
  setNow(t)
  if (!unlocked()) return
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
  const stale = lastSyncAt() > 0 && (t - lastSyncAt() > 25_000)
  if (jumped || stale) {
    void resyncNow({ reopenStream: true })
  }
}, 1000)

export { token, activeBot, state, lockError, unlocked, now, lastSyncAt, resyncing }

export async function resyncNow ({ reopenStream = false } = {}) {
  if (!unlocked()) return
  const t = Date.now()
  if (t - lastResyncAttempt < 1200) return
  lastResyncAttempt = t
  setResyncing(true)
  try {
    const snap = await api<DashState>(token(), '/api/state')
    setState(snap)
    setLastSyncAt(Date.now())
  } catch { /* ignore transient offline errors */ } finally {
    setResyncing(false)
  }
  const deadStream = !source || source.readyState === EventSource.CLOSED || (Date.now() - lastSyncAt() > 8000)
  if (reopenStream || deadStream) {
    openStream()
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const onWake = () => {
    if (document.visibilityState === 'visible') {
      void resyncNow({ reopenStream: true })
    }
  }
  document.addEventListener('visibilitychange', onWake)
  window.addEventListener('pageshow', () => { void resyncNow({ reopenStream: true }) })
  window.addEventListener('online', () => { void resyncNow({ reopenStream: true }) })
}

export async function selectBot (id: string) {
  const next = id || 'main'
  rememberBotId(next)
  setActiveBot(next)
  resetChat()
  try {
    const snap = await api<DashState>(token(), '/api/state')
    setState(snap)
    setLastSyncAt(Date.now())
  } catch { /* ignore */ }
  openStream()
}

export function sessionText (): string {
  const snap = state()
  if (!snap) return 'Offline'
  if (snap.control?.desired === 'stopped' && snap.status !== 'online') return 'Stopped'
  if (snap.status === 'online' && snap.onlineSince) {
    return 'Online ' + formatDuration(now() - Date.parse(snap.onlineSince))
  }
  if (snap.status === 'connecting') return 'Connecting'
  return 'Offline'
}

function formatDuration (ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (hours) return hours + 'h ' + minutes + 'm'
  if (minutes) return minutes + 'm ' + rest + 's'
  return rest + 's'
}

function openStream () {
  source?.close()
  source = new EventSource('/api/events' + authQuery(token()))
  source.onmessage = (event) => {
    setState(JSON.parse(event.data))
    setLastSyncAt(Date.now())
  }
  source.addEventListener('ping', () => {
    setLastSyncAt(Date.now())
  })
  source.onerror = () => {
    if (source?.readyState === EventSource.CLOSED && unlocked()) {
      window.setTimeout(() => {
        if (unlocked() && (!source || source.readyState === EventSource.CLOSED)) {
          void resyncNow({ reopenStream: true })
        }
      }, 2000)
    }
  }
}

export async function unlock (next = token()) {
  setToken(next)
  setLockError('')
  try {
    const res = await fetch('/api/state' + authQuery(next, false), { cache: 'no-store' })
    if (res.status === 401) {
      setUnlocked(false)
      setLockError(next ? 'That token was refused.' : '')
      return
    }
    if (!res.ok) throw new Error('status ' + res.status)
    rememberToken(next)
    const primarySnap = (await res.json()) as DashState
    resetChat()
    setUnlocked(true)
    if (activeBot() !== 'main') {
      try {
        const workerSnap = await api<DashState>(next, '/api/state')
        setState(workerSnap)
      } catch {
        rememberBotId('main')
        setActiveBot('main')
        setState(primarySnap)
      }
    } else if (primarySnap.status !== 'online') {
      // Main bot is offline — check if another fleet bot is online and auto-select it
      let picked = false
      try {
        const fleet = await api<{ bots?: Array<{ id: string; status?: string; running?: boolean }> }>(next, '/api/fleet')
        const online = (fleet?.bots || []).find((b) => b.id && b.id !== 'main' && (b.status === 'online' || b.running))
        if (online) {
          rememberBotId(online.id)
          setActiveBot(online.id)
          const workerSnap = await api<DashState>(next, '/api/state')
          setState(workerSnap)
          picked = true
        }
      } catch { /* fall back to main */ }
      if (!picked) setState(primarySnap)
    } else {
      setState(primarySnap)
    }
    setLastSyncAt(Date.now())
    openStream()
  } catch (err) {
    setUnlocked(false)
    setLockError(err instanceof Error ? err.message : 'The dashboard did not answer.')
  }
}

export function postJson<T = Record<string, unknown>> (path: string, body: unknown) {
  return api<T>(token(), path, { method: 'POST', body: JSON.stringify(body) })
}

export function olderChat (before: number) {
  return api<{ lines: ChatLine[] }>(token(), '/api/chat?before=' + before + '&limit=100')
}
