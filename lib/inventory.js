'use strict'

const nbt = require('prismarine-nbt')

const TRACKED = new Set(['inventory', 'armor', 'offhand', 'hotbar'])
const CHAT_LINE = 220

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
  if (!version) return names
  try {
    const mcData = require('minecraft-data')(`bedrock_${version}`)
    const items = mcData.items || {}
    for (const item of Object.values(items)) {
      if (item == null || item.id == null) continue
      names.set(Number(item.id), item.displayName || titleCase(item.name))
    }
  } catch { /* unknown version — registry packet still fills names */ }
  return names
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
  let names = loadStaticNames(typeof version === 'function' ? version() : version)
  let seenContent = false

  function resolveVersion () {
    return (typeof version === 'function' ? version() : version) || client?.options?.version || client?.version
  }

  function ensureStatic () {
    if (names.size) return
    names = loadStaticNames(resolveVersion())
  }

  function setWindow (windowId, slots) {
    const id = String(windowId || '')
    if (!TRACKED.has(id)) return
    windows.set(id, Array.isArray(slots) ? slots.slice() : [])
    if (id === 'inventory' || id === 'hotbar') seenContent = true
  }

  function setSlot (windowId, slot, item) {
    const id = String(windowId || '')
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
    }
    log(`Item registry: ${states.length} names`)
  })

  client.on('start_game', (packet) => {
    ensureStatic()
    const states = packet?.itemstates
    if (!Array.isArray(states)) return
    for (const state of states) {
      const id = Number(state.runtime_id ?? state.network_id)
      if (!Number.isFinite(id)) continue
      const label = titleCase(state.name)
      if (label && label !== '?') names.set(id, label)
    }
  })

  client.on('inventory_content', (packet) => {
    setWindow(packet.window_id, packet.input)
  })

  client.on('inventory_slot', (packet) => {
    setSlot(packet.window_id, packet.slot, packet.item)
  })

  function snapshot () {
    ensureStatic()
    const out = {}
    for (const [id, slots] of windows) {
      out[id] = slots.map((item, slot) => {
        if (!nonempty(item)) return { slot, empty: true }
        return {
          slot,
          networkId: item.network_id,
          count: item.count,
          name: itemLabel(item, names)
        }
      })
    }
    return out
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
  }

  return { formatChat, snapshot, clear, windows, names }
}

module.exports = { attachInventory, aggregate, itemLabel, chunkLines }
