'use strict'

const nbt = require('prismarine-nbt')
const { createChunkStore } = require('./chunk-store')
const { isPassable, isSupport, isHazard } = require('./pathfinder')

const HUMAN_MOVE_INPUTS = new Set([
  'up', 'down', 'left', 'right',
  'up_left', 'up_right', 'down_left', 'down_right',
  'jumping'
])

const HOSTILE_RE = /zombie|drowned|husk|skeleton|stray|bogged|creeper|spider|cave_spider|enderman|witch|slime|magma_cube|phantom|pillager|vindicator|evoker|ravager|vex|warden|blaze|ghast|hoglin|piglin_brute|silverfish|endermite|breeze/i

const DEFAULT_FILLER_BLOCKS = [
  'cobbled_deepslate', 'cobblestone', 'deepslate', 'tuff',
  'stone', 'andesite', 'diorite', 'granite', 'dirt', 'netherrack'
]

const JUNK_DROP_BLOCKS = new Set([
  'tuff', 'gravel', 'dirt', 'andesite', 'diorite', 'granite',
  'deepslate', 'cobbled_deepslate', 'cobblestone', 'stone', 'netherrack'
])

const PICKAXE_TIER_RANK = {
  netherite_pickaxe: 6,
  diamond_pickaxe: 5,
  iron_pickaxe: 4,
  copper_pickaxe: 3,
  stone_pickaxe: 2,
  golden_pickaxe: 1,
  wooden_pickaxe: 1
}

const SHOVEL_TIER_RANK = {
  netherite_shovel: 6,
  diamond_shovel: 5,
  iron_shovel: 4,
  copper_shovel: 3,
  stone_shovel: 2,
  golden_shovel: 1,
  wooden_shovel: 1
}

const GRAVITY_PER_TICK = 0.08
const HORIZONTAL_DRAG_AIR = 0.91
const HORIZONTAL_DRAG_GROUND = 0.546
const VELOCITY_EPS = 0.002

function sleep (ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort () {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function normalizeName (text) {
  return String(text || '')
    .toLowerCase()
    .replace(/^minecraft:/, '')
    .trim()
}

function dimensionNumber (name) {
  if (name === 'nether') return 1
  if (name === 'end') return 2
  return 0
}

function nonempty (item) {
  return Boolean(item && item.network_id && Number(item.count) > 0)
}

function stackIdOf (item) {
  if (!nonempty(item)) return 0
  return item.has_stack_id ? Number(item.stack_id) || 0 : 0
}

function wireItem (item) {
  if (!nonempty(item)) return { network_id: 0 }
  return { ...item }
}

function slotRef (containerId, slot, item) {
  return {
    slot_type: { container_id: containerId },
    slot,
    stack_id: stackIdOf(item)
  }
}

/**
 * Keep upstream item_stack_request IDs strictly decrementing negative odd ints
 * without colliding between real client requests and proxy-injected requests.
 */
function createRequestIdRemapper () {
  let nextUpstreamId = -1
  const upstreamToClient = new Map()
  const proxyIds = new Set()

  function alloc () {
    const id = nextUpstreamId
    nextUpstreamId -= 2
    return id
  }

  function remapClientRequests (requests) {
    if (!Array.isArray(requests)) return requests
    for (const req of requests) {
      if (!req || req.request_id == null) continue
      const origId = Number(req.request_id)
      const upId = alloc()
      upstreamToClient.set(upId, origId)
      req.request_id = upId
    }
    return requests
  }

  function remapSingleClientRequest (req) {
    if (!req || req.request_id == null) return req
    const origId = Number(req.request_id)
    const upId = alloc()
    upstreamToClient.set(upId, origId)
    req.request_id = upId
    return req
  }

  function allocateProxyId () {
    const id = alloc()
    proxyIds.add(id)
    return id
  }

  function remapServerResponses (responses) {
    const forClient = []
    const forProxy = []
    for (const resp of responses || []) {
      const id = Number(resp?.request_id)
      if (proxyIds.has(id)) {
        proxyIds.delete(id)
        forProxy.push(resp)
      } else if (upstreamToClient.has(id)) {
        const origId = upstreamToClient.get(id)
        upstreamToClient.delete(id)
        forClient.push({ ...resp, request_id: origId })
      } else {
        forClient.push(resp)
      }
    }
    return { forClient, forProxy }
  }

  return {
    remapClientRequests,
    remapSingleClientRequest,
    allocateProxyId,
    remapServerResponses
  }
}

function loadItemCatalog (version) {
  const names = new Map()
  const rawNames = new Map()
  const maxDurability = new Map()
  for (const candidate of [version, '1.26.60']) {
    if (!candidate) continue
    try {
      const mcData = require('minecraft-data')(`bedrock_${candidate}`)
      const items = mcData.items || {}
      for (const item of Object.values(items)) {
        if (item == null || item.id == null) continue
        const id = Number(item.id)
        names.set(id, item.displayName || item.name)
        if (item.name) rawNames.set(id, normalizeName(item.name))
        if (Number(item.maxDurability) > 0) maxDurability.set(id, Number(item.maxDurability))
      }
      if (names.size > 0) break
    } catch { /* try fallback version */ }
  }
  return { names, rawNames, maxDurability }
}

function simplifyExtraNbt (extra) {
  if (!extra || !extra.has_nbt || !extra.nbt) return null
  try {
    const payload = extra.nbt.nbt || extra.nbt
    return nbt.simplify(payload)
  } catch {
    return null
  }
}

function getItemDurability (item, maxDurabilityMap) {
  if (!nonempty(item)) return null
  const max = maxDurabilityMap?.get(Number(item.network_id))
  if (!max || max <= 0) return null
  const tag = simplifyExtraNbt(item.extra)
  const damage = tag && tag.Damage != null ? Number(tag.Damage) : (Number(item.metadata) || 0)
  const safeDamage = Number.isFinite(damage) && damage > 0 ? damage : 0
  return { max, damage: safeDamage, remaining: Math.max(0, max - safeDamage) }
}

function hasFortuneEnchant (item) {
  const tag = simplifyExtraNbt(item?.extra)
  const ench = tag?.ench
  if (!Array.isArray(ench)) return false
  return ench.some((e) => Number(e?.id) === 18)
}

function faceClickPos (face) {
  switch (Number(face)) {
    case 0: return { x: 0.5, y: 0.0, z: 0.5 }
    case 1: return { x: 0.5, y: 1.0, z: 0.5 }
    case 2: return { x: 0.5, y: 0.5, z: 0.0 }
    case 3: return { x: 0.5, y: 0.5, z: 1.0 }
    case 4: return { x: 0.0, y: 0.5, z: 0.5 }
    case 5: return { x: 1.0, y: 0.5, z: 0.5 }
    default: return { x: 0.5, y: 0.5, z: 0.5 }
  }
}

const NEIGHBOR_FACES = [
  [0, -1, 0, 1],
  [0, 1, 0, 0],
  [0, 0, -1, 3],
  [0, 0, 1, 2],
  [-1, 0, 0, 5],
  [1, 0, 0, 4]
]

/**
 * Pick an adjacent solid support block face pointing into (targetX, targetY, targetZ).
 */
function pickPlacementSupport (getBlockInfo, targetX, targetY, targetZ, playerEyePos, preferOrder) {
  if (typeof getBlockInfo !== 'function') return null
  const rankMap = new Map()
  if (Array.isArray(preferOrder)) {
    preferOrder.forEach((face, idx) => rankMap.set(Number(face), idx))
  }
  const candidates = []
  for (const [dx, dy, dz, face] of NEIGHBOR_FACES) {
    const sx = targetX + dx
    const sy = targetY + dy
    const sz = targetZ + dz
    const info = getBlockInfo(sx, sy, sz)
    if (!isSupport(info)) continue
    let dist = 0
    if (playerEyePos) {
      dist = Math.hypot(sx + 0.5 - playerEyePos.x, sy + 0.5 - playerEyePos.y, sz + 0.5 - playerEyePos.z)
      if (dist > 4.8) continue
    }
    const hitPos = faceClickPos(face)
    const hitWorld = { x: sx + hitPos.x, y: sy + hitPos.y, z: sz + hitPos.z }
    let facingPlayer = true
    if (playerEyePos) {
      const nx = -dx
      const ny = -dy
      const nz = -dz
      const dot = (playerEyePos.x - hitWorld.x) * nx +
        (playerEyePos.y - hitWorld.y) * ny +
        (playerEyePos.z - hitWorld.z) * nz
      facingPlayer = dot >= -0.05
    }
    candidates.push({
      sx,
      sy,
      sz,
      face,
      hitPos,
      hitWorld,
      facingPlayer,
      rank: rankMap.has(face) ? rankMap.get(face) : 99,
      dist
    })
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => (Number(b.facingPlayer) - Number(a.facingPlayer)) || (a.rank - b.rank) || (a.dist - b.dist))
  return candidates[0]
}

function wrapYawDeg (deg) {
  let d = ((deg + 180) % 360 + 360) % 360 - 180
  return d
}

function stepAngle (current, target, maxStep) {
  const diff = wrapYawDeg(target - current)
  if (Math.abs(diff) <= maxStep) return target
  return wrapYawDeg(current + Math.sign(diff) * maxStep)
}

function createProxyController (player, upstream, {
  version = '1.26.60',
  chatPrefix = '!mine',
  log = console.log,
  onChatCommand,
  onAutoYield,
  onDamage
} = {}) {
  const catalog = loadItemCatalog(version)
  const chunks = createChunkStore({ directory: '', log })
  const remapper = createRequestIdRemapper()

  const windows = new Map()
  const entities = new Map()
  const entityByUnique = new Map()
  const requestedSubs = new Map()
  const pendingProxyReqs = new Map()
  const suppressedCloseWindows = new Set()

  let openInventoryWindowId = null
  let pendingProxyInvOpen = null
  let runtimeId = null
  let entityId = 0n
  let dimension = 0
  let health = 20
  let maxHealth = 20
  let healthInitialized = false
  let onFire = false
  let selectedSlot = 0

  let pos = { x: 0, y: 0, z: 0 }
  let vel = { x: 0, y: 0, z: 0 }
  let pitch = 0
  let yaw = 0
  let onGround = true
  let tick = 0n

  let autopilot = false
  let autopilotEnabledAt = 0
  let autoYieldEnabled = true
  let sneaking = false
  let sneakChanged = false
  let targetYaw = null
  let targetPitch = null
  let walkTarget = null
  let mining = null
  let pendingBlockActions = []
  let lastClientSyncPos = null
  let lastClientSyncYaw = 0
  let lastClientSyncPitch = 0
  let authTickCounter = 0

  function setWindow (windowId, slots) {
    const id = String(windowId)
    if (id !== 'inventory' && id !== 'hotbar') return
    windows.set(id, Array.isArray(slots) ? slots.slice() : [])
  }

  function setSlot (windowId, slot, item) {
    const id = String(windowId)
    if (id !== 'inventory' && id !== 'hotbar') return
    const idx = Number(slot)
    if (!Number.isInteger(idx) || idx < 0) return
    let list = windows.get(id)
    if (!list) {
      list = []
      windows.set(id, list)
    }
    while (list.length <= idx) list.push({ network_id: 0, count: 0 })
    list[idx] = item || { network_id: 0, count: 0 }
    if (id === 'hotbar' && idx <= 8) {
      const inv = windows.get('inventory')
      if (inv) {
        while (inv.length <= idx) inv.push({ network_id: 0, count: 0 })
        inv[idx] = list[idx]
      }
    } else if (id === 'inventory' && idx <= 8) {
      const hot = windows.get('hotbar')
      if (hot) {
        while (hot.length <= idx) hot.push({ network_id: 0, count: 0 })
        hot[idx] = list[idx]
      }
    }
  }

  function applyStackResponses (responses) {
    for (const resp of responses || []) {
      if (resp?.status !== 'ok' && resp?.status !== 0 && resp?.status !== 'success') continue
      for (const container of resp.containers || []) {
        const containerId = container.slot_type?.container_id || container.container_id
        if (containerId !== 'inventory' && containerId !== 'hotbar' && containerId !== 'hotbar_and_inventory') continue
        for (const info of container.slots || []) {
          const windowSlot = Number(info.slot ?? info.hotbar_slot)
          if (!Number.isInteger(windowSlot) || windowSlot < 0 || windowSlot > 35) continue
          const count = Number(info.count) || 0
          if (count <= 0) {
            setSlot('inventory', windowSlot, { network_id: 0, count: 0 })
            continue
          }
          const prev = inventorySlots()[windowSlot] || (windowSlot <= 8 ? hotbarSlots()[windowSlot] : null)
          if (!nonempty(prev)) continue
          const stackId = info.item_stack_id ?? info.stack_id
          setSlot('inventory', windowSlot, {
            ...prev,
            count,
            has_stack_id: stackId != null,
            stack_id: stackId != null ? Number(stackId) : prev.stack_id
          })
        }
      }
    }
  }

  function inventorySlots () {
    return windows.get('inventory') || []
  }

  function hotbarSlots () {
    const hot = windows.get('hotbar')
    if (Array.isArray(hot) && hot.length) return hot.slice(0, 9)
    return inventorySlots().slice(0, 9)
  }

  function rawNameOf (item) {
    if (!nonempty(item)) return ''
    return catalog.rawNames.get(Number(item.network_id)) || `id_${item.network_id}`
  }

  function matchesSelf (id) {
    if (id == null || runtimeId == null) return false
    try {
      return BigInt(id) === BigInt(runtimeId)
    } catch {
      return false
    }
  }

  function notifyDamage (reason) {
    if (!autopilot) return
    onDamage?.({ reason, health, maxHealth, onFire })
  }

  function getBlockInfo (x, y, z) {
    const info = chunks.blockInfoAt(dimension, x, y, z)
    if (info == null) requestSubChunkIfNeeded(x, y, z)
    return info
  }

  function getBlockRuntimeId (x, y, z) {
    return chunks.blockAt(dimension, x, y, z) || 0
  }

  function requestSubChunkIfNeeded (x, y, z) {
    if (!upstream) return
    const cx = Math.floor(Number(x) / 16)
    const cz = Math.floor(Number(z) / 16)
    const subY = Math.floor(Math.trunc(Number(y)) / 16)
    if (!Number.isInteger(cx) || !Number.isInteger(cz) || !Number.isInteger(subY)) return
    const key = `${dimension}:${cx}:${subY}:${cz}`
    const now = Date.now()
    const prev = requestedSubs.get(key)
    if (prev && now - prev < 2500) return
    requestedSubs.set(key, now)
    try {
      upstream.queue('subchunk_request', {
        dimension,
        requests: [{ x: 0, y: subY, z: 0 }],
        origin: { x: cx, y: 0, z: cz }
      })
    } catch { /* ignore if closing */ }
  }

  function sendLocalChat (message) {
    try {
      player.queue('text', {
        needs_translation: false,
        category: 'message_only',
        type: 'system',
        message: String(message),
        xuid: '',
        platform_chat_id: '',
        has_filtered_message: false
      })
    } catch { /* ignore */ }
  }

  function sendActionBar (text) {
    try {
      player.queue('set_title', {
        type: 'action_bar_message',
        text: String(text),
        fade_in_time: 0,
        stay_time: 40,
        fade_out_time: 10,
        xuid: '',
        platform_online_id: '',
        filtered_message: ''
      })
    } catch { /* ignore */ }
  }

  function playSound (name, { volume = 1.0, pitch = 1.0 } = {}) {
    if (!name) return
    try {
      player.queue('play_sound', {
        name: String(name),
        coordinates: {
          x: Math.round(pos.x * 8),
          y: Math.round(pos.y * 8),
          z: Math.round(pos.z * 8)
        },
        volume: Number.isFinite(Number(volume)) ? Number(volume) : 1.0,
        pitch: Number.isFinite(Number(pitch)) ? Number(pitch) : 1.0,
        loop_count: 0,
        bypass_listener_range_check: true,
        handle: undefined,
        playback_position_seconds: undefined
      })
    } catch { /* ignore */ }
  }

  function syncClientPose (force = false) {
    if (runtimeId == null) return
    const moved = !lastClientSyncPos ||
      Math.hypot(pos.x - lastClientSyncPos.x, pos.y - lastClientSyncPos.y, pos.z - lastClientSyncPos.z) > 0.015
    const turned = Math.abs(wrapYawDeg(yaw - lastClientSyncYaw)) > 0.8 ||
      Math.abs(pitch - lastClientSyncPitch) > 0.8
    if (!force && !moved && !turned && (authTickCounter % 5 !== 0)) return
    try {
      player.queue('move_player', {
        runtime_id: Number(runtimeId),
        position: { x: pos.x, y: pos.y, z: pos.z },
        pitch,
        yaw,
        head_yaw: yaw,
        mode: 'teleport',
        on_ground: onGround,
        ridden_runtime_id: 0,
        teleport: { cause: 'unknown', source_entity_type: 'player' },
        tick: BigInt(tick)
      })
      lastClientSyncPos = { ...pos }
      lastClientSyncYaw = yaw
      lastClientSyncPitch = pitch
    } catch { /* ignore */ }
  }

  function syncClientSlot (windowSlot, item) {
    try {
      player.queue('inventory_slot', {
        window_id: 'inventory',
        slot: windowSlot,
        container: undefined,
        storage_item: undefined,
        item: wireItem(item)
      })
    } catch { /* ignore */ }
  }

  function syncClientHotbar (slot) {
    try {
      player.queue('player_hotbar', {
        selected_slot: slot,
        window_id: 'inventory',
        select_slot: true
      })
    } catch { /* ignore */ }
  }

  function sendProxyStackRequest (actions, timeoutMs = 1500) {
    if (!upstream) return Promise.resolve({ status: 'no_upstream' })
    const reqId = remapper.allocateProxyId()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingProxyReqs.delete(reqId)
        resolve({ status: 'timeout', request_id: reqId })
      }, timeoutMs)
      pendingProxyReqs.set(reqId, (resp) => {
        clearTimeout(timer)
        resolve(resp)
      })
      try {
        upstream.write('item_stack_request', {
          requests: [{
            request_id: reqId,
            actions,
            custom_names: [],
            cause: -1
          }]
        })
      } catch {
        clearTimeout(timer)
        pendingProxyReqs.delete(reqId)
        resolve({ status: 'error', request_id: reqId })
      }
    })
  }

  async function selectHotbar (slot, { force = false } = {}) {
    const index = Math.max(0, Math.min(8, Number(slot) | 0))
    if (runtimeId == null) return { ok: false, reason: 'not spawned yet' }
    if (!force && selectedSlot === index) return { ok: true, slot: index }
    const item = hotbarSlots()[index]
    try {
      upstream.write('mob_equipment', {
        runtime_entity_id: BigInt(runtimeId),
        item: wireItem(item),
        slot: index,
        selected_slot: index,
        window_id: 'inventory'
      })
    } catch (err) {
      return { ok: false, reason: err.message }
    }
    selectedSlot = index
    syncClientHotbar(index)
    return { ok: true, slot: index }
  }

  async function withOpenInventory (fn) {
    if (runtimeId == null) return { ok: false, reason: 'not spawned yet' }
    if (openInventoryWindowId != null) return await fn()

    const windowId = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pendingProxyInvOpen === onOpen) pendingProxyInvOpen = null
        resolve(null)
      }, 1000)
      function onOpen (wid) {
        clearTimeout(timer)
        resolve(wid)
      }
      pendingProxyInvOpen = onOpen
      try {
        upstream.write('interact', {
          action_id: 'open_inventory',
          target_entity_id: BigInt(runtimeId),
          has_position: false
        })
      } catch {
        clearTimeout(timer)
        if (pendingProxyInvOpen === onOpen) pendingProxyInvOpen = null
        resolve(null)
      }
    })

    try {
      return await fn()
    } finally {
      if (windowId != null) {
        suppressedCloseWindows.add(windowId)
        const cleanupTimer = setTimeout(() => suppressedCloseWindows.delete(windowId), 2000)
        if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref()
        try {
          upstream.write('container_close', {
            window_id: windowId,
            window_type: 'none',
            server: false
          })
        } catch { /* ignore */ }
      }
    }
  }

  function extractResponseStackId (resp, containerId, targetSlot) {
    for (const c of resp?.containers || []) {
      if (c.slot_type?.container_id !== containerId) continue
      for (const s of c.slots || []) {
        if (targetSlot == null || Number(s.slot) === Number(targetSlot)) {
          if (s.item_stack_id != null) return Number(s.item_stack_id)
        }
      }
    }
    return null
  }

  async function tryCursorMoveBagToHotbar (bagWindowSlot, targetHotbarSlot, item, other) {
    const itemCount = Number(item.count) || 1
    const takeResp = await sendProxyStackRequest([{
      type_id: 'take',
      legacy_type_id: 0,
      count: itemCount,
      source: slotRef('inventory', bagWindowSlot, item),
      destination: { slot_type: { container_id: 'cursor' }, slot: 0, stack_id: 0 }
    }])
    if (takeResp?.status !== 'ok') return takeResp

    const cursorStackId = extractResponseStackId(takeResp, 'cursor', 0) ?? stackIdOf(item)
    const cursorRef = { slot_type: { container_id: 'cursor' }, slot: 0, stack_id: cursorStackId }

    if (!nonempty(other)) {
      const placeResp = await sendProxyStackRequest([{
        type_id: 'place',
        legacy_type_id: 1,
        count: itemCount,
        source: cursorRef,
        destination: slotRef('hotbar', targetHotbarSlot, other)
      }])
      return {
        status: placeResp?.status,
        hotStackId: extractResponseStackId(placeResp, 'hotbar', targetHotbarSlot),
        bagStackId: null
      }
    }

    const swapResp = await sendProxyStackRequest([{
      type_id: 'swap',
      legacy_type_id: 2,
      source: cursorRef,
      destination: slotRef('hotbar', targetHotbarSlot, other)
    }])
    if (swapResp?.status !== 'ok') return swapResp

    const hotStackId = extractResponseStackId(swapResp, 'hotbar', targetHotbarSlot)
    const swappedCursorId = extractResponseStackId(swapResp, 'cursor', 0) ?? stackIdOf(other)
    const bagPlaceResp = await sendProxyStackRequest([{
      type_id: 'place',
      legacy_type_id: 1,
      count: Number(other.count) || 1,
      source: { slot_type: { container_id: 'cursor' }, slot: 0, stack_id: swappedCursorId },
      destination: { slot_type: { container_id: 'inventory' }, slot: bagWindowSlot, stack_id: 0 }
    }])
    return {
      status: bagPlaceResp?.status,
      hotStackId,
      bagStackId: extractResponseStackId(bagPlaceResp, 'inventory', bagWindowSlot)
    }
  }

  async function swapBagToHotbar (bagWindowSlot, targetHotbarSlot) {
    return await withOpenInventory(async () => {
      const inv = inventorySlots()
      const hot = hotbarSlots()
      const item = inv[bagWindowSlot]
      const other = hot[targetHotbarSlot] || { network_id: 0, count: 0 }
      if (!nonempty(item)) return { ok: false, reason: 'bag slot empty' }

      // Attempt 1: direct place (empty hotbar slot) or direct swap (occupied hotbar slot)
      const directAction = nonempty(other)
        ? {
            type_id: 'swap',
            legacy_type_id: 2,
            source: slotRef('inventory', bagWindowSlot, item),
            destination: slotRef('hotbar', targetHotbarSlot, other)
          }
        : {
            type_id: 'place',
            legacy_type_id: 1,
            count: Number(item.count) || 1,
            source: slotRef('inventory', bagWindowSlot, item),
            destination: slotRef('hotbar', targetHotbarSlot, other)
          }

      let resp = await sendProxyStackRequest([directAction])
      let newHotStackId = extractResponseStackId(resp, 'hotbar', targetHotbarSlot)
      let newBagStackId = extractResponseStackId(resp, 'inventory', bagWindowSlot)

      if (resp?.status !== 'ok') {
        // Attempt 2: vanilla cursor flow (take -> place/swap -> place)
        resp = await tryCursorMoveBagToHotbar(bagWindowSlot, targetHotbarSlot, item, other)
        newHotStackId = resp?.hotStackId ?? null
        newBagStackId = resp?.bagStackId ?? null
      }

      if (resp?.status !== 'ok') {
        log(
          `[proxy] Inventory move failed: bagSlot=${bagWindowSlot} hotbarSlot=${targetHotbarSlot} ` +
          `item=${rawNameOf(item)} stackId=${stackIdOf(item)} otherStackId=${stackIdOf(other)} status=${resp?.status}`
        )
        return { ok: false, reason: `swap failed (${resp?.status || 'unknown'})` }
      }

      const nextHotItem = newHotStackId != null
        ? { ...item, has_stack_id: true, stack_id: newHotStackId }
        : item
      const nextBagItem = nonempty(other) && newBagStackId != null
        ? { ...other, has_stack_id: true, stack_id: newBagStackId }
        : other

      setSlot('inventory', targetHotbarSlot, nextHotItem)
      setSlot('inventory', bagWindowSlot, nextBagItem)
      syncClientSlot(targetHotbarSlot, nextHotItem)
      syncClientSlot(bagWindowSlot, nextBagItem)
      return { ok: true }
    })
  }

  function pickTargetHotbarSlot () {
    const hot = hotbarSlots()
    for (let i = 0; i < 9; i++) {
      if (!nonempty(hot[i])) return i
    }
    // Prefer overwriting a non-tool, non-torch stack over a pickaxe
    for (let i = 0; i < 9; i++) {
      const rn = rawNameOf(hot[i])
      if (!rn.includes('pickaxe') && !rn.includes('torch') && !rn.includes('shovel')) return i
    }
    return selectedSlot
  }

  function findMatchingSlots (matcher) {
    const hot = hotbarSlots()
    const inv = inventorySlots()
    const hotHits = []
    const bagHits = []
    for (let i = 0; i < 9; i++) {
      const item = hot[i]
      if (!nonempty(item)) continue
      const rn = rawNameOf(item)
      if (matcher(rn, item, i)) hotHits.push({ windowSlot: i, item, rawName: rn, inHotbar: true })
    }
    for (let i = 9; i < Math.min(36, inv.length); i++) {
      const item = inv[i]
      if (!nonempty(item)) continue
      const rn = rawNameOf(item)
      if (matcher(rn, item, i)) bagHits.push({ windowSlot: i, item, rawName: rn, inHotbar: false })
    }
    return { hotHits, bagHits }
  }

  async function equipSlotEntry (entry) {
    let hotSlot = entry.windowSlot
    if (!entry.inHotbar) {
      hotSlot = pickTargetHotbarSlot()
      const swapped = await swapBagToHotbar(entry.windowSlot, hotSlot)
      if (!swapped.ok) return swapped
    }
    const sel = await selectHotbar(hotSlot, { force: !entry.inHotbar })
    if (!sel.ok) return sel
    return { ok: true, slot: hotSlot }
  }

  async function equipBestRankedTool (rankMap, label, { minDurability = 15, preferFortune = true } = {}) {
    const { hotHits, bagHits } = findMatchingSlots((rn) => Boolean(rankMap[rn]))
    const score = (hit) => {
      const dur = getItemDurability(hit.item, catalog.maxDurability)
      const rem = dur ? dur.remaining : 9999
      if (rem <= minDurability) return -1
      const tier = rankMap[hit.rawName] || 0
      const fort = preferFortune && hasFortuneEnchant(hit.item) ? 10 : 0
      return tier * 100 + fort + (hit.inHotbar ? 5 : 0) + rem / 10000
    }
    const viable = [...hotHits, ...bagHits]
      .map((h) => ({ ...h, score: score(h), dur: getItemDurability(h.item, catalog.maxDurability) }))
      .filter((h) => h.score >= 0)
      .sort((a, b) => b.score - a.score)

    if (!viable.length) {
      return { ok: false, reason: `no ${label} with >${minDurability} durability remaining` }
    }
    const best = viable[0]
    const eq = await equipSlotEntry(best)
    if (!eq.ok) return eq
    return {
      ok: true,
      slot: eq.slot,
      name: best.rawName,
      tier: rankMap[best.rawName] || 0,
      remaining: best.dur ? best.dur.remaining : null
    }
  }

  function equipBestPickaxe (opts = {}) {
    return equipBestRankedTool(PICKAXE_TIER_RANK, 'pickaxe', opts)
  }

  function equipBestShovel (opts = {}) {
    return equipBestRankedTool(SHOVEL_TIER_RANK, 'shovel', opts)
  }

  async function equipBlock (preferredNames = DEFAULT_FILLER_BLOCKS) {
    const order = preferredNames.map(normalizeName)
    const { hotHits, bagHits } = findMatchingSlots((rn) => order.includes(rn))
    const rank = (hit) => {
      const idx = order.indexOf(hit.rawName)
      return (idx === -1 ? 99 : idx) * 10 + (hit.inHotbar ? 0 : 1)
    }
    const all = [...hotHits, ...bagHits].sort((a, b) => rank(a) - rank(b))
    if (!all.length) return { ok: false, reason: 'no solid filler blocks in inventory' }
    const best = all[0]
    const eq = await equipSlotEntry(best)
    if (!eq.ok) return eq
    return { ok: true, slot: eq.slot, name: best.rawName, item: best.item }
  }

  async function equipItem (query) {
    const needle = normalizeName(query)
    const { hotHits, bagHits } = findMatchingSlots((rn) => rn.includes(needle))
    const all = [...hotHits, ...bagHits]
    if (!all.length) return { ok: false, reason: `no ${needle} in inventory` }
    const best = all[0]
    const eq = await equipSlotEntry(best)
    if (!eq.ok) return eq
    return { ok: true, slot: eq.slot, name: best.rawName, item: best.item }
  }

  async function dropExcessJunk ({ keepFillerStacks = 2 } = {}) {
    const inv = inventorySlots()
    const fillerBag = []
    const otherJunk = []
    for (let i = 9; i < Math.min(36, inv.length); i++) {
      const item = inv[i]
      if (!nonempty(item)) continue
      const rn = rawNameOf(item)
      if (!JUNK_DROP_BLOCKS.has(rn)) continue
      if (rn === 'cobbled_deepslate' || rn === 'cobblestone') {
        fillerBag.push({ windowSlot: i, item, rn })
      } else {
        otherJunk.push({ windowSlot: i, item, rn })
      }
    }
    const toDrop = [...otherJunk]
    if (fillerBag.length > keepFillerStacks) {
      toDrop.push(...fillerBag.slice(keepFillerStacks))
    }
    let droppedStacks = 0
    await withOpenInventory(async () => {
      for (const entry of toDrop.slice(0, 6)) {
        const resp = await sendProxyStackRequest([{
          type_id: 'drop',
          legacy_type_id: 3,
          count: Number(entry.item.count) || 1,
          source: slotRef('inventory', entry.windowSlot, entry.item),
          randomly: false
        }])
        if (resp?.status === 'ok') {
          setSlot('inventory', entry.windowSlot, { network_id: 0, count: 0 })
          syncClientSlot(entry.windowSlot, { network_id: 0, count: 0 })
          droppedStacks++
        }
      }
    })
    return { droppedStacks }
  }

  function getInventorySummary () {
    const inv = inventorySlots()
    let emptySlots = 0
    let fillerCount = 0
    let torchCount = 0
    let diamondCount = 0
    const pickaxes = []

    for (let i = 0; i < 36; i++) {
      const item = i < 9 ? (hotbarSlots()[i] || inv[i]) : inv[i]
      if (!nonempty(item)) {
        emptySlots++
        continue
      }
      const rn = rawNameOf(item)
      const cnt = Number(item.count) || 1
      if (DEFAULT_FILLER_BLOCKS.includes(rn)) fillerCount += cnt
      if (rn === 'torch') torchCount += cnt
      if (rn === 'diamond' || rn === 'deepslate_diamond_ore' || rn === 'diamond_ore') diamondCount += cnt
      if (PICKAXE_TIER_RANK[rn]) {
        const dur = getItemDurability(item, catalog.maxDurability)
        pickaxes.push({ slot: i, name: rn, remaining: dur ? dur.remaining : null })
      }
    }
    return { emptySlots, fillerCount, torchCount, diamondCount, pickaxes }
  }

  function swingArm () {
    if (runtimeId == null) return
    const pkt = {
      action_id: 'swing_arm',
      runtime_entity_id: BigInt(runtimeId),
      data: 0,
      has_swing_source: true,
      swing_source: 'attack',
      hand: 'main_hand'
    }
    try { upstream.queue('animate', pkt) } catch { /* ignore */ }
    try { player.queue('animate', pkt) } catch { /* ignore */ }
  }

  function canMoveTo (nx, feetY, nz) {
    const halfW = 0.28
    const y0 = Math.floor(feetY + 0.05)
    const y1 = Math.floor(feetY + 1.55)
    for (let bx = Math.floor(nx - halfW); bx <= Math.floor(nx + halfW); bx++) {
      for (let bz = Math.floor(nz - halfW); bz <= Math.floor(nz + halfW); bz++) {
        for (let by = y0; by <= y1; by++) {
          const info = getBlockInfo(bx, by, bz)
          if (info && !isPassable(info)) return false
        }
      }
    }
    return true
  }

  function isSafeFloorUnder (nx, feetY, nz) {
    const bx = Math.floor(nx)
    const by = Math.floor(feetY - 0.1)
    const bz = Math.floor(nz)
    const info = getBlockInfo(bx, by, bz)
    return isSupport(info)
  }

  function stepSimulation () {
    authTickCounter++
    if (targetYaw != null) yaw = stepAngle(yaw, targetYaw, 28)
    if (targetPitch != null) {
      const clampedTarget = Math.max(-89, Math.min(89, targetPitch))
      const diff = clampedTarget - pitch
      pitch = Math.abs(diff) <= 24 ? clampedTarget : pitch + Math.sign(diff) * 24
    }

    let move = { x: 0, z: 0 }
    if (walkTarget) {
      const dx = walkTarget.x - pos.x
      const dz = walkTarget.z - pos.z
      const dist = Math.hypot(dx, dz)
      if (dist <= 0.08) {
        walkTarget = null
        vel.x = 0
        vel.z = 0
      } else {
        if (!mining && targetYaw == null) {
          const moveYaw = (Math.atan2(-dx, dz) * 180) / Math.PI
          yaw = stepAngle(yaw, moveYaw, 28)
        }
        const yawRad = (yaw * Math.PI) / 180
        const sin = Math.sin(yawRad)
        const cos = Math.cos(yawRad)
        const nx = dx / dist
        const nz = dz / dist
        const forward = -sin * nx + cos * nz
        const strafe = cos * nx + sin * nz
        const scale = Math.min(1, Math.max(0.3, dist / 0.22))
        move = { x: strafe * scale, z: forward * scale }

        const sneakScale = sneaking ? 0.3 : 1
        const baseAccel = onGround ? 0.098 : 0.02
        const accel = baseAccel * sneakScale
        vel.x += (-sin * move.z + cos * move.x) * accel
        vel.z += (cos * move.z + sin * move.x) * accel
      }
    }

    if (onGround) vel.y = 0
    const feetY = pos.y - 1.62
    const alreadyBlocked = !canMoveTo(pos.x, feetY, pos.z)

    const nextX = pos.x + vel.x
    const xSafe = !sneaking || !onGround || isSafeFloorUnder(nextX, feetY, pos.z) || !isSafeFloorUnder(pos.x, feetY, pos.z)
    if (xSafe && (alreadyBlocked || canMoveTo(nextX, feetY, pos.z))) pos.x = nextX
    else vel.x = 0

    const nextZ = pos.z + vel.z
    const zSafe = !sneaking || !onGround || isSafeFloorUnder(pos.x, feetY, nextZ) || !isSafeFloorUnder(pos.x, feetY, pos.z)
    if (zSafe && (alreadyBlocked || canMoveTo(pos.x, feetY, nextZ))) pos.z = nextZ
    else vel.z = 0

    if (!onGround) {
      pos.y += vel.y
      vel.y = (vel.y - GRAVITY_PER_TICK) * 0.98
      if (vel.y < 0) {
        const bx = Math.floor(pos.x)
        const by = Math.floor(pos.y - 1.62 - 0.02)
        const bz = Math.floor(pos.z)
        const under = getBlockInfo(bx, by, bz)
        if (isSupport(under)) {
          pos.y = by + 1 + 1.62
          vel.y = 0
          onGround = true
        }
      }
    } else {
      const under = getBlockInfo(Math.floor(pos.x), Math.floor(pos.y - 1.62 - 0.1), Math.floor(pos.z))
      if (under && !isSupport(under)) onGround = false
    }

    const drag = onGround ? HORIZONTAL_DRAG_GROUND : HORIZONTAL_DRAG_AIR
    vel.x *= drag
    vel.z *= drag
    if (Math.abs(vel.x) < VELOCITY_EPS) vel.x = 0
    if (Math.abs(vel.z) < VELOCITY_EPS) vel.z = 0

    const inputData = ['block_breaking_delay_enabled']
    if (move.z > 0.1) inputData.push('up')
    else if (move.z < -0.1) inputData.push('down')
    if (move.x > 0.1) inputData.push('left')
    else if (move.x < -0.1) inputData.push('right')
    if (sneaking) inputData.push('sneaking', 'sneak_down', 'sneak_current_raw')
    if (sneakChanged) {
      inputData.push(sneaking ? 'start_sneaking' : 'stop_sneaking')
      sneakChanged = false
    }
    if (onGround) inputData.push('vertical_collision')

    if (mining) {
      lookAt(mining.x + 0.5, mining.y + 0.5, mining.z + 0.5)
      if (!mining.started) {
        mining.started = true
        pendingBlockActions.push({
          action: 'start_break',
          position: { x: mining.x, y: mining.y, z: mining.z },
          face: mining.face
        })
      } else {
        pendingBlockActions.push(
          { action: 'continue_break', position: { x: mining.x, y: mining.y, z: mining.z }, face: mining.face },
          { action: 'crack_break', position: { x: mining.x, y: mining.y, z: mining.z }, face: mining.face }
        )
      }
      if (Date.now() - mining.lastSwingAt >= 250) {
        mining.lastSwingAt = Date.now()
        swingArm()
      }
    }

    let blockActions
    if (pendingBlockActions.length) {
      inputData.push('block_action')
      blockActions = pendingBlockActions.splice(0, pendingBlockActions.length)
    }

    return {
      move,
      inputData,
      blockActions,
      delta: { x: vel.x, y: onGround ? -0.0784 : vel.y, z: vel.z }
    }
  }

  function lookAt (tx, ty, tz) {
    const dx = Number(tx) - pos.x
    const dy = Number(ty) - pos.y
    const dz = Number(tz) - pos.z
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return
    const horiz = Math.hypot(dx, dz)
    targetYaw = (Math.atan2(-dx, dz) * 180) / Math.PI
    targetPitch = Math.max(-89, Math.min(89, (Math.atan2(-dy, Math.max(1e-4, horiz)) * 180) / Math.PI))
  }

  function setSneak (enabled) {
    const next = Boolean(enabled)
    if (next !== sneaking) {
      sneaking = next
      sneakChanged = true
    }
  }

  function setAutopilot (enabled) {
    const next = Boolean(enabled)
    if (next === autopilot) return
    autopilot = next
    if (next) {
      autopilotEnabledAt = Date.now()
      vel = { x: 0, y: 0, z: 0 }
      targetYaw = null
      targetPitch = null
    } else {
      walkTarget = null
      if (mining) {
        pendingBlockActions.push({
          action: 'abort_break',
          position: { x: mining.x, y: mining.y, z: mining.z },
          face: mining.face
        })
        mining = null
      }
      setSneak(false)
      targetYaw = null
      targetPitch = null
      syncClientPose(true)
    }
  }

  async function walkToBlockCenter (bx, bz, { sneak = false, timeoutMs = 4500, signal } = {}) {
    const tx = Math.floor(bx) + 0.5
    const tz = Math.floor(bz) + 0.5
    setSneak(sneak)
    targetYaw = null
    targetPitch = null
    walkTarget = { x: tx, z: tz }
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline && !signal?.aborted) {
      if (Math.hypot(tx - pos.x, tz - pos.z) <= 0.14) {
        walkTarget = null
        vel.x = 0
        vel.z = 0
        return true
      }
      if (!walkTarget) return Math.hypot(tx - pos.x, tz - pos.z) <= 0.25
      await sleep(40, signal)
    }
    walkTarget = null
    vel.x = 0
    vel.z = 0
    return Math.hypot(tx - pos.x, tz - pos.z) <= 0.35
  }

  async function mineBlock (bx, by, bz, { face = 1, timeoutMs = 8000, signal } = {}) {
    const tx = Math.floor(bx)
    const ty = Math.floor(by)
    const tz = Math.floor(bz)
    const before = getBlockInfo(tx, ty, tz)
    if (before && before.layer === 0) return { ok: true, broken: false, reason: 'already_air' }

    lookAt(tx + 0.5, ty + 0.5, tz + 0.5)
    await sleep(110, signal)

    for (let attempt = 0; attempt < 2 && !signal?.aborted; attempt++) {
      mining = { x: tx, y: ty, z: tz, face, started: false, lastSwingAt: 0 }
      const attemptDeadline = Date.now() + Math.floor(timeoutMs / 2)
      while (Date.now() < attemptDeadline && !signal?.aborted) {
        const cur = getBlockInfo(tx, ty, tz)
        if (!cur || cur.layer === 0 || cur.layer === 3) {
          mining = null
          targetYaw = null
          targetPitch = null
          return { ok: true, broken: true }
        }
        await sleep(60, signal)
      }
      if (mining) {
        pendingBlockActions.push({
          action: 'abort_break',
          position: { x: mining.x, y: mining.y, z: mining.z },
          face: mining.face
        })
        mining = null
      }
      await sleep(80, signal)
    }

    targetYaw = null
    targetPitch = null
    return { ok: false, broken: false, reason: `timed out breaking ${tx},${ty},${tz}` }
  }

  async function placeBlockAt (tx, ty, tz, { preferredBlocks = DEFAULT_FILLER_BLOCKS, preferOrder, signal } = {}) {
    const bx = Math.floor(tx)
    const by = Math.floor(ty)
    const bz = Math.floor(tz)
    const current = getBlockInfo(bx, by, bz)
    if (isSupport(current)) return { ok: true, alreadySolid: true }

    const eq = await equipBlock(preferredBlocks)
    if (!eq.ok) return eq

    for (let attempt = 0; attempt < 2 && !signal?.aborted; attempt++) {
      const support = pickPlacementSupport(getBlockInfo, bx, by, bz, pos, preferOrder)
      if (!support) return { ok: false, reason: `no adjacent support block to place at ${bx},${by},${bz}` }

      lookAt(support.hitWorld.x, support.hitWorld.y, support.hitWorld.z)
      await sleep(120, signal)
      swingArm()

      try {
        upstream.queue('inventory_transaction', {
          transaction: {
            legacy: { legacy_request_id: 0 },
            transaction_type: 'item_use',
            actions: [],
            transaction_data: {
              action_type: 'click_block',
              trigger_type: 'player_input',
              block_position: { x: support.sx, y: support.sy, z: support.sz },
              face: support.face,
              hotbar_slot: selectedSlot,
              hand: 'main_hand',
              held_item: wireItem(hotbarSlots()[selectedSlot]),
              player_pos: { x: pos.x, y: pos.y, z: pos.z },
              click_pos: support.hitPos,
              block_runtime_id: getBlockRuntimeId(support.sx, support.sy, support.sz),
              client_prediction: 'success',
              client_cooldown_state: 'off'
            }
          }
        })
      } catch (err) {
        return { ok: false, reason: err.message }
      }

      const confirmDeadline = Date.now() + 900
      while (Date.now() < confirmDeadline && !signal?.aborted) {
        const after = getBlockInfo(bx, by, bz)
        if (isSupport(after)) {
          targetYaw = null
          targetPitch = null
          return { ok: true, placed: true }
        }
        await sleep(60, signal)
      }
    }

    targetYaw = null
    targetPitch = null
    return { ok: false, reason: `placement at ${bx},${by},${bz} not confirmed` }
  }

  async function placeTorchAt (tx, ty, tz, { signal } = {}) {
    const bx = Math.floor(tx)
    const by = Math.floor(ty)
    const bz = Math.floor(tz)
    const below = getBlockInfo(bx, by - 1, bz)
    if (!isSupport(below)) return { ok: false, reason: 'no solid floor for torch' }
    const eq = await equipItem('torch')
    if (!eq.ok) return eq

    lookAt(bx + 0.5, by, bz + 0.5)
    await sleep(100, signal)
    swingArm()
    try {
      upstream.queue('inventory_transaction', {
        transaction: {
          legacy: { legacy_request_id: 0 },
          transaction_type: 'item_use',
          actions: [],
          transaction_data: {
            action_type: 'click_block',
            trigger_type: 'player_input',
            block_position: { x: bx, y: by - 1, z: bz },
            face: 1,
            hotbar_slot: selectedSlot,
            hand: 'main_hand',
            held_item: wireItem(hotbarSlots()[selectedSlot]),
            player_pos: { x: pos.x, y: pos.y, z: pos.z },
            click_pos: { x: 0.5, y: 1.0, z: 0.5 },
            block_runtime_id: getBlockRuntimeId(bx, by - 1, bz),
            client_prediction: 'success',
            client_cooldown_state: 'off'
          }
        }
      })
    } catch (err) {
      return { ok: false, reason: err.message }
    }
    targetYaw = null
    targetPitch = null
    await sleep(100, signal)
    return { ok: true }
  }

  // --- Clientbound packet listeners (Backend -> Proxy -> Real Client) ---
  player.on('clientbound', ({ name, params }, des) => {
    if (name === 'start_game') {
      runtimeId = params.runtime_entity_id
      entityId = BigInt(params.entity_id || 0)
      dimension = dimensionNumber(params.dimension)
      if (params.player_position) pos = { ...params.player_position }
      if (params.rotation) {
        pitch = params.rotation.x ?? pitch
        yaw = params.rotation.y ?? yaw
      }
      tick = BigInt(params.current_tick ?? 0)
      for (const s of params.itemstates || []) {
        const id = Number(s.runtime_id ?? s.network_id)
        if (!Number.isFinite(id)) continue
        if (s.name) {
          catalog.rawNames.set(id, normalizeName(s.name))
          catalog.names.set(id, s.name)
        }
      }
    } else if (name === 'item_registry') {
      for (const s of params.itemstates || params.items || []) {
        const id = Number(s.runtime_id ?? s.network_id)
        if (!Number.isFinite(id)) continue
        if (s.name) {
          catalog.rawNames.set(id, normalizeName(s.name))
          catalog.names.set(id, s.name)
        }
      }
    } else if (name === 'level_chunk') {
      if (Number.isInteger(Number(params.sub_chunk_count)) && Number(params.sub_chunk_count) > 0) {
        chunks.ingest(params)
      }
    } else if (name === 'subchunk') {
      const origin = params.origin || {}
      const dim = Number(params.dimension) || 0
      for (const entry of params.entries || []) {
        if (entry.result !== 'success') continue
        chunks.ingestSubChunk(
          dim,
          Number(origin.x) + Number(entry.dx || 0),
          Number(origin.z) + Number(entry.dz || 0),
          Number(origin.y) + Number(entry.dy || 0),
          entry.payload
        )
      }
    } else if (name === 'update_block' || name === 'update_block_synced') {
      if (params.position) {
        chunks.paintBlock(dimension, params.position.x, params.position.y, params.position.z, params.block_runtime_id, params.layer)
      }
    } else if (name === 'update_subchunk_blocks') {
      for (const block of [...(params.blocks || []), ...(params.extra || [])]) {
        if (block.position) chunks.paintBlock(dimension, block.position.x, block.position.y, block.position.z, block.runtime_id, 0)
      }
    } else if (name === 'container_open') {
      if (params.window_type === 'inventory') {
        if (pendingProxyInvOpen) {
          const resolveOpen = pendingProxyInvOpen
          pendingProxyInvOpen = null
          des.canceled = true
          resolveOpen(params.window_id)
          return
        }
        openInventoryWindowId = params.window_id
      }
    } else if (name === 'container_close') {
      if (suppressedCloseWindows.delete(params.window_id)) {
        des.canceled = true
        return
      }
      if (params.window_id === openInventoryWindowId) {
        openInventoryWindowId = null
      }
    } else if (name === 'inventory_content') {
      setWindow(params.window_id, params.input)
    } else if (name === 'inventory_slot') {
      setSlot(params.window_id, params.slot, params.item)
    } else if (name === 'inventory_transaction') {
      const actions = params?.transaction?.actions || []
      for (const action of actions) {
        if (action.source_type && action.source_type !== 'container') continue
        setSlot(action.window_id || 'inventory', action.slot, action.new_item)
      }
    } else if (name === 'item_stack_response') {
      applyStackResponses(params.responses)
      const { forClient, forProxy } = remapper.remapServerResponses(params.responses)
      for (const resp of forProxy) {
        const waiter = pendingProxyReqs.get(Number(resp.request_id))
        if (waiter) {
          pendingProxyReqs.delete(Number(resp.request_id))
          waiter(resp)
        }
      }
      if (!forClient.length) {
        des.canceled = true
        return
      }
      params.responses = forClient
    } else if (name === 'player_hotbar') {
      if (params.select_slot !== false && Number.isFinite(Number(params.selected_slot))) {
        selectedSlot = Number(params.selected_slot)
      }
    } else if (name === 'mob_equipment' && matchesSelf(params.runtime_entity_id)) {
      const s = Number(params.selected_slot ?? params.slot)
      if (Number.isFinite(s) && s >= 0 && s <= 8) selectedSlot = s
    } else if (name === 'set_health') {
      const next = Number(params.health)
      if (Number.isFinite(next)) {
        const dropped = healthInitialized && next < health
        health = next
        healthInitialized = true
        if (dropped) notifyDamage(`took damage (HP ${next.toFixed(1)}/${maxHealth})`)
      }
    } else if (name === 'update_attributes' && matchesSelf(params.runtime_entity_id)) {
      for (const attr of params.attributes || []) {
        if (!String(attr.name || '').includes('health')) continue
        const next = Number(attr.current)
        if (Number.isFinite(attr.max) && Number(attr.max) > 0) maxHealth = Number(attr.max)
        if (Number.isFinite(next)) {
          const dropped = healthInitialized && next < health
          health = next
          healthInitialized = true
          if (dropped) notifyDamage(`took damage (HP ${next.toFixed(1)}/${maxHealth})`)
        }
      }
    } else if (name === 'entity_event' && matchesSelf(params.runtime_entity_id)) {
      const ev = params.event_id || params.event
      if (ev === 'hurt_animation') {
        notifyDamage(`hurt! (HP ${health}/${maxHealth})`)
      }
    } else if (name === 'hurt_armor') {
      if (Number(params.damage) > 0) {
        notifyDamage(`armor damaged (dmg=${params.damage}, HP ${health}/${maxHealth})`)
      }
    } else if (name === 'set_entity_data' && matchesSelf(params.runtime_entity_id)) {
      for (const m of params.metadata || []) {
        if (m.key === 'flags' && m.value != null) {
          try {
            const flags = BigInt(m.value)
            const nextOnFire = (flags & 1n) !== 0n
            const caughtFire = !onFire && nextOnFire
            onFire = nextOnFire
            if (caughtFire) notifyDamage('caught fire!')
          } catch { /* ignore */ }
        }
      }
    } else if (name === 'add_entity') {
      const rid = String(params.runtime_id)
      const uid = String(params.unique_id ?? rid)
      if (!matchesSelf(rid)) {
        entities.set(rid, {
          runtimeId: rid,
          uniqueId: uid,
          type: String(params.entity_type || ''),
          position: params.position ? { ...params.position } : { x: 0, y: 0, z: 0 }
        })
        entityByUnique.set(uid, rid)
      }
    } else if (name === 'move_entity') {
      const ent = entities.get(String(params.runtime_entity_id))
      if (ent && params.position) ent.position = { ...params.position }
    } else if (name === 'move_entity_delta') {
      const ent = entities.get(String(params.runtime_entity_id))
      if (ent) {
        if (Number.isFinite(params.x)) ent.position.x = params.x
        if (Number.isFinite(params.y)) ent.position.y = params.y
        if (Number.isFinite(params.z)) ent.position.z = params.z
      }
    } else if (name === 'remove_entity') {
      const uid = String(params.entity_id_self ?? '')
      const rid = entityByUnique.get(uid) || uid
      entityByUnique.delete(uid)
      entities.delete(rid)
    } else if (name === 'move_player' && matchesSelf(params.runtime_id)) {
      if (params.position) pos = { ...params.position }
      if (Number.isFinite(params.pitch)) pitch = params.pitch
      if (Number.isFinite(params.yaw)) yaw = params.yaw
      if (params.on_ground != null) onGround = Boolean(params.on_ground)
    } else if (name === 'correct_player_move_prediction' && params.prediction_type === 'player') {
      if (params.position) pos = { ...params.position }
      if (params.delta) vel = { ...params.delta }
      if (params.rotation) {
        pitch = params.rotation.x ?? pitch
        yaw = params.rotation.y ?? yaw
      }
      if (params.on_ground != null) onGround = Boolean(params.on_ground)
      if (autopilot) syncClientPose(true)
    } else if (name === 'set_entity_motion' && matchesSelf(params.runtime_entity_id)) {
      if (params.velocity) {
        vel = { ...params.velocity }
        onGround = false
      }
    }
  })

  // --- Serverbound packet listeners (Real Client -> Proxy -> Backend) ---
  player.on('serverbound', ({ name, params }, des) => {
    if (name === 'item_stack_request') {
      remapper.remapClientRequests(params.requests)
      return
    }

    if (name === 'container_close') {
      if (params.window_id === openInventoryWindowId) openInventoryWindowId = null
      return
    }

    if (name === 'mob_equipment') {
      const s = Number(params.selected_slot ?? params.slot)
      if (Number.isFinite(s) && s >= 0 && s <= 8) selectedSlot = s
      return
    }

    if (name === 'text' && typeof params.message === 'string') {
      const trimmed = params.message.trim()
      if (trimmed === chatPrefix || trimmed.startsWith(`${chatPrefix} `)) {
        des.canceled = true
        onChatCommand?.(trimmed)
        return
      }
    }

    if (name !== 'player_auth_input') return

    if (params.item_stack_request) {
      remapper.remapSingleClientRequest(params.item_stack_request)
    }
    if (params.tick != null) tick = BigInt(params.tick)

    if (!autopilot) {
      if (params.position) pos = { ...params.position }
      if (Number.isFinite(params.pitch)) pitch = params.pitch
      if (Number.isFinite(params.yaw)) yaw = params.yaw
      if (params.delta) vel = { ...params.delta }
      onGround = Array.isArray(params.input_data) && params.input_data.includes('vertical_collision')
      return
    }

    if (autoYieldEnabled && Date.now() - autopilotEnabledAt > 700) {
      const rawInputs = Array.isArray(params.input_data) ? params.input_data : []
      if (rawInputs.some((flag) => HUMAN_MOVE_INPUTS.has(flag))) {
        setAutopilot(false)
        onAutoYield?.()
        return
      }
    }

    const sim = stepSimulation()
    const pRad = (pitch * Math.PI) / 180
    const yRad = (yaw * Math.PI) / 180

    params.pitch = pitch
    params.yaw = yaw
    params.head_yaw = yaw
    params.position = { x: pos.x, y: pos.y, z: pos.z }
    params.move_vector = sim.move
    params.raw_move_vector = sim.move
    params.delta = sim.delta
    params.input_data = sim.inputData
    params.interact_rotation = { x: pitch, z: yaw }
    params.camera_orientation = {
      x: Math.cos(pRad) * Math.sin(yRad),
      y: Math.sin(pRad),
      z: -Math.cos(pRad) * Math.cos(yRad)
    }
    params.block_action = sim.blockActions
    params.transaction = undefined

    syncClientPose(false)
  })

  function getNearbyHostiles (radius = 7) {
    const out = []
    for (const ent of entities.values()) {
      if (!HOSTILE_RE.test(ent.type)) continue
      const d = Math.hypot(ent.position.x - pos.x, ent.position.y - pos.y, ent.position.z - pos.z)
      if (d <= radius) out.push({ ...ent, distance: d })
    }
    return out.sort((a, b) => a.distance - b.distance)
  }

  function hasFallingBlockInColumn (bx, bz, minY = -64) {
    const tx = Math.floor(bx)
    const tz = Math.floor(bz)
    for (const ent of entities.values()) {
      if (!/falling_block/i.test(ent.type)) continue
      if (
        Math.floor(ent.position.x) === tx &&
        Math.floor(ent.position.z) === tz &&
        ent.position.y >= minY - 0.5
      ) {
        return true
      }
    }
    return false
  }

  function destroy () {
    if (pendingProxyInvOpen) {
      const resolveOpen = pendingProxyInvOpen
      pendingProxyInvOpen = null
      resolveOpen(null)
    }
    for (const waiter of pendingProxyReqs.values()) waiter({ status: 'closed' })
    pendingProxyReqs.clear()
  }

  player.once('close', destroy)

  return {
    getBlockInfo,
    getBlockRuntimeId,
    getPose: () => ({ x: pos.x, y: pos.y, z: pos.z, yaw, pitch, onGround }),
    getHealth: () => ({ health, maxHealth, onFire }),
    getNearbyHostiles,
    hasFallingBlockInColumn,
    getInventorySummary,
    isAutopilot: () => autopilot,
    setAutopilot,
    setAutoYield: (enabled) => { autoYieldEnabled = Boolean(enabled) },
    isAutoYield: () => autoYieldEnabled,
    setSneak,
    lookAt,
    walkToBlockCenter,
    mineBlock,
    placeBlockAt,
    placeTorchAt,
    equipBestPickaxe,
    equipBestShovel,
    equipBlock,
    equipItem,
    dropExcessJunk,
    sendLocalChat,
    sendActionBar,
    playSound,
    syncClientPose,
    getRuntimeId: () => runtimeId,
    getEntityId: () => entityId,
    destroy
  }
}

module.exports = {
  createRequestIdRemapper,
  getItemDurability,
  faceClickPos,
  pickPlacementSupport,
  createProxyController,
  DEFAULT_FILLER_BLOCKS,
  PICKAXE_TIER_RANK,
  SHOVEL_TIER_RANK
}
