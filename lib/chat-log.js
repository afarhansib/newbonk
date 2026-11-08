'use strict'

const fs = require('fs')
const path = require('path')

function formatTextPacket (packet) {
  const type = packet.type
  const msg = packet.message
  const name = String(packet.source_name || '').replace(/§./g, '')

  switch (type) {
    case 'chat':
    case 'whisper':
    case 'announcement':
      if (name && msg) return `<${name}> ${msg}`
      return msg || null
    case 'json':
    case 'json_whisper':
    case 'json_announcement':
      return parseJsonChat(msg) || msg || null
    case 'raw':
    case 'system':
    case 'tip':
    case 'translation':
      return msg || null
    default:
      return msg || null
  }
}

function parseJsonChat (raw) {
  if (!raw || raw[0] !== '{') return null
  try {
    const data = JSON.parse(raw)
    return flattenJsonText(data)
  } catch {
    return null
  }
}

function flattenJsonText (node) {
  if (node == null) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(flattenJsonText).join('')
  if (typeof node === 'object') {
    if (node.text != null) {
      return flattenJsonText(node.text) + (node.extra ? flattenJsonText(node.extra) : '')
    }
    if (node.extra) return flattenJsonText(node.extra)
  }
  return ''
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

module.exports = { attachChatLog, formatTextPacket }
