import { createSignal } from 'solid-js'
import { token } from './store'
import type { GlyphPage } from './types'

export interface GlyphCell {
  url: string
  width: number
  height: number
}

const GLYPH_SCALE = 2
export const GLYPH_PX = 16 * GLYPH_SCALE

const [glyphRev, setGlyphRev] = createSignal(0)
const sheets = new Map<string, { url: string; cells: Array<GlyphCell | null> | null }>()
let pages = new Map<string, GlyphPage>()
let key = ''

export { glyphRev }

export function applyGlyphPages (list: GlyphPage[] = []) {
  const next = list.map((page) => page.page + ':' + page.columns + 'x' + page.rows).join(',')
  if (next === key) return
  key = next
  pages = new Map()
  sheets.clear()
  for (const page of list) {
    const id = String(page.page).toUpperCase()
    pages.set(id, page)
    loadSheet(id, page)
  }
}

function glyphUrl (page: string) {
  const entry = pages.get(page)
  if (!entry) return ''
  const value = token()
  if (!value) return entry.url
  const join = entry.url.includes('?') ? '&' : '?'
  return entry.url + join + 'token=' + encodeURIComponent(value)
}

function loadSheet (page: string, entry: GlyphPage) {
  const url = glyphUrl(page)
  if (!url) return
  const job = { url, cells: null as Array<GlyphCell | null> | null }
  sheets.set(page, job)
  const image = new Image()
  image.onload = () => {
    if (sheets.get(page) !== job) return
    job.cells = sliceGlyphSheet(image, entry.columns || 16, entry.rows || 16)
    setGlyphRev((n) => n + 1)
  }
  image.onerror = () => {
    if (sheets.get(page) !== job) return
    job.cells = []
    setGlyphRev((n) => n + 1)
  }
  image.src = url
}

export function glyphCell (code: number): GlyphCell | null {
  const page = (code >> 8).toString(16).toUpperCase().padStart(2, '0')
  const cell = code & 0xff
  const sheet = sheets.get(page)
  return sheet?.cells?.[cell] || null
}

export function glyphKnown (code: number) {
  const page = (code >> 8).toString(16).toUpperCase().padStart(2, '0')
  return pages.has(page) || Boolean(sheets.get(page)?.cells)
}

function sliceGlyphSheet (image: HTMLImageElement, columns: number, rows: number) {
  const cellW = Math.floor(image.width / columns)
  const cellH = Math.floor(image.height / rows)
  if (!cellW || !cellH) return []
  const sheet = document.createElement('canvas')
  sheet.width = image.width
  sheet.height = image.height
  const ctx = sheet.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(image, 0, 0)
  const pixels = ctx.getImageData(0, 0, image.width, image.height).data
  const band = Math.min(16, cellH)
  const bandTop = Math.floor((cellH - band) / 2)
  const glyphs: Array<GlyphCell | null> = []
  for (let index = 0; index < columns * rows; index++) {
    const column = index % columns
    const row = Math.floor(index / columns)
    const x0 = column * cellW
    const y0 = row * cellH + bandTop
    let left = -1
    let right = -1
    for (let x = 0; x < cellW; x++) {
      let ink = false
      for (let y = 0; y < band; y++) {
        if (pixels[((y0 + y) * image.width + (x0 + x)) * 4 + 3] > 0) {
          ink = true
          break
        }
      }
      if (!ink) continue
      if (left < 0) left = x
      right = x
    }
    if (left < 0) {
      glyphs.push(null)
      continue
    }
    const width = right - left + 1
    const glyph = document.createElement('canvas')
    glyph.width = width
    glyph.height = band
    glyph.getContext('2d')!.drawImage(sheet, x0 + left, y0, width, band, 0, 0, width, band)
    glyphs.push({ url: glyph.toDataURL(), width, height: band })
  }
  return glyphs
}
