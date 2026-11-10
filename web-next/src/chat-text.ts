import { GLYPH_PX, glyphCell, glyphKnown } from './glyphs'

const MC_COLORS: Record<string, string> = {
  0: '#000000', 1: '#0000aa', 2: '#00aa00', 3: '#00aaaa',
  4: '#aa0000', 5: '#aa00aa', 6: '#ffaa00', 7: '#aaaaaa',
  8: '#555555', 9: '#5555ff', a: '#55ff55', b: '#55ffff',
  c: '#ff5555', d: '#ff55ff', e: '#ffff55', f: '#ffffff'
}

interface Style {
  color: string
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  magic: boolean
}

function blankStyle (): Style {
  return { color: '', bold: false, italic: false, underline: false, strike: false, magic: false }
}

function scramble (text: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let out = ''
  for (const ch of text) {
    if (ch === ' ' || ch === '\n') out += ch
    else out += alphabet[Math.floor(Math.random() * alphabet.length)]
  }
  return out
}

function readMcHex (text: string, start: number) {
  let hex = ''
  let i = start
  for (let n = 0; n < 6; n++) {
    if (text[i] !== '§' || !/[0-9a-f]/i.test(text[i + 1] || '')) return null
    hex += text[i + 1]
    i += 2
  }
  return { hex, end: i }
}

function appendRun (parent: HTMLElement, text: string, style: Style) {
  if (!text) return
  const run = document.createElement('span')
  run.textContent = style.magic ? scramble(text) : text
  if (style.magic) run.className = 'mc-magic'
  if (style.color) {
    run.style.color = style.color
    run.classList.add('mc-color')
  }
  if (style.bold) run.classList.add('mc-bold')
  if (style.italic) run.classList.add('mc-italic')
  const lines = []
  if (style.underline) lines.push('underline')
  if (style.strike) lines.push('line-through')
  if (lines.length) run.style.textDecoration = lines.join(' ')
  parent.append(run)
}

function appendGlyph (parent: HTMLElement, code: number) {
  const glyph = glyphCell(code)
  if (glyph) {
    const mark = document.createElement('img')
    mark.className = 'glyph'
    mark.alt = ''
    mark.draggable = false
    mark.src = glyph.url
    mark.width = glyph.width * 2
    mark.height = GLYPH_PX
    parent.append(mark)
    return
  }
  if (!glyphKnown(code)) parent.append(document.createTextNode(String.fromCodePoint(code)))
}

export function paintChat (parent: HTMLElement, text: string) {
  parent.replaceChildren()
  let style = blankStyle()
  let buf = ''
  let i = 0
  const flush = () => {
    if (!buf) return
    appendRun(parent, buf, style)
    buf = ''
  }
  while (i < text.length) {
    if (text[i] === '§' && i + 1 < text.length) {
      const code = text[i + 1].toLowerCase()
      if (code === 'x') {
        const hex = readMcHex(text, i + 2)
        if (hex) {
          flush()
          style = { ...blankStyle(), color: '#' + hex.hex }
          i = hex.end
          continue
        }
      }
      if (code === '#' && /^[0-9a-f]{6}$/i.test(text.slice(i + 2, i + 8))) {
        flush()
        style = { ...blankStyle(), color: '#' + text.slice(i + 2, i + 8) }
        i += 8
        continue
      }
      if (MC_COLORS[code] || 'klmnor'.includes(code)) {
        flush()
        if (MC_COLORS[code]) style = { ...blankStyle(), color: MC_COLORS[code] }
        else if (code === 'r') style = blankStyle()
        else if (code === 'l') style = { ...style, bold: true }
        else if (code === 'o') style = { ...style, italic: true }
        else if (code === 'n') style = { ...style, underline: true }
        else if (code === 'm') style = { ...style, strike: true }
        else style = { ...style, magic: true }
        i += 2
        continue
      }
    }
    const cp = text.codePointAt(i) || 0
    if (cp >= 0xE000 && cp <= 0xF8FF) {
      flush()
      appendGlyph(parent, cp)
      i += cp > 0xFFFF ? 2 : 1
      continue
    }
    buf += text[i]
    i++
  }
  flush()
}

export function formatTime (iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}
