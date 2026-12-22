'use strict'

const fs = require('fs')
const path = require('path')
const nbt = require('prismarine-nbt')

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5 }

function jobFilePath (projectRoot) {
  const inst = String(process.env.BOT_INSTANCE || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
  return path.join(projectRoot || process.cwd(), 'data', inst ? `reroll-job.${inst}.json` : 'reroll-job.json')
}

function clearRerollJob (projectRoot) {
  const file = jobFilePath(projectRoot)
  try {
    if (!fs.existsSync(file)) return
    const cur = JSON.parse(fs.readFileSync(file, 'utf8'))
    cur.active = false
    cur.stoppedAt = new Date().toISOString()
    fs.writeFileSync(file, JSON.stringify(cur, null, 2))
  } catch { /* ignore */ }
}

function sleep (ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('stopped'))
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort () {
      clearTimeout(timer)
      reject(new Error('stopped'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function normalizeText (text) {
  return String(text || '')
    .toLowerCase()
    .replace(/^minecraft:/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function loadEnchantments (version) {
  const map = new Map()
  const candidates = [version, '1.26.60', '1.21.50'].filter(Boolean)
  for (const ver of candidates) {
    try {
      const mcData = require('minecraft-data')(`bedrock_${ver}`)
      if (Array.isArray(mcData?.enchantmentsArray) && mcData.enchantmentsArray.length) {
        for (const e of mcData.enchantmentsArray) {
          map.set(Number(e.id), {
            id: Number(e.id),
            name: normalizeText(e.name),
            displayName: e.displayName || e.name
          })
        }
        return map
      }
    } catch { /* try next version */ }
  }
  return map
}

const SMITH_PRESETS = {
  weapon: {
    label: 'weaponsmith',
    requiredItems: ['diamond axe', 'diamond sword'],
    forbiddenEnchants: new Set(['bane of arthropods', 'smite', 'knockback', 'fire aspect', 'curse of vanishing']),
    wantedEnchants: { sharpness: 3, unbreaking: 3, looting: 2 }
  },
  tool: {
    label: 'toolsmith',
    requiredItems: ['diamond shovel', 'diamond pickaxe', 'diamond hoe'],
    forbiddenEnchants: new Set(['bane of arthropods', 'smite', 'curse of vanishing', 'silk touch', 'fortune']),
    wantedEnchants: { efficiency: 3, unbreaking: 3 }
  },
  armor: {
    label: 'armorer',
    requiredItems: [],
    forbiddenEnchants: new Set(['fire protection', 'blast protection', 'projectile protection', 'thorns', 'curse of binding', 'curse of vanishing']),
    wantedEnchants: {
      protection: 3,
      unbreaking: 3,
      'feather falling': 3,
      respiration: 2,
      'aqua affinity': 1,
      'depth strider': 2
    }
  }
}

const SMITH_ALIASES = {
  weapon: 'weapon',
  weaponsmith: 'weapon',
  tool: 'tool',
  toolsmith: 'tool',
  armor: 'armor',
  armorer: 'armor'
}

const ARMOR_PIECES = new Set(['boots', 'leggings', 'chestplate', 'helmet'])

function parseSmithQuery (raw) {
  const tokens = raw.split(/\s+/).filter(Boolean)
  if (tokens.length < 2 || tokens[0].toLowerCase() !== 'smith') return null
  const presetKey = SMITH_ALIASES[tokens[1].toLowerCase()]
  if (!presetKey) return null
  const base = SMITH_PRESETS[presetKey]
  const extraPieces = tokens
    .slice(2)
    .map((t) => t.toLowerCase())
    .filter((t) => ARMOR_PIECES.has(t))
    .map((t) => `diamond ${t}`)
  return {
    preset: presetKey,
    label: base.label,
    requiredItems: presetKey === 'armor' && extraPieces.length ? extraPieces : base.requiredItems,
    forbiddenEnchants: base.forbiddenEnchants,
    wantedEnchants: base.wantedEnchants
  }
}

function matchSmithOffer (recipes, smithCfg, maxEmeralds = 26) {
  const diamonds = recipes.filter((r) => r.sellName.startsWith('diamond '))
  if (!diamonds.length) return null
  for (const req of smithCfg.requiredItems) {
    if (!diamonds.some((d) => d.sellName === req)) return null
  }
  for (const d of diamonds) {
    if (d.buyAName !== 'emerald' || d.buyACount > maxEmeralds) return null
    for (const e of d.enchants) {
      const eName = normalizeText(e.displayName || e.name)
      if (smithCfg.forbiddenEnchants.has(eName)) return null
    }
  }
  return diamonds.find((d) => d.enchants.length > 0) || diamonds[0]
}

const TIPPED_ARROW_NAMES = {
  6: 'arrow of night vision',
  7: 'arrow of night vision+',
  8: 'arrow of invisibility',
  9: 'arrow of invisibility+',
  10: 'arrow of leaping',
  11: 'arrow of leaping+',
  12: 'arrow of leaping 2',
  13: 'arrow of fire resistance',
  14: 'arrow of fire resistance+',
  15: 'arrow of swiftness',
  16: 'arrow of swiftness+',
  17: 'arrow of swiftness 2',
  18: 'arrow of slowness',
  19: 'arrow of slowness+',
  20: 'arrow of water breathing',
  21: 'arrow of water breathing+',
  22: 'arrow of healing',
  23: 'arrow of healing 2',
  24: 'arrow of harming',
  25: 'arrow of harming 2',
  26: 'arrow of poison',
  27: 'arrow of poison+',
  28: 'arrow of poison 2',
  29: 'arrow of regeneration',
  30: 'arrow of regeneration+',
  31: 'arrow of regeneration 2',
  32: 'arrow of strength',
  33: 'arrow of strength+',
  34: 'arrow of strength 2',
  35: 'arrow of weakness',
  36: 'arrow of weakness+',
  37: 'arrow of decay',
  38: 'arrow of the turtle master',
  39: 'arrow of the turtle master+',
  40: 'arrow of the turtle master 2',
  41: 'arrow of slow falling',
  42: 'arrow of slow falling+',
  43: 'arrow of slowness 4',
  44: 'arrow of wind charging',
  45: 'arrow of weaving',
  46: 'arrow of oozing',
  47: 'arrow of infestation'
}

function parseFletcherQuery (raw) {
  const tokens = raw.split(/\s+/).filter(Boolean)
  if (!tokens.length || tokens[0].toLowerCase() !== 'fletcher') return null
  const tipEffect = normalizeText(tokens.slice(1).join(' ')) || 'weakness'
  return {
    tipEffect,
    requireNormalArrow: true
  }
}

function matchFletcherOffer (recipes, fletcherCfg) {
  if (fletcherCfg.requireNormalArrow) {
    const hasNormal = recipes.some((r) => r.sellName === 'arrow' && !r.sellDamage && r.buyAName === 'emerald')
    if (!hasNormal) return null
  }
  const tipped = recipes.find((r) => r.sellName.startsWith('arrow of ') && r.sellName.includes(fletcherCfg.tipEffect))
  if (!tipped) return null
  return tipped
}

function parseFarmerQuery (raw) {
  const tokens = raw.split(/\s+/).filter(Boolean)
  if (!tokens.length || tokens[0].toLowerCase() !== 'farmer') return null
  return {
    buyItems: ['carrot'],
    sellItems: ['apple', 'golden carrot']
  }
}

function matchFarmerOffer (recipes, farmerCfg) {
  for (const buy of farmerCfg.buyItems) {
    if (!recipes.some((r) => r.buyAName === buy && r.sellName === 'emerald')) return null
  }
  let matchedSell = null
  for (const sell of farmerCfg.sellItems) {
    const found = recipes.find((r) => r.sellName === sell)
    if (!found) return null
    matchedSell = found
  }
  return matchedSell || recipes[0]
}

function parseMasonQuery (raw) {
  const tokens = raw.split(/\s+/).filter(Boolean).map((t) => t.toLowerCase())
  if (!tokens.length) return null
  const isMason = tokens[0] === 'mason' || tokens[0] === 'stonemason' ||
    (tokens[0] === 'stone' && tokens[1] === 'mason')
  if (!isMason) return null
  return { label: 'mason' }
}

function isPlainTerracotta (sellName) {
  if (!sellName || sellName.includes('glazed')) return false
  return sellName === 'terracotta' || sellName.endsWith(' terracotta')
}

function matchMasonOffer (recipes) {
  const andesite = recipes.find((r) => r.sellName === 'polished andesite')
  const terracotta = recipes.find((r) => isPlainTerracotta(r.sellName))
  const quartz = recipes.find((r) => r.sellName === 'quartz block' || r.sellName === 'block of quartz')
  if (!andesite || !terracotta || !quartz) return null
  return {
    ...quartz,
    summary: `polished andesite + ${terracotta.sellName} + quartz block`
  }
}

/**
 * Parse a reroll query like:
 *   "mending"
 *   "unbreaking 3"
 *   "unbreaking iii <=20"
 *   "sharpness 5 max 30"
 *   "smith weapon" | "smith tool" | "smith armor [boots chestplate]"
 *   "farmer"
 *   "mason" | "stone mason"
 */
function parseWantedTrade (query) {
  let raw = String(query || '').trim()
  if (!raw) return null

  let maxEmeralds = null
  const priceMatch = raw.match(/(?:<=|max\s+)(\d+)\b/i)
  if (priceMatch) {
    maxEmeralds = Number(priceMatch[1])
    raw = raw.replace(priceMatch[0], ' ').trim()
  }

  const smith = parseSmithQuery(raw)
  if (smith) {
    return {
      raw: String(query).trim(),
      targetText: `smith:${smith.preset}`,
      level: null,
      maxEmeralds: maxEmeralds ?? 26,
      smith
    }
  }

  const farmer = parseFarmerQuery(raw)
  if (farmer) {
    return {
      raw: String(query).trim(),
      targetText: 'farmer',
      level: null,
      maxEmeralds,
      farmer
    }
  }

  const fletcher = parseFletcherQuery(raw)
  if (fletcher) {
    return {
      raw: String(query).trim(),
      targetText: `fletcher:${fletcher.tipEffect}`,
      level: null,
      maxEmeralds,
      fletcher
    }
  }

  const mason = parseMasonQuery(raw)
  if (mason) {
    return {
      raw: String(query).trim(),
      targetText: 'mason',
      level: null,
      maxEmeralds,
      mason
    }
  }

  let level = null
  const tokens = raw.split(/\s+/).filter(Boolean)
  if (tokens.length > 1) {
    const last = tokens[tokens.length - 1].toLowerCase()
    if (/^\d+$/.test(last)) {
      level = Number(last)
      tokens.pop()
    } else if (Object.hasOwn(ROMAN, last)) {
      level = ROMAN[last]
      tokens.pop()
    }
  }

  const targetText = normalizeText(tokens.join(' '))
  if (!targetText) return null
  return { raw: String(query).trim(), targetText, level, maxEmeralds }
}

function describeRecipe (recipe, enchMap) {
  const buyAName = normalizeText(recipe.buyA?.Name)
  const buyACount = Number(recipe.buyCountA ?? recipe.buyA?.Count ?? 0)
  const buyBName = recipe.buyB ? normalizeText(recipe.buyB.Name) : ''
  const buyBCount = Number(recipe.buyCountB ?? recipe.buyB?.Count ?? 0)
  const rawSellName = normalizeText(recipe.sell?.Name)
  const sellDamage = Number(recipe.sell?.Damage ?? 0) || 0
  const sellName = (rawSellName === 'arrow' && sellDamage > 0)
    ? (TIPPED_ARROW_NAMES[sellDamage] || `arrow #${sellDamage}`)
    : rawSellName
  const sellCount = Number(recipe.sell?.Count ?? 1)

  const rawEnch = recipe.sell?.tag?.ench || []
  const enchants = (Array.isArray(rawEnch) ? rawEnch : []).map((e) => {
    const id = Number(e.id)
    const lvl = Number(e.lvl) || 1
    const info = enchMap.get(id)
    return {
      id,
      lvl,
      name: info ? info.name : `ench_${id}`,
      displayName: info ? info.displayName : `Ench#${id}`
    }
  })

  const costPart = buyBCount > 0 && buyBName
    ? `${buyACount} ${buyAName} + ${buyBCount} ${buyBName}`
    : `${buyACount} ${buyAName}`
  const enchText = enchants.map((e) => `${e.displayName} ${e.lvl}`).join(', ')
  const sellPart = enchants.length
    ? (sellName === 'enchanted book' ? enchText : `${sellName} (${enchText})`)
    : `${sellCount}x ${sellName}`

  return {
    netId: recipe.netId,
    tier: Number(recipe.tier ?? 0) || 0,
    buyAName,
    buyACount,
    buyBName,
    buyBCount,
    sellName,
    sellDamage,
    sellCount,
    enchants,
    summary: `${costPart} -> ${sellPart}`,
    raw: recipe
  }
}

function recipeMatches (desc, wanted) {
  if (!wanted) return false
  if (wanted.maxEmeralds != null) {
    if (desc.buyAName !== 'emerald' || desc.buyACount > wanted.maxEmeralds) return false
  }
  for (const e of desc.enchants) {
    if (e.name.includes(wanted.targetText) || normalizeText(e.displayName).includes(wanted.targetText)) {
      if (wanted.level == null || e.lvl === wanted.level) return true
    }
  }
  if (wanted.level == null && desc.sellName.includes(wanted.targetText)) {
    return true
  }
  return false
}

function attachTradeReroller (client, {
  log = console.log,
  projectRoot = process.cwd(),
  movement,
  inventory,
  worldQuery,
  version = () => '1.26.60',
  onUpdate
} = {}) {
  const surveyDir = path.join(projectRoot, 'data', 'trade-survey')
  const rollsFile = path.join(surveyDir, 'rolls.jsonl')
  const summaryFile = path.join(surveyDir, 'summary.json')
  const jobFile = jobFilePath(projectRoot)

  let enchMap = null
  let running = false
  let abortController = null
  let attempts = 0
  let wanted = null
  let currentMode = null // 'hunt' | 'infinite' | null
  let manualLever = null
  let manualWorkstation = null
  let activeWindowId = null
  let lastRecipes = []
  let pendingTradeResolve = null
  let nextLockReqId = -901
  const villagerMeta = new Map() // runtimeId (string) -> { variant, lowDiscount, highDiscount, nearbyDiscount }
  let pendingVariantWaiter = null
  let surveyStats = loadSummary()
  let rollsSinceFlush = 0

  function readJob () {
    try {
      return JSON.parse(fs.readFileSync(jobFile, 'utf8'))
    } catch {
      return null
    }
  }

  function writeJob (data) {
    try {
      fs.mkdirSync(path.dirname(jobFile), { recursive: true })
      fs.writeFileSync(jobFile, JSON.stringify(data, null, 2))
    } catch (err) {
      log(`[reroll] Failed to save job: ${err.message}`)
    }
  }

  function loadSummary () {
    try {
      const parsed = JSON.parse(fs.readFileSync(summaryFile, 'utf8'))
      if (parsed && typeof parsed.totalRolls === 'number') return parsed
    } catch { /* first run */ }
    return { totalRolls: 0, enchantments: {}, otherTrades: {}, updatedAt: null }
  }

  function flushSummary () {
    try {
      fs.mkdirSync(surveyDir, { recursive: true })
      const out = {
        totalRolls: surveyStats.totalRolls,
        updatedAt: new Date().toISOString(),
        enchantments: {},
        otherTrades: {}
      }
      const total = Math.max(1, surveyStats.totalRolls)
      for (const [k, v] of Object.entries(surveyStats.enchantments)) {
        out.enchantments[k] = {
          ...v,
          avgEmeralds: v.count ? Number((v.sumEmeralds / v.count).toFixed(2)) : 0,
          probabilityPct: Number(((v.count / total) * 100).toFixed(3))
        }
      }
      for (const [k, v] of Object.entries(surveyStats.otherTrades)) {
        out.otherTrades[k] = {
          ...v,
          probabilityPct: Number(((v.count / total) * 100).toFixed(3))
        }
      }
      fs.writeFileSync(summaryFile, JSON.stringify(out, null, 2))
      rollsSinceFlush = 0
    } catch (err) {
      log(`[reroll] Failed to write summary: ${err.message}`)
    }
  }

  function recordSurveyRoll (villager, recipes) {
    const rid = villager ? String(villager.runtimeId) : ''
    const meta = rid ? (villagerMeta.get(rid) || {}) : {}
    const record = {
      t: new Date().toISOString(),
      attempt: attempts,
      villagerId: rid,
      variant: meta.variant ?? null,
      discounts: {
        low: meta.lowDiscount || 0,
        high: meta.highDiscount || 0,
        nearby: meta.nearbyDiscount || 0
      },
      recipes: recipes.map((r, idx) => ({
        slot: idx,
        buyA: r.buyAName,
        buyACount: r.buyACount,
        buyB: r.buyBName || null,
        buyBCount: r.buyBCount || 0,
        sell: r.sellName,
        sellCount: r.sellCount,
        enchants: r.enchants.map((e) => ({ id: e.id, name: e.name, displayName: e.displayName, lvl: e.lvl }))
      }))
    }
    try {
      fs.mkdirSync(surveyDir, { recursive: true })
      fs.appendFileSync(rollsFile, JSON.stringify(record) + '\n')
    } catch (err) {
      log(`[reroll] Failed to append roll: ${err.message}`)
    }

    surveyStats.totalRolls++
    const seenEnchThisRoll = new Set()
    for (const r of recipes) {
      if (r.enchants.length) {
        for (const e of r.enchants) {
          const key = `${e.displayName} ${e.lvl}`
          const em = r.buyAName === 'emerald' ? r.buyACount : 0
          const cur = surveyStats.enchantments[key] || { count: 0, rollsSeen: 0, minEmeralds: em || null, maxEmeralds: em || null, sumEmeralds: 0 }
          cur.count++
          if (!seenEnchThisRoll.has(key)) {
            cur.rollsSeen = (cur.rollsSeen || 0) + 1
            seenEnchThisRoll.add(key)
          }
          if (em > 0) {
            cur.sumEmeralds += em
            cur.minEmeralds = cur.minEmeralds == null ? em : Math.min(cur.minEmeralds, em)
            cur.maxEmeralds = cur.maxEmeralds == null ? em : Math.max(cur.maxEmeralds, em)
          }
          surveyStats.enchantments[key] = cur
        }
      } else {
        const cur = surveyStats.otherTrades[r.summary] || { count: 0 }
        cur.count++
        surveyStats.otherTrades[r.summary] = cur
      }
    }
    rollsSinceFlush++
    if (rollsSinceFlush >= 10) flushSummary()
  }

  function extractVillagerMeta (metadata, target) {
    if (!Array.isArray(metadata)) return false
    let changed = false
    for (const m of metadata) {
      if (!m || !m.key) continue
      if (m.key === 'variant') {
        target.variant = Number(m.value) || 0
        changed = true
      } else if (m.key === 'low_tier_cured_discount') {
        target.lowDiscount = Number(m.value) || 0
      } else if (m.key === 'high_tier_cured_discount') {
        target.highDiscount = Number(m.value) || 0
      } else if (m.key === 'nearby_cured_discount') {
        target.nearbyDiscount = Number(m.value) || 0
      }
    }
    return changed
  }

  function ensureEnchMap () {
    if (!enchMap) {
      const ver = typeof version === 'function' ? version() : version
      enchMap = loadEnchantments(ver)
    }
    return enchMap
  }

  function note (msg) {
    log(`[reroll] ${msg}`)
    onUpdate?.(msg)
  }

  client.on('update_trade', (packet) => {
    activeWindowId = packet.window_id
    let recipes = []
    try {
      const simplified = packet.offers ? nbt.simplify(packet.offers) : null
      recipes = Array.isArray(simplified?.Recipes) ? simplified.Recipes : []
    } catch (err) {
      note(`Failed to parse trade offers: ${err.message}`)
    }
    const map = ensureEnchMap()
    lastRecipes = recipes.map((r) => describeRecipe(r, map))

    if (pendingTradeResolve) {
      const resolve = pendingTradeResolve
      pendingTradeResolve = null
      resolve({ windowId: packet.window_id, recipes: lastRecipes, packet })
    }
  })

  client.on('add_entity', (packet) => {
    const type = String(packet.entity_type || '').toLowerCase()
    if (!type.includes('villager') || type.includes('zombie_villager')) return
    const rid = String(packet.runtime_id)
    const entry = villagerMeta.get(rid) || { variant: null, lowDiscount: 0, highDiscount: 0, nearbyDiscount: 0 }
    extractVillagerMeta(packet.metadata, entry)
    villagerMeta.set(rid, entry)
  })

  client.on('set_entity_data', (packet) => {
    const rid = String(packet.runtime_entity_id)
    const entry = villagerMeta.get(rid) || { variant: null, lowDiscount: 0, highDiscount: 0, nearbyDiscount: 0 }
    const variantChanged = extractVillagerMeta(packet.metadata, entry)
    villagerMeta.set(rid, entry)
    if (variantChanged && pendingVariantWaiter && pendingVariantWaiter.rid === rid) {
      if (pendingVariantWaiter.predicate(entry.variant)) {
        const resolve = pendingVariantWaiter.resolve
        pendingVariantWaiter = null
        resolve(entry.variant)
      }
    }
  })

  client.on('remove_entity', (packet) => {
    const uid = String(packet.entity_id_self ?? '')
    for (const [rid, ent] of [...villagerMeta.entries()]) {
      if (rid === uid) villagerMeta.delete(rid)
    }
  })

  client.on('container_close', (packet) => {
    if (activeWindowId != null && packet.window_id === activeWindowId) {
      activeWindowId = null
    }
  })

  let resumeTimer = null

  function pause () {
    if (resumeTimer) {
      clearTimeout(resumeTimer)
      resumeTimer = null
    }
    if (!running) return false
    running = false
    pendingVariantWaiter = null
    abortController?.abort()
    abortController = null
    flushSummary()
    note(`Paused after ${attempts} attempt(s) (will resume on reconnect)`)
    return true
  }

  client.on('close', () => pause())
  client.on('kick', () => pause())

  client.on('spawn', () => {
    const job = readJob()
    if (!job || !job.active) return
    if (job.manualLever) manualLever = job.manualLever
    note(`Saved ${job.mode} job found — resuming in 3s…`)
    let tries = 0
    const tryResume = () => {
      if (running) return
      const latest = readJob()
      if (!latest || !latest.active) return
      const lever = findLever()
      const villager = findVillager()
      if ((!lever || !villager) && tries < 15) {
        tries++
        resumeTimer = setTimeout(tryResume, 2000)
        return
      }
      resumeTimer = null
      if (latest.mode === 'infinite') {
        start('', { infinite: true })
      } else if (latest.query) {
        start(latest.query, { maxAttempts: latest.maxAttempts || 200 })
      }
    }
    resumeTimer = setTimeout(tryResume, 3000)
  })

  function findLever () {
    const pose = movement?.getPose?.()
    if (!pose) return null
    if (manualLever) {
      return {
        ...manualLever,
        runtimeId: worldQuery?.getBlockRuntimeId?.(manualLever.x, manualLever.y, manualLever.z) || 0
      }
    }
    if (!worldQuery?.getBlockInfo) return null

    const cx = Math.floor(pose.x)
    const cy = Math.floor(pose.y)
    const cz = Math.floor(pose.z)
    const feetY = pose.y - 1.62
    let best = null
    let bestDist = Infinity

    for (let dy = -3; dy <= 1; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          const bx = cx + dx
          const by = cy + dy
          const bz = cz + dz
          const info = worldQuery.getBlockInfo(bx, by, bz)
          if (!info || !String(info.name || '').toLowerCase().includes('lever')) continue
          const dist = Math.hypot(bx + 0.5 - pose.x, by + 0.5 - feetY, bz + 0.5 - pose.z)
          if (dist < bestDist) {
            bestDist = dist
            best = {
              x: bx,
              y: by,
              z: bz,
              runtimeId: worldQuery.getBlockRuntimeId?.(bx, by, bz) || 0
            }
          }
        }
      }
    }
    return best
  }

  const WORKSTATION_BLOCKS = [
    'lectern', 'blast_furnace', 'smoker', 'brewing_stand', 'barrel',
    'smithing_table', 'grindstone', 'stonecutter', 'cartography_table',
    'fletching_table', 'composter', 'loom', 'cauldron'
  ]

  function findWorkstation () {
    const pose = movement?.getPose?.()
    if (!pose || !worldQuery?.getBlockInfo) return null
    if (manualWorkstation) {
      const info = worldQuery.getBlockInfo(manualWorkstation.x, manualWorkstation.y, manualWorkstation.z)
      const name = String(info?.name || 'workstation').replace(/^minecraft:/, '')
      return { ...manualWorkstation, name }
    }
    const cx = Math.floor(pose.x)
    const cy = Math.floor(pose.y)
    const cz = Math.floor(pose.z)
    const feetY = pose.y - 1.62
    let best = null
    let bestDist = Infinity
    for (let dy = -2; dy <= 1; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          const bx = cx + dx
          const by = cy + dy
          const bz = cz + dz
          const info = worldQuery.getBlockInfo(bx, by, bz)
          const bName = String(info?.name || '').toLowerCase().replace(/^minecraft:/, '')
          if (!bName || !WORKSTATION_BLOCKS.some((w) => bName.includes(w))) continue
          const dist = Math.hypot(bx + 0.5 - pose.x, by + 0.5 - feetY, bz + 0.5 - pose.z)
          if (dist < bestDist) {
            bestDist = dist
            best = { x: bx, y: by, z: bz, name: bName }
          }
        }
      }
    }
    return best
  }

  function findVillager (refPose) {
    const pose = refPose || movement?.getPose?.()
    if (!pose || !worldQuery?.getEntities) return null

    const yawRad = (pose.yaw * Math.PI) / 180
    const fx = -Math.sin(yawRad)
    const fz = Math.cos(yawRad)

    const candidates = []
    for (const ent of worldQuery.getEntities()) {
      const type = String(ent.type || '').toLowerCase()
      if (!type.includes('villager') || type.includes('zombie_villager')) continue
      const vx = ent.x - pose.x
      const vz = ent.z - pose.z
      const hDist = Math.hypot(vx, vz)
      const dist = Math.hypot(vx, ent.y + 1.0 - pose.y, vz)
      if (dist > 5.5) continue

      const forwardDot = hDist > 0.05 ? (vx * fx + vz * fz) / hDist : 1
      const sameX = Math.abs(vx) <= 0.75
      const sameZ = Math.abs(vz) <= 0.75
      if (!sameX && !sameZ) continue
      if (forwardDot <= 0.35) continue

      const axisOffset = Math.min(Math.abs(vx), Math.abs(vz))
      candidates.push({ ent, dist, axisOffset })
    }

    if (!candidates.length) return null
    candidates.sort((a, b) => {
      if (Math.abs(a.axisOffset - b.axisOffset) > 0.15) return a.axisOffset - b.axisOffset
      return a.dist - b.dist
    })
    return candidates[0].ent
  }

  function closeTradeWindow (windowId = activeWindowId) {
    if (windowId == null) return
    try {
      client.queue('container_close', {
        window_id: windowId,
        window_type: 'none',
        server: false
      })
    } catch { /* ignore */ }
    if (activeWindowId === windowId) activeWindowId = null
  }

  function interactVillager (villager) {
    const pose = movement.getPose()
    const hotbarSlot = inventory ? inventory.getSelectedSlot() : 0
    const heldItem = inventory ? inventory.getHeldItem() : { network_id: 0 }

    client.queue('inventory_transaction', {
      transaction: {
        legacy: { legacy_request_id: 0 },
        transaction_type: 'item_use_on_entity',
        actions: [],
        transaction_data: {
          entity_runtime_id: BigInt(villager.runtimeId),
          action_type: 'interact',
          hotbar_slot: hotbarSlot,
          hand: 'main_hand',
          held_item: heldItem || { network_id: 0 },
          player_pos: { x: pose.x, y: pose.y, z: pose.z },
          click_pos: { x: villager.x, y: villager.y + 1.2, z: villager.z }
        }
      }
    })
  }

  function waitForUpdateTrade (timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('stopped'))
      const timer = setTimeout(() => {
        if (pendingTradeResolve === done) pendingTradeResolve = null
        signal?.removeEventListener('abort', onAbort)
        resolve(null)
      }, timeoutMs)

      function done (result) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve(result)
      }
      function onAbort () {
        clearTimeout(timer)
        if (pendingTradeResolve === done) pendingTradeResolve = null
        reject(new Error('stopped'))
      }

      pendingTradeResolve = done
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  function waitForVariant (rid, predicate, timeoutMs, signal) {
    const current = villagerMeta.get(String(rid))?.variant
    if (current != null && predicate(current)) return Promise.resolve(current)
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('stopped'))
      const timer = setTimeout(() => {
        if (pendingVariantWaiter?.resolve === done) pendingVariantWaiter = null
        signal?.removeEventListener('abort', onAbort)
        resolve(null)
      }, timeoutMs)

      function done (val) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve(val)
      }
      function onAbort () {
        clearTimeout(timer)
        if (pendingVariantWaiter?.resolve === done) pendingVariantWaiter = null
        reject(new Error('stopped'))
      }

      pendingVariantWaiter = { rid: String(rid), predicate, resolve: done }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  async function flickLeverTwice (lever, villager, signal, {
    leverDelayMs = 350,
    unemployWaitMs = 800,
    employWaitMs = 3500
  } = {}) {
    movement.lookAt(lever.x + 0.5, lever.y + 0.5, lever.z + 0.5)
    await sleep(100, signal)

    const flick = () => {
      const hotbarSlot = inventory ? inventory.getSelectedSlot() : 0
      const heldItem = inventory ? inventory.getHeldItem() : { network_id: 0 }
      const runtimeId = worldQuery?.getBlockRuntimeId?.(lever.x, lever.y, lever.z) || lever.runtimeId || 0
      movement.interactBlock({
        x: lever.x,
        y: lever.y,
        z: lever.z,
        face: 1,
        hotbarSlot,
        heldItem,
        blockRuntimeId: runtimeId
      })
    }

    const rid = villager ? String(villager.runtimeId) : null
    flick()
    if (rid) {
      await Promise.all([
        sleep(leverDelayMs, signal),
        waitForVariant(rid, (v) => v === 0, unemployWaitMs, signal)
      ])
    } else {
      await sleep(leverDelayMs, signal)
    }

    flick()
    if (rid) {
      movement.lookAt(villager.x, villager.y + 1.35, villager.z)
      const nextVar = await waitForVariant(rid, (v) => v > 0, employWaitMs, signal)
      if (nextVar == null) {
        await sleep(250, signal)
      } else {
        await sleep(100, signal)
      }
    } else {
      await sleep(1200, signal)
    }
  }

  async function breakAndPlaceWorkstation (ws, villager, signal, standSpot) {
    const rid = villager ? String(villager.runtimeId) : null
    const infoNow = worldQuery?.getBlockInfo?.(ws.x, ws.y, ws.z)
    const rawBlockName = String(infoNow?.name || '').toLowerCase().replace(/^minecraft:/, '')
    if (rawBlockName && !rawBlockName.includes('air')) ws.name = rawBlockName
    const blockName = ws.name && !ws.name.includes('air') ? ws.name : 'grindstone'
    const isStoneOrMetal = /furnace|smoker|brewing|stonecutter|grindstone|cauldron/.test(blockName)
    const toolQuery = isStoneOrMetal ? 'pickaxe' : 'axe'

    // 1. Break if currently solid
    if (infoNow && infoNow.layer !== 0 && !String(infoNow.name || '').includes('air')) {
      if (inventory) {
        await inventory.refresh()
        inventory.hold(toolQuery)
        await sleep(80, signal)
      }
      movement.startMining?.({ x: ws.x, y: ws.y, z: ws.z, face: 1 })
      const breakDeadline = Date.now() + 8000
      while (Date.now() < breakDeadline && !signal.aborted) {
        const cur = worldQuery?.getBlockInfo?.(ws.x, ws.y, ws.z)
        if (!cur || cur.layer === 0 || String(cur.name || '').includes('air')) break
        await sleep(100, signal)
      }
      movement.stopMining?.()
      if (rid) await waitForVariant(rid, (v) => v === 0, 1000, signal)
      await sleep(350, signal)
    }

    // 2. Ensure we picked up the workstation; if not, crouch-strafe to ws & back to exact standSpot without flipping yaw
    const itemQuery = (blockName || ws.name || '').replace(/_/g, ' ')
    if (inventory && itemQuery) {
      let haveItem = false
      for (let t = 0; t < 3; t++) {
        await inventory.refresh()
        const held = inventory.hold(itemQuery)
        if (!held?.error) {
          haveItem = true
          break
        }
        await sleep(250, signal)
      }
      if (!haveItem && standSpot && movement.moveToPoint) {
        note(`Did not pick up ${itemQuery} yet — crouching to (${ws.x + 0.5}, ${ws.z + 0.5}) and returning to (${standSpot.x}, ${standSpot.z})…`)
        try {
          movement.setYaw?.(standSpot.yaw)
          movement.setSneak?.(true)
          movement.moveToPoint({ x: ws.x + 0.5, z: ws.z + 0.5, maxMs: 2200 })
          await sleep(1600, signal)
          movement.setSneak?.(false)
          movement.moveToPoint({ x: standSpot.x, z: standSpot.z, maxMs: 2500 })
          const backDeadline = Date.now() + 2500
          while (Date.now() < backDeadline && !signal.aborted) {
            const pNow = movement.getPose()
            if (Math.hypot(pNow.x - standSpot.x, pNow.z - standSpot.z) <= 0.18) break
            await sleep(80, signal)
          }
          movement.stopMove?.()
          movement.setYaw?.(standSpot.yaw)
        } finally {
          movement.setSneak?.(false)
        }
        await inventory.refresh()
        inventory.hold(itemQuery)
      }
    }
    const hotbarSlot = inventory ? inventory.getSelectedSlot() : 0
    const heldItem = inventory ? inventory.getHeldItem() : { network_id: 0 }
    const belowId = worldQuery?.getBlockRuntimeId?.(ws.x, ws.y - 1, ws.z) || 0
    movement.interactBlock({
      x: ws.x,
      y: ws.y - 1,
      z: ws.z,
      face: 1,
      hotbarSlot,
      heldItem,
      blockRuntimeId: belowId
    })

    const placeDeadline = Date.now() + 1800
    while (Date.now() < placeDeadline && !signal.aborted) {
      const cur = worldQuery?.getBlockInfo?.(ws.x, ws.y, ws.z)
      if (cur && cur.layer !== 0 && !String(cur.name || '').includes('air')) break
      await sleep(100, signal)
    }

    if (rid) {
      if (villager) movement.lookAt(villager.x, villager.y + 1.35, villager.z)
      const nextVar = await waitForVariant(rid, (v) => v > 0, 3500, signal)
      await sleep(nextVar == null ? 250 : 100, signal)
    } else {
      await sleep(1200, signal)
    }
  }

  async function checkVillager (villager, signal) {
    movement.lookAt(villager.x, villager.y + 1.35, villager.z)
    await sleep(120, signal)

    for (let retry = 0; retry < 2; retry++) {
      const waiter = waitForUpdateTrade(950, signal)
      interactVillager(villager)
      const res = await waiter
      if (res) return res
      await sleep(300, signal)
    }
    return null
  }

  function findInvSlotFor (itemName, minCount) {
    if (!inventory) return null
    const snap = inventory.snapshot()
    const target = normalizeText(itemName)
    const all = [
      ...snap.hotbar.map((s) => ({ ...s, container: 'hotbar' })),
      ...snap.inventory.filter((s) => s.slot >= 9).map((s) => ({ ...s, container: 'inventory' }))
    ]
    for (const s of all) {
      if (s.empty || s.count < minCount) continue
      const label = normalizeText(s.rawName || s.name)
      if (label === target || label.includes(target)) {
        const hotWin = inventory.windows.get('hotbar')
        const rawWin = (s.container === 'hotbar' && Array.isArray(hotWin) && hotWin.length)
          ? hotWin
          : inventory.windows.get('inventory')
        const rawItem = rawWin?.[s.slot]
        const stackId = rawItem?.has_stack_id ? Number(rawItem.stack_id) || 0 : 0
        return { container: s.container, slot: s.slot, stackId, count: s.count }
      }
    }
    return null
  }

  function findEmptyInvSlot () {
    if (!inventory) return null
    const snap = inventory.snapshot()
    for (const s of snap.inventory) {
      if (s.empty) return { container: s.slot < 9 ? 'hotbar' : 'inventory', slot: s.slot }
    }
    return null
  }

  function sendStackRequest (actions) {
    const reqId = nextLockReqId
    nextLockReqId -= 2
    return new Promise((resolve) => {
      const cleanup = () => {
        clearTimeout(timer)
        client.removeListener('item_stack_response', onResp)
        client.removeListener('close', onClose)
      }
      const timer = setTimeout(() => { cleanup(); resolve(null) }, 1500)
      function onClose () { cleanup(); resolve({ status: 'disconnected' }) }
      function onResp (pkt) {
        const hit = (pkt.responses || []).find((r) => r.request_id === reqId)
        if (!hit) return
        cleanup()
        resolve(hit)
      }
      client.on('item_stack_response', onResp)
      client.once('close', onClose)
      client.queue('item_stack_request', {
        requests: [{
          request_id: reqId,
          actions,
          custom_names: [],
          cause: -1
        }]
      })
    }).then((res) => ({ reqId, res }))
  }

  async function lockWithRecipe (desc, villagerId) {
    if (!inventory) return { ok: false, reason: 'inventory not available' }
    const meta = villagerId ? villagerMeta.get(String(villagerId)) : null
    const isCured = Boolean(meta && meta.lowDiscount < 0)
    const consumeCount = isCured ? Math.max(1, desc.buyACount - 6) : desc.buyACount

    const slotA = findInvSlotFor(desc.buyAName, consumeCount)
    if (!slotA) return { ok: false, reason: `need ${consumeCount}x ${desc.buyAName} in inventory` }

    let slotB = null
    if (desc.buyBCount > 0 && desc.buyBName) {
      slotB = findInvSlotFor(desc.buyBName, desc.buyBCount)
      if (!slotB) return { ok: false, reason: `need ${desc.buyBCount}x ${desc.buyBName} in inventory` }
    }

    const dest = findEmptyInvSlot()
    if (!dest) return { ok: false, reason: 'no empty inventory slot for trade output' }

    // Step 1: Place ingredient 1 into trade2_ingredient1 (slot 4)
    const placeA = await sendStackRequest([{
      type_id: 'place',
      legacy_type_id: 1,
      count: consumeCount,
      source: { slot_type: { container_id: 'hotbar_and_inventory' }, slot: slotA.slot, stack_id: slotA.stackId },
      destination: { slot_type: { container_id: 'trade2_ingredient1' }, slot: 4, stack_id: 0 }
    }])
    if (!placeA.res || placeA.res.status !== 'ok') {
      return { ok: false, reason: `place failed (${placeA.res?.status || 'timeout'})` }
    }
    const ing1Slot = placeA.res.containers?.find((c) => c.slot_type?.container_id === 'trade2_ingredient1')?.slots?.[0]
    const ing1StackId = Number(ing1Slot?.item_stack_id ?? slotA.stackId) || slotA.stackId

    // Step 2: Craft trade recipe + consume + place output into hotbar_and_inventory
    const reqId = nextLockReqId
    nextLockReqId -= 2
    const sellWireName = desc.raw?.sell?.Name || `minecraft:${desc.sellName.replace(/ /g, '_')}`
    const craftActions = [
      {
        type_id: 'craft_recipe',
        legacy_type_id: 12,
        recipe_network_id: Number(desc.netId) || 0,
        times_crafted: 1
      },
      {
        type_id: 'results_deprecated',
        legacy_type_id: 20,
        result_items: [{
          type: 'name',
          legacy_type: 1,
          name: sellWireName,
          metadata: Number(desc.raw?.sell?.Damage ?? 0),
          count: desc.sellCount,
          block_runtime_id: 0,
          extra: { has_nbt: 0, can_place_on: [], can_destroy: [] }
        }],
        times_crafted: 1
      },
      {
        type_id: 'consume',
        legacy_type_id: 5,
        count: consumeCount,
        source: { slot_type: { container_id: 'trade2_ingredient1' }, slot: 4, stack_id: ing1StackId }
      },
      {
        type_id: 'place',
        legacy_type_id: 1,
        count: desc.sellCount,
        source: { slot_type: { container_id: 'creative_output' }, slot: 50, stack_id: reqId },
        destination: { slot_type: { container_id: 'hotbar_and_inventory' }, slot: dest.slot, stack_id: 0 }
      }
    ]

    const craftRes = await new Promise((resolve) => {
      const cleanup = () => {
        clearTimeout(timer)
        client.removeListener('item_stack_response', onResp)
        client.removeListener('close', onClose)
      }
      const timer = setTimeout(() => { cleanup(); resolve(null) }, 1500)
      function onClose () { cleanup(); resolve({ status: 'disconnected' }) }
      function onResp (pkt) {
        const hit = (pkt.responses || []).find((r) => r.request_id === reqId)
        if (!hit) return
        cleanup()
        resolve(hit)
      }
      client.on('item_stack_response', onResp)
      client.once('close', onClose)
      client.queue('item_stack_request', {
        requests: [{
          request_id: reqId,
          actions: craftActions,
          custom_names: [],
          cause: -1
        }]
      })
    })

    if (!craftRes) return { ok: false, reason: 'no item_stack_response from server' }
    if (craftRes.status !== 'ok') return { ok: false, reason: `server returned ${craftRes.status}` }
    return { ok: true, trade: desc.summary }
  }

  async function tryAutoLock (recipes, matched, villagerId) {
    if (!recipes.length) return { ok: false, reason: 'no recipes' }
    if (inventory) await inventory.refresh()
    const emeraldOnly = recipes
      .filter((r) => r.buyAName === 'emerald' && (!r.buyBCount || !r.buyBName))
      .sort((a, b) => (a.tier - b.tier) || (a.buyACount - b.buyACount))
    const rest = recipes
      .filter((r) => !emeraldOnly.includes(r))
      .sort((a, b) => a.tier - b.tier)
    const ordered = matched
      ? [...emeraldOnly, ...(matched.tier === 0 ? [matched] : []), ...rest.filter((r) => r !== matched)]
      : [...emeraldOnly, ...rest]
    let lastReason = 'no affordable trade in inventory'
    for (const desc of ordered) {
      const res = await lockWithRecipe(desc, villagerId)
      if (res.ok) return res
      if (desc.buyAName === 'emerald' && (!desc.buyBCount || !desc.buyBName)) {
        note(`Lock attempt (${desc.summary}) failed: ${res.reason}`)
      }
      lastReason = res.reason
      if (lastReason.includes('disconnected')) break
    }
    return { ok: false, reason: lastReason }
  }

  function formatDiscount (rid) {
    const meta = villagerMeta.get(String(rid))
    if (!meta) return ''
    const parts = []
    if (meta.lowDiscount) parts.push(`low=${meta.lowDiscount}`)
    if (meta.highDiscount) parts.push(`high=${meta.highDiscount}`)
    if (meta.nearbyDiscount) parts.push(`nearby=${meta.nearbyDiscount}`)
    return parts.length ? ` [discount ${parts.join(',')}]` : ''
  }

  async function checkOnce ({ say } = {}) {
    const villager = findVillager()
    if (!villager) {
      const msg = 'No villager found within 5.5 blocks'
      note(msg)
      say?.(msg)
      return { ok: false, error: msg }
    }
    const controller = new AbortController()
    const res = await checkVillager(villager, controller.signal)
    if (!res) {
      const msg = `Villager #${villager.runtimeId} (${villager.x.toFixed(1)},${villager.z.toFixed(1)}) did not open trade window`
      note(msg)
      say?.(msg)
      return { ok: false, error: msg }
    }
    const disc = formatDiscount(villager.runtimeId)
    const summary = res.recipes.map((r) => r.summary).join(' | ') || '(no trades)'
    note(`Check #${villager.runtimeId}${disc}: ${summary}`)
    say?.(`${summary}${disc}`)
    closeTradeWindow(res.windowId)
    return { ok: true, recipes: res.recipes }
  }

  async function start (query, { say, once = false, infinite = false, maxAttempts = 200 } = {}) {
    if (running) {
      const msg = 'Reroller is already running (!reroll stop to cancel)'
      say?.(msg)
      return { ok: false, error: msg }
    }
    const mode = infinite ? 'infinite' : (once ? 'once' : 'hunt')
    const parsed = (once || infinite)
      ? { raw: mode, targetText: '__none__', level: null, maxEmeralds: null }
      : parseWantedTrade(query)
    if (!parsed) {
      const msg = 'Usage: !reroll <enchant|infinite|check|once|stats|stop>'
      say?.(msg)
      return { ok: false, error: msg }
    }

    const initialPose = movement?.getPose?.()
    const ws = manualWorkstation ? findWorkstation() : null
    const lever = ws ? null : findLever()
    const workstation = ws || (lever ? null : findWorkstation())
    if (!lever && !workstation) {
      const msg = 'No lever or workstation found within 3.5 blocks (set with !reroll lever / !reroll block)'
      note(msg)
      say?.(msg)
      return { ok: false, error: msg }
    }
    const villager = findVillager(initialPose)
    if (!villager) {
      const msg = 'No villager found within 5.5 blocks'
      note(msg)
      say?.(msg)
      return { ok: false, error: msg }
    }

    wanted = parsed
    currentMode = mode
    attempts = 0
    running = true
    abortController = new AbortController()
    const { signal } = abortController

    if (mode !== 'once') {
      writeJob({
        active: true,
        mode,
        query: parsed.raw,
        maxAttempts: infinite ? null : maxAttempts,
        manualLever,
        manualWorkstation,
        startedAt: new Date().toISOString()
      })
    }

    const disc = formatDiscount(villager.runtimeId)
    const toolLabel = lever
      ? `lever ${lever.x},${lever.y},${lever.z}`
      : `break+place ${workstation.name} ${workstation.x},${workstation.y},${workstation.z}`
    const intro = infinite
      ? `Infinite survey started (total so far: ${surveyStats.totalRolls} rolls, ${toolLabel}, villager #${villager.runtimeId}${disc})`
      : once
        ? `Single reroll cycle (${toolLabel}, villager #${villager.runtimeId} at ${villager.x.toFixed(1)},${villager.z.toFixed(1)}${disc})`
        : `Rerolling for "${wanted.raw}" (${toolLabel}, villager #${villager.runtimeId} at ${villager.x.toFixed(1)},${villager.z.toFixed(1)}${disc})`
    note(intro)
    say?.(intro)

    let completedNaturally = false
    try {
      let standSpot = null
      if (movement.stepCenter && initialPose) {
        const centered = movement.stepCenter({ direction: 'center' })
        await sleep(350, signal)
        const pAfter = movement.getPose()
        standSpot = {
          x: centered ? centered.x : Math.floor(pAfter.x) + 0.5,
          z: centered ? centered.z : Math.floor(pAfter.z) + 0.5,
          yaw: Math.round(initialPose.yaw / 90) * 90
        }
      }
      const limit = infinite ? Infinity : (once ? 1 : ((parsed.smith || parsed.farmer || parsed.fletcher || parsed.mason) && maxAttempts === 200 ? Infinity : maxAttempts))
      while (running && attempts < limit) {
        attempts++
        const v = findVillager(initialPose) || villager
        if (lever) {
          await flickLeverTwice(lever, v, signal)
        } else {
          await breakAndPlaceWorkstation(workstation, v, signal, standSpot)
        }

        const trade = await checkVillager(v, signal)
        if (!trade) {
          note(`#${attempts}: no trade UI (villager unlinked?), retrying…`)
          continue
        }

        recordSurveyRoll(v, trade.recipes)
        const summary = trade.recipes.map((r) => r.summary).join(' | ') || '(empty)'
        note(`#${attempts} (total ${surveyStats.totalRolls}): ${summary}`)

        if (once) {
          say?.(`#${attempts}: ${summary}`)
          closeTradeWindow(trade.windowId)
          completedNaturally = true
          break
        }

        if (!infinite) {
          const matched = wanted.smith
            ? matchSmithOffer(trade.recipes, wanted.smith, wanted.maxEmeralds ?? 26)
            : wanted.farmer
              ? matchFarmerOffer(trade.recipes, wanted.farmer)
              : wanted.fletcher
                ? matchFletcherOffer(trade.recipes, wanted.fletcher)
                : wanted.mason
                  ? matchMasonOffer(trade.recipes)
                  : trade.recipes.find((r) => recipeMatches(r, wanted))
          if (matched) {
            const hitMsg = `FOUND on #${attempts}: ${matched.summary}`
            note(hitMsg)
            say?.(hitMsg)
            const lockRes = await tryAutoLock(trade.recipes, matched, v.runtimeId)
            if (lockRes.ok) {
              const lockMsg = `Locked villager via ${lockRes.trade}!`
              note(lockMsg)
              say?.(lockMsg)
            } else {
              const warnMsg = `Auto-lock skipped (${lockRes.reason}) — stopped on matched trade, lock manually!`
              note(warnMsg)
              say?.(warnMsg)
            }
            closeTradeWindow(trade.windowId)
            completedNaturally = true
            break
          }
        }

        closeTradeWindow(trade.windowId)
        await sleep(150, signal)
      }

      if (!once && !infinite && !completedNaturally && attempts >= limit) {
        const msg = `Stopped after ${attempts} attempts without finding "${wanted.raw}"`
        note(msg)
        say?.(msg)
        completedNaturally = true
      }
    } catch (err) {
      if (err.message !== 'stopped') {
        note(`Error: ${err.message}`)
        say?.(`reroll error: ${err.message}`)
      }
    } finally {
      if (completedNaturally) clearRerollJob(projectRoot)
      flushSummary()
      running = false
      currentMode = null
      abortController = null
    }
    return { ok: true, attempts }
  }

  function stop () {
    if (resumeTimer) {
      clearTimeout(resumeTimer)
      resumeTimer = null
    }
    clearRerollJob(projectRoot)
    const wasRunning = running
    running = false
    currentMode = null
    pendingVariantWaiter = null
    abortController?.abort()
    abortController = null
    closeTradeWindow()
    flushSummary()
    if (wasRunning) note(`Stopped after ${attempts} attempt(s) (total saved: ${surveyStats.totalRolls})`)
    return wasRunning
  }

  function setLever (x, y, z) {
    manualLever = { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }
    note(`Lever override set to ${manualLever.x}, ${manualLever.y}, ${manualLever.z}`)
    return manualLever
  }

  function setWorkstation (x, y, z) {
    manualWorkstation = { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }
    note(`Workstation override set to ${manualWorkstation.x}, ${manualWorkstation.y}, ${manualWorkstation.z}`)
    return manualWorkstation
  }

  function getStats (filter) {
    const total = surveyStats.totalRolls
    const q = normalizeText(filter)
    const entries = Object.entries(surveyStats.enchantments)
      .filter(([name]) => !q || normalizeText(name).includes(q))
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 8)
      .map(([name, v]) => {
        const pct = total ? ((v.count / total) * 100).toFixed(1) : '0.0'
        const price = v.minEmeralds != null ? ` ${v.minEmeralds}-${v.maxEmeralds}em` : ''
        return `${name}: ${v.count}/${total} (${pct}%${price})`
      })
    return { totalRolls: total, lines: entries }
  }

  function getStatus () {
    return {
      running,
      mode: currentMode,
      attempts,
      totalSurveyRolls: surveyStats.totalRolls,
      wanted: wanted?.raw || null,
      lever: findLever(),
      workstation: findWorkstation(),
      villager: findVillager()?.runtimeId || null,
      lastTrades: lastRecipes.map((r) => r.summary)
    }
  }

  return {
    start,
    stop,
    checkOnce,
    setLever,
    setWorkstation,
    lockCurrent: () => tryAutoLock(lastRecipes, null),
    getStats,
    getStatus,
    primitives: {
      findLever,
      findWorkstation,
      findVillager,
      flickLeverTwice,
      breakAndPlaceWorkstation,
      checkVillager,
      closeTradeWindow,
      tryAutoLock,
      recordSurveyRoll,
      getVillagerMeta: (rid) => villagerMeta.get(String(rid)) || null,
      sleep
    }
  }
}

module.exports = { attachTradeReroller, clearRerollJob, parseWantedTrade, describeRecipe, recipeMatches, matchSmithOffer, matchFarmerOffer, matchFletcherOffer, matchMasonOffer }
