'use strict'

const fs = require('fs')
const path = require('path')
const { isSupport } = require('./pathfinder')

const DEFAULT_TARGET_ORES = ['diamond_ore', 'deepslate_diamond_ore']
const HAZARD_STOP_BLOCKS = /bedrock|reinforced_deepslate|mob_spawner|spawner|chest|barrel|shulker|sculk_shrieker|sculk_catalyst|portal|command_block|beacon|end_portal/i
const LAVA_RE = /^(?:minecraft:)?(?:flowing_)?lava$/i
const WATER_RE = /^(?:minecraft:)?(?:flowing_)?water$/i
const FALLING_RE = /^(?:minecraft:)?(?:gravel|sand|red_sand|suspicious_gravel|suspicious_sand)$/i
const SOFT_DIRT_RE = /^(?:minecraft:)?(?:gravel|sand|red_sand|suspicious_gravel|suspicious_sand|dirt|coarse_dirt|rooted_dirt|mud|clay|soul_sand|soul_soil|mycelium|podzol|snow|snow_layer)$/i

const CARDINAL_DIRS = [
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 0]
]

const DIRS_6 = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1]
]

function normalizeBlockName (name) {
  return String(name || '').toLowerCase().replace(/^minecraft:/, '').trim()
}

function isLava (info) {
  return Boolean(info && info.name && LAVA_RE.test(info.name))
}

function isWater (info) {
  return Boolean(info && info.name && WATER_RE.test(info.name))
}

function isFallingBlock (info) {
  return Boolean(info && info.name && FALLING_RE.test(info.name))
}

function isAirLike (info) {
  return Boolean(info && info.layer === 0)
}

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

/**
 * Compute strip column offsets across [0, width - 1] with gap solid blocks between 1x2 tunnels.
 * With gap=2 (spacing=3), every column is within distance <= 1 of a tunnel, guaranteeing 100% visibility.
 */
function computeStripOffsets (width, gap = 2) {
  const w = Math.max(1, Math.floor(Number(width) || 1))
  const g = Math.max(0, Math.floor(Number(gap) ?? 2))
  const spacing = g + 1
  const offsets = []
  for (let c = 0; c < w; c += spacing) offsets.push(c)
  const last = offsets[offsets.length - 1]
  if (w - 1 - last > Math.floor(g / 2)) {
    offsets.push(w - 1)
  }
  return offsets
}

function cardinalFromYaw (yaw = 0) {
  const idx = ((Math.round(Number(yaw) / 90) % 4) + 4) % 4
  const forwardDir = CARDINAL_DIRS[idx]
  // Rotate 90 deg right-hand in XZ plane so sideDir is orthogonal to forwardDir
  const sideDir = [-forwardDir[1], forwardDir[0]]
  return { forwardDir, sideDir }
}

function computeStripPlan ({
  originX = 0,
  originZ = 0,
  y = -54,
  length = 1000,
  width = 1000,
  gap = 2,
  yaw = 0,
  forwardDir,
  sideDir
} = {}) {
  const dir = (Array.isArray(forwardDir) && Array.isArray(sideDir))
    ? { forwardDir, sideDir }
    : cardinalFromYaw(yaw)
  const len = Math.max(1, Math.floor(Number(length) || 1000))
  const wid = Math.max(1, Math.floor(Number(width) || 1000))
  const g = Math.max(0, Math.floor(Number(gap) ?? 2))
  const offsets = computeStripOffsets(wid, g)
  return {
    mode: 'strip',
    originX: Math.floor(Number(originX) || 0),
    originZ: Math.floor(Number(originZ) || 0),
    y: Math.trunc(Number(y ?? -54)),
    length: len,
    width: wid,
    gap: g,
    spacing: g + 1,
    forwardDir: dir.forwardDir,
    sideDir: dir.sideDir,
    offsets,
    totalStrips: offsets.length
  }
}

/**
 * Plan a 4-connected straight (jagged staircase when diagonal) tunnel to (targetX, targetZ).
 */
function computeTunnelPlan ({
  originX = 0,
  originZ = 0,
  targetX = 0,
  targetZ = 0,
  y = -54
} = {}) {
  const ox = Math.floor(Number(originX) || 0)
  const oz = Math.floor(Number(originZ) || 0)
  const tx = Math.floor(Number(targetX) || 0)
  const tz = Math.floor(Number(targetZ) || 0)
  const dx = Math.abs(tx - ox)
  const dz = Math.abs(tz - oz)
  return {
    mode: 'tunnel',
    originX: ox,
    originZ: oz,
    targetX: tx,
    targetZ: tz,
    y: Math.trunc(Number(y ?? -54)),
    dx,
    dz,
    sx: Math.sign(tx - ox),
    sz: Math.sign(tz - oz),
    totalSteps: dx + dz + 1
  }
}

function getTunnelWaypoint (plan, stepIndex) {
  if (!plan) return { done: true }
  const totalDist = plan.dx + plan.dz
  if (stepIndex > totalDist) return { done: true }
  if (totalDist === 0) {
    return { x: plan.originX, y: plan.y, z: plan.originZ, dirX: 0, dirZ: 0, done: false }
  }
  const half = Math.floor(totalDist / 2)
  const coordsAt = (k) => {
    const ix = Math.floor((k * plan.dx + half) / totalDist)
    const iz = k - ix
    return { x: plan.originX + plan.sx * ix, z: plan.originZ + plan.sz * iz }
  }
  const cur = coordsAt(stepIndex)
  let dirX = 0
  let dirZ = 0
  if (stepIndex > 0) {
    const prev = coordsAt(stepIndex - 1)
    dirX = cur.x - prev.x
    dirZ = cur.z - prev.z
  } else {
    const next = coordsAt(1)
    dirX = next.x - cur.x
    dirZ = next.z - cur.z
  }
  return { x: cur.x, y: plan.y, z: cur.z, dirX, dirZ, done: false }
}

function getWaypointForProgress (plan, stripIndex, stepIndex, phase = 'strip', turnOffset = 0) {
  if (plan?.mode === 'tunnel') {
    return getTunnelWaypoint(plan, stepIndex)
  }
  if (!plan || stripIndex >= plan.offsets.length) {
    return { done: true }
  }
  const offset = plan.offsets[stripIndex]
  const even = stripIndex % 2 === 0
  const forwardSign = even ? 1 : -1

  if (phase === 'turn') {
    if (stripIndex + 1 >= plan.offsets.length) return { done: true }
    const along = even ? plan.length - 1 : 0
    const lateral = offset + turnOffset
    return {
      x: plan.originX + plan.forwardDir[0] * along + plan.sideDir[0] * lateral,
      y: plan.y,
      z: plan.originZ + plan.forwardDir[1] * along + plan.sideDir[1] * lateral,
      dirX: plan.sideDir[0],
      dirZ: plan.sideDir[1],
      done: false
    }
  }

  const along = even ? stepIndex : (plan.length - 1) - stepIndex
  return {
    x: plan.originX + plan.forwardDir[0] * along + plan.sideDir[0] * offset,
    y: plan.y,
    z: plan.originZ + plan.forwardDir[1] * along + plan.sideDir[1] * offset,
    dirX: plan.forwardDir[0] * forwardSign,
    dirZ: plan.forwardDir[1] * forwardSign,
    done: false
  }
}

function advanceProgress (plan, state) {
  if (plan?.mode === 'tunnel') {
    const nextStep = (state.stepIndex || 0) + 1
    if (nextStep >= plan.totalSteps) {
      return { stripIndex: 0, stepIndex: nextStep, phase: 'tunnel', turnOffset: 0, done: true }
    }
    return { stripIndex: 0, stepIndex: nextStep, phase: 'tunnel', turnOffset: 0, done: false }
  }

  let { stripIndex = 0, stepIndex = 0, phase = 'strip', turnOffset = 0 } = state
  if (stripIndex >= plan.offsets.length) return { stripIndex, stepIndex, phase, turnOffset, done: true }

  if (phase === 'strip') {
    if (stepIndex + 1 < plan.length) {
      return { stripIndex, stepIndex: stepIndex + 1, phase: 'strip', turnOffset: 0, done: false }
    }
    if (stripIndex + 1 >= plan.offsets.length) {
      return { stripIndex: plan.offsets.length, stepIndex: 0, phase: 'strip', turnOffset: 0, done: true }
    }
    return { stripIndex, stepIndex, phase: 'turn', turnOffset: 1, done: false }
  }

  const delta = plan.offsets[stripIndex + 1] - plan.offsets[stripIndex]
  if (turnOffset < delta) {
    return { stripIndex, stepIndex, phase: 'turn', turnOffset: turnOffset + 1, done: false }
  }
  return { stripIndex: stripIndex + 1, stepIndex: 0, phase: 'strip', turnOffset: 0, done: false }
}

/**
 * Pure safety evaluator before stepping into (nextX, y, nextZ) from (curX, y, curZ).
 */
function evaluateStepSafety ({ getBlockInfo, curX, curZ, nextX, nextZ, y, dirX, dirZ }) {
  const foot = getBlockInfo(nextX, y, nextZ)
  const head = getBlockInfo(nextX, y + 1, nextZ)
  const floor = getBlockInfo(nextX, y - 1, nextZ)
  const ceiling = getBlockInfo(nextX, y + 2, nextZ)

  if (!foot || !head || !floor || !ceiling) {
    return { waitChunk: true, blocksToMine: [], plugLava: [], plugWater: [] }
  }

  const dx = dirX != null ? dirX : Math.sign(nextX - curX)
  const dz = dirZ != null ? dirZ : Math.sign(nextZ - curZ)
  const leftX = -dz
  const leftZ = dx

  const checkCells = [
    [nextX, y, nextZ, false],
    [nextX, y + 1, nextZ, false],
    [nextX, y - 1, nextZ, false],
    [nextX, y + 2, nextZ, true],
    [nextX + leftX, y, nextZ + leftZ, false],
    [nextX + leftX, y + 1, nextZ + leftZ, false],
    [nextX - leftX, y, nextZ - leftZ, false],
    [nextX - leftX, y + 1, nextZ - leftZ, false],
    [nextX + dx, y, nextZ + dz, false],
    [nextX + dx, y + 1, nextZ + dz, false]
  ]

  const plugLava = []
  const plugWater = []
  const seen = new Set()
  let abortReason = null
  let ceilingLava = false

  for (const [bx, by, bz, isCeiling] of checkCells) {
    const k = `${bx},${by},${bz}`
    if (seen.has(k)) continue
    seen.add(k)
    const info = getBlockInfo(bx, by, bz)
    if (!info) continue
    const name = normalizeBlockName(info.name)
    if (HAZARD_STOP_BLOCKS.test(name)) {
      abortReason = `Protected/hazard block ${name} at ${bx}, ${by}, ${bz}`
    }
    if (isLava(info)) {
      if (isCeiling) ceilingLava = true
      plugLava.push({ x: bx, y: by, z: bz, info, isCeiling })
    } else if (isWater(info)) {
      plugWater.push({ x: bx, y: by, z: bz, info, isCeiling })
    }
  }

  const overLava = isLava(floor)
  const needsBridge = !isSupport(floor)
  const fallingAbove = isFallingBlock(ceiling)

  const blocksToMine = []
  if (!isAirLike(head) && !isLava(head) && !isWater(head)) {
    blocksToMine.push({ x: nextX, y: y + 1, z: nextZ, info: head })
  }
  if (!isAirLike(foot) && !isLava(foot) && !isWater(foot)) {
    blocksToMine.push({ x: nextX, y, z: nextZ, info: foot })
  }

  return {
    waitChunk: false,
    abortReason,
    needsBridge,
    overLava,
    plugLava,
    plugWater,
    ceilingLava,
    fallingAbove,
    blocksToMine
  }
}

/**
 * Scan ONLY exposed faces of the 1x2 tunnel cell (tunnelX, tunnelY..tunnelY+1, tunnelZ)
 * for target ores, then BFS 6-connected ore blocks within legit reach.
 */
function findExposedOreVein ({
  getBlockInfo,
  tunnelX,
  tunnelY,
  tunnelZ,
  targetOres = DEFAULT_TARGET_ORES,
  maxVeinBlocks = 24
}) {
  if (typeof getBlockInfo !== 'function') return []
  const wanted = new Set(targetOres.map(normalizeBlockName))
  const boundaryFaces = [
    [tunnelX + 1, tunnelY, tunnelZ],
    [tunnelX - 1, tunnelY, tunnelZ],
    [tunnelX, tunnelY, tunnelZ + 1],
    [tunnelX, tunnelY, tunnelZ - 1],
    [tunnelX + 1, tunnelY + 1, tunnelZ],
    [tunnelX - 1, tunnelY + 1, tunnelZ],
    [tunnelX, tunnelY + 1, tunnelZ + 1],
    [tunnelX, tunnelY + 1, tunnelZ - 1],
    [tunnelX, tunnelY - 1, tunnelZ],
    [tunnelX, tunnelY + 2, tunnelZ]
  ]

  const queue = []
  const visited = new Set()
  const found = []

  for (const [bx, by, bz] of boundaryFaces) {
    const key = `${bx},${by},${bz}`
    if (visited.has(key)) continue
    const info = getBlockInfo(bx, by, bz)
    const name = normalizeBlockName(info?.name)
    if (!wanted.has(name)) continue
    visited.add(key)
    queue.push({ x: bx, y: by, z: bz, name })
  }

  while (queue.length > 0 && found.length < maxVeinBlocks) {
    const cur = queue.shift()
    found.push({
      ...cur,
      isFloor: cur.x === tunnelX && cur.z === tunnelZ && cur.y === tunnelY - 1
    })
    for (const [dx, dy, dz] of DIRS_6) {
      const nx = cur.x + dx
      const ny = cur.y + dy
      const nz = cur.z + dz
      if (ny < -63) continue
      if (Math.max(Math.abs(nx - tunnelX), Math.abs(nz - tunnelZ)) > 5) continue
      const nKey = `${nx},${ny},${nz}`
      if (visited.has(nKey)) continue
      const info = getBlockInfo(nx, ny, nz)
      const name = normalizeBlockName(info?.name)
      if (!wanted.has(name)) continue
      visited.add(nKey)
      queue.push({ x: nx, y: ny, z: nz, name })
    }
  }

  found.sort((a, b) => {
    const da = Math.hypot(a.x - tunnelX, a.y - (tunnelY + 1), a.z - tunnelZ)
    const db = Math.hypot(b.x - tunnelX, b.y - (tunnelY + 1), b.z - tunnelZ)
    return da - db
  })
  return found
}

function parseMineCommand (rawText) {
  const tokens = String(rawText || '').trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return { cmd: 'help' }
  const first = tokens[0].toLowerCase()
  const sub = first.startsWith('!mine') ? (tokens[1] || 'help').toLowerCase() : first
  const rest = first.startsWith('!mine') ? tokens.slice(2) : tokens.slice(1)

  if (sub === 'help') return { cmd: 'help' }
  if (sub === 'start') {
    const nums = rest.filter((t) => /^\d+$/.test(t)).map(Number)
    return {
      cmd: 'start',
      length: nums[0] || 1000,
      width: nums[1] || 1000,
      gap: nums[2] != null ? nums[2] : 2
    }
  }
  if (sub === 'tunnel' || sub === 'goto') {
    const coords = rest.filter((t) => /^-?\d+$/.test(t)).map(Number)
    if (coords.length < 2) {
      return { cmd: 'tunnel', error: 'usage: !mine tunnel <x> <z> [fast]' }
    }
    const lowerRest = rest.map((t) => t.toLowerCase())
    let mineVeins
    if (lowerRest.includes('fast') || lowerRest.includes('noveins')) mineVeins = false
    else if (lowerRest.includes('veins')) mineVeins = true
    return { cmd: 'tunnel', x: coords[0], z: coords[1], mineVeins }
  }
  if (sub === 'veins') return { cmd: 'veins', mode: (rest[0] || '').toLowerCase() }
  if (sub === 'sound') return { cmd: 'sound', mode: (rest[0] || '').toLowerCase() }
  if (sub === 'sfx') {
    return {
      cmd: 'sfx',
      name: rest[0] || '',
      pitch: rest[1] != null ? Number(rest[1]) : 1.0,
      volume: rest[2] != null ? Number(rest[2]) : 1.0
    }
  }
  if (sub === 'resume') return { cmd: 'resume' }
  if (sub === 'pause') return { cmd: 'pause' }
  if (sub === 'stop') return { cmd: 'stop' }
  if (sub === 'status') return { cmd: 'status' }
  if (sub === 'ores') return { cmd: 'ores', list: rest }
  if (sub === 'torch') return { cmd: 'torch', interval: Number(rest[0]) }
  if (sub === 'junk') return { cmd: 'junk', mode: (rest[0] || '').toLowerCase() }
  if (sub === 'autoyield') return { cmd: 'autoyield', mode: (rest[0] || '').toLowerCase() }
  if (sub === 'reset') return { cmd: 'reset' }
  return { cmd: 'unknown', raw: sub }
}

function createStripMiner (controller, {
  stateFile = path.join(process.cwd(), 'data', 'strip-miner-state.json'),
  log = console.log
} = {}) {
  let state = loadState() || defaultState()
  let abortController = null
  let running = false

  function defaultState () {
    return {
      active: false,
      plan: null,
      stripIndex: 0,
      stepIndex: 0,
      phase: 'strip',
      turnOffset: 0,
      options: {
        targetOres: DEFAULT_TARGET_ORES.slice(),
        torchInterval: 10,
        autoDropJunk: true,
        minDurability: 15,
        mineVeins: true,
        sound: true
      },
      stats: {
        blocksMined: 0,
        diamondsMined: 0,
        bridgesPlaced: 0,
        lavaPlugged: 0,
        torchesPlaced: 0
      }
    }
  }

  function loadState () {
    try {
      if (!fs.existsSync(stateFile)) return null
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
      if (parsed?.options && parsed.options.mineVeins === undefined) {
        parsed.options.mineVeins = true
      }
      if (parsed?.options && parsed.options.sound === undefined) {
        parsed.options.sound = true
      }
      return parsed
    } catch {
      return null
    }
  }

  function saveState () {
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true })
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2))
    } catch (err) {
      log('[miner] save failed:', err.message)
    }
  }

  function alert (msg) {
    log(`[miner] ${msg}`)
    controller.sendLocalChat(`§b[Miner] §r${msg}`)
  }

  function playSfx (kind) {
    if (state.options.sound === false || typeof controller.playSound !== 'function') return
    if (kind === 'start') {
      controller.playSound('note.harp', { volume: 0.9, pitch: 1.2 })
    } else if (kind === 'diamond') {
      controller.playSound('random.orb', { volume: 1.0, pitch: 1.4 })
    } else if (kind === 'complete') {
      controller.playSound('random.levelup', { volume: 1.0, pitch: 1.0 })
    } else if (kind === 'pause') {
      controller.playSound('note.bass', { volume: 0.8, pitch: 0.9 })
    } else if (kind === 'alert') {
      controller.playSound('block.bell.hit', { volume: 1.0, pitch: 1.0 })
      const timer = setTimeout(() => controller.playSound('block.bell.hit', { volume: 1.0, pitch: 0.85 }), 180)
      if (typeof timer.unref === 'function') timer.unref()
    }
  }

  function pause (reason, { kind } = {}) {
    if (!running && !abortController) {
      state.active = false
      saveState()
      return false
    }
    abortController?.abort()
    abortController = null
    running = false
    state.active = false
    controller.setAutopilot(false)
    saveState()
    if (reason) {
      alert(`Paused: ${reason}`)
      if (reason !== 'restarting' && reason !== 'disconnected' && reason !== 'shutdown') {
        const resolvedKind = kind || (/paused by player|auto-yield/i.test(reason) ? 'pause' : 'alert')
        playSfx(resolvedKind)
      }
    }
    return true
  }

  function updateHud () {
    if (!state.plan) return
    const p = state.plan
    const s = state.stats
    const inv = controller.getInventorySummary()
    if (p.mode === 'tunnel') {
      controller.sendActionBar(
        `§dTunnel -> (${p.targetX}, ${p.targetZ}) §f| §e${Math.min(state.stepIndex, Math.max(0, p.totalSteps - 1))}/${Math.max(0, p.totalSteps - 1)} §f| §b◆ ${s.diamondsMined} §f| §6Bridge ${s.bridgesPlaced} §f| §aSlots ${inv.emptySlots}`
      )
      return
    }
    controller.sendActionBar(
      `§bStrip ${state.stripIndex + 1}/${p.totalStrips} §f| §eStep ${state.stepIndex + 1}/${p.length} §f| §b◆ ${s.diamondsMined} §f| §6Bridge ${s.bridgesPlaced} §f| §aSlots ${inv.emptySlots}`
    )
  }

  async function plugLiquids (cells, signal) {
    for (const cell of cells) {
      if (signal.aborted) return false
      const res = await controller.placeBlockAt(cell.x, cell.y, cell.z, {
        preferOrder: [1, 2, 3, 4, 5, 0],
        signal
      })
      if (!res.ok) return false
      if (isLava(cell.info)) state.stats.lavaPlugged++
    }
    return true
  }

  async function selectToolForBlock (info, signal) {
    const name = normalizeBlockName(info?.name)
    if (name === 'obsidian') {
      const pick = await controller.equipBestPickaxe({ minDurability: state.options.minDurability })
      if (!pick.ok || pick.tier < 5) {
        return { ok: false, reason: 'obsidian detected — requires diamond/netherite pickaxe' }
      }
      return pick
    }
    if (SOFT_DIRT_RE.test(name)) {
      const shovel = controller.equipBestShovel
        ? await controller.equipBestShovel({ minDurability: state.options.minDurability })
        : await controller.equipItem('shovel')
      if (shovel?.ok) return shovel
    }
    return controller.equipBestPickaxe({ minDurability: state.options.minDurability })
  }

  async function clearTunnelColumn ({ curX, curZ, wp, plan, safety, signal }) {
    let sawFalling = Boolean(safety?.fallingAbove)
    let clearSince = 0

    for (let iter = 0; iter < 40 && !signal.aborted; iter++) {
      // Wait for any in-flight falling_block entity in this column to land before walking/mining
      const fallWaitDeadline = Date.now() + 1600
      while (
        controller.hasFallingBlockInColumn?.(wp.x, wp.z, plan.y) &&
        Date.now() < fallWaitDeadline &&
        !signal.aborted
      ) {
        sawFalling = true
        clearSince = 0
        await sleep(70, signal)
      }
      if (signal.aborted) return { ok: false, reason: 'aborted' }

      const head = controller.getBlockInfo(wp.x, plan.y + 1, wp.z)
      const foot = controller.getBlockInfo(wp.x, plan.y, wp.z)
      const ceiling = controller.getBlockInfo(wp.x, plan.y + 2, wp.z)

      for (const [by, info] of [[plan.y + 1, head], [plan.y, foot]]) {
        const bName = normalizeBlockName(info?.name)
        if (bName && HAZARD_STOP_BLOCKS.test(bName)) {
          return { ok: false, reason: `Protected/hazard block ${bName} at ${wp.x}, ${by}, ${wp.z}` }
        }
      }

      const target = (!isAirLike(head) && !isLava(head) && !isWater(head))
        ? { x: wp.x, y: plan.y + 1, z: wp.z, info: head }
        : ((!isAirLike(foot) && !isLava(foot) && !isWater(foot))
            ? { x: wp.x, y: plan.y, z: wp.z, info: foot }
            : null)

      if (target) {
        if (isFallingBlock(target.info) || isFallingBlock(ceiling)) sawFalling = true
        clearSince = 0
        const tool = await selectToolForBlock(target.info, signal)
        if (!tool.ok) return { ok: false, reason: tool.reason }
        const res = await controller.mineBlock(target.x, target.y, target.z, { signal })
        if (!res.ok) return { ok: false, reason: res.reason }
        if (res.broken) state.stats.blocksMined++

        const midSafety = evaluateStepSafety({
          getBlockInfo: controller.getBlockInfo,
          curX,
          curZ,
          nextX: wp.x,
          nextZ: wp.z,
          y: plan.y,
          dirX: wp.dirX,
          dirZ: wp.dirZ
        })
        const levelLiquids = [...midSafety.plugLava, ...midSafety.plugWater]
          .filter((c) => c.y >= target.y && c.y <= plan.y + 2)
        if (levelLiquids.length) {
          const plugged = await plugLiquids(levelLiquids, signal)
          if (!plugged) {
            return { ok: false, reason: `exposed liquid near ${target.x}, ${target.y}, ${target.z} could not be capped!` }
          }
        }
        continue
      }

      const fallingActive = isFallingBlock(ceiling) || Boolean(controller.hasFallingBlockInColumn?.(wp.x, wp.z, plan.y))
      if (fallingActive) {
        sawFalling = true
        clearSince = 0
        await sleep(100, signal)
        continue
      }

      if (!sawFalling) return { ok: true }
      if (!clearSince) clearSince = Date.now()
      if (Date.now() - clearSince >= 600) return { ok: true }
      await sleep(100, signal)
    }

    return { ok: false, reason: `falling gravel/sand did not settle at ${wp.x}, ${plan.y}, ${wp.z}` }
  }

  async function mineOreVeinAt (tunnelX, tunnelY, tunnelZ, signal) {
    const ores = findExposedOreVein({
      getBlockInfo: controller.getBlockInfo,
      tunnelX,
      tunnelY,
      tunnelZ,
      targetOres: state.options.targetOres
    })
    if (!ores.length) return true

    for (const ore of ores) {
      if (signal.aborted) return false
      // Walk to the nearest reachable tunnel spot if ore extends >3.8 blocks away
      const curPose = controller.getPose()
      const dist = Math.hypot(ore.x + 0.5 - curPose.x, ore.y + 0.5 - curPose.y, ore.z + 0.5 - curPose.z)
      if (dist > 4.2) continue

      // Check 6 neighbors around ore for lava before cracking it
      const oreLava = []
      for (const [dx, dy, dz] of DIRS_6) {
        const adj = controller.getBlockInfo(ore.x + dx, ore.y + dy, ore.z + dz)
        if (isLava(adj)) oreLava.push({ x: ore.x + dx, y: ore.y + dy, z: ore.z + dz, info: adj })
      }

      const pick = await controller.equipBestPickaxe({ minDurability: state.options.minDurability, preferFortune: true })
      if (!pick.ok) {
        pause(pick.reason)
        return false
      }
      const mined = await controller.mineBlock(ore.x, ore.y, ore.z, { signal })
      if (!mined.ok) continue
      if (mined.broken) {
        state.stats.blocksMined++
        if (ore.name.includes('diamond')) {
          state.stats.diamondsMined++
          playSfx('diamond')
        }
      }

      // Immediately plug any lava exposed behind the mined ore block
      for (const cell of oreLava) {
        await controller.placeBlockAt(cell.x, cell.y, cell.z, { signal })
        state.stats.lavaPlugged++
      }

      // Restore flat floor if we mined an ore out of the floor beneath us
      if (ore.isFloor) {
        const restored = await controller.placeBlockAt(ore.x, ore.y, ore.z, { signal })
        if (!restored.ok) {
          pause(`cannot restore floor after mining ${ore.name}: ${restored.reason}`)
          return false
        }
        state.stats.bridgesPlaced++
      }
    }
    return true
  }

  async function runLoop (controllerAbort) {
    const { signal } = controllerAbort
    const plan = state.plan
    let stepSaves = 0
    let lastHealth = controller.getHealth().health

    controller.setAutopilot(true)
    playSfx('start')
    if (plan.mode === 'tunnel') {
      alert(`Autopilot ON — tunnel from (${plan.originX}, ${plan.originZ}) to (${plan.targetX}, ${plan.targetZ}) at Y=${plan.y} (${Math.max(0, plan.totalSteps - 1)} blocks, veins=${state.options.mineVeins !== false ? 'ON' : 'OFF'}). Walk manually anytime to auto-yield.`)
    } else {
      alert(`Autopilot ON — ${plan.length}x${plan.width} at Y=${plan.y} (gap=${plan.gap}, strips=${plan.totalStrips}). Walk manually anytime to auto-yield.`)
    }

    try {
      while (!signal.aborted && running) {
        const hp = controller.getHealth()
        if (hp.onFire) {
          pause('player is on fire!')
          return
        }
        if (hp.health < lastHealth) {
          pause(`took damage (HP ${hp.health}/${hp.maxHealth})!`)
          return
        }
        lastHealth = hp.health
        if (hp.health <= 10) {
          pause(`low health (${hp.health}/${hp.maxHealth})!`)
          return
        }

        const inv = controller.getInventorySummary()
        if (inv.emptySlots <= 1) {
          if (state.options.autoDropJunk) {
            const dropped = await controller.dropExcessJunk({ keepFillerStacks: 2 })
            const after = controller.getInventorySummary()
            if (after.emptySlots <= 1 && dropped.droppedStacks === 0) {
              pause('inventory full (no droppable junk)!')
              return
            }
          } else {
            pause('inventory full!')
            return
          }
        }

        const hasHealthyPick = (inv.pickaxes || []).some(
          (p) => p.remaining == null || p.remaining > state.options.minDurability
        )
        if (!hasHealthyPick) {
          const pickCheck = await controller.equipBestPickaxe({ minDurability: state.options.minDurability })
          if (!pickCheck.ok) {
            pause(pickCheck.reason)
            return
          }
        }

        const wp = getWaypointForProgress(plan, state.stripIndex, state.stepIndex, state.phase, state.turnOffset)
        if (wp.done) {
          if (plan.mode === 'tunnel') {
            pause(`Arrived at (${plan.targetX}, ${plan.y}, ${plan.targetZ})! Blocks mined: ${state.stats.blocksMined}, Diamonds: ${state.stats.diamondsMined}`, { kind: 'complete' })
          } else {
            pause(`Completed ${plan.length}x${plan.width} strip area! Diamonds mined: ${state.stats.diamondsMined}`, { kind: 'complete' })
          }
          return
        }

        const curPose = controller.getPose()
        const curX = Math.floor(curPose.x)
        const curZ = Math.floor(curPose.z)

        // If we are already standing at this waypoint (e.g., initial step 0), scan veins & advance
        if (curX === wp.x && curZ === wp.z) {
          if (state.options.mineVeins !== false) {
            await mineOreVeinAt(wp.x, plan.y, wp.z, signal)
          }
          const nextProg = advanceProgress(plan, state)
          Object.assign(state, nextProg)
          updateHud()
          continue
        }

        if (Math.abs(wp.x - curX) + Math.abs(wp.z - curZ) > 1) {
          pause(`player is away from next waypoint (${wp.x}, ${plan.y}, ${wp.z}) — walk back or start a new plan`)
          return
        }

        // Wait for chunk data if target block column isn't decoded yet
        let safety = evaluateStepSafety({
          getBlockInfo: controller.getBlockInfo,
          curX,
          curZ,
          nextX: wp.x,
          nextZ: wp.z,
          y: plan.y,
          dirX: wp.dirX,
          dirZ: wp.dirZ
        })

        let chunkWaits = 0
        while (safety.waitChunk && !signal.aborted && chunkWaits < 25) {
          chunkWaits++
          await sleep(150, signal)
          safety = evaluateStepSafety({
            getBlockInfo: controller.getBlockInfo,
            curX,
            curZ,
            nextX: wp.x,
            nextZ: wp.z,
            y: plan.y,
            dirX: wp.dirX,
            dirZ: wp.dirZ
          })
        }
        if (signal.aborted) return
        if (safety.waitChunk) {
          pause(`chunk unloaded at ${wp.x}, ${plan.y}, ${wp.z}`)
          return
        }

        if (safety.abortReason) {
          pause(safety.abortReason)
          return
        }

        // Pre-plug liquids directly inside the next tunnel cell (already open cave/lava pocket)
        const inlineLiquids = [...safety.plugLava, ...safety.plugWater]
          .filter((c) => c.x === wp.x && c.z === wp.z && (c.y === plan.y || c.y === plan.y + 1))
        if (inlineLiquids.length) {
          const plugged = await plugLiquids(inlineLiquids, signal)
          if (!plugged) {
            pause(`could not plug liquid at ${wp.x}, ${plan.y}, ${wp.z}`)
            return
          }
        }

        // Mine the 1x2 tunnel slice and clear any falling gravel/sand completely before stepping in
        const cleared = await clearTunnelColumn({ curX, curZ, wp, plan, safety, signal })
        if (!cleared.ok) {
          if (!signal.aborted) pause(cleared.reason)
          return
        }

        // Post-mine liquid re-check (newly exposed side/tunnel lava or water)
        const postSafety = evaluateStepSafety({
          getBlockInfo: controller.getBlockInfo,
          curX,
          curZ,
          nextX: wp.x,
          nextZ: wp.z,
          y: plan.y,
          dirX: wp.dirX,
          dirZ: wp.dirZ
        })
        const postLiquids = [...postSafety.plugLava, ...postSafety.plugWater]
        if (postLiquids.length) {
          const plugged = await plugLiquids(postLiquids, signal)
          if (!plugged) {
            pause(`exposed liquid at ${wp.x}, ${plan.y}, ${wp.z} could not be sealed`)
            return
          }
        }

        // Bridge gap or lava floor while sneaking safely from behind
        const needSneak = Boolean(postSafety.needsBridge || postSafety.overLava)
        if (postSafety.needsBridge) {
          controller.setSneak(true)
          const bridged = await controller.placeBlockAt(wp.x, plan.y - 1, wp.z, {
            preferOrder: [2, 3, 4, 5, 1, 0],
            signal
          })
          if (!bridged.ok) {
            pause(`cannot bridge at ${wp.x}, ${plan.y - 1}, ${wp.z}: ${bridged.reason}`)
            return
          }
          state.stats.bridgesPlaced++
        }

        // Step safely into the next tunnel cell; retry if late-falling gravel obstructed the path
        let walked = false
        for (let walkAttempt = 0; walkAttempt < 3 && !signal.aborted; walkAttempt++) {
          walked = await controller.walkToBlockCenter(wp.x, wp.z, {
            sneak: needSneak,
            timeoutMs: 4500,
            signal
          })
          if (walked) break
          const obHead = controller.getBlockInfo(wp.x, plan.y + 1, wp.z)
          const obFoot = controller.getBlockInfo(wp.x, plan.y, wp.z)
          const hasEnt = controller.hasFallingBlockInColumn?.(wp.x, wp.z, plan.y)
          const obstructed = hasEnt ||
            (!isAirLike(obHead) && !isLava(obHead) && !isWater(obHead)) ||
            (!isAirLike(obFoot) && !isLava(obFoot) && !isWater(obFoot))
          if (obstructed) {
            const reSafety = evaluateStepSafety({
              getBlockInfo: controller.getBlockInfo,
              curX,
              curZ,
              nextX: wp.x,
              nextZ: wp.z,
              y: plan.y,
              dirX: wp.dirX,
              dirZ: wp.dirZ
            })
            const reCleared = await clearTunnelColumn({ curX, curZ, wp, plan, safety: reSafety, signal })
            if (!reCleared.ok) {
              if (!signal.aborted) pause(reCleared.reason)
              return
            }
          }
        }
        controller.setSneak(false)
        if (signal.aborted) return
        if (!walked) {
          pause(`movement stalled before reaching ${wp.x}, ${plan.y}, ${wp.z}`)
          return
        }

        // Extract any exposed diamond vein touching this tunnel cell
        if (state.options.mineVeins !== false) {
          const minedVeinOk = await mineOreVeinAt(wp.x, plan.y, wp.z, signal)
          if (!minedVeinOk) return
          if (Math.hypot((wp.x + 0.5) - controller.getPose().x, (wp.z + 0.5) - controller.getPose().z) > 0.35) {
            await controller.walkToBlockCenter(wp.x, wp.z, { sneak: false, signal })
          }
        }

        // Auto-place torch on tunnel floor every torchInterval steps
        if (state.options.torchInterval > 0 && (state.phase === 'strip' || state.phase === 'tunnel') && (state.stepIndex % state.options.torchInterval === 0)) {
          const torchRes = await controller.placeTorchAt(wp.x, plan.y, wp.z, { signal })
          if (torchRes.ok) state.stats.torchesPlaced++
        }

        const nextProg = advanceProgress(plan, state)
        Object.assign(state, nextProg)
        stepSaves++
        if (stepSaves >= 5) {
          stepSaves = 0
          saveState()
        }
        updateHud()
      }
    } catch (err) {
      if (!signal.aborted) {
        pause(`error: ${err.message}`)
      }
    }
  }

  function start (opts = {}) {
    if (running) pause('restarting')
    const pose = controller.getPose()
    const startY = opts.y != null ? Math.trunc(Number(opts.y)) : Math.round(pose.y - 1.62)
    if (Math.abs(startY - (-54)) > 6) {
      alert(`Note: you are at Y=${startY}. Y=-54 is optimal for diamonds & lava safety!`)
    }

    state.plan = computeStripPlan({
      originX: Math.floor(pose.x),
      originZ: Math.floor(pose.z),
      y: startY,
      length: opts.length || 1000,
      width: opts.width || 1000,
      gap: opts.gap != null ? opts.gap : 2,
      yaw: pose.yaw
    })
    state.stripIndex = 0
    state.stepIndex = 0
    state.phase = 'strip'
    state.turnOffset = 0
    state.active = true
    saveState()

    running = true
    abortController = new AbortController()
    runLoop(abortController)
    return { ok: true, plan: state.plan }
  }

  function startTunnel ({ targetX, targetZ, y, mineVeins } = {}) {
    if (running) pause('restarting')
    const pose = controller.getPose()
    const startY = y != null ? Math.trunc(Number(y)) : Math.round(pose.y - 1.62)

    state.plan = computeTunnelPlan({
      originX: Math.floor(pose.x),
      originZ: Math.floor(pose.z),
      targetX,
      targetZ,
      y: startY
    })
    if (mineVeins !== undefined) state.options.mineVeins = Boolean(mineVeins)
    state.stripIndex = 0
    state.stepIndex = 0
    state.phase = 'tunnel'
    state.turnOffset = 0
    state.active = true
    saveState()

    running = true
    abortController = new AbortController()
    runLoop(abortController)
    return { ok: true, plan: state.plan }
  }

  function resume () {
    if (running) return { ok: true, message: 'already running' }
    if (!state.plan) return { ok: false, reason: 'no saved mining plan — use !mine start' }
    state.active = true
    saveState()
    running = true
    abortController = new AbortController()
    runLoop(abortController)
    return { ok: true, plan: state.plan }
  }

  function stop () {
    const wasActive = Boolean(running || state.plan)
    abortController?.abort()
    abortController = null
    running = false
    state.active = false
    controller.setAutopilot(false)
    saveState()
    if (wasActive) alert('Stopped.')
    return true
  }

  function reset () {
    stop()
    state = defaultState()
    saveState()
    alert('Mining progress & stats reset.')
  }

  function handleCommand (rawText) {
    const parsed = parseMineCommand(rawText)
    switch (parsed.cmd) {
      case 'help':
        controller.sendLocalChat('§b[Miner] §f!mine start [len] [wid] [gap] | tunnel <x> <z> [fast] | resume | pause | stop | status | ores <names> | veins <on|off> | sound <on|off> | sfx <name> | torch <N|0> | junk <on|off> | autoyield <on|off> | reset')
        break
      case 'start':
        start({ length: parsed.length, width: parsed.width, gap: parsed.gap })
        break
      case 'tunnel':
        if (parsed.error) {
          alert(parsed.error)
          break
        }
        startTunnel({ targetX: parsed.x, targetZ: parsed.z, mineVeins: parsed.mineVeins })
        break
      case 'veins':
        if (parsed.mode === 'on' || parsed.mode === 'off') {
          state.options.mineVeins = parsed.mode === 'on'
          saveState()
        }
        alert(`Exposed ore vein mining: ${state.options.mineVeins !== false ? 'ON' : 'OFF'}`)
        break
      case 'sound':
        if (parsed.mode === 'on' || parsed.mode === 'off') {
          state.options.sound = parsed.mode === 'on'
          saveState()
        }
        alert(`Sound alerts: ${state.options.sound !== false ? 'ON' : 'OFF'}`)
        break
      case 'sfx':
        if (!parsed.name) {
          alert('usage: !mine sfx <sound_name> [pitch] [volume]  (e.g. random.levelup)')
          break
        }
        controller.playSound?.(parsed.name, { pitch: parsed.pitch, volume: parsed.volume })
        alert(`Played local sound "${parsed.name}" (pitch=${parsed.pitch}, vol=${parsed.volume})`)
        break
      case 'resume': {
        const res = resume()
        if (!res.ok) alert(res.reason)
        break
      }
      case 'pause':
        pause('paused by player')
        break
      case 'stop':
        stop()
        break
      case 'status': {
        const p = state.plan
        const s = state.stats
        const inv = controller.getInventorySummary()
        let posText = 'no plan'
        if (p?.mode === 'tunnel') {
          posText = `tunnel -> (${p.targetX}, ${p.targetZ}) @ Y=${p.y}, step ${Math.min(state.stepIndex, Math.max(0, p.totalSteps - 1))}/${Math.max(0, p.totalSteps - 1)}`
        } else if (p) {
          posText = `strip ${state.stripIndex + 1}/${p.totalStrips}, step ${state.stepIndex + 1}/${p.length} @ Y=${p.y}`
        }
        alert(`${running ? 'RUNNING' : 'IDLE'} | ${posText} | mined=${s.blocksMined}, diamonds=${s.diamondsMined}, bridges=${s.bridgesPlaced}, lavaPlugged=${s.lavaPlugged}, torches=${s.torchesPlaced} | freeSlots=${inv.emptySlots}`)
        break
      }
      case 'ores':
        if (parsed.list.length) {
          state.options.targetOres = parsed.list.map(normalizeBlockName)
          saveState()
        }
        alert(`Target ores: ${state.options.targetOres.join(', ')}`)
        break
      case 'torch':
        if (Number.isFinite(parsed.interval) && parsed.interval >= 0) {
          state.options.torchInterval = Math.floor(parsed.interval)
          saveState()
        }
        alert(`Torch interval: ${state.options.torchInterval} (0 = off)`)
        break
      case 'junk':
        if (parsed.mode === 'on' || parsed.mode === 'off') {
          state.options.autoDropJunk = parsed.mode === 'on'
          saveState()
        }
        alert(`Auto-drop junk: ${state.options.autoDropJunk ? 'ON' : 'OFF'}`)
        break
      case 'autoyield':
        if (parsed.mode === 'on' || parsed.mode === 'off') {
          controller.setAutoYield(parsed.mode === 'on')
        }
        alert(`Auto-yield on manual movement: ${controller.isAutoYield() ? 'ON' : 'OFF'}`)
        break
      case 'reset':
        reset()
        break
      default:
        alert(`Unknown subcommand "${parsed.raw}". Use !mine help`)
        break
    }
  }

  return {
    start,
    startTunnel,
    resume,
    pause,
    stop,
    reset,
    handleCommand,
    getState: () => state,
    isRunning: () => running
  }
}

module.exports = {
  DEFAULT_TARGET_ORES,
  HAZARD_STOP_BLOCKS,
  computeStripOffsets,
  computeStripPlan,
  computeTunnelPlan,
  getTunnelWaypoint,
  getWaypointForProgress,
  advanceProgress,
  evaluateStepSafety,
  findExposedOreVein,
  parseMineCommand,
  createStripMiner
}
