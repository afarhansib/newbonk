'use strict'

// Priority order for auto-eating (higher score = preferred).
// Values are approximate nutrition + saturation weighting for survival AFK bots.
const FOOD_SCORES = {
  golden_carrot: 100,
  cooked_beef: 95,
  cooked_porkchop: 95,
  cooked_mutton: 85,
  cooked_salmon: 82,
  cooked_chicken: 78,
  baked_potato: 76,
  bread: 74,
  cooked_rabbit: 72,
  cooked_cod: 70,
  pumpkin_pie: 68,
  rabbit_stew: 66,
  mushroom_stew: 62,
  beetroot_soup: 62,
  honey_bottle: 60,
  apple: 52,
  carrot: 50,
  melon_slice: 44,
  sweet_berries: 42,
  glow_berries: 42,
  dried_kelp: 40,
  cookie: 36,
  beetroot: 34,
  potato: 30,
  beef: 26,
  porkchop: 26,
  mutton: 24,
  cod: 20,
  salmon: 20,
  rabbit: 20,
  tropical_fish: 16,
  golden_apple: 12,
  enchanted_golden_apple: 10
}

// Always-edible even at 20/20 hunger
const ALWAYS_EDIBLE = new Set([
  'golden_apple',
  'enchanted_golden_apple',
  'honey_bottle'
])

// Fast-eat items (0.8s instead of 1.6s)
const FAST_FOOD = new Set(['dried_kelp'])

// Manual-only foods (excluded from auto-eat unless explicitly requested)
const MANUAL_ONLY_FOOD = new Set([
  'rotten_flesh',
  'spider_eye',
  'pufferfish',
  'poisonous_potato',
  'chorus_fruit',
  'chicken' // raw chicken can cause hunger debuff
])

function normFood (raw) {
  return String(raw || '').replace(/^minecraft:/, '').toLowerCase().trim()
}

function isEdible (rawName, allowManualOnly = false) {
  const key = normFood(rawName)
  if (!key) return false
  if (FOOD_SCORES[key] != null) return true
  if (allowManualOnly && MANUAL_ONLY_FOOD.has(key)) return true
  return false
}

function pickBestFood (snapshot, { query = '', emergency = false, fullHunger = false } = {}) {
  if (!snapshot) return null
  const q = normFood(query).replace(/[_-]+/g, ' ')
  const candidates = []

  const scan = (slots, area) => {
    for (const s of slots || []) {
      if (!s || s.empty) continue
      const raw = normFood(s.rawName)
      const label = normFood(s.name).replace(/[_-]+/g, ' ')
      if (q) {
        if (!raw.includes(q.replace(/\s+/g, '_')) && !label.includes(q)) continue
        if (!isEdible(raw, true)) continue
      } else {
        if (!isEdible(raw, false)) continue
        if (fullHunger && !ALWAYS_EDIBLE.has(raw)) continue
      }
      let score = FOOD_SCORES[raw] ?? 1
      if (emergency && (raw === 'golden_apple' || raw === 'enchanted_golden_apple')) {
        score += 200
      }
      // Prefer hotbar slightly over bag to avoid extra swap when equal
      if (area === 'hotbar') score += 2
      candidates.push({ slot: s.slot, area, rawName: raw, name: s.name || raw, count: s.count || 1, score })
    }
  }

  scan(snapshot.hotbar, 'hotbar')
  scan(snapshot.inventory, 'inventory')

  if (!candidates.length) return null
  candidates.sort((a, b) => b.score - a.score)
  return candidates[0]
}

function attachAutoEat (client, {
  inventory,
  movement,
  settings,
  log = console.log,
  onUpdate
} = {}) {
  let runtimeId = null
  let health = 20
  let maxHealth = 20
  let hunger = 20
  let saturation = 5
  let eating = false
  let lastEatEnd = 0
  let lastNoFoodLog = 0
  let eatTimers = []
  let checkTimer = null
  let closed = false

  function clearEatTimers () {
    for (const id of eatTimers) clearTimeout(id)
    eatTimers = []
  }

  function schedule (fn, ms) {
    const id = setTimeout(() => {
      eatTimers = eatTimers.filter((t) => t !== id)
      if (!closed) fn()
    }, ms)
    if (typeof id.unref === 'function') id.unref()
    eatTimers.push(id)
  }

  function isSelfRuntime (rid) {
    if (runtimeId == null || rid == null) return false
    try {
      return BigInt(rid) === BigInt(runtimeId)
    } catch {
      return String(rid) === String(runtimeId)
    }
  }

  function sendUseItem (slot, heldItem, pose) {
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
          hotbar_slot: slot,
          hand: 'main_hand',
          held_item: heldItem || { network_id: 0 },
          player_pos: { x: pose.x, y: pose.y, z: pose.z },
          click_pos: { x: 0, y: 0, z: 0 },
          block_runtime_id: 0,
          client_prediction: 'success',
          client_cooldown_state: 'off'
        }
      }
    })
  }

  function sendReleaseConsume (slot, heldItem, pose) {
    client.queue('inventory_transaction', {
      transaction: {
        legacy: { legacy_request_id: 0 },
        transaction_type: 'item_release',
        actions: [],
        transaction_data: {
          action_type: 'consume',
          hotbar_slot: slot,
          held_item: heldItem || { network_id: 0 },
          head_pos: { x: pose.x, y: pose.y, z: pose.z },
          hand: 'main_hand'
        }
      }
    })
  }

  function sendEatTick (networkId) {
    if (runtimeId == null) return
    try {
      client.queue('entity_event', {
        runtime_entity_id: runtimeId,
        event_id: 'eating_item',
        data: (Number(networkId) || 0) << 16
      })
    } catch { /* ignore */ }
  }

  function eatNow ({ query = '', manual = false } = {}) {
    if (closed) return { ok: false, message: 'client closed' }
    if (eating) return { ok: false, message: 'already eating' }
    if (!inventory) return { ok: false, message: 'inventory unavailable' }

    const snap = inventory.snapshot()
    if (!snap.synced) return { ok: false, message: 'inventory not synced yet' }

    const fullHunger = hunger >= 20
    const emergency = health <= 8
    const pick = pickBestFood(snap, { query, emergency, fullHunger: !manual && fullHunger })
    if (!pick) {
      if (manual) {
        return {
          ok: false,
          message: query ? `no edible "${query}" found in inventory` : 'no food in inventory'
        }
      }
      const now = Date.now()
      if (now - lastNoFoodLog > 60000) {
        lastNoFoodLog = now
        log(`[eat] hungry (${hunger.toFixed(0)}/20, hp ${health.toFixed(0)}/${maxHealth.toFixed(0)}) but no food in inventory`)
      }
      return { ok: false, message: 'no food in inventory' }
    }

    if (fullHunger && !ALWAYS_EDIBLE.has(pick.rawName)) {
      if (manual) return { ok: false, message: `hunger is already full (${hunger.toFixed(0)}/20)` }
      return { ok: false, message: 'hunger full' }
    }

    const prevSlot = inventory.getSelectedSlot()
    let swappedBagSlot = null
    eating = true

    const startConsuming = (hotbarSlot) => {
      if (closed) { eating = false; return }
      const held = inventory.getHeldItem()
      const pose = movement?.getPose ? movement.getPose() : { x: 0, y: 64, z: 0 }
      const durationMs = FAST_FOOD.has(pick.rawName) ? 900 : 1700

      try {
        sendUseItem(hotbarSlot, held, pose)
      } catch (err) {
        eating = false
        log('[eat] item_use failed:', err.message)
        return
      }

      log(`[eat] eating ${pick.name} (hunger ${hunger.toFixed(0)}/20, hp ${health.toFixed(0)}/${maxHealth.toFixed(0)})`)
      onUpdate?.(`Eating ${pick.name}`)

      // Periodic eating_item events while chewing
      for (let t = 250; t < durationMs; t += 250) {
        schedule(() => sendEatTick(held?.network_id), t)
      }

      // Finish eating & restore previous held item (e.g. Looting III sword!)
      schedule(() => {
        try {
          const curPose = movement?.getPose ? movement.getPose() : pose
          const curHeld = inventory.getHeldItem()
          sendReleaseConsume(hotbarSlot, curHeld?.network_id ? curHeld : held, curPose)
        } catch (err) {
          log('[eat] consume failed:', err.message)
        }
        schedule(() => {
          eating = false
          lastEatEnd = Date.now()
          if (swappedBagSlot != null) {
            // Hotbar was full and we swapped into prevSlot — swap original item (e.g. sword) back!
            try { inventory.equipBagSlot(swappedBagSlot) } catch { /* ignore */ }
          } else if (prevSlot !== hotbarSlot) {
            try { inventory.selectHotbar(prevSlot) } catch { /* ignore */ }
          }
          maybeAutoEat()
        }, 250)
      }, durationMs)
    }

    if (pick.area === 'hotbar') {
      try {
        inventory.selectHotbar(pick.slot)
      } catch (err) {
        eating = false
        return { ok: false, message: err.message }
      }
      schedule(() => startConsuming(pick.slot), 120)
    } else {
      // Prefer pulling bag food into an empty hotbar slot so we never displace the held sword
      const emptyHotbar = (snap.hotbar || []).find((s) => s.empty && s.slot !== prevSlot)
      try {
        if (emptyHotbar) {
          inventory.selectHotbar(emptyHotbar.slot)
        } else {
          swappedBagSlot = pick.slot
        }
        const res = inventory.equipBagSlot(pick.slot)
        const targetSlot = res?.slot ?? inventory.getSelectedSlot()
        schedule(() => startConsuming(targetSlot), 260)
      } catch (err) {
        eating = false
        return { ok: false, message: err.message }
      }
    }

    return { ok: true, message: `Eating ${pick.name}…` }
  }

  function shouldAutoEat () {
    if (closed || eating) return false
    if (!settings?.get()?.autoEat) return false
    if (Date.now() - lastEatEnd < 2500) return false
    if (hunger <= 16) return true
    if (health < maxHealth - 1 && hunger < 20) return true
    if (health <= 8) return true
    return false
  }

  function maybeAutoEat () {
    if (!shouldAutoEat()) return
    eatNow({ manual: false })
  }

  client.on('start_game', (packet) => {
    runtimeId = packet.runtime_entity_id
  })

  client.on('set_health', (packet) => {
    const h = Number(packet?.health)
    if (Number.isFinite(h)) {
      health = h
      maybeAutoEat()
    }
  })

  client.on('update_attributes', (packet) => {
    if (!isSelfRuntime(packet?.runtime_entity_id)) return
    let changed = false
    for (const attr of packet.attributes || []) {
      const name = String(attr.name || '')
      if (name.includes('health')) {
        const cur = Number(attr.current)
        const max = Number(attr.max)
        if (Number.isFinite(cur)) { health = cur; changed = true }
        if (Number.isFinite(max) && max > 0) maxHealth = max
      } else if (name.includes('hunger')) {
        const cur = Number(attr.current)
        if (Number.isFinite(cur)) { hunger = cur; changed = true }
      } else if (name.includes('saturation')) {
        const cur = Number(attr.current)
        if (Number.isFinite(cur)) saturation = cur
      }
    }
    if (changed) maybeAutoEat()
  })

  checkTimer = setInterval(() => maybeAutoEat(), 2500)
  if (typeof checkTimer.unref === 'function') checkTimer.unref()

  client.on('close', () => {
    closed = true
    eating = false
    clearEatTimers()
    if (checkTimer) {
      clearInterval(checkTimer)
      checkTimer = null
    }
  })

  return {
    eatNow,
    isEating: () => eating,
    stats: () => ({ health, maxHealth, hunger, saturation })
  }
}

module.exports = { attachAutoEat, pickBestFood, isEdible, FOOD_SCORES }
