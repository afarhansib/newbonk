import { createSignal } from 'solid-js'

const PIXEL_KEY = 'newbonk-chat-pixel'
const LEGACY_PIXEL_KEY = 'newbonk-map-chat-pixel'

function readPixelChat () {
  const current = localStorage.getItem(PIXEL_KEY)
  if (current != null) return current === '1'
  const legacy = sessionStorage.getItem(LEGACY_PIXEL_KEY)
  if (legacy != null) {
    localStorage.setItem(PIXEL_KEY, legacy)
    sessionStorage.removeItem(LEGACY_PIXEL_KEY)
    return legacy === '1'
  }
  return false
}

const [pixelChat, setPixelChatSignal] = createSignal(readPixelChat())

export { pixelChat }

export function setPixelChat (on: boolean) {
  setPixelChatSignal(on)
  localStorage.setItem(PIXEL_KEY, on ? '1' : '0')
}
