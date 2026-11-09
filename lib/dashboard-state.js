'use strict'

const fs = require('fs')
const path = require('path')
const { formatTextPacket, translateLine } = require('./chat-log')
const { sendChat, sendCommand } = require('./chat-send')
const { createFarmTally } = require('./farm-tally')

const CHAT_LIMIT = 10000
const FALLBACK_COLORS = ['#89d7a6', '#ffb4a8', '#d0bcff', '#ffd180', '#82b1ff', '#f48fb1', '#80deea', '#e6ee9c']

/**
 * World seed from start_game is an unsigned 64-bit. `/seed` prints the signed form.
 * @param {bigint | number | string | null | undefined} value
 * @returns {string | null}
 */
function formatSeed (value) {
  if (value == null || value === '') return null
  let bits
  try {
    if (typeof value === 'bigint') bits = value
    else if (value && typeof value.valueOf === 'function' && typeof value.valueOf() === 'bigint') bits = value.valueOf()
    else bits = BigInt(value)
  } catch {
    return null
  }
  const mask = (1n << 64n) - 1n
  bits &= mask
  if (bits >= 1n << 63n) bits -= 1n << 64n
  return bits.toString()
}

function asId (value) {
  if (value == null || value === '') return null
  try {
    return BigInt(value).toString()
  } catch {
    return String(value)
  }
}

function joinLeaveName (text, packet, joined, left) {
  if (packet.parameters && packet.parameters.length) return text
  const key = String(packet.message || '')
  if (/player\.left/.test(key) && left) return `${left} left the game`
  if (/player\.joined/.test(key) && joined) return `${joined} joined the game`
  return text
}

function plain (value) {
  return String(value ?? '').replace(/§./g, '').slice(0, 500)
}

function colorFromArgb (value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  const rgb = (n >>> 0) & 0xffffff
  if (rgb === 0) return null
  return '#' + rgb.toString(16).padStart(6, '0')
}

function fallbackColor (id) {
  let hash = 0
  const key = String(id)
  for (let i = 0; i < key.length; i++) hash = (hash * 33 + key.charCodeAt(i)) >>> 0
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length]
}

function num (value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function createDashboardState ({ username = '', host = '', port = 0, projectRoot = '' } = {}) {
  const players = new Map()
  const byRuntime = new Map()
  const chat = []
  const chatFile = projectRoot ? path.join(projectRoot, 'data', 'dashboard-chat.json') : ''
  const sessionFile = projectRoot ? path.join(projectRoot, 'data', 'dashboard-session.json') : ''
  const farm = createFarmTally({
    file: projectRoot ? path.join(projectRoot, 'data', 'farm-stats.json') : ''
  })

  let generation = 0
  let movement = null
  let log = () => {}
  let status = 'offline'
  let selfId = null
  let selfRuntime = null
  let worldName = ''
  let dimension = ''
  let gamemode = ''
  let seed = null
  let health = null
  let maxHealth = 20
  let onlineSince = null
  let lastDisconnect = ''
  let disconnectMarked = false
  let clientRef = null
  let playerEntityId = 0n
  let chatLog = console.log

  function rememberEntity (id) {
    try { playerEntityId = BigInt(id || 0) } catch { playerEntityId = 0n }
  }

  function saveChat () {
    if (!chatFile) return
    try {
      fs.mkdirSync(path.dirname(chatFile), { recursive: true })
      fs.writeFileSync(chatFile, JSON.stringify(chat))
    } catch (err) {
      chatLog(`Chat log save failed: ${err.message}`)
    }
  }

  function loadSession () {
    if (!sessionFile) return
    try {
      const saved = JSON.parse(fs.readFileSync(sessionFile, 'utf8'))
      if (saved.lastDisconnect) lastDisconnect = String(saved.lastDisconnect)
    } catch { /* first run has no session yet */ }
  }

  function saveSession () {
    if (!sessionFile) return
    try {
      fs.mkdirSync(path.dirname(sessionFile), { recursive: true })
      fs.writeFileSync(sessionFile, JSON.stringify({ lastDisconnect }))
    } catch (err) {
      chatLog(`Session save failed: ${err.message}`)
    }
  }

  function markDisconnect (reason, { fallback = false } = {}) {
    const text = String(reason || '').trim()
    if (!text) return
    if (fallback && disconnectMarked) return
    disconnectMarked = true
    onlineSince = null
    lastDisconnect = text
    saveSession()
  }

  function loadChat () {
    if (!chatFile) return
    try {
      const rows = JSON.parse(fs.readFileSync(chatFile, 'utf8'))
      if (!Array.isArray(rows)) return
      for (const row of rows.slice(-CHAT_LIMIT)) {
        if (row && row.text) chat.push(row)
      }
    } catch { /* first run has no log yet */ }
  }

  function pushChat (text, type = 'chat') {
    const line = String(text || '')
    if (!line) return
    chat.push({ at: new Date().toISOString(), type, text: line.slice(0, 800) })
    if (chat.length > CHAT_LIMIT) chat.shift()
    saveChat()
  }

  function note (text) {
    pushChat(`§7${text}`, 'session')
  }

  loadChat()
  loadSession()

  function sendLine (text) {
    const line = String(text || '').replace(/\r/g, '').trim()
    if (!line) {
      const error = new Error('Type a message first')
      error.status = 400
      throw error
    }
    if (line.length > 256) {
      const error = new Error('That is longer than 256 characters')
      error.status = 400
      throw error
    }
    if (!clientRef || status !== 'online') {
      const error = new Error('The bot is not in the game')
      error.status = 409
      throw error
    }
    if (line.startsWith('/')) {
      sendCommand(clientRef, line, playerEntityId)
      chatLog(`Command: ${line}`)
      pushChat(line)
      return 'command'
    }
    sendChat(clientRef, line)
    chatLog(`Say: ${line}`)
    return 'chat'
  }
  let lastJoinedName = ''
  let lastLeftName = ''
  let lastPose = null

  function isSelf (uniqueId, runtimeId) {
    const uid = asId(uniqueId)
    const rid = asId(runtimeId)
    if (uid && selfId && uid === selfId) return true
    if (rid && selfRuntime && rid === selfRuntime) return true
    return false
  }

  function forgetSelf () {
    if (!selfId) return
    const row = players.get(selfId)
    if (row?.runtimeId) byRuntime.delete(row.runtimeId)
    players.delete(selfId)
  }

  function ensure (uniqueId) {
    const id = asId(uniqueId)
    if (!id || isSelf(id, null)) return null
    let row = players.get(id)
    if (!row) {
      row = {
        id,
        runtimeId: null,
        name: 'Player',
        x: 0,
        y: 0,
        z: 0,
        color: null,
        source: 'list',
        hidden: false,
        hasPosition: false
      }
      players.set(id, row)
    }
    return row
  }

  function linkRuntime (row, runtimeId) {
    const rid = asId(runtimeId)
    if (!row || !rid || isSelf(row.id, rid)) return
    if (row.runtimeId && row.runtimeId !== rid) byRuntime.delete(row.runtimeId)
    row.runtimeId = rid
    byRuntime.set(rid, row.id)
  }

  function rowByRuntime (runtimeId) {
    const rid = asId(runtimeId)
    if (!rid || isSelf(null, rid)) return null
    const id = byRuntime.get(rid)
    return id ? players.get(id) || null : null
  }

  function place (row, position, source) {
    if (!row || !position) return
    row.x = num(position.x)
    row.y = num(position.y)
    row.z = num(position.z)
    row.hasPosition = true
    row.hidden = false
    row.source = source
  }

  function dropUnique (uniqueId) {
    const id = asId(uniqueId)
    if (!id) return
    const row = players.get(id)
    if (row?.runtimeId) byRuntime.delete(row.runtimeId)
    players.delete(id)
  }

  function dropUuid (uuid) {
    const key = String(uuid || '')
    if (!key) return
    for (const row of players.values()) {
      if (row.uuid === key) {
        dropUnique(row.id)
        return
      }
    }
  }

  function readPose () {
    try {
      const pose = movement?.getPose?.()
      if (!pose) return lastPose
      lastPose = {
        x: num(pose.x),
        y: num(pose.y),
        z: num(pose.z),
        yaw: num(pose.yaw),
        pitch: num(pose.pitch),
        onGround: Boolean(pose.onGround)
      }
      return lastPose
    } catch {
      return lastPose
    }
  }

  function snapshot () {
    const self = readPose()
    const list = []
    for (const row of players.values()) {
      if (isSelf(row.id, row.runtimeId)) continue
      let distance = null
      if (self && row.hasPosition) {
        distance = Math.hypot(row.x - self.x, row.y - self.y, row.z - self.z)
      }
      list.push({
        id: row.id,
        name: row.name,
        x: row.x,
        y: row.y,
        z: row.z,
        color: row.color || fallbackColor(row.id),
        source: row.source,
        hidden: row.hidden,
        hasPosition: row.hasPosition,
        distance
      })
    }
    list.sort((a, b) => {
      if (a.hasPosition !== b.hasPosition) return a.hasPosition ? -1 : 1
      if (a.distance == null) return 1
      if (b.distance == null) return -1
      return a.distance - b.distance
    })

    return {
      status,
      username,
      host,
      port,
      worldName,
      dimension,
      gamemode,
      seed,
      health,
      maxHealth,
      onlineSince,
      lastDisconnect,
      farm: farm.snapshot(),
      self,
      players: list,
      chat: chat.slice(),
      updatedAt: new Date().toISOString()
    }
  }

  function on (client, event, fn) {
    const gen = generation
    client.on(event, (packet) => {
      if (gen !== generation) return
      try {
        fn(packet)
      } catch (err) {
        log(`Dashboard ignored ${event}:`, err.message)
      }
    })
  }

  function attach (client, { movement: nextMovement, log: nextLog } = {}) {
    generation += 1
    movement = nextMovement || movement
    if (nextLog) {
      log = nextLog
      chatLog = nextLog
    }
    clientRef = client
    playerEntityId = 0n
    players.clear()
    byRuntime.clear()
    selfId = null
    selfRuntime = null
    health = null
    maxHealth = 20

    on(client, 'start_game', (packet) => {
      selfId = asId(packet.entity_id)
      selfRuntime = asId(packet.runtime_entity_id)
      rememberEntity(packet.entity_id)
      forgetSelf()
      worldName = plain(packet.world_name)
      dimension = plain(packet.dimension)
      gamemode = plain(packet.player_gamemode)
      seed = formatSeed(packet.seed)
      if (seed === '0') log('World seed from start_game: 0 (server may be withholding it)')
      else if (seed != null) log(`World seed from start_game: ${seed}`)
      if (packet.player_position) {
        lastPose = {
          x: num(packet.player_position.x),
          y: num(packet.player_position.y),
          z: num(packet.player_position.z),
          yaw: num(packet.rotation?.y),
          pitch: num(packet.rotation?.x),
          onGround: true
        }
      }
    })

    on(client, 'spawn', () => {
      status = 'online'
      onlineSince = new Date().toISOString()
      disconnectMarked = false
    })

    on(client, 'set_health', (packet) => {
      health = num(packet.health, health)
    })

    on(client, 'update_attributes', (packet) => {
      if (isSelf(null, packet.runtime_entity_id)) {
        for (const attr of packet.attributes || []) {
          if (!String(attr.name || '').includes('health')) continue
          health = num(attr.current, health)
          maxHealth = num(attr.max, maxHealth) || 20
        }
        return
      }
      if (farm.healthReachedZero(packet)) farm.kill(packet.runtime_entity_id)
    })

    on(client, 'add_entity', (packet) => {
      if (isSelf(packet.unique_id, packet.runtime_id)) return
      farm.remember(packet)
    })

    on(client, 'entity_event', (packet) => {
      const event = packet.event_id || packet.event
      if (event !== 'death_animation') return
      if (isSelf(null, packet.runtime_entity_id)) return
      farm.kill(packet.runtime_entity_id)
    })

    on(client, 'player_list', (packet) => {
      for (const record of packet.records || []) {
        if (record.type === 'remove') {
          const uuid = String(record.uuid || '')
          const existing = [...players.values()].find((row) => row.uuid === uuid)
          if (existing?.name) lastLeftName = existing.name
          dropUuid(record.uuid)
          continue
        }
        const row = ensure(record.entity_unique_id)
        if (!row) continue
        row.uuid = String(record.uuid || '')
        if (record.username) {
          row.name = plain(record.username) || row.name
          lastJoinedName = row.name
        }
        const color = colorFromArgb(record.player_color)
        if (color) row.color = color
      }
    })

    on(client, 'add_player', (packet) => {
      if (isSelf(packet.unique_id, packet.runtime_id)) return
      const row = ensure(packet.unique_id)
      if (!row) return
      if (packet.username) row.name = plain(packet.username) || row.name
      linkRuntime(row, packet.runtime_id)
      place(row, packet.position, 'near')
    })

    on(client, 'move_player', (packet) => {
      const row = rowByRuntime(packet.runtime_id)
      if (!row) return
      place(row, packet.position, 'near')
    })

    on(client, 'move_entity', (packet) => {
      const row = rowByRuntime(packet.runtime_entity_id)
      if (!row) return
      place(row, packet.position, 'near')
    })

    on(client, 'player_location', (packet) => {
      if (isSelf(packet.entity_unique_id, null)) return
      const row = ensure(packet.entity_unique_id)
      if (!row) return
      if (packet.type === 'type_hide') {
        row.hidden = true
        return
      }
      if (packet.position) place(row, packet.position, row.source === 'near' ? 'near' : 'far')
    })

    on(client, 'remove_entity', (packet) => {
      farm.forget(packet.entity_id_self)
      dropUnique(packet.entity_id_self)
    })

    on(client, 'command_output', (packet) => {
      for (const row of packet.output || []) {
        const line = translateLine(row.message_id, row.parameters)
        if (line) pushChat(line)
      }
    })

    on(client, 'text', (packet) => {
      const text = joinLeaveName(formatTextPacket(packet), packet, lastJoinedName, lastLeftName)
      if (!text) return
      pushChat(text, packet.type || 'raw')
    })

    on(client, 'close', () => {
      if (clientRef === client) clientRef = null
      status = 'offline'
      onlineSince = null
      players.clear()
      byRuntime.clear()
      farm.clearSeen()
      farm.flush()
    })
  }

  function setStatus (next) {
    status = next
    if (next !== 'online') clientRef = null
    if (next === 'online') return
    // Drop listeners from the previous connection before its close event lands.
    generation += 1
    players.clear()
    byRuntime.clear()
  }

  return { attach, setStatus, snapshot, formatSeed, sendLine, note, markDisconnect }
}

module.exports = { createDashboardState, formatSeed }
