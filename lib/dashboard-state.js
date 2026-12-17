'use strict'

const fs = require('fs')
const path = require('path')
const { formatTextPacket, translateLine, translateInlineText } = require('./chat-log')
const { sendChat, sendCommand } = require('./chat-send')
const { createFarmTally, mobName } = require('./farm-tally')
const { createChunkStore } = require('./chunk-store')
const { normalizePrefix, normalizeMark } = require('./bot-settings')
const { createChatStore, FEED: CHAT_FEED } = require('./chat-store')
const { createEntityReplayStore } = require('./entity-replay')
const { createRaidHistoryStore } = require('./raid-history')
const { findPath } = require('./pathfinder')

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

function classifyEntity (rawType) {
  const type = String(rawType || '').replace(/^minecraft:/, '').toLowerCase()
  if (type === 'item' || type === 'xp_orb') return 'item'
  if (/guardian|cod|salmon|squid|glow_squid|dolphin|tropical_fish|pufferfish|axolotl|turtle|tadpole|nautilus/.test(type)) return 'aquatic'
  if (/zombie|zombified_piglin|piglin|drowned|husk|skeleton|stray|bogged|creeper|spider|enderman|witch|slime|magma_cube|phantom|pillager|vindicator|evoker|ravager|vex|warden|blaze|ghast|hoglin|zoglin|wither|shulker|silverfish|endermite|breeze|creaking/.test(type)) return 'hostile'
  if (/villager|wandering_trader|iron_golem|snow_golem|allay|cow|sheep|pig|chicken|horse|donkey|mule|llama|cat|wolf|fox|bee|frog|camel|sniffer|armadillo|goat|panda|parrot|rabbit|strider/.test(type)) return 'passive'
  return 'other'
}

function isPlayerEntityType (rawType) {
  const type = String(rawType || '').toLowerCase()
  return type === 'minecraft:player' || type === 'player'
}

function createDashboardState ({ username = '', host = '', port = 0, projectRoot = '', settings = null } = {}) {
  let shownName = username
  const players = new Map()
  const byRuntime = new Map()
  const entities = new Map()
  const entityByUnique = new Map()
  const bossBars = new Map()
  const activeEffects = new Map()

  const EFFECT_NAMES = {
    1: 'Speed',
    2: 'Slowness',
    3: 'Haste',
    4: 'Mining Fatigue',
    5: 'Strength',
    6: 'Instant Health',
    7: 'Instant Damage',
    8: 'Jump Boost',
    9: 'Nausea',
    10: 'Regeneration',
    11: 'Resistance',
    12: 'Fire Resistance',
    13: 'Water Breathing',
    14: 'Invisibility',
    15: 'Blindness',
    16: 'Night Vision',
    17: 'Hunger',
    18: 'Weakness',
    19: 'Poison',
    20: 'Wither',
    21: 'Health Boost',
    22: 'Absorption',
    23: 'Saturation',
    24: 'Levitation',
    25: 'Fatal Poison',
    26: 'Conduit Power',
    27: 'Slow Falling',
    28: 'Bad Omen',
    29: 'Hero of the Village',
    30: 'Darkness',
    31: 'Trial Omen',
    32: 'Wind Charged',
    33: 'Weaving',
    34: 'Oozing',
    35: 'Infested',
    36: 'Raid Omen'
  }
  const OMEN_EFFECTS = new Set([28, 31, 36])
  const HARMFUL_EFFECTS = new Set([2, 4, 7, 9, 15, 17, 18, 19, 20, 24, 25, 30, 32, 33, 34, 35])
  const inst = String(process.env.BOT_INSTANCE || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
  const instSuffix = inst ? `.${inst}` : ''
  const sessionFile = projectRoot ? path.join(projectRoot, 'data', `dashboard-session${instSuffix}.json`) : ''
  const farm = createFarmTally({
    file: projectRoot ? path.join(projectRoot, 'data', `farm-stats${instSuffix}.json`) : ''
  })
  const chunks = createChunkStore({
    directory: projectRoot ? path.join(projectRoot, 'data', 'chunks') : '',
    log: (...args) => chatLog(...args)
  })

  let generation = 0
  let movement = null
  let inventoryRef = null
  let autoEatRef = null
  let raidFarmerRef = null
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
  let hunger = null
  let maxHunger = 20
  let onlineSince = null
  let lastDisconnect = ''
  let disconnectMarked = false
  let clientRef = null
  let playerEntityId = 0n
  let chatLog = console.log
  let controlInfo = () => ({ desired: 'running' })
  let logTail = () => []
  let simRadius = null
  let followMaster = false
  let followTimer = null
  let walkHomeTimer = null
  let lastSleepAttempt = 0
  const chatStore = createChatStore(
    projectRoot ? path.join(projectRoot, 'data', `dashboard-chat${instSuffix}.sqlite`) : '',
    {
      legacyFile: (!inst && projectRoot) ? path.join(projectRoot, 'data', 'dashboard-chat.json') : '',
      log: (...args) => chatLog(...args)
    }
  )
  const replayStore = createEntityReplayStore(
    projectRoot ? path.join(projectRoot, 'data', `entity-replay${instSuffix}.sqlite`) : '',
    { log: (...args) => log(...args) }
  )
  const raidHistoryStore = createRaidHistoryStore(
    projectRoot ? path.join(projectRoot, 'data', `raid-history${instSuffix}.sqlite`) : '',
    { log: (...args) => log(...args) }
  )
  function loadRecentCombat () {
    const latest = replayStore.queryCombat({ limit: 60 })
    const deaths = replayStore.queryCombat({ kind: 'death', limit: 40 })
    const byId = new Map()
    for (const ev of latest) byId.set(ev.id, ev)
    for (const ev of deaths) byId.set(ev.id, ev)
    return [...byId.values()].sort((a, b) => (b.t - a.t) || (b.id - a.id))
  }
  let recentCombat = loadRecentCombat()
  function recordCombatEvent (ev) {
    const saved = replayStore.recordCombat(ev)
    if (saved) {
      recentCombat = loadRecentCombat()
      emit()
    }
    return saved
  }

  function rememberEntity (id) {
    try { playerEntityId = BigInt(id || 0) } catch { playerEntityId = 0n }
  }

  function pushChat (text, type = 'chat') {
    chatStore.add(text, type)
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

  function note (text) {
    pushChat(`§7${text}`, 'session')
  }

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
        yaw: 0,
        pitch: 0,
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

  function rotate (target, yaw, pitch) {
    if (!target) return
    if (yaw != null && Number.isFinite(Number(yaw))) target.yaw = Number(yaw)
    if (pitch != null && Number.isFinite(Number(pitch))) target.pitch = Number(pitch)
  }

  function upsertEntity ({ uniqueId, runtimeId, type, name, category, position, yaw, pitch, nametag, size }) {
    const rid = asId(runtimeId)
    const uid = asId(uniqueId)
    if (!rid || isSelf(uid, rid)) return
    const existing = entities.get(rid)
    const row = existing || {
      id: uid || rid,
      runtimeId: rid,
      uniqueId: uid,
      type: String(type || 'unknown'),
      name: name || mobName(type),
      category: category || classifyEntity(type),
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      nametag: '',
      scale: null,
      bbWidth: null,
      bbHeight: null,
      variant: null,
      spawnedAt: null
    }
    if (position) {
      row.x = num(position.x, row.x)
      row.y = num(position.y, row.y)
      row.z = num(position.z, row.z)
    }
    if (!existing) {
      row.spawnedAt = { x: row.x, y: row.y, z: row.z, t: Date.now() }
    }
    rotate(row, yaw, pitch)
    if (nametag) row.nametag = nametag
    if (size) {
      if (size.scale != null) row.scale = size.scale
      if (size.bbWidth != null) row.bbWidth = size.bbWidth
      if (size.bbHeight != null) row.bbHeight = size.bbHeight
      if (size.variant != null) row.variant = size.variant
    }
    if (uid) {
      row.uniqueId = uid
      row.id = uid
      entityByUnique.set(uid, rid)
    }
    entities.set(rid, row)
    if (!existing) {
      replayStore.onSpawn(rid, row, dimension || 'overworld')
    }
  }

  function dropEntityByRuntime (runtimeId, reason = 'despawned') {
    const rid = asId(runtimeId)
    if (!rid) return
    const row = entities.get(rid)
    if (row?.uniqueId) entityByUnique.delete(row.uniqueId)
    entities.delete(rid)
    replayStore.onRemove(rid, reason)
  }

  function dropEntityByUnique (uniqueId, reason = 'despawned') {
    const uid = asId(uniqueId)
    if (!uid) return
    const rid = entityByUnique.get(uid)
    entityByUnique.delete(uid)
    if (rid) {
      entities.delete(rid)
      replayStore.onRemove(rid, reason)
    }
  }

  function clearEntities () {
    entities.clear()
    entityByUnique.clear()
    bossBars.clear()
    activeEffects.clear()
    replayStore.onSessionReset()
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
    const current = settings ? settings.get() : {
      master: '', prefix: '!', xuid: '', platformChatId: '', marks: [],
      quietCommands: false, antiAfk: true, autoWalkHome: true, autoSleep: false, autoEat: true,
      autoFlush: false, flushStaleSec: 90, flushMinMobs: 2, flushCooldownMin: 5,
      home: null, bed: null, flushPoint: null
    }
    const marks = current.marks || []
    return {
      master: current.master || '',
      prefix: current.prefix || '!',
      linked: Boolean(current.xuid || current.platformChatId),
      chatName: marks.some((mark) => mark && mark !== current.master),
      quietCommands: Boolean(current.quietCommands),
      antiAfk: current.antiAfk !== false,
      autoWalkHome: current.autoWalkHome !== false,
      autoSleep: Boolean(current.autoSleep),
      autoEat: current.autoEat !== false,
      autoFlush: Boolean(current.autoFlush),
      flushStaleSec: Number(current.flushStaleSec) || 90,
      flushMinMobs: Number(current.flushMinMobs) || 2,
      flushCooldownMin: Number(current.flushCooldownMin) || 5,
      home: current.home || null,
      bed: current.bed || null,
      flushPoint: current.flushPoint || null
    }
  }

  function isUnsafeToMine (info) {
    if (!info || info.layer === 0) return true
    return /glass|chest|hopper|barrel|shulker|spawner|bedrock|beacon|portal|command_block|observer|piston|dropper|dispenser|crafter/.test(info.name || '')
  }

  function clearFollow () {
    if (followTimer) {
      clearInterval(followTimer)
      followTimer = null
    }
  }

  function findMasterRow () {
    const current = settings ? settings.get() : null
    if (!current) return null
    for (const row of players.values()) {
      if (current.xuid && row.xuid && row.xuid === current.xuid) return row
      if (current.platformChatId && row.platformChatId && row.platformChatId === current.platformChatId) return row
      if (current.master && row.name === current.master) return row
    }
    return null
  }

  function runFollowTick () {
    if (!followMaster || status !== 'online' || !movement) return
    const self = readPose()
    const masterRow = findMasterRow()
    if (!self || !masterRow || !masterRow.hasPosition) return
    const dist = Math.hypot(masterRow.x - self.x, masterRow.y - self.y, masterRow.z - self.z)
    if (dist <= 2.4) {
      movement.clearPath()
      movement.lookAt(masterRow.x, masterRow.y, masterRow.z)
      return
    }
    if (dist >= 64) return
    const dimNum = dimensionNumber(dimension)
    const goal = {
      x: Math.floor(masterRow.x),
      y: Math.round(masterRow.y - 1.62),
      z: Math.floor(masterRow.z)
    }
    const res = findPath({
      getBlockInfo: (x, y, z) => chunks.blockInfoAt(dimNum, x, y, z),
      start: { x: self.x, y: self.y - 1.62, z: self.z },
      goal
    })
    if (res.path.length) {
      movement.setPath(res.path, { goal, label: `Follow ${masterRow.name}` })
    }
  }

  function gotoBlock (x, y, z, label = '') {
    if (status !== 'online' || !movement) fail(409, 'The bot is not in the game')
    const self = readPose()
    if (!self) fail(409, 'No position yet')
    const gx = Math.floor(Number(x))
    const gy = Math.floor(Number(y))
    const gz = Math.floor(Number(z))
    if (!Number.isFinite(gx) || !Number.isFinite(gy) || !Number.isFinite(gz)) {
      fail(400, 'Invalid destination coordinates')
    }
    followMaster = false
    clearFollow()
    const dimNum = dimensionNumber(dimension)
    const res = findPath({
      getBlockInfo: (bx, by, bz) => chunks.blockInfoAt(dimNum, bx, by, bz),
      start: { x: self.x, y: self.y - 1.62, z: self.z },
      goal: { x: gx, y: gy, z: gz }
    })
    if (!res.path.length) {
      if (Math.hypot(gx + 0.5 - self.x, gy - (self.y - 1.62), gz + 0.5 - self.z) <= 1.2) {
        return { ok: true, steps: 0, message: 'Already there' }
      }
      fail(400, `No safe path found to ${gx}, ${gy}, ${gz}`)
    }
    const last = res.path[res.path.length - 1]
    movement.setPath(res.path, { goal: last, label: label || `${gx}, ${gy}, ${gz}` })
    return {
      ok: true,
      partial: res.partial,
      steps: res.path.length,
      message: `${res.partial ? 'Walking partway' : 'Walking'} (${res.path.length} steps)`
    }
  }

  function toggleFollow (enabled) {
    if (status !== 'online' || !movement) fail(409, 'The bot is not in the game')
    const next = enabled != null ? Boolean(enabled) : !followMaster
    followMaster = next
    clearFollow()
    if (!next) {
      movement.clearPath()
      return { follow: false, message: 'Follow stopped' }
    }
    runFollowTick()
    followTimer = setInterval(runFollowTick, 1000)
    if (typeof followTimer.unref === 'function') followTimer.unref()
    return { follow: true, message: 'Following master' }
  }

  function saveHome () {
    if (status !== 'online' || !movement) fail(409, 'The bot is not in the game')
    if (!settings) fail(500, 'Settings are not available')
    const self = readPose()
    if (!self) fail(409, 'No position yet')
    const home = {
      x: Math.floor(self.x),
      y: Math.round(self.y - 1.62),
      z: Math.floor(self.z),
      dimension: dimension || 'overworld'
    }
    settings.patch({ home })
    log(`Home anchor saved at ${home.x}, ${home.y}, ${home.z}`)
    return { home, settings: publicSettings(), message: `Home saved at ${home.x}, ${home.y}, ${home.z}` }
  }

  function goHome () {
    const home = settings ? settings.get().home : null
    if (!home) fail(400, 'No home anchor saved yet')
    return gotoBlock(home.x, home.y, home.z, 'Home')
  }

  function saveFlushPoint () {
    if (status !== 'online' || !movement) fail(409, 'The bot is not in the game')
    if (!settings) fail(500, 'Settings are not available')
    const self = readPose()
    if (!self) fail(409, 'No position yet')
    const flushPoint = {
      x: Math.floor(self.x),
      y: Math.round(self.y - 1.62),
      z: Math.floor(self.z),
      dimension: dimension || 'overworld'
    }
    settings.patch({ flushPoint })
    log(`Flush point saved at ${flushPoint.x}, ${flushPoint.y}, ${flushPoint.z} (${flushPoint.dimension})`)
    return { flushPoint, settings: publicSettings(), message: `Flush point saved at ${flushPoint.x}, ${flushPoint.y}, ${flushPoint.z}` }
  }

  // --- Auto Cap-Flush State Machine ---
  let flushPhase = 'idle' // 'idle' | 'out' | 'wait' | 'back'
  let flushTimer = null
  let flushStepStartedAt = 0
  let flushWaitUntil = 0
  let lastFlushEndedAt = 0
  let lastFlushStaleIds = new Set()
  let persistentWarned = false

  function cancelFlush (reason = '') {
    if (flushTimer) {
      clearInterval(flushTimer)
      flushTimer = null
    }
    if (flushPhase !== 'idle' && reason) {
      log(`[flush] cancelled (${reason})`)
    }
    flushPhase = 'idle'
  }

  function distToPoint (self, pt) {
    return Math.hypot((pt.x + 0.5) - self.x, pt.y - (self.y - 1.62), (pt.z + 0.5) - self.z)
  }

  function startFlushWalk (reason = 'manual') {
    if (status !== 'online' || !movement) fail(409, 'The bot is not in the game')
    const cur = settings ? settings.get() : null
    if (!cur?.home) fail(400, 'Save a Home (AFK) point first')
    if (!cur?.flushPoint) fail(400, 'Save a Flush point first')
    const curDim = dimension || 'overworld'
    if (cur.home.dimension !== curDim || cur.flushPoint.dimension !== curDim) {
      fail(400, `Home & Flush point must be in ${curDim}`)
    }
    if (flushPhase !== 'idle') fail(409, `Cap-flush already running (${flushPhase})`)

    const now = Date.now()
    const staleMs = (cur.flushStaleSec || 90) * 1000
    lastFlushStaleIds = new Set()
    for (const ent of entities.values()) {
      if (ent.category === 'hostile' && ent.spawnedAt && now - ent.spawnedAt.t >= staleMs) {
        lastFlushStaleIds.add(ent.id)
      }
    }
    persistentWarned = false
    flushPhase = 'out'
    flushStepStartedAt = now
    log(`[flush] starting cap-flush (${reason}) → ${cur.flushPoint.x}, ${cur.flushPoint.y}, ${cur.flushPoint.z}`)
    note(`Cap-flush started (${reason})`)

    try {
      gotoBlock(cur.flushPoint.x, cur.flushPoint.y, cur.flushPoint.z, 'Flush Out')
    } catch (err) {
      cancelFlush(err.message)
      throw err
    }

    flushTimer = setInterval(() => {
      if (status !== 'online' || !movement) {
        cancelFlush('offline')
        return
      }
      const self = readPose()
      if (!self) return
      const cfg = settings ? settings.get() : null
      if (!cfg?.home || !cfg?.flushPoint) {
        cancelFlush('points cleared')
        return
      }
      const t = Date.now()
      const act = movement.getBotAction ? movement.getBotAction() : null
      const walking = Boolean(act?.path?.length)

      if (flushPhase === 'out') {
        const d = distToPoint(self, cfg.flushPoint)
        if (d <= 2.2) {
          movement.stopMove()
          flushPhase = 'wait'
          flushWaitUntil = t + 2000
          log('[flush] reached flush point — waiting 2s for despawns')
          return
        }
        if (t - flushStepStartedAt > 90000) {
          log('[flush] walk-out timed out — returning home')
          flushPhase = 'back'
          flushStepStartedAt = t
          try { gotoBlock(cfg.home.x, cfg.home.y, cfg.home.z, 'Flush Return') } catch { cancelFlush('return failed') }
          return
        }
        if (!walking) {
          try { gotoBlock(cfg.flushPoint.x, cfg.flushPoint.y, cfg.flushPoint.z, 'Flush Out') } catch { /* retry */ }
        }
      } else if (flushPhase === 'wait') {
        if (t >= flushWaitUntil) {
          flushPhase = 'back'
          flushStepStartedAt = t
          log(`[flush] returning to home (${cfg.home.x}, ${cfg.home.y}, ${cfg.home.z})`)
          try { gotoBlock(cfg.home.x, cfg.home.y, cfg.home.z, 'Flush Return') } catch (err) { cancelFlush(err.message) }
        }
      } else if (flushPhase === 'back') {
        const d = distToPoint(self, cfg.home)
        if (d <= 1.8) {
          movement.stopMove()
          lastFlushEndedAt = t
          cancelFlush()
          log('[flush] returned to AFK home — cap-flush complete!')
          note('Cap-flush complete')
          return
        }
        if (t - flushStepStartedAt > 90000) {
          lastFlushEndedAt = t
          cancelFlush('return timed out')
          return
        }
        if (!walking) {
          try { gotoBlock(cfg.home.x, cfg.home.y, cfg.home.z, 'Flush Return') } catch { /* retry */ }
        }
      }
    }, 1200)
    if (typeof flushTimer.unref === 'function') flushTimer.unref()

    return { ok: true, message: `Cap-flush started → ${cur.flushPoint.x}, ${cur.flushPoint.y}, ${cur.flushPoint.z}` }
  }

  let lastFlushDiagAt = 0
  let lastFlushDiagMsg = ''

  function logFlushDiag (msg) {
    const now = Date.now()
    if (msg === lastFlushDiagMsg && now - lastFlushDiagAt < 60000) return
    lastFlushDiagMsg = msg
    lastFlushDiagAt = now
    log(`[flush] ${msg}`)
  }

  const autoFlushWatch = setInterval(() => {
    if (status !== 'online' || !movement || flushPhase !== 'idle') return
    const cur = settings ? settings.get() : null
    if (!cur?.autoFlush || !cur.home || !cur.flushPoint) return

    const now = Date.now()
    const staleMs = (cur.flushStaleSec || 90) * 1000
    const stale = []
    for (const ent of entities.values()) {
      if (ent.category === 'hostile' && ent.spawnedAt && now - ent.spawnedAt.t >= staleMs) {
        stale.push(ent)
      }
    }
    const minMobs = cur.flushMinMobs || 2
    if (stale.length < minMobs) return

    const curDim = dimension || 'overworld'
    if (cur.home.dimension !== curDim || cur.flushPoint.dimension !== curDim) {
      logFlushDiag(`skipped: bot in ${curDim}, home=${cur.home.dimension}, flush=${cur.flushPoint.dimension}`)
      return
    }

    const cooldownMs = (cur.flushCooldownMin || 5) * 60 * 1000
    if (lastFlushEndedAt && now - lastFlushEndedAt < cooldownMs) return

    const self = readPose()
    if (!self) return
    const distHome = distToPoint(self, cur.home)
    if (distHome > 8) {
      logFlushDiag(`skipped: bot is ${distHome.toFixed(1)}b from Home (must be ≤8b)`)
      return
    }

    // Skip if another visible non-spectator player is nearby (they would keep the mobs loaded anyway)
    const despawnR = simRadius != null && simRadius >= 6 ? 128 : 44
    for (const p of players.values()) {
      if (!p.hasPosition || p.hidden) continue
      if (String(p.gamemode || '').toLowerCase() === 'spectator') continue
      const pd = Math.hypot(p.x - cur.home.x, p.y - cur.home.y, p.z - cur.home.z)
      if (pd <= despawnR + 16) {
        logFlushDiag(`skipped: ${p.name || 'player'} (${p.gamemode || 'unknown'}) is ${pd.toFixed(0)}b from Home (≤${despawnR + 16}b)`)
        return
      }
    }

    // Avoid looping if every single stale mob survived the previous flush (persistent!)
    if (lastFlushStaleIds.size > 0 && stale.every((e) => lastFlushStaleIds.has(e.id))) {
      if (!persistentWarned) {
        persistentWarned = true
        log(`[flush] ${stale.length} stale hostile(s) survived previous flush (likely persistent) — skipping auto-flush`)
        note(`Persistent cap-hog detected (${stale.length})`)
      }
      return
    }

    try {
      startFlushWalk(`${stale.length} stale hostiles ≥${cur.flushStaleSec}s`)
    } catch (err) {
      logFlushDiag(`auto-flush error: ${err.message}`)
    }
  }, 5000)
  if (typeof autoFlushWatch.unref === 'function') autoFlushWatch.unref()

  function saveBed (pt) {
    if (!settings) fail(500, 'Settings are not available')
    let target = pt
    if (!target) {
      const self = readPose()
      if (!self) fail(409, 'No position yet')
      const found = chunks.findNearbyBlock(
        dimensionNumber(dimension),
        self.x,
        self.y,
        self.z,
        (info) => info && (info.name === 'bed' || info.name.endsWith('_bed')),
        6
      )
      if (!found) fail(400, 'No bed found within 6 blocks')
      target = { x: found.x, y: found.y, z: found.z }
    }
    const bed = {
      x: Math.floor(target.x),
      y: Math.floor(target.y),
      z: Math.floor(target.z),
      dimension: dimension || 'overworld'
    }
    settings.patch({ bed })
    log(`Bed anchor saved at ${bed.x}, ${bed.y}, ${bed.z}`)
    return { bed, settings: publicSettings(), message: `Bed saved at ${bed.x}, ${bed.y}, ${bed.z}` }
  }

  function tapBed (pt) {
    if (status !== 'online' || !movement) fail(409, 'The bot is not in the game')
    const self = readPose()
    if (!self) fail(409, 'No position yet')
    const dimNum = dimensionNumber(dimension)
    let target = pt || (settings ? settings.get().bed : null)
    if (!target) {
      const found = chunks.findNearbyBlock(
        dimNum,
        self.x,
        self.y,
        self.z,
        (info) => info && (info.name === 'bed' || info.name.endsWith('_bed')),
        6
      )
      if (found) {
        target = { x: found.x, y: found.y, z: found.z }
        settings?.patch({ bed: { ...target, dimension: dimension || 'overworld' } })
      }
    }
    if (!target) fail(400, 'No saved or nearby bed found')
    const dist = Math.hypot(target.x + 0.5 - self.x, target.y + 0.5 - self.y, target.z + 0.5 - self.z)
    if (dist > 5.5) {
      return gotoBlock(target.x, target.y, target.z, 'Bed')
    }
    if (inventoryRef) {
      const snap = inventoryRef.snapshot()
      const current = snap.hotbar[snap.selectedSlot]
      if (current && !current.empty) {
        const emptySlot = snap.hotbar.find((s) => s.empty)
        if (emptySlot) inventoryRef.selectHotbar(emptySlot.slot)
      }
    }
    movement.interactBlock({
      x: target.x,
      y: target.y,
      z: target.z,
      face: 1,
      hotbarSlot: inventoryRef ? inventoryRef.getSelectedSlot() : 0,
      heldItem: inventoryRef ? inventoryRef.getHeldItem() : { network_id: 0 }
    })
    return { bed: target, message: `Tapped bed at ${target.x}, ${target.y}, ${target.z}` }
  }

  function raycastTargetBlock (maxDist = 5.5) {
    const self = readPose()
    if (!self) return null
    const yawRad = (self.yaw * Math.PI) / 180
    const pitchRad = (Math.max(-89, Math.min(89, self.pitch)) * Math.PI) / 180
    const cosP = Math.cos(pitchRad)
    const dx = -Math.sin(yawRad) * cosP
    const dy = -Math.sin(pitchRad)
    const dz = Math.cos(yawRad) * cosP
    const dimNum = dimensionNumber(dimension)
    for (let d = 0.25; d <= maxDist; d += 0.2) {
      const bx = Math.floor(self.x + dx * d)
      const by = Math.floor(self.y + dy * d)
      const bz = Math.floor(self.z + dz * d)
      const info = chunks.blockInfoAt(dimNum, bx, by, bz)
      if (!info || info.layer === 0 || info.layer === 3) continue
      return { x: bx, y: by, z: bz, info }
    }
    return null
  }

  function toggleMine (body = {}) {
    if (status !== 'online' || !movement) fail(409, 'The bot is not in the game')
    const current = movement.getBotAction?.().mining
    if (body.enabled === false || (body.enabled == null && body.x == null && current)) {
      movement.stopMining()
      return { mining: null, message: 'Mining stopped' }
    }
    const dimNum = dimensionNumber(dimension)
    let bx, by, bz, info
    if (body.x != null && body.y != null && body.z != null) {
      bx = Math.floor(num(body.x))
      by = Math.floor(num(body.y))
      bz = Math.floor(num(body.z))
      info = chunks.blockInfoAt(dimNum, bx, by, bz)
    } else {
      const hit = raycastTargetBlock(5.5)
      if (!hit) fail(400, 'Look at a block within 5.5 blocks first')
      bx = hit.x
      by = hit.y
      bz = hit.z
      info = hit.info
    }
    if (isUnsafeToMine(info)) {
      fail(400, info ? `Safe-block guard blocked mining ${info.name}` : 'No mineable block at target')
    }
    movement.startMining({ x: bx, y: by, z: bz, face: num(body.face, 1) })
    return { mining: { x: bx, y: by, z: bz }, message: `Mining ${info.name} at ${bx}, ${by}, ${bz}` }
  }

  function stopAll () {
    followMaster = false
    clearFollow()
    cancelFlush('stopped')
    raidFarmerRef?.stop?.('stopped')
    movement?.stopMove()
    return { message: 'Stopped' }
  }

  let throwingTrident = false

  function throwTrident (chargeMs = 650) {
    if (status !== 'online' || !clientRef || !inventoryRef || !movement) {
      fail(409, 'The bot is not in the game')
    }
    if (throwingTrident) fail(409, 'Already throwing a trident')
    const snap = inventoryRef.snapshot()
    if (!snap.synced) fail(409, 'Inventory not synced yet')

    const prevSlot = inventoryRef.getSelectedSlot()
    const isTrident = (s) => !s.empty && (String(s.rawName || '').includes('trident') || String(s.name || '').toLowerCase().includes('trident'))
    const hotHit = snap.hotbar.find(isTrident)
    const bagHit = !hotHit ? snap.inventory.find(isTrident) : null
    if (!hotHit && !bagHit) fail(400, 'No trident in inventory')

    const waitMs = Math.max(550, Math.min(2000, Number(chargeMs) || 650))
    throwingTrident = true
    let targetSlot = prevSlot
    let swappedBag = null

    if (hotHit) {
      targetSlot = hotHit.slot
      if (targetSlot !== prevSlot) inventoryRef.selectHotbar(targetSlot)
    } else if (bagHit) {
      const emptyHot = snap.hotbar.find((s) => s.empty && s.slot !== prevSlot)
      if (emptyHot) {
        inventoryRef.selectHotbar(emptyHot.slot)
        targetSlot = emptyHot.slot
      } else {
        swappedBag = bagHit.slot
        targetSlot = prevSlot
      }
      inventoryRef.equipBagSlot(bagHit.slot)
    }

    const client = clientRef
    setTimeout(() => {
      const pose = readPose() || { x: 0, y: 64, z: 0 }
      const held = inventoryRef.getHeldItem()
      try {
        client.queue('inventory_transaction', {
          transaction: {
            legacy: { legacy_request_id: 0 },
            transaction_type: 'item_use',
            actions: [],
            transaction_data: {
              action_type: 'click_air',
              trigger_type: 'player_input',
              block_position: { x: 0, y: 0, z: 0 },
              face: 255,
              hotbar_slot: targetSlot,
              hand: 'main_hand',
              held_item: held || { network_id: 0 },
              player_pos: { x: pose.x, y: pose.y, z: pose.z },
              click_pos: { x: 0, y: 0, z: 0 },
              block_runtime_id: 0,
              client_prediction: 'success',
              client_cooldown_state: 'off'
            }
          }
        })
      } catch (err) {
        throwingTrident = false
        log('Trident charge failed:', err.message)
        return
      }

      setTimeout(() => {
        const curPose = readPose() || pose
        const curHeld = inventoryRef.getHeldItem()
        try {
          client.queue('inventory_transaction', {
            transaction: {
              legacy: { legacy_request_id: 0 },
              transaction_type: 'item_release',
              actions: [],
              transaction_data: {
                action_type: 'release',
                hotbar_slot: targetSlot,
                held_item: curHeld?.network_id ? curHeld : (held || { network_id: 0 }),
                head_pos: { x: curPose.x, y: curPose.y, z: curPose.z },
                hand: 'main_hand'
              }
            }
          })
          log(`Threw trident (slot ${targetSlot}, charge ${waitMs}ms)`)
        } catch (err) {
          log('Trident release failed:', err.message)
        }
        setTimeout(() => {
          throwingTrident = false
          if (swappedBag != null) {
            try { inventoryRef.equipBagSlot(swappedBag) } catch { /* ignore */ }
          } else if (prevSlot !== targetSlot) {
            try { inventoryRef.selectHotbar(prevSlot) } catch { /* ignore */ }
          }
        }, 250)
      }, waitMs)
    }, bagHit ? 220 : 100)

    return { ok: true, message: `Throwing trident (${waitMs}ms charge)…` }
  }

  function equipArmorAction () {
    if (status !== 'online' || !inventoryRef) fail(409, 'The bot is not in the game')
    const res = inventoryRef.equipArmor()
    if (res.error) fail(400, res.error)
    log(`[armor] ${res.message}`)
    return { ...res, inventory: inventoryRef.snapshot() }
  }

  const actions = {
    stop: stopAll,
    gotoBlock,
    toggleFollow,
    saveHome,
    goHome,
    saveBed,
    tapBed,
    toggleMine,
    throwTrident,
    equipArmor: equipArmorAction,
    saveFlushPoint,
    flushNow: () => startFlushWalk('manual')
  }

  async function performAction (body = {}) {
    const action = String(body.action || '').trim()
    if (!action) fail(400, 'action is required')
    if (action === 'reset_farm') {
      const next = farm.reset()
      log('Farm stats reset')
      return { farm: next, message: 'Farm stats reset' }
    }
    if (action === 'clear_home') {
      settings?.patch({ home: null })
      return { settings: publicSettings(), message: 'Home cleared' }
    }
    if (action === 'clear_flush') {
      settings?.patch({ flushPoint: null })
      return { settings: publicSettings(), message: 'Flush point cleared' }
    }
    if (status !== 'online' || !movement) fail(409, 'The bot is not in the game')

    if (action === 'move') {
      followMaster = false
      clearFollow()
      movement.setMove({
        strafe: num(body.strafe),
        forward: num(body.forward),
        ms: Math.max(100, Math.min(5000, num(body.ms, 500)))
      })
      return { message: 'Moving' }
    }
    if (action === 'stop') return stopAll()
    if (action === 'look') {
      if (body.yaw != null) movement.setYaw(num(body.yaw))
      if (body.pitch != null) movement.setPitch(num(body.pitch))
      return { message: 'Turned' }
    }
    if (action === 'look_at') {
      movement.lookAt(num(body.x), num(body.y), num(body.z))
      return { message: 'Aimed' }
    }
    if (action === 'jump') {
      movement.jump()
      return { message: 'Jump' }
    }
    if (action === 'sneak') {
      const next = body.enabled != null ? Boolean(body.enabled) : !movement.getBotAction().sneaking
      movement.setSneak(next)
      return { sneaking: next, message: next ? 'Sneaking' : 'Standing' }
    }
    if (action === 'swing') {
      movement.swingArm()
      return { message: 'Swing' }
    }
    if (action === 'goto') return gotoBlock(body.x, body.y, body.z, body.label)
    if (action === 'follow') return toggleFollow(body.enabled)
    if (action === 'save_home') return saveHome()
    if (action === 'go_home') return goHome()
    if (action === 'save_bed') return saveBed(body.x != null ? { x: num(body.x), y: num(body.y), z: num(body.z) } : null)
    if (action === 'tap_bed') return tapBed(body.x != null ? { x: num(body.x), y: num(body.y), z: num(body.z) } : null)
    if (action === 'mine') return toggleMine(body)
    if (action === 'eat') {
      if (!autoEatRef) fail(500, 'Eating is not available')
      const res = autoEatRef.eatNow({ query: String(body.query || ''), manual: true })
      if (!res.ok) fail(400, res.message)
      return res
    }
    if (action === 'equip_armor') return equipArmorAction()
    if (action === 'throw_trident') return throwTrident(body.chargeMs)
    if (action === 'save_flush') return saveFlushPoint()
    if (action === 'flush_now') return startFlushWalk('manual')
    if (action === 'raid') {
      if (!raidFarmerRef) fail(500, 'Raid farmer is not available')
      const wantOn = body.enabled != null ? Boolean(body.enabled) : !raidFarmerRef.status().running
      const res = wantOn ? raidFarmerRef.start() : raidFarmerRef.stop('dashboard')
      if (!res.ok) fail(400, res.message)
      return { ...res, raid: raidFarmerRef.status() }
    }
    fail(400, `Unknown action: ${action}`)
  }

  async function performInventory (body = {}) {
    if (status !== 'online' || !inventoryRef) fail(409, 'Inventory is only available online')
    const action = String(body.action || '').trim()
    if (action === 'refresh') {
      await inventoryRef.refresh()
      return { inventory: inventoryRef.snapshot(), message: 'Inventory refreshed' }
    }
    if (action === 'select') {
      const res = inventoryRef.selectHotbar(body.slot)
      if (res.error) fail(400, res.error)
      return { ...res, inventory: inventoryRef.snapshot() }
    }
    if (action === 'equip') {
      const res = inventoryRef.equipBagSlot(body.slot)
      if (res.error) fail(400, res.error)
      return { ...res, inventory: inventoryRef.snapshot() }
    }
    if (action === 'hold') {
      await inventoryRef.refresh()
      const res = inventoryRef.hold(body.query)
      if (res.error) fail(400, res.error)
      return { ...res, inventory: inventoryRef.snapshot() }
    }
    fail(400, 'Use refresh, select, equip, or hold')
  }

  function patchSettings (partial = {}) {
    if (!settings) fail(500, 'Settings are not available')
    const next = {}
    if ('quietCommands' in partial) next.quietCommands = Boolean(partial.quietCommands)
    if ('antiAfk' in partial) {
      next.antiAfk = Boolean(partial.antiAfk)
      movement?.setAntiAfk?.(next.antiAfk)
    }
    if ('autoWalkHome' in partial) next.autoWalkHome = Boolean(partial.autoWalkHome)
    if ('autoSleep' in partial) next.autoSleep = Boolean(partial.autoSleep)
    if ('autoEat' in partial) next.autoEat = Boolean(partial.autoEat)
    if ('autoFlush' in partial) next.autoFlush = Boolean(partial.autoFlush)
    if ('flushStaleSec' in partial) next.flushStaleSec = Math.max(15, Math.min(3600, Number(partial.flushStaleSec) || 90))
    if ('flushMinMobs' in partial) next.flushMinMobs = Math.max(1, Math.min(16, Math.round(Number(partial.flushMinMobs) || 2)))
    if ('flushCooldownMin' in partial) next.flushCooldownMin = Math.max(1, Math.min(120, Math.round(Number(partial.flushCooldownMin) || 5)))
    settings.patch(next)
    return publicSettings()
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

  function sizeFromMetadata (metadata) {
    const out = {}
    for (const entry of metadata || []) {
      if (!entry) continue
      const n = Number(entry.value)
      if (!Number.isFinite(n)) continue
      if (entry.key === 'scale' && n > 0) out.scale = n
      else if (entry.key === 'boundingbox_width' && n > 0) out.bbWidth = n
      else if (entry.key === 'boundingbox_height' && n > 0) out.bbHeight = n
      else if (entry.key === 'variant' && n > 0) out.variant = Math.round(n)
    }
    return out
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
        yaw: row.yaw || 0,
        pitch: row.pitch || 0,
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
        yaw: self.yaw,
        pitch: self.pitch,
        color: null,
        source: 'self',
        hidden: false,
        hasPosition: true,
        distance: 0,
        self: true
      })
    }

    const entityList = []
    if (status === 'online') {
      for (const ent of entities.values()) {
        const distance = self ? Math.hypot(ent.x - self.x, ent.y - self.y, ent.z - self.z) : null
        if (distance != null && distance > 96) continue
        entityList.push({
          id: ent.id,
          type: ent.type,
          name: ent.name,
          category: ent.category,
          x: ent.x,
          y: ent.y,
          z: ent.z,
          yaw: ent.yaw,
          pitch: ent.pitch,
          distance,
          nametag: ent.nametag || undefined,
          scale: ent.scale != null ? ent.scale : undefined,
          bbWidth: ent.bbWidth != null ? ent.bbWidth : undefined,
          bbHeight: ent.bbHeight != null ? ent.bbHeight : undefined,
          variant: ent.variant != null ? ent.variant : undefined,
          spawnedAt: ent.spawnedAt || undefined
        })
      }
      entityList.sort((a, b) => {
        if (a.distance == null) return 1
        if (b.distance == null) return -1
        return a.distance - b.distance
      })
      if (entityList.length > 120) entityList.length = 120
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
      hunger: status === 'online' ? hunger : null,
      maxHunger,
      onlineSince,
      lastDisconnect,
      farm: farm.snapshot(),
      terrainRev: chunks.revision,
      chunkRadius: status === 'online' ? simRadius : null,
      self,
      players: list,
      entities: entityList,
      inventory: status === 'online' && inventoryRef ? inventoryRef.snapshot() : null,
      botAction: status === 'online' && movement?.getBotAction
        ? { ...movement.getBotAction(), follow: followMaster }
        : null,
      settings: publicSettings(),
      chat: chatStore.latest(CHAT_FEED),
      control: controlInfo(),
      logs: logTail(),
      combat: recentCombat,
      replay: { recording: replayStore.isRecording() },
      raid: status === 'online' && raidFarmerRef ? raidFarmerRef.status() : null,
      bossBars: status === 'online' ? [...bossBars.values()] : [],
      effects: status === 'online' ? readActiveEffects() : []
    }
  }

  function readActiveEffects () {
    const now = Date.now()
    const out = []
    for (const [id, eff] of activeEffects.entries()) {
      if (!eff.infinite && eff.expiresAt != null && eff.expiresAt < now - 2000) {
        activeEffects.delete(id)
        continue
      }
      out.push(eff)
    }
    return out.sort((a, b) => a.id - b.id)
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

  function attach (client, { movement: nextMovement, inventory: nextInventory, autoEat: nextAutoEat, raidFarmer: nextRaidFarmer, log: nextLog } = {}) {
    generation += 1
    movement = nextMovement || movement
    inventoryRef = nextInventory || inventoryRef
    autoEatRef = nextAutoEat || autoEatRef
    raidFarmerRef = nextRaidFarmer || raidFarmerRef
    followMaster = false
    clearFollow()
    if (walkHomeTimer) {
      clearTimeout(walkHomeTimer)
      walkHomeTimer = null
    }
    if (movement?.setAntiAfk && settings) {
      movement.setAntiAfk(settings.get().antiAfk !== false)
    }
    if (nextLog) {
      log = nextLog
      chatLog = nextLog
    }
    clientRef = client
    playerEntityId = 0n
    players.clear()
    byRuntime.clear()
    clearEntities()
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
      if (settings) {
        const current = settings.get()
        if (current.autoWalkHome && current.home) {
          if (walkHomeTimer) clearTimeout(walkHomeTimer)
          walkHomeTimer = setTimeout(() => {
            walkHomeTimer = null
            if (status !== 'online' || !movement) return
            const self = readPose()
            if (!self) return
            const dist = Math.hypot(current.home.x + 0.5 - self.x, current.home.y - (self.y - 1.62), current.home.z + 0.5 - self.z)
            if (dist > 1.5) {
              try {
                gotoBlock(current.home.x, current.home.y, current.home.z, 'Home')
              } catch { /* home may be in unloaded chunks */ }
            }
          }, 1500)
          if (typeof walkHomeTimer.unref === 'function') walkHomeTimer.unref()
        }
      }
    })

    function nearestHostileInfo () {
      const self = readPose()
      if (!self) return null
      let best = null
      let bestD = Infinity
      for (const ent of entities.values()) {
        if (ent.category !== 'hostile') continue
        const d = Math.hypot(ent.x - self.x, ent.y - self.y, ent.z - self.z)
        if (d < bestD) { bestD = d; best = ent }
      }
      if (!best || bestD > 24) return null
      return { name: best.nametag || best.name || best.type || 'hostile', dist: Number(bestD.toFixed(1)) }
    }

    function nearestHostileSummary (info = nearestHostileInfo()) {
      if (!info) return ''
      return ` · nearest hostile: ${info.name} (${info.dist.toFixed(1)}b)`
    }

    let lastHurtAt = 0
    let lastHurtKey = ''
    let lastDeathAt = 0
    let wasDead = false

    function logDamage (prevHp, nextHp, source = '') {
      if (prevHp != null && prevHp <= 0 && nextHp != null && nextHp > 0 && wasDead) {
        wasDead = false
        const self = readPose()
        recordCombatEvent({
          kind: 'respawn',
          hp: nextHp,
          maxHp: maxHealth,
          dim: dimension || 'overworld',
          x: self?.x,
          y: self?.y,
          z: self?.z,
          summary: `Respawned (${nextHp.toFixed(1)}/${maxHealth} HP)`
        })
        return
      }
      if (prevHp == null || nextHp == null || nextHp >= prevHp) return
      const dmg = prevHp - nextHp
      if (dmg < 0.25) return
      const now = Date.now()
      const isDeath = nextHp <= 0
      const sig = `${Math.round(prevHp * 4)}->${Math.round(nextHp * 4)}`
      if (!isDeath && now - lastHurtAt < 250 && sig === lastHurtKey) return
      if (isDeath && now - lastDeathAt < 2000) return
      lastHurtAt = now
      lastHurtKey = sig
      if (isDeath) {
        lastDeathAt = now
        wasDead = true
      }

      const self = readPose()
      const near = nearestHostileInfo()
      const posTxt = self ? ` @ ${self.x.toFixed(1)}, ${self.y.toFixed(1)}, ${self.z.toFixed(1)}` : ''
      const srcTxt = source ? ` (${source})` : ''
      const nearTxt = nearestHostileSummary(near)
      const msg = isDeath
        ? `DIED${srcTxt} (-${dmg.toFixed(1)} HP → 0/${maxHealth})${posTxt}${nearTxt}`
        : `Hurt${srcTxt}: -${dmg.toFixed(1)} HP (${nextHp.toFixed(1)}/${maxHealth})${posTxt}${nearTxt}`
      log(`[combat] ${msg}`)
      note(msg)
      recordCombatEvent({
        t: now,
        kind: isDeath ? 'death' : 'hurt',
        damage: Number(dmg.toFixed(2)),
        hp: Number(nextHp.toFixed(2)),
        maxHp: maxHealth,
        cause: source || null,
        dim: dimension || 'overworld',
        x: self?.x,
        y: self?.y,
        z: self?.z,
        nearestMob: near?.name || null,
        nearestDist: near?.dist ?? null,
        summary: msg
      })
    }

    on(client, 'set_health', (packet) => {
      const prev = health
      health = num(packet.health, health)
      logDamage(prev, health, 'set_health')
    })

    on(client, 'hurt_armor', (packet) => {
      const self = readPose()
      const near = nearestHostileInfo()
      const posTxt = self ? ` @ ${self.x.toFixed(1)}, ${self.y.toFixed(1)}, ${self.z.toFixed(1)}` : ''
      const nearTxt = nearestHostileSummary(near)
      const msg = `Armor hit: cause=${packet.cause ?? 'unknown'} dmg=${packet.damage ?? '?'}${posTxt}${nearTxt}`
      log(`[combat] ${msg}`)
      recordCombatEvent({
        kind: 'armor_hit',
        damage: Number.isFinite(Number(packet.damage)) ? Number(packet.damage) : null,
        hp: health,
        maxHp: maxHealth,
        cause: packet.cause != null ? String(packet.cause) : null,
        dim: dimension || 'overworld',
        x: self?.x,
        y: self?.y,
        z: self?.z,
        nearestMob: near?.name || null,
        nearestDist: near?.dist ?? null,
        summary: msg
      })
    })

    on(client, 'death_info', (packet) => {
      const now = Date.now()
      const self = readPose()
      const near = nearestHostileInfo()
      const posTxt = self ? ` @ ${self.x.toFixed(1)}, ${self.y.toFixed(1)}, ${self.z.toFixed(1)}` : ''
      const cause = packet.cause || 'unknown'
      const msg = `DIED: ${cause}${posTxt}${nearestHostileSummary(near)}`
      log(`[combat] ${msg}`)
      note(msg)
      wasDead = true
      if (now - lastDeathAt >= 2000 || (cause && cause !== 'unknown')) {
        lastDeathAt = now
        recordCombatEvent({
          t: now,
          kind: 'death',
          hp: 0,
          maxHp: maxHealth,
          cause,
          dim: dimension || 'overworld',
          x: self?.x,
          y: self?.y,
          z: self?.z,
          nearestMob: near?.name || null,
          nearestDist: near?.dist ?? null,
          summary: msg
        })
      }
    })

    on(client, 'respawn', (packet) => {
      if (packet?.state !== 1) return
      const pos = packet.position || readPose()
      wasDead = false
      recordCombatEvent({
        kind: 'respawn',
        hp: maxHealth,
        maxHp: maxHealth,
        dim: dimension || 'overworld',
        x: pos?.x,
        y: pos?.y,
        z: pos?.z,
        summary: pos && Number.isFinite(pos.x)
          ? `Respawned @ ${Number(pos.x).toFixed(1)}, ${Number(pos.y).toFixed(1)}, ${Number(pos.z).toFixed(1)}`
          : 'Respawned'
      })
    })

    on(client, 'mob_effect', (packet) => {
      if (!isSelf(null, packet?.runtime_entity_id)) return
      const id = Number(packet?.effect_id)
      if (!Number.isFinite(id) || id <= 0) return
      const ev = String(packet?.event_id ?? '')
      if (ev === 'remove' || ev === '3') {
        if (activeEffects.delete(id)) emit()
        return
      }
      if (ev === 'add' || ev === 'update' || ev === 'modify' || ev === '1' || ev === '2') {
        const now = Date.now()
        const rawDur = Number(packet?.duration)
        const infinite = !Number.isFinite(rawDur) || rawDur < 0 || rawDur >= 2147483000
        const durationTicks = infinite ? -1 : Math.max(0, Math.round(rawDur))
        const amplifier = Math.max(0, Math.floor(Number(packet?.amplifier) || 0))
        const category = OMEN_EFFECTS.has(id)
          ? 'omen'
          : HARMFUL_EFFECTS.has(id)
            ? 'harmful'
            : 'beneficial'
        activeEffects.set(id, {
          id,
          name: EFFECT_NAMES[id] || `Effect #${id}`,
          category,
          amplifier,
          durationTicks,
          startedAt: now,
          expiresAt: infinite ? null : now + durationTicks * 50,
          infinite
        })
        emit()
      }
    })

    on(client, 'boss_event', (packet) => {
      const id = packet?.target_entity_id != null ? String(packet.target_entity_id) : 'default'
      const type = String(packet?.type ?? '')
      const rawTitle = translateInlineText(packet?.title || packet?.filtered_title || '')
      const pctRaw = packet?.progress ?? packet?.health_percent
      const pct = pctRaw != null && Number.isFinite(Number(pctRaw))
        ? Math.max(0, Math.min(1, Number(pctRaw)))
        : null

      if (type === 'hide_bar' || type === '2' || type === 'remove') {
        if (bossBars.delete(id)) emit()
        return
      }
      if (type === 'show_bar' || type === '0' || type === 'add') {
        const prev = bossBars.get(id)
        bossBars.set(id, {
          id,
          title: rawTitle || prev?.title || 'Boss',
          progress: pct != null ? pct : (prev?.progress ?? 1),
          color: packet?.color != null ? String(packet.color) : (prev?.color || 'pink'),
          overlay: Number.isFinite(Number(packet?.overlay)) ? Number(packet.overlay) : (prev?.overlay ?? 0)
        })
        emit()
        return
      }
      if (type === 'set_bar_percent' || type === 'update_percent' || type === '4') {
        const prev = bossBars.get(id)
        if (prev && pct != null) {
          prev.progress = pct
          emit()
        }
        return
      }
      if (type === 'set_bar_title' || type === 'update_name' || type === '5') {
        const prev = bossBars.get(id)
        if (prev && rawTitle) {
          prev.title = rawTitle
          emit()
        } else if (!prev && rawTitle) {
          bossBars.set(id, {
            id,
            title: rawTitle,
            progress: pct != null ? pct : 1,
            color: packet?.color != null ? String(packet.color) : 'pink',
            overlay: Number.isFinite(Number(packet?.overlay)) ? Number(packet.overlay) : 0
          })
          emit()
        }
        return
      }
      if (type === 'set_bar_color' || type === 'set_bar_style' || type === 'update_style' || type === '7') {
        const prev = bossBars.get(id)
        if (prev) {
          if (packet?.color != null) prev.color = String(packet.color)
          if (Number.isFinite(Number(packet?.overlay))) prev.overlay = Number(packet.overlay)
          emit()
        }
      }
    })

    on(client, 'change_dimension', (packet) => {
      const dimMap = { 0: 'overworld', 1: 'nether', 2: 'end' }
      const nextDim = dimMap[packet.dimension] || String(packet.dimension || 'overworld')
      if (nextDim !== dimension) {
        log(`Dashboard dimension → ${nextDim} (clearing stale entities & bumping terrain)`)
        dimension = nextDim
      }
      clearEntities()
      chunks.bump?.()
      note(`Dimension → ${nextDim}`)
    })

    on(client, 'update_attributes', (packet) => {
      if (isSelf(null, packet.runtime_entity_id)) {
        for (const attr of packet.attributes || []) {
          const name = String(attr.name || '')
          if (name.includes('health')) {
            const prev = health
            health = num(attr.current, health)
            maxHealth = num(attr.max, maxHealth) || 20
            logDamage(prev, health)
          } else if (name.includes('hunger')) {
            hunger = num(attr.current, hunger)
            maxHunger = num(attr.max, maxHunger) || 20
          }
        }
        return
      }
      if (farm.healthReachedZero(packet)) {
        farm.kill(packet.runtime_entity_id)
        dropEntityByRuntime(packet.runtime_entity_id, 'killed')
      }
    })

    on(client, 'add_entity', (packet) => {
      if (isSelf(packet.unique_id, packet.runtime_id)) return
      farm.remember(packet)
      if (isPlayerEntityType(packet.entity_type)) return
      const marks = marksFromMetadata(packet.metadata)
      upsertEntity({
        uniqueId: packet.unique_id,
        runtimeId: packet.runtime_id,
        type: packet.entity_type,
        position: packet.position,
        yaw: packet.head_yaw ?? packet.yaw,
        pitch: packet.pitch,
        nametag: marks[0] || '',
        size: sizeFromMetadata(packet.metadata)
      })
    })

    on(client, 'add_item_entity', (packet) => {
      if (isSelf(packet.entity_id_self, packet.runtime_entity_id)) return
      upsertEntity({
        uniqueId: packet.entity_id_self,
        runtimeId: packet.runtime_entity_id,
        type: 'item',
        name: 'Item',
        category: 'item',
        position: packet.position
      })
    })

    on(client, 'entity_event', (packet) => {
      const event = packet.event_id || packet.event
      if (event !== 'death_animation') return
      if (isSelf(null, packet.runtime_entity_id)) return
      farm.kill(packet.runtime_entity_id)
      dropEntityByRuntime(packet.runtime_entity_id)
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
      if (packet.gamemode != null) row.gamemode = String(packet.gamemode)
      absorbIdentity(row)
      applyMarks(row, packet.metadata)
      linkRuntime(row, packet.runtime_id)
      place(row, packet.position, 'near')
      rotate(row, packet.head_yaw ?? packet.yaw, packet.pitch)
    })

    on(client, 'update_player_game_type', (packet) => {
      if (isSelf(packet.player_unique_id, null)) {
        if (packet.gamemode != null) gamemode = String(packet.gamemode)
        return
      }
      const row = ensure(packet.player_unique_id)
      if (row && packet.gamemode != null) row.gamemode = String(packet.gamemode)
    })

    on(client, 'set_entity_data', (packet) => {
      const row = rowByRuntime(packet.runtime_entity_id)
      if (row) {
        applyMarks(row, packet.metadata)
        return
      }
      const rid = asId(packet.runtime_entity_id)
      const ent = rid ? entities.get(rid) : null
      if (!ent) return
      const marks = marksFromMetadata(packet.metadata)
      if (marks.length) ent.nametag = marks[0]
      const size = sizeFromMetadata(packet.metadata)
      if (size.scale != null) ent.scale = size.scale
      if (size.bbWidth != null) ent.bbWidth = size.bbWidth
      if (size.bbHeight != null) ent.bbHeight = size.bbHeight
      if (size.variant != null) ent.variant = size.variant
    })

    on(client, 'move_player', (packet) => {
      const row = rowByRuntime(packet.runtime_id)
      if (!row) return
      place(row, packet.position, 'near')
      rotate(row, packet.head_yaw ?? packet.yaw, packet.pitch)
    })

    on(client, 'move_entity', (packet) => {
      const row = rowByRuntime(packet.runtime_entity_id)
      if (row) {
        place(row, packet.position, 'near')
        rotate(row, packet.rotation?.head_yaw ?? packet.rotation?.yaw, packet.rotation?.pitch)
        return
      }
      const rid = asId(packet.runtime_entity_id)
      const ent = rid ? entities.get(rid) : null
      if (!ent) return
      if (packet.position) {
        ent.x = num(packet.position.x, ent.x)
        ent.y = num(packet.position.y, ent.y)
        ent.z = num(packet.position.z, ent.z)
      }
      rotate(ent, packet.rotation?.head_yaw ?? packet.rotation?.yaw, packet.rotation?.pitch)
    })

    on(client, 'move_entity_delta', (packet) => {
      const rid = asId(packet.runtime_entity_id)
      if (!rid) return
      const target = rowByRuntime(rid) || entities.get(rid)
      if (!target) return
      if (Number.isFinite(packet.x)) target.x = packet.x
      if (Number.isFinite(packet.y)) target.y = packet.y
      if (Number.isFinite(packet.z)) target.z = packet.z
      if ('hasPosition' in target && (Number.isFinite(packet.x) || Number.isFinite(packet.y) || Number.isFinite(packet.z))) {
        target.hasPosition = true
        target.hidden = false
        target.source = 'near'
      }
      if (Number.isFinite(packet.rot_x)) target.pitch = (packet.rot_x * 360) / 256
      const yawByte = Number.isFinite(packet.rot_z) ? packet.rot_z : packet.rot_y
      if (Number.isFinite(yawByte)) target.yaw = (yawByte * 360) / 256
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
      dropEntityByUnique(packet.entity_id_self)
      dropUnique(packet.entity_id_self)
    })

    on(client, 'take_item_entity', (packet) => {
      dropEntityByRuntime(packet.runtime_entity_id ?? packet.item_entity_id)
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
      if (settings?.get().autoSleep && /sleeping in a bed|players sleeping|sleep through the night/i.test(text)) {
        const now = Date.now()
        if (now - lastSleepAttempt > 15000) {
          lastSleepAttempt = now
          try { tapBed() } catch { /* ignore if no bed nearby */ }
        }
      }
    })

    on(client, 'close', () => {
      clearTimeout(requestTimer)
      requestQueue.length = 0
      followMaster = false
      clearFollow()
      if (walkHomeTimer) {
        clearTimeout(walkHomeTimer)
        walkHomeTimer = null
      }
      if (clientRef === client) clientRef = null
      status = 'offline'
      onlineSince = null
      simRadius = null
      players.clear()
      byRuntime.clear()
      clearEntities()
      farm.clearSeen()
      farm.flush()
    })
  }

  function setStatus (next) {
    status = next
    if (next !== 'online') {
      clientRef = null
      followMaster = false
      clearFollow()
    }
    if (next === 'online') return
    // Drop listeners from the previous connection before its close event lands.
    generation += 1
    simRadius = null
    players.clear()
    byRuntime.clear()
    clearEntities()
  }

  function terrainImage (cx, cz, sx, sz, options) {
    return chunks.image(dimensionNumber(dimension), cx, cz, sx, sz, options)
  }

  function terrainHeightmap (cx, cz, sx, sz) {
    return chunks.heightmap(dimensionNumber(dimension), cx, cz, sx, sz)
  }

  function terrainSection (x, y, z, size, dimOverride) {
    return chunks.sectionCube(dimensionNumber(dimOverride || dimension), x, y, z, size)
  }

  function setUsername (name) {
    const next = String(name || '').trim()
    if (!next) return
    shownName = next
  }

  function setTarget ({ host: nextHost, port: nextPort, username: nextUser } = {}) {
    if (nextHost != null) host = String(nextHost)
    if (nextPort != null) port = Number(nextPort) || port
    if (nextUser != null && String(nextUser).trim()) shownName = String(nextUser).trim()
  }

  function setPanel ({ control, logs } = {}) {
    if (control) controlInfo = control
    if (logs) logTail = logs
  }

  function chatBefore (before, limit) {
    return chatStore.before(before, limit)
  }

  const worldQuery = {
    getBlockInfo: (x, y, z) => chunks.blockInfoAt(dimensionNumber(dimension), x, y, z),
    getBlockRuntimeId: (x, y, z) => chunks.blockAt(dimensionNumber(dimension), x, y, z),
    findNearbyBlock: (x, y, z, predicate, radius) => chunks.findNearbyBlock(dimensionNumber(dimension), x, y, z, predicate, radius),
    getEntities: () => [...entities.values()]
  }

  const replayProvider = () => {
    if (status !== 'online') return null
    return { entitiesMap: entities, self: readPose(), dimension }
  }

  const replay = {
    status: () => replayStore.status(),
    start: () => replayStore.start(replayProvider),
    stop: () => replayStore.stop(),
    clear: () => replayStore.clear(),
    setConfig: (cfg) => replayStore.setConfig(cfg),
    range: (from, to) => replayStore.queryRange(from, to),
    spawns: (opts) => replayStore.querySpawns(opts),
    timeline: (opts) => replayStore.queryTimeline(opts),
    overview: (opts) => replayStore.overview(opts),
    analyze: (opts) => replayStore.analyze(opts),
    combat: (opts) => replayStore.queryCombat(opts)
  }
  replayStore.autoStart(replayProvider)

  const raidHistory = {
    onStart: (...args) => raidHistoryStore.onStart(...args),
    onPhase: (...args) => raidHistoryStore.onPhase(...args),
    onVictory: (...args) => raidHistoryStore.onVictory(...args),
    onStop: (...args) => raidHistoryStore.onStop(...args),
    query: (opts) => raidHistoryStore.query(opts),
    clear: () => raidHistoryStore.clear()
  }

  return {
    attach, setStatus, snapshot, formatSeed, sendLine, note, markDisconnect,
    terrainImage, terrainHeightmap, terrainSection, setPanel, setUsername, setTarget,
    setMasterById, clearMaster, saveCommands, patchSettings,
    performAction, performInventory, actions, chatBefore, worldQuery, replay, raidHistory
  }
}

module.exports = { createDashboardState, formatSeed }
