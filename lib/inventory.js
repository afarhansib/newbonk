'use strict'

const nbt = require('prismarine-nbt')

const TRACKED = new Set(['inventory', 'armor', 'offhand', 'hotbar'])
const CHAT_LINE = 220

// inventory_transaction actions use raw WindowID bytes, not the string mapper.
const WINDOW_BY_CODE = {
  0: 'inventory',
  119: 'offhand',
  120: 'armor',
  121: 'creative',
  122: 'hotbar',
  123: 'fixed_inventory',
  124: 'ui'
}

const CONTAINER_TO_WINDOW = {
  inventory: 'inventory',
  hotbar: 'hotbar',
  armor: 'armor',
  offhand: 'offhand',
  ui: 'ui',
  cursor: 'ui',
  hotbar_and_inventory: 'inventory'
}

function stripCodes (text) {
  return String(text || '').replace(/§./g, '').replace(/\s+/g, ' ').trim()
}

function titleCase (name) {
  const raw = String(name || '').replace(/^minecraft:/, '').replace(/[_-]+/g, ' ').trim()
  if (!raw) return '?'
  return raw.replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function loadStaticNames (version) {
  const names = new Map()
  const rawNames = new Map()
  if (!version) return { names, rawNames }
  try {
    const mcData = require('minecraft-data')(`bedrock_${version}`)
    const items = mcData.items || {}
    for (const item of Object.values(items)) {
      if (item == null || item.id == null) continue
      const id = Number(item.id)
      names.set(id, item.displayName || titleCase(item.name))
      if (item.name) rawNames.set(id, String(item.name).replace(/^minecraft:/, ''))
    }
  } catch { /* unknown version — registry packet still fills names */ }
  return { names, rawNames }
}

function simplifyExtra (extra) {
  if (!extra || !extra.has_nbt || !extra.nbt) return null
  try {
    const payload = extra.nbt.nbt || extra.nbt
    return nbt.simplify(payload)
  } catch {
    return null
  }
}

function itemLabel (item, names) {
  if (!item || !item.network_id) return null
  const tag = simplifyExtra(item.extra)
  const custom = stripCodes(tag?.display?.Name)
  if (custom) return custom
  const known = names.get(Number(item.network_id))
  if (known) return known
  return `id:${item.network_id}`
}

function nonempty (item) {
  return Boolean(item && item.network_id && Number(item.count) > 0)
}

function normalizeQuery (text) {
  return stripCodes(text)
    .toLowerCase()
    .replace(/^minecraft:/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function labelMatches (label, query) {
  const a = normalizeQuery(label)
  const b = normalizeQuery(query)
  if (!a || !b) return false
  if (a === b || a.includes(b)) return true
  return b.split(' ').every((word) => word && a.includes(word))
}

function stackIdOf (item) {
  if (!nonempty(item)) return 0
  if (item.has_stack_id) return Number(item.stack_id) || 0
  return 0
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

function resolveWindowId (value) {
  if (value == null || value === false) return null
  if (typeof value === 'string') {
    const name = value.toLowerCase()
    return TRACKED.has(name) || name === 'ui' ? name : null
  }
  const code = Number(value)
  if (!Number.isFinite(code)) return null
  return WINDOW_BY_CODE[code] || null
}

function aggregate (slots, names) {
  const totals = new Map()
  for (const item of slots || []) {
    if (!nonempty(item)) continue
    const label = itemLabel(item, names)
    const count = Number(item.count) || 1
    totals.set(label, (totals.get(label) || 0) + count)
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, count]) => `${count}x ${label}`)
}

function chunkLines (parts, maxLen = CHAT_LINE) {
  if (!parts.length) return ['(empty)']
  const lines = []
  let current = ''
  for (const part of parts) {
    const next = current ? `${current}, ${part}` : part
    if (next.length <= maxLen) {
      current = next
      continue
    }
    if (current) lines.push(current)
    if (part.length <= maxLen) {
      current = part
      continue
    }
    lines.push(part.slice(0, maxLen - 1) + '…')
    current = ''
  }
  if (current) lines.push(current)
  return lines
}

/**
 * Keep the bot's inventory windows in sync from server packets.
 * @returns {{ formatChat: () => string[], snapshot: () => object, clear: () => void }}
 */
function attachInventory (client, { log = console.log, version } = {}) {
  const windows = new Map()
  const initialStatic = loadStaticNames(typeof version === 'function' ? version() : version)
  let names = initialStatic.names
  let rawNames = initialStatic.rawNames
  let seenContent = false
  let runtimeId = null
  let selectedSlot = 0
  let nextRequestId = -1
  let refreshWaiters = []
  let refreshInFlight = false
  let refreshTimer = null

  function resolveVersion () {
    return (typeof version === 'function' ? version() : version) || client?.options?.version || client?.version
  }

  function ensureStatic () {
    if (names.size) return
    const loaded = loadStaticNames(resolveVersion())
    names = loaded.names
    rawNames = loaded.rawNames
  }

  function setWindow (windowId, slots) {
    const id = resolveWindowId(windowId) || String(windowId || '')
    if (!TRACKED.has(id)) return
    windows.set(id, Array.isArray(slots) ? slots.slice() : [])
    if (id === 'inventory' || id === 'hotbar') {
      seenContent = true
      settleRefresh()
    }
  }

  function setSlot (windowId, slot, item) {
    const id = resolveWindowId(windowId) || String(windowId || '')
    if (!TRACKED.has(id)) return
    const index = Number(slot)
    if (!Number.isFinite(index) || index < 0) return
    let list = windows.get(id)
    if (!list) {
      list = []
      windows.set(id, list)
    }
    while (list.length <= index) list.push({ network_id: 0, count: 0 })
    list[index] = item || { network_id: 0, count: 0 }
    if (id === 'inventory' || id === 'hotbar') seenContent = true

    // Keep the combined inventory window and the hotbar window aligned.
    if (id === 'hotbar' && index <= 8) {
      const inv = windows.get('inventory')
      if (inv) {
        while (inv.length <= index) inv.push({ network_id: 0, count: 0 })
        inv[index] = list[index]
      }
    } else if (id === 'inventory' && index <= 8) {
      const hot = windows.get('hotbar')
      if (hot) {
        while (hot.length <= index) hot.push({ network_id: 0, count: 0 })
        hot[index] = list[index]
      }
    }
  }

  function settleRefresh () {
    if (!refreshInFlight) return
    refreshInFlight = false
    if (refreshTimer) {
      clearTimeout(refreshTimer)
      refreshTimer = null
    }
    const waiters = refreshWaiters
    refreshWaiters = []
    for (const resolve of waiters) resolve(true)
  }

  /**
   * Ask the server to resend inventory windows (BDS answers inventory_mismatch
   * with inventory_content). Pickup updates normally arrive as inventory_transaction.
   */
  function refresh (timeoutMs = 800) {
    if (refreshInFlight) {
      return new Promise((resolve) => refreshWaiters.push(resolve))
    }
    refreshInFlight = true
    return new Promise((resolve) => {
      refreshWaiters.push(resolve)
      refreshTimer = setTimeout(() => settleRefresh(), timeoutMs)
      try {
        client.queue('inventory_transaction', {
          transaction: {
            legacy: { legacy_request_id: 0 },
            transaction_type: 'inventory_mismatch',
            actions: []
          }
        })
      } catch (err) {
        log('Inventory refresh failed:', err.message)
        settleRefresh()
      }
    })
  }

  function applyTransaction (packet) {
    const tx = packet?.transaction || packet
    const actions = tx?.actions
    if (!Array.isArray(actions) || !actions.length) return
    for (const action of actions) {
      if (action.source_type && action.source_type !== 'container') continue
      const windowId = resolveWindowId(action.window_id) || 'inventory'
      if (!TRACKED.has(windowId)) continue
      setSlot(windowId, action.slot, action.new_item)
    }
  }

  function applyStackResponse (packet) {
    for (const response of packet?.responses || []) {
      const status = response.status
      if (status != null && status !== 'ok' && status !== 0 && status !== 'success') continue
      for (const container of response.containers || []) {
        const containerId = container.slot_type?.container_id || container.container_id
        const mapped = CONTAINER_TO_WINDOW[containerId] || resolveWindowId(containerId)
        if (!mapped || !TRACKED.has(mapped)) continue
        for (const info of container.slots || []) {
          const slot = Number(info.slot ?? info.hotbar_slot)
          if (!Number.isFinite(slot) || slot < 0) continue
          // inventory container slots are bag-only (0..26 → window 9..35)
          const windowSlot = mapped === 'inventory' && containerId === 'inventory'
            ? slot + 9
            : slot
          const count = Number(info.count) || 0
          if (count <= 0) {
            setSlot(mapped, windowSlot, { network_id: 0, count: 0 })
            continue
          }
          const list = windows.get(mapped) || []
          const prev = list[windowSlot]
          if (!nonempty(prev)) {
            // Response has no network_id; ask for a full copy when we lack the item type.
            refresh(500).catch(() => {})
            continue
          }
          const stackId = info.item_stack_id ?? info.stack_id
          setSlot(mapped, windowSlot, {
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

  function emptyItem () {
    return { network_id: 0, count: 0 }
  }

  function allocateRequestId () {
    const id = nextRequestId
    nextRequestId -= 2
    return id
  }

  function sendSwap (fromContainer, fromSlot, fromItem, toContainer, toSlot, toItem) {
    client.queue('item_stack_request', {
      requests: [{
        request_id: allocateRequestId(),
        actions: [{
          type_id: 'swap',
          legacy_type_id: 2,
          source: slotRef(fromContainer, fromSlot, fromItem),
          destination: slotRef(toContainer, toSlot, toItem)
        }],
        custom_names: [],
        cause: -1
      }]
    })
  }

  function sendPlaceOne (fromContainer, fromSlot, fromItem, toContainer, toSlot) {
    client.queue('item_stack_request', {
      requests: [{
        request_id: allocateRequestId(),
        actions: [{
          type_id: 'place',
          legacy_type_id: 1,
          count: 1,
          source: slotRef(fromContainer, fromSlot, fromItem),
          destination: slotRef(toContainer, toSlot, emptyItem())
        }],
        custom_names: [],
        cause: -1
      }]
    })
  }

  function armorSlotAndScore (rawName) {
    const raw = String(rawName || '').replace(/^minecraft:/, '').toLowerCase()
    let slot = -1
    if (raw.endsWith('_helmet') || raw === 'turtle_helmet') slot = 0
    else if (raw.endsWith('_chestplate') || raw === 'elytra') slot = 1
    else if (raw.endsWith('_leggings')) slot = 2
    else if (raw.endsWith('_boots')) slot = 3
    if (slot < 0) return null
    let score = 1
    if (raw.startsWith('netherite_')) score = 6
    else if (raw.startsWith('diamond_')) score = 5
    else if (raw.startsWith('iron_')) score = 4
    else if (raw.startsWith('chainmail_')) score = 3
    else if (raw === 'turtle_helmet') score = 2.5
    else if (raw.startsWith('golden_')) score = 2
    else if (raw === 'elytra') score = 4.5
    return { slot, score }
  }

  function equipArmor () {
    ensureStatic()
    if (!seenContent) return { error: 'inventory not synced yet' }
    const armorWin = windows.get('armor') || []
    while (armorWin.length < 4) armorWin.push(emptyItem())
    windows.set('armor', armorWin)

    const inv = inventorySlots()
    const equipped = []

    for (let targetSlot = 0; targetSlot < 4; targetSlot++) {
      const curItem = armorWin[targetSlot]
      const curRaw = nonempty(curItem) ? (rawNames.get(Number(curItem.network_id)) || '') : ''
      const curInfo = curRaw ? armorSlotAndScore(curRaw) : null
      let bestScore = curInfo ? curInfo.score : 0
      let best = null

      for (let i = 0; i < 36; i++) {
        const item = inv[i]
        if (!nonempty(item)) continue
        const raw = rawNames.get(Number(item.network_id)) || ''
        const info = armorSlotAndScore(raw)
        if (!info || info.slot !== targetSlot) continue
        if (info.score > bestScore) {
          bestScore = info.score
          best = { windowSlot: i, item, label: itemLabel(item, names) }
        }
      }

      if (!best) continue
      const fromContainer = best.windowSlot < 9 ? 'hotbar' : 'inventory'
      const fromSlot = best.windowSlot < 9 ? best.windowSlot : best.windowSlot - 9
      if (nonempty(curItem)) {
        sendSwap(fromContainer, fromSlot, best.item, 'armor', targetSlot, curItem)
      } else {
        sendPlaceOne(fromContainer, fromSlot, best.item, 'armor', targetSlot)
      }
      armorWin[targetSlot] = best.item
      const list = windows.get('inventory')
      if (list) {
        while (list.length <= best.windowSlot) list.push(emptyItem())
        list[best.windowSlot] = nonempty(curItem) ? curItem : emptyItem()
      }
      if (best.windowSlot < 9) {
        const hot = windows.get('hotbar')
        if (hot) {
          while (hot.length <= best.windowSlot) hot.push(emptyItem())
          hot[best.windowSlot] = nonempty(curItem) ? curItem : emptyItem()
        }
      }
      equipped.push(best.label)
    }

    if (!equipped.length) {
      return { ok: true, equipped: [], message: 'no better armor found in inventory' }
    }
    return { ok: true, equipped, message: `equipped ${equipped.join(', ')}` }
  }

  function selectHotbar (slot) {
    const index = Math.max(0, Math.min(8, Number(slot) | 0))
    if (runtimeId == null) return { error: 'not spawned yet' }
    const item = hotbarSlots()[index] || emptyItem()
    client.queue('mob_equipment', {
      runtime_entity_id: runtimeId,
      item: wireItem(item),
      slot: index,
      selected_slot: index,
      window_id: 'inventory'
    })
    selectedSlot = index
    const label = nonempty(item) ? itemLabel(item, names) : 'empty'
    return { ok: true, slot: index, label, message: `holding ${label} (slot ${index})` }
  }

  /**
   * Hold an item in the main hand.
   * @param {string} query slot 0-8, or item name fragment (e.g. "sword")
   */
  function hold (query) {
    ensureStatic()
    const q = String(query || '').trim()
    if (!q) {
      const item = hotbarSlots()[selectedSlot] || emptyItem()
      const label = nonempty(item) ? itemLabel(item, names) : 'empty'
      return { ok: true, slot: selectedSlot, label, message: `holding ${label} (slot ${selectedSlot})` }
    }
    if (/^[0-8]$/.test(q)) return selectHotbar(Number(q))

    const hot = hotbarSlots()
    for (let i = 0; i < 9; i++) {
      const item = hot[i]
      if (!nonempty(item)) continue
      if (labelMatches(itemLabel(item, names), q)) return selectHotbar(i)
    }

    const inv = inventorySlots()
    for (let i = 9; i < inv.length; i++) {
      const item = inv[i]
      if (!nonempty(item)) continue
      if (!labelMatches(itemLabel(item, names), q)) continue

      let target = -1
      for (let h = 0; h < 9; h++) {
        if (!nonempty(hot[h])) {
          target = h
          break
        }
      }
      if (target === -1) target = selectedSlot

      const bagSlot = i - 9
      const other = hot[target] || emptyItem()
      sendSwap('inventory', bagSlot, item, 'hotbar', target, other)

      // Keep local windows in sync until the server echoes slot updates.
      const list = windows.get('inventory')
      if (list) {
        list[target] = item
        list[i] = other
      }
      const hotWin = windows.get('hotbar')
      if (hotWin) hotWin[target] = item

      const selected = selectHotbar(target)
      if (selected.error) return selected
      return {
        ok: true,
        slot: target,
        label: itemLabel(item, names),
        message: `holding ${itemLabel(item, names)} (slot ${target}, from bag)`
      }
    }

    return { error: `no item matching "${q}"` }
  }

  function equipBagSlot (bagWindowSlot) {
    ensureStatic()
    const slot = Number(bagWindowSlot)
    if (!Number.isInteger(slot) || slot < 9 || slot > 35) {
      return { error: 'invalid bag slot (expected 9-35)' }
    }
    const inv = inventorySlots()
    const item = inv[slot]
    if (!nonempty(item)) return { error: 'that bag slot is empty' }
    const hot = hotbarSlots()
    const other = hot[selectedSlot] || emptyItem()
    sendSwap('inventory', slot - 9, item, 'hotbar', selectedSlot, other)
    const list = windows.get('inventory')
    if (list) {
      while (list.length <= slot) list.push(emptyItem())
      list[selectedSlot] = item
      list[slot] = other
    }
    const hotWin = windows.get('hotbar')
    if (hotWin) {
      while (hotWin.length <= selectedSlot) hotWin.push(emptyItem())
      hotWin[selectedSlot] = item
    }
    return selectHotbar(selectedSlot)
  }

  client.on('item_registry', (packet) => {
    const states = packet?.itemstates || packet?.items || []
    if (!Array.isArray(states) || !states.length) return
    ensureStatic()
    for (const state of states) {
      const id = Number(state.runtime_id ?? state.network_id)
      if (!Number.isFinite(id)) continue
      const label = titleCase(state.name)
      if (label && label !== '?') names.set(id, label)
      if (state.name) rawNames.set(id, String(state.name).replace(/^minecraft:/, ''))
    }
    log(`Item registry: ${states.length} names`)
  })

  client.on('start_game', (packet) => {
    runtimeId = packet.runtime_entity_id
    ensureStatic()
    const states = packet?.itemstates
    if (!Array.isArray(states)) return
    for (const state of states) {
      const id = Number(state.runtime_id ?? state.network_id)
      if (!Number.isFinite(id)) continue
      const label = titleCase(state.name)
      if (label && label !== '?') names.set(id, label)
      if (state.name) rawNames.set(id, String(state.name).replace(/^minecraft:/, ''))
    }
  })

  client.on('inventory_content', (packet) => {
    setWindow(packet.window_id, packet.input)
  })

  client.on('inventory_slot', (packet) => {
    setSlot(packet.window_id, packet.slot, packet.item)
  })

  // Pickups /give land here on server-auth inventory, not as inventory_slot.
  client.on('inventory_transaction', (packet) => {
    applyTransaction(packet)
  })

  client.on('item_stack_response', (packet) => {
    applyStackResponse(packet)
  })

  client.on('player_hotbar', (packet) => {
    if (packet?.select_slot === false) return
    const slot = Number(packet?.selected_slot)
    if (Number.isFinite(slot) && slot >= 0 && slot <= 8) selectedSlot = slot
  })

  client.on('mob_equipment', (packet) => {
    if (runtimeId == null || packet?.runtime_entity_id == null) return
    try {
      if (BigInt(packet.runtime_entity_id) !== BigInt(runtimeId)) return
    } catch {
      return
    }
    const slot = Number(packet.selected_slot ?? packet.slot)
    if (Number.isFinite(slot) && slot >= 0 && slot <= 8) selectedSlot = slot
  })

  function mapSlots (slots, length, slotOffset = 0) {
    const out = []
    for (let i = 0; i < length; i++) {
      const item = slots[i]
      const slot = slotOffset + i
      if (!nonempty(item)) {
        out.push({ slot, empty: true })
        continue
      }
      const id = Number(item.network_id)
      out.push({
        slot,
        empty: false,
        networkId: id,
        count: Number(item.count) || 1,
        name: itemLabel(item, names),
        rawName: rawNames.get(id) || ''
      })
    }
    return out
  }

  function snapshot () {
    ensureStatic()
    return {
      synced: seenContent,
      selectedSlot,
      hotbar: mapSlots(hotbarSlots(), 9, 0),
      inventory: mapSlots(inventorySlots().slice(9, 36), 27, 9),
      armor: mapSlots(windows.get('armor') || [], 4, 0),
      offhand: mapSlots(windows.get('offhand') || [], 1, 0)
    }
  }

  function formatChat () {
    ensureStatic()
    if (!seenContent && !windows.has('inventory') && !windows.has('hotbar')) {
      return ['inventory not synced yet']
    }

    const inv = aggregate([
      ...(windows.get('inventory') || []),
      ...(windows.get('hotbar') || [])
    ], names)
    const armor = aggregate(windows.get('armor') || [], names)
    const offhand = aggregate(windows.get('offhand') || [], names)

    if (!inv.length && !armor.length && !offhand.length) {
      return ['inventory empty']
    }

    const lines = []
    if (inv.length) {
      const chunks = chunkLines(inv, CHAT_LINE - 5)
      lines.push(`inv: ${chunks[0]}`)
      for (let i = 1; i < chunks.length; i++) lines.push(chunks[i])
    } else {
      lines.push('inv: (empty)')
    }
    if (armor.length) {
      const chunks = chunkLines(armor, CHAT_LINE - 7)
      lines.push(`armor: ${chunks[0]}`)
      for (let i = 1; i < chunks.length; i++) lines.push(chunks[i])
    }
    if (offhand.length) lines.push(`off: ${offhand.join(', ')}`)
    return lines
  }

  function clear () {
    windows.clear()
    seenContent = false
    selectedSlot = 0
  }

  return {
    formatChat,
    snapshot,
    hold,
    selectHotbar,
    equipBagSlot,
    equipArmor,
    getHeldItem: () => wireItem(hotbarSlots()[selectedSlot]),
    refresh,
    clear,
    windows,
    names,
    getSelectedSlot: () => selectedSlot
  }
}

module.exports = { attachInventory, aggregate, itemLabel, chunkLines, labelMatches }
