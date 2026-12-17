import { createSignal } from 'solid-js'

export type ThemeMode = 'system' | 'light' | 'dark'

const PIXEL_KEY = 'newbonk-chat-pixel'
const LEGACY_PIXEL_KEY = 'newbonk-map-chat-pixel'
const THEME_KEY = 'newbonk-theme'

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

function readThemeMode (): ThemeMode {
  const raw = localStorage.getItem(THEME_KEY)
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
  return 'system'
}

function applyThemeMode (mode: ThemeMode) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (mode === 'system') {
    delete root.dataset.theme
  } else {
    root.dataset.theme = mode
  }
}

const [pixelChat, setPixelChatSignal] = createSignal(readPixelChat())
const [themeMode, setThemeModeSignal] = createSignal<ThemeMode>(readThemeMode())
applyThemeMode(themeMode())

export { pixelChat, themeMode }

export function setPixelChat (on: boolean) {
  setPixelChatSignal(on)
  localStorage.setItem(PIXEL_KEY, on ? '1' : '0')
}

export function setThemeMode (mode: ThemeMode) {
  setThemeModeSignal(mode)
  localStorage.setItem(THEME_KEY, mode)
  applyThemeMode(mode)
}
