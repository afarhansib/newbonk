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
  if (isTranslation || TRANSLATIONS[key]) {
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

// Bedrock's own language file is not in bedrock-protocol. These are the vanilla
// en_US lines the client uses for the keys this server sends.
const TRANSLATIONS = {
  'multiplayer.player.joined': '%s joined the game',
  'multiplayer.player.left': '%s left the game',
  'multiplayer.player.joined.realms': '%s joined the Realm',
  'multiplayer.player.left.realms': '%s left the Realm',
  'multiplayer.player.joined.renamed': '%s (formerly known as %s) joined the game',
  'multiplayer.player.joined.realms.renamed': '%s (formerly known as %s) joined the Realm',
  'multiplayer.player.changeToSkin': '%s has changed their skin.',
  'chat.type.sleeping': '%s is sleeping in a bed. To skip to dawn, %s more players need to sleep in beds at the same time.',
  'chat.type.text': '<%s> %s',
  'death.attack.arrow': '%1$s was shot by %2$s',
  'death.attack.arrow.item': '%1$s was shot by %2$s using %3$s',
  'entity.skeleton.name': 'Skeleton'
}

function translationKey (value) {
  return String(value || '').replace(/§./g, '').replace(/^%+/, '').trim()
}

function translateLine (key, parameters) {
  const style = leadingCodes(key)
  const args = (parameters || []).map(parameterText).filter((item) => item != null && item !== '')
  const clean = translationKey(key)
  const template = TRANSLATIONS[clean]
  if (!template) {
    if (args.length) return [String(key || ''), ...args].join(' ')
    return String(key || '').trim() || null
  }
  let index = 0
  const line = template.replace(/%(?:(\d+)\$)?s/g, (_, n) => {
    const at = n ? Number(n) - 1 : index++
    return args[at] ?? ''
  })
  return (style + line).replace(/ +/g, ' ').trim()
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
  if (!key || !TRANSLATIONS[key]) return text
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

module.exports = { attachChatLog, formatTextPacket, flattenJsonText, translateLine }
