'use strict'

const fs = require('fs')
const path = require('path')
const { formatTextPacket, translateLine } = require('./chat-log')
const { sendChat, sendCommand } = require('./chat-send')
const { createFarmTally } = require('./farm-tally')
const { createChunkStore } = require('./chunk-store')
const { normalizePrefix, normalizeMark } = require('./bot-settings')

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

function dimensionNumber (name) {
  if (name === 'nether') return 1
  if (name === 'end') return 2
  return 0
}

function num (value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function createDashboardState ({ username = '', host = '', port = 0, projectRoot = '', settings = null } = {}) {
  let shownName = username
  const players = new Map()
  const byRuntime = new Map()
  const chat = []
  const chatFile = projectRoot ? path.join(projectRoot, 'data', 'dashboard-chat.json') : ''
  const sessionFile = projectRoot ? path.join(projectRoot, 'data', 'dashboard-session.json') : ''
  const farm = createFarmTally({
    file: projectRoot ? path.join(projectRoot, 'data', 'farm-stats.json') : ''
  })
  const chunks = createChunkStore({
    directory: projectRoot ? path.join(projectRoot, 'data', 'chunks') : '',
    log: (...args) => chatLog(...args)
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
  let controlInfo = () => ({ desired: 'running' })
  let logTail = () => []
  let simRadius = null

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
        hasPosition: false,
        xuid: '',
        platformChatId: '',
        marks: []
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

  function publicSettings () {
    const current = settings ? settings.get() : { master: '', prefix: '!', xuid: '', platformChatId: '', marks: [] }
    const marks = current.marks || []
    return {
      master: current.master || '',
      prefix: current.prefix || '!',
      linked: Boolean(current.xuid || current.platformChatId),
      chatName: marks.some((mark) => mark && mark !== current.master)
    }
  }

  function fail (statusCode, message) {
    const err = new Error(message)
    err.status = statusCode
    throw err
  }

  const notedMarks = new Set()

  function marksFromMetadata (metadata) {
    const found = []
    for (const entry of metadata || []) {
      if (!entry || (entry.key !== 'nametag' && entry.key !== 'filtered_name')) continue
      const mark = normalizeMark(entry.value)
      if (mark && !found.includes(mark)) found.push(mark)
    }
    return found
  }

  function applyMarks (row, metadata) {
    const found = marksFromMetadata(metadata)
    if (!found.length || !row) return
    row.marks = found
    const custom = found.filter((mark) => mark !== row.name)
    const note = row.name + '\n' + custom.join('\n')
    if (custom.length && !notedMarks.has(note) && notedMarks.size < 40) {
      notedMarks.add(note)
      log(`Chat name for ${row.name}: ${custom.map((mark) => JSON.stringify(mark)).join(' ')}`)
    }
    absorbIdentity(row)
  }

  function absorbIdentity (row) {
    if (!settings || !row?.name) return
    const current = settings.get()
    if (!current.master || row.name !== current.master) return
    if (settings.link(row.xuid, row.platformChatId, row.marks)) {
      const custom = (row.marks || []).filter((mark) => mark !== row.name)
      log(custom.length
        ? `Chat master "${row.name}" chat name ${custom.map((mark) => JSON.stringify(mark)).join(' ')}`
        : `Chat master "${row.name}" linked from the player list`)
    }
  }

  function setMasterById (id) {
    if (!settings) fail(500, 'Commands are not available')
    const row = players.get(asId(id) || '')
    if (!row) fail(404, 'That player is not on the list')
    const name = String(row.name || '').trim()
    if (!name || name === 'Player') fail(400, 'That player has no gamertag yet')
    settings.replace({
      master: name,
      xuid: row.xuid || '',
      platformChatId: row.platformChatId || '',
      prefix: settings.get().prefix,
      marks: row.marks || []
    })
    log(`Chat master set to "${name}"${row.xuid || row.platformChatId ? ' (Xbox id saved)' : ''}`)
    return publicSettings()
  }

  function clearMaster () {
    if (!settings) fail(500, 'Commands are not available')
    settings.replace({ master: '', xuid: '', platformChatId: '', prefix: settings.get().prefix, marks: [] })
    log('Chat master cleared')
    return publicSettings()
  }

  function saveCommands ({ master, prefix } = {}) {
    if (!settings) fail(500, 'Commands are not available')
    const name = String(master || '').trim().slice(0, 64)
    const nextPrefix = normalizePrefix(prefix, '')
    let xuid = ''
    let platformChatId = ''
    let marks = []
    const current = settings.get()
    if (name && name === current.master) {
      xuid = current.xuid
      platformChatId = current.platformChatId
      marks = current.marks
    }
    if (name) {
      for (const row of players.values()) {
        if (row.name !== name) continue
        if (row.xuid) xuid = row.xuid
        if (row.platformChatId) platformChatId = row.platformChatId
        if (row.marks?.length) marks = row.marks
        break
      }
    }
    settings.replace({ master: name, xuid, platformChatId, prefix: nextPrefix, marks })
    log(`Chat commands saved: master "${name || 'nobody'}" prefix "${nextPrefix}"`)
    return publicSettings()
  }

  function snapshot () {
    const self = status === 'online' ? readPose() : null
    const masterName = settings ? settings.get().master : ''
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
        distance,
        master: Boolean(masterName && row.name === masterName)
      })
    }
    list.sort((a, b) => {
      if (a.hasPosition !== b.hasPosition) return a.hasPosition ? -1 : 1
      if (a.distance == null) return 1
      if (b.distance == null) return -1
      return a.distance - b.distance
    })
    if (self) {
      list.unshift({
        id: selfId || 'self',
        name: shownName || 'You',
        x: self.x,
        y: self.y,
        z: self.z,
        color: null,
        source: 'self',
        hidden: false,
        hasPosition: true,
        distance: 0,
        self: true
      })
    }

    return {
      status,
      username: shownName,
      host,
      port,
      worldName,
      dimension,
      gamemode,
      seed,
      health: status === 'online' ? health : null,
      maxHealth,
      onlineSince,
      lastDisconnect,
      farm: farm.snapshot(),
      terrainRev: chunks.revision,
      chunkRadius: status === 'online' ? simRadius : null,
      self,
      players: list,
      settings: publicSettings(),
      chat: chat.slice(),
      control: controlInfo(),
      logs: logTail(),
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
      chunks.setSeed(seed)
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
      const tickRange = Number(packet.server_chunk_tick_range)
      if (Number.isFinite(tickRange) && tickRange >= 0 && tickRange <= 96) {
        simRadius = Math.round(tickRange)
        log(`Simulation distance: ${simRadius} chunks`)
      }
    })

    const asked = new Set()
    const requestQueue = []
    let requestTimer = null
    let loggedReply = false
    let loggedColumn = false

    function pumpRequests () {
      const job = requestQueue.shift()
      if (!job) {
        requestTimer = null
        return
      }
      const minY = job.dimension === 0 ? -4 : 0
      const maxY = Number.isFinite(job.highest) && job.highest >= minY ? job.highest : minY + 15
      const requests = []
      for (let y = minY; y <= maxY && requests.length < 32; y++) requests.push({ x: 0, y, z: 0 })
      try {
        client.queue('subchunk_request', {
          dimension: job.dimension,
          requests,
          origin: { x: job.x, y: 0, z: job.z }
        })
      } catch (err) {
        log(`Terrain request failed: ${err.message}`)
      }
      requestTimer = setImmediate(pumpRequests)
    }

    on(client, 'level_chunk', (packet) => {
      const count = Number(packet.sub_chunk_count)
      if (Number.isInteger(count) && count > 0) {
        chunks.ingest(packet)
        return
      }
      const cx = Number(packet.x)
      const cz = Number(packet.z)
      const dimensionId = Number(packet.dimension) || 0
      const id = `${dimensionId}:${cx}:${cz}`
      if (!Number.isInteger(cx) || !Number.isInteger(cz) || asked.has(id)) return
      if (!loggedColumn) {
        loggedColumn = true
        log(`Terrain column ${cx},${cz} highest=${packet.highest_subchunk_count}`)
      }
      asked.add(id)
      requestQueue.push({
        dimension: dimensionId,
        x: cx,
        z: cz,
        highest: Number(packet.highest_subchunk_count)
      })
      if (!requestTimer) pumpRequests()
    })

    on(client, 'subchunk', (packet) => {
      const origin = packet.origin || {}
      const dimensionId = Number(packet.dimension) || 0
      const entries = packet.entries || []
      if (!loggedReply && entries.length) {
        loggedReply = true
        const entry = entries[0]
        const bytes = entry.payload && entry.payload.length != null ? entry.payload.length : 0
        log(`Terrain reply ${entry.result} at ${origin.x},${origin.y},${origin.z} + ${entry.dx},${entry.dy},${entry.dz} bytes=${bytes} entries=${entries.length}`)
      }
      for (const entry of entries) {
        if (entry.result !== 'success') continue
        chunks.ingestSubChunk(
          dimensionId,
          Number(origin.x) + Number(entry.dx || 0),
          Number(origin.z) + Number(entry.dz || 0),
          Number(origin.y) + Number(entry.dy || 0),
          entry.payload
        )
      }
    })

    function paintAt (position, runtimeId, layer) {
      if (!position) return
      chunks.paintBlock(dimensionNumber(dimension), position.x, position.y, position.z, runtimeId, layer)
    }

    on(client, 'update_block', (packet) => {
      paintAt(packet.position, packet.block_runtime_id, packet.layer)
    })

    on(client, 'update_block_synced', (packet) => {
      paintAt(packet.position, packet.block_runtime_id, packet.layer)
    })

    on(client, 'update_subchunk_blocks', (packet) => {
      for (const block of [...(packet.blocks || []), ...(packet.extra || [])]) {
        paintAt(block.position, block.runtime_id, 0)
      }
    })

    on(client, 'chunk_radius_update', (packet) => {
      const radius = Number(packet.chunk_radius)
      if (!Number.isFinite(radius) || radius < 0 || radius > 96) return
      log(`View distance: ${Math.round(radius)} chunks`)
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
        if (record.xbox_user_id) row.xuid = String(record.xbox_user_id)
        if (record.platform_chat_id) row.platformChatId = String(record.platform_chat_id)
        absorbIdentity(row)
        const color = colorFromArgb(record.player_color)
        if (color) row.color = color
      }
    })

    on(client, 'add_player', (packet) => {
      if (isSelf(packet.unique_id, packet.runtime_id)) return
      const row = ensure(packet.unique_id)
      if (!row) return
      if (packet.username) row.name = plain(packet.username) || row.name
      absorbIdentity(row)
      applyMarks(row, packet.metadata)
      linkRuntime(row, packet.runtime_id)
      place(row, packet.position, 'near')
    })

    on(client, 'set_entity_data', (packet) => {
      const row = rowByRuntime(packet.runtime_entity_id)
      if (!row) return
      applyMarks(row, packet.metadata)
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
      clearTimeout(requestTimer)
      requestQueue.length = 0
      if (clientRef === client) clientRef = null
      status = 'offline'
      onlineSince = null
      simRadius = null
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
    simRadius = null
    players.clear()
    byRuntime.clear()
  }

  function terrainImage (cx, cz, sx, sz) {
    return chunks.image(dimensionNumber(dimension), cx, cz, sx, sz)
  }

  function setUsername (name) {
    const next = String(name || '').trim()
    if (!next) return
    shownName = next
  }

  function setPanel ({ control, logs } = {}) {
    if (control) controlInfo = control
    if (logs) logTail = logs
  }

  return { attach, setStatus, snapshot, formatSeed, sendLine, note, markDisconnect, terrainImage, setPanel, setUsername, setMasterById, clearMaster, saveCommands }
}

module.exports = { createDashboardState, formatSeed }
