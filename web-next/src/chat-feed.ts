import { createSignal } from 'solid-js'
import { applyGlyphPages } from './glyphs'
import { olderChat } from './store'
import type { ChatLine, DashState } from './types'

const [chatLines, setChatLines] = createSignal<ChatLine[]>([])
let olderBusy = false
let olderDone = false

export { chatLines }

export function resetChat () {
  setChatLines([])
  olderBusy = false
  olderDone = false
}

export function chatTail () {
  return chatLines().slice(-40)
}

export function syncChat (snap: DashState | null | undefined) {
  if (snap?.glyphs) applyGlyphPages(snap.glyphs)
  const feed = snap?.chat || []
  const current = chatLines()
  if (!current.length) {
    if (feed.length) setChatLines(feed.slice())
    return
  }
  const lastId = current[current.length - 1].id || 0
  const fresh = feed.filter((line) => (line.id || 0) > lastId)
  if (fresh.length) setChatLines([...current, ...fresh])
}

export async function loadOlderChat (scroller?: HTMLElement) {
  const oldest = chatLines()[0]
  if (!oldest?.id || olderBusy || olderDone) return
  olderBusy = true
  const beforeHeight = scroller?.scrollHeight || 0
  try {
    const data = await olderChat(oldest.id)
    if (!data.lines.length) {
      olderDone = true
      return
    }
    setChatLines([...data.lines, ...chatLines()])
    queueMicrotask(() => {
      if (scroller) scroller.scrollTop += scroller.scrollHeight - beforeHeight
    })
  } finally {
    olderBusy = false
  }
}
