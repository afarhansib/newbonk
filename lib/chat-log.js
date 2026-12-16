'use strict'

const fs = require('fs')
const path = require('path')

function formatTextPacket (packet) {
  const type = packet.type
  const name = String(packet.source_name || '').trim()
  const original = String(packet.message || '')
  const raw = original.replace(/^(?:§[0-9a-fk-or])+/i, '').trim()

  // Some servers mark a rawtext JSON message as needing translation. The text
  // is inside the JSON, so that has to be read before the key lookup.
  if (raw.startsWith('{')) {
    const parsed = parseJsonChat(raw)
    if (parsed) return withSpeaker(type, name, (leadingCodes(original) + parsed).trim())
  }

  const key = translationKey(raw)
  const isTranslation = type === 'translation' || type === 'popup' || type === 'jukebox_popup' || packet.needs_translation
  if (isTranslation || translations[key]) {
    const line = translateLine(original, packet.parameters)
    if (line) return withSpeaker(type, name, line)
  }

  const body = original.trim()
  if (!body) return null
  return withSpeaker(type, name, body)
}

function withSpeaker (type, name, body) {
  if (type === 'whisper' && name) return `${name} whispers: ${body}`
  if ((type === 'chat' || type === 'announcement') && name) return `<${name}> ${body}`
  return body
}

const JSON_COLORS = {
  black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3',
  dark_red: '4', dark_purple: '5', gold: '6', gray: '7',
  dark_gray: '8', blue: '9', green: 'a', aqua: 'b',
  red: 'c', light_purple: 'd', yellow: 'e', white: 'f'
}

function colorCode (color) {
  const value = String(color || '').trim().toLowerCase()
  if (JSON_COLORS[value]) return '§' + JSON_COLORS[value]
  if (value === 'minecoin_gold') return '§#ddd605'
  if (/^#[0-9a-f]{6}$/i.test(value)) return '§' + value
  return ''
}

function stylePrefix (node) {
  let prefix = colorCode(node.color)
  if (node.obfuscated) prefix += '§k'
  if (node.bold) prefix += '§l'
  if (node.strikethrough) prefix += '§m'
  if (node.underlined) prefix += '§n'
  if (node.italic) prefix += '§o'
  return prefix
}

function leadingCodes (value) {
  const match = String(value || '').match(/^(?:§[0-9a-fk-or])+/i)
  return match ? match[0] : ''
}

function parseJsonChat (raw) {
  if (!raw || raw[0] !== '{') return null
  try {
    return flattenJsonText(JSON.parse(raw)).trim() || null
  } catch {
    return null
  }
}

// Bedrock's language file is not shipped with bedrock-protocol. This is the
// vanilla en_US list the real client uses.
const LANG_URL = 'https://raw.githubusercontent.com/ZtechNetwork/MCBVanillaResourcePack/refs/heads/master/texts/en_US.lang'
let translations = Object.create(null)

function parseLang (text) {
  const map = Object.create(null)
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line || line.startsWith('#') || line.startsWith('//')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    if (!key) continue
    map[key] = line.slice(eq + 1).replace(/\\n/g, '\n')
  }
  return map
}

function langPath (projectRoot) {
  return path.join(projectRoot || process.cwd(), 'data', 'lang', 'en_US.lang')
}

function useLangFile (projectRoot) {
  const file = langPath(projectRoot)
  if (!fs.existsSync(file)) return false
  translations = parseLang(fs.readFileSync(file, 'utf8'))
  return Object.keys(translations).length > 0
}

async function loadVanillaLang (projectRoot, log = () => {}) {
  if (Object.keys(translations).length > 100) return translations
  if (!useLangFile(projectRoot)) {
    const response = await fetch(LANG_URL, { signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new Error(`language file HTTP ${response.status}`)
    const text = await response.text()
    const file = langPath(projectRoot)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
    translations = parseLang(text)
  }
  log(`Vanilla language: ${Object.keys(translations).length} lines`)
  return translations
}

function translationKey (value) {
  return String(value || '').replace(/§./g, '').replace(/^%+/, '').trim()
}

function translateLine (key, parameters) {
  const style = leadingCodes(key)
  const args = (parameters || []).map(parameterText).filter((item) => item != null && item !== '')
  const clean = translationKey(key)
  const template = translations[clean]
  if (!template) {
    if (args.length) return [String(key || ''), ...args].join(' ')
    return String(key || '').trim() || null
  }
  const line = applyTemplate(template, args)
  return (style + line).replace(/ +/g, ' ').trim()
}

function applyTemplate (template, args) {
  let index = 0
  return template
    .replace(/%%/g, '\u0000')
    .replace(/%(?:(\d+)\$)?[a-z]/gi, (_, n) => {
      const at = n ? Number(n) - 1 : index++
      return args[at] ?? ''
    })
    .replace(/\u0000/g, '%')
}

function parameterText (item) {
  if (typeof item === 'string') {
    const trimmed = item.trim()
    if (trimmed.startsWith('{')) {
      try {
        const parsed = flattenJsonText(JSON.parse(trimmed))
        if (parsed) return translateIfKey(parsed)
      } catch { /* the parameter is ordinary text */ }
    }
    return translateIfKey(item)
  }
  return translateIfKey(flattenJsonText(item))
}

function translateIfKey (text) {
  const key = translationKey(text)
  if (!key || !translations[key]) return text
  return translateLine(text, [])
}

function flattenJsonText (node) {
  if (node == null) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(flattenJsonText).join('')
  if (typeof node !== 'object') return ''

  if (Array.isArray(node.rawtext)) return flattenJsonText(node.rawtext)
  let inner = ''
  if (node.text != null) inner += flattenJsonText(node.text)
  if (node.translate) inner += translateLine(node.translate, node.with) || ''
  if (node.extra) inner += flattenJsonText(node.extra)
  const prefix = stylePrefix(node)
  if (!prefix || !inner) return inner
  return prefix + inner + '§r'
}

function attachChatLog (client, { log = console.log, projectRoot = process.cwd() } = {}) {
  if (process.env.CHAT_LOG === 'false') return

  let stream
  const target = process.env.CHAT_LOG
  if (target && target !== '1' && target !== 'true') {
    const filePath = path.isAbsolute(target) ? target : path.join(projectRoot, target)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    stream = fs.createWriteStream(filePath, { flags: 'a' })
    log(`Chat log file: ${filePath}`)
  } else if (target === '1' || target === 'true') {
    const filePath = path.join(projectRoot, 'data', 'chat.log')
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    stream = fs.createWriteStream(filePath, { flags: 'a' })
    log(`Chat log file: ${filePath}`)
  }

  client.on('text', (packet) => {
    const body = formatTextPacket(packet)
    if (!body) return
    const line = `${new Date().toISOString()} [${packet.type}] ${body}`
    log(`[chat] ${body}`)
    if (stream) stream.write(line + '\n')
  })

  client.on('close', () => {
    if (stream) stream.end()
  })
}

const BUILTIN_TRANSLATIONS = {
  'raid.name': 'Raid',
  'raid.progress': 'Mobs remaining:',
  'raid.victory': 'Victory',
  'raid.defeat': 'Defeat',
  'raid.expiry': 'A raid has expired',
  'entity.wither.name': 'Wither',
  'entity.ender_dragon.name': 'Ender Dragon'
}

function lookupTranslation (cleanKey) {
  return translations[cleanKey] || BUILTIN_TRANSLATIONS[cleanKey] || null
}

function translateInlineText (value) {
  const clean = String(value || '').replace(/§[0-9a-fk-or]/gi, '').trim()
  if (!clean) return ''
  if (clean.startsWith('{')) {
    try {
      const parsed = flattenJsonText(JSON.parse(clean))
      if (parsed) return translateInlineText(parsed)
    } catch { /* plain text */ }
  }
  const wholeKey = clean.replace(/^%+/, '')
  const wholeHit = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/i.test(wholeKey) ? lookupTranslation(wholeKey) : null
  if (wholeHit) {
    return applyTemplate(wholeHit, []).replace(/ +/g, ' ').trim()
  }
  return clean
    .replace(/%([a-z0-9_]+(?:\.[a-z0-9_]+)+)/gi, (match, key) => {
      const hit = lookupTranslation(key)
      return hit ? applyTemplate(hit, []) : match
    })
    .replace(/ +/g, ' ')
    .trim()
}

module.exports = { attachChatLog, formatTextPacket, flattenJsonText, translateLine, translateInlineText, loadVanillaLang }
