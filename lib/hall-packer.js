'use strict'

const fs = require('fs')
const path = require('path')

const ALL_39_MAX_BOOKS = [
  'Aqua Affinity 1',
  'Bane of Arthropods 5',
  'Blast Protection 4',
  'Channeling 1',
  'Curse of Binding 1',
  'Curse of Vanishing 1',
  'Depth Strider 3',
  'Efficiency 5',
  'Ench#39 5',
  'Ench#40 4',
  'Ench#41 3',
  'Feather Falling 4',
  'Fire Aspect 2',
  'Fire Protection 4',
  'Flame 1',
  'Fortune 3',
  'Frost Walker 2',
  'Impaling 5',
  'Infinity 1',
  'Knockback 2',
  'Looting 3',
  'Loyalty 3',
  'Luck of the Sea 3',
  'Lure 3',
  'Mending 1',
  'Multishot 1',
  'Piercing 4',
  'Power 5',
  'Projectile Protection 4',
  'Protection 4',
  'Punch 2',
  'Quick Charge 3',
  'Respiration 3',
  'Riptide 3',
  'Sharpness 5',
  'Silk Touch 1',
  'Smite 5',
  'Thorns 3',
  'Unbreaking 3'
]

function requiredMatchesFor (remainingCount, baysLeft) {
  if (remainingCount <= 0) return 0
  if (baysLeft <= 1) return remainingCount
  const floorNeed = Math.ceil(remainingCount / baysLeft)
  if (remainingCount > baysLeft) return Math.max(2, floorNeed)
  return Math.max(1, floorNeed)
}

function defaultState () {
  return {
    status: 'idle', // idle | running | paused_batch | paused_user | paused_lock_failed | completed
    config: {
      maxVillagers: 25,
      maxEmeralds: 26,
      pauseEvery: 10,
      direction: 'right',
      stepBlocks: 1
    },
    remaining: ALL_39_MAX_BOOKS.slice(),
    locked: [],
    batchCount: 0,
    currentBayAttempts: 0,
    totalAttempts: 0,
    anchorPose: null,
    lastTrades: [],
    lastMatched: [],
    lastError: '',
    updatedAt: null
  }
}

function createHallPacker (projectRoot, { log = console.log, onNote } = {}) {
  const inst = String(process.env.BOT_INSTANCE || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
  const file = path.join(projectRoot || process.cwd(), 'data', inst ? `trading-hall.${inst}.json` : 'trading-hall.json')
  let state = readDisk()

  let clientRef = null
  let movementRef = null
  let rerollerRef = null
  let sayRef = null
  let loopRunning = false
  let abortController = null
  let resumeTimer = null

  function readDisk () {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      const def = defaultState()
      return {
        ...def,
        ...parsed,
        config: { ...def.config, ...(parsed.config || {}) },
        remaining: Array.isArray(parsed.remaining) ? parsed.remaining : def.remaining,
        locked: Array.isArray(parsed.locked) ? parsed.locked : []
      }
    } catch {
      return defaultState()
    }
  }

  function saveDisk () {
    try {
      state.updatedAt = new Date().toISOString()
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2))
      fs.renameSync(tmp, file)
    } catch (err) {
      log(`[hall] Failed to save state: ${err.message}`)
    }
  }

  function note (msg, { chat = false } = {}) {
    log(`[hall] ${msg}`)
    onNote?.(`[hall] ${msg}`)
    if (chat) {
      try { sayRef?.(`[hall] ${msg}`) } catch { /* ignore */ }
    }
  }

  function currentBayPose () {
    const pose = movementRef?.getPose?.()
    if (!pose) return state.anchorPose
    return {
      ...pose,
      yaw: state.anchorPose ? state.anchorPose.yaw : pose.yaw
    }
  }

  function requiredNow () {
    const baysLeft = Math.max(1, state.config.maxVillagers - state.locked.length)
    return requiredMatchesFor(state.remaining.length, baysLeft)
  }

  function findMatchedBooks (recipes) {
    const remSet = new Set(state.remaining)
    const maxEm = Number(state.config.maxEmeralds) || 26
    const hits = new Map()
    for (let idx = 0; idx < recipes.length; idx++) {
      const r = recipes[idx]
      if (r.buyAName !== 'emerald' || r.buyACount > maxEm) continue
      for (const e of r.enchants || []) {
        const key = `${e.displayName} ${e.lvl}`
        if (!remSet.has(key)) continue
        const prev = hits.get(key)
        if (!prev || r.buyACount < prev.emeralds) {
          hits.set(key, { key, emeralds: r.buyACount, slot: idx, recipe: r })
        }
      }
    }
    return [...hits.values()]
  }

  async function stepToNextBay (signal) {
    const p = rerollerRef?.primitives
    if (!movementRef || !p || !state.anchorPose) return
    const cur = movementRef.getPose()
    const anchorYaw = state.anchorPose.yaw
    const cardRad = (Math.round(anchorYaw / 90) * 90 * Math.PI) / 180
    // Forward is (-sin(yaw), cos(yaw)). Right is (-cos(yaw), -sin(yaw)).
    const sign = state.config.direction === 'left' ? -1 : 1
    const sideX = Math.round(-Math.cos(cardRad)) * sign
    const sideZ = Math.round(-Math.sin(cardRad)) * sign
    const step = Number(state.config.stepBlocks) || 1
    const targetX = Math.floor(cur.x) + 0.5 + sideX * step
    const targetZ = Math.floor(cur.z) + 0.5 + sideZ * step

    note(`Stepping ${state.config.direction} ${step} block(s) to bay center (${targetX.toFixed(1)}, ${targetZ.toFixed(1)})…`)
    const deadline = Date.now() + 4500
    while (Date.now() < deadline && !signal.aborted) {
      const pose = movementRef.getPose()
      const dx = targetX - pose.x
      const dz = targetZ - pose.z
      const dist = Math.hypot(dx, dz)
      if (dist <= 0.16) break
      const moveYaw = (Math.atan2(-dx, dz) * 180) / Math.PI
      movementRef.setYaw(moveYaw)
      movementRef.setMove({ forward: 1, strafe: 0, ms: 160 })
      await p.sleep(120, signal)
    }
    movementRef.stopMove()
    movementRef.setYaw(anchorYaw)
    await p.sleep(180, signal)
  }

  function recordLockedVillager (villagerId, matched, lockTrade) {
    const keys = new Set(matched.map((m) => m.key))
    state.locked.push({
      bayIndex: state.locked.length + 1,
      villagerId: String(villagerId || ''),
      books: matched.map((m) => ({ key: m.key, emeralds: m.emeralds, slot: m.slot })),
      lockTrade: lockTrade || 'manual',
      attempts: state.currentBayAttempts,
      lockedAt: new Date().toISOString()
    })
    state.remaining = state.remaining.filter((k) => !keys.has(k))
    state.batchCount++
    state.currentBayAttempts = 0
    state.lastMatched = []
    state.lastError = ''
  }

  async function advanceAfterLock (signal) {
    if (state.remaining.length === 0) {
      state.status = 'completed'
      saveDisk()
      note(`ALL ${ALL_39_MAX_BOOKS.length} BOOKS PACKED in ${state.locked.length} villagers!`, { chat: true })
      return false
    }
    if (state.locked.length >= state.config.maxVillagers) {
      state.status = 'completed'
      saveDisk()
      note(`Reached target ${state.config.maxVillagers} villagers (${state.remaining.length} books left).`, { chat: true })
      return false
    }
    const pauseEvery = Number(state.config.pauseEvery) || 0
    if (pauseEvery > 0 && state.batchCount >= pauseEvery) {
      state.status = 'paused_batch'
      state.batchCount = 0
      state.anchorPose = null
      saveDisk()
      note(`Batch of ${pauseEvery} complete (${state.locked.length}/${state.config.maxVillagers})! Move bot to next group & press Resume.`, { chat: true })
      return false
    }
    await stepToNextBay(signal)
    return true
  }

  async function runLoop () {
    if (loopRunning || !clientRef || !movementRef || !rerollerRef) return
    const p = rerollerRef.primitives
    if (!p) return

    loopRunning = true
    abortController = new AbortController()
    const { signal } = abortController

    try {
      if (!state.anchorPose) {
        const pose = movementRef.getPose()
        state.anchorPose = { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw }
        saveDisk()
      }

      while (loopRunning && state.status === 'running') {
        const lever = p.findLever()
        const villager = p.findVillager(currentBayPose())
        if (!lever || !villager) {
          state.status = 'paused_user'
          state.lastError = !lever ? 'No lever found within 3 blocks' : 'No villager found within 5.5 blocks'
          saveDisk()
          note(`Paused: ${state.lastError}`, { chat: true })
          break
        }

        // Guard after reconnect: if this exact villager was already locked, step past it.
        const alreadyLocked = state.locked.some((l) => l.villagerId && l.villagerId === String(villager.runtimeId))
        if (alreadyLocked) {
          note(`Villager #${villager.runtimeId} already locked, advancing…`)
          const cont = await advanceAfterLock(signal)
          if (!cont) break
          continue
        }

        state.currentBayAttempts++
        state.totalAttempts++
        await p.flickLeverTwice(lever, villager, signal)

        const trade = await p.checkVillager(villager, signal)
        if (!trade) {
          note(`Bay #${state.locked.length + 1} try ${state.currentBayAttempts}: no trade UI, retrying…`)
          saveDisk()
          continue
        }

        p.recordSurveyRoll(villager, trade.recipes)
        state.lastTrades = trade.recipes.map((r) => r.summary)

        const req = requiredNow()
        const matched = findMatchedBooks(trade.recipes)
        note(`Bay #${state.locked.length + 1} try ${state.currentBayAttempts} (need ${req}+): ${matched.length} hit(s)${matched.length ? ' [' + matched.map((m) => `${m.key}@${m.emeralds}em`).join(', ') + ']' : ''}`)

        if (matched.length >= req) {
          const hitText = matched.map((m) => `${m.key} (${m.emeralds}em)`).join(' + ')
          note(`MATCH on bay #${state.locked.length + 1}: ${hitText}`, { chat: true })

          // Prefer cheapest non-book trade (e.g. Slot 0 paper->emerald) to lock without wasting emeralds/books
          const lockRes = await p.tryAutoLock(trade.recipes, null, villager.runtimeId)
          p.closeTradeWindow(trade.windowId)

          if (!lockRes.ok) {
            state.status = 'paused_lock_failed'
            state.lastMatched = matched.map((m) => ({ key: m.key, emeralds: m.emeralds, slot: m.slot }))
            state.lastError = `Auto-lock failed (${lockRes.reason}) — lock manually then click Mark Locked & Next`
            saveDisk()
            note(state.lastError, { chat: true })
            break
          }

          recordLockedVillager(villager.runtimeId, matched, lockRes.trade)
          saveDisk()
          note(`Locked bay #${state.locked.length}/${state.config.maxVillagers} via ${lockRes.trade}`, { chat: true })

          const cont = await advanceAfterLock(signal)
          if (!cont) break
          continue
        }

        p.closeTradeWindow(trade.windowId)
        saveDisk()
        await p.sleep(150, signal)
      }
    } catch (err) {
      if (err.message !== 'stopped') {
        state.status = 'paused_user'
        state.lastError = err.message
        saveDisk()
        note(`Paused due to error: ${err.message}`, { chat: true })
      }
    } finally {
      loopRunning = false
      abortController = null
    }
  }

  function pauseLoop () {
    if (resumeTimer) {
      clearTimeout(resumeTimer)
      resumeTimer = null
    }
    if (!loopRunning) return
    loopRunning = false
    abortController?.abort()
    abortController = null
    saveDisk()
    note('Paused on disconnect (will resume on reconnect)')
  }

  function attach (client, { movement, reroller, say } = {}) {
    clientRef = client
    movementRef = movement
    rerollerRef = reroller
    sayRef = say

    client.on('close', () => pauseLoop())
    client.on('kick', () => pauseLoop())
    client.on('spawn', () => {
      if (state.status !== 'running') return
      note('Reconnected with active hall job — resuming in 4s…')
      let tries = 0
      const tryResume = () => {
        if (loopRunning || state.status !== 'running') return
        const p = rerollerRef?.primitives
        if (!p || ((!p.findLever() || !p.findVillager(currentBayPose())) && tries < 15)) {
          tries++
          resumeTimer = setTimeout(tryResume, 2000)
          return
        }
        resumeTimer = null
        void runLoop()
      }
      resumeTimer = setTimeout(tryResume, 4000)
    })
  }

  function startOrResume () {
    if (!clientRef || !rerollerRef) return { ok: false, error: 'Bot is offline' }
    if (state.status === 'completed') return { ok: false, error: 'Hall is already completed (reset to start over)' }
    if (state.status === 'paused_batch' || state.status === 'idle' || (state.status === 'paused_user' && (state.currentBayAttempts === 0 || state.lastError))) {
      const pose = movementRef?.getPose?.()
      if (pose) state.anchorPose = { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw }
    }
    state.status = 'running'
    state.lastError = ''
    saveDisk()
    void runLoop()
    return { ok: true, state: getState() }
  }

  function pauseByUser () {
    if (resumeTimer) {
      clearTimeout(resumeTimer)
      resumeTimer = null
    }
    loopRunning = false
    abortController?.abort()
    abortController = null
    if (state.status === 'running') state.status = 'paused_user'
    saveDisk()
    note('Paused by user')
    return { ok: true, state: getState() }
  }

  async function markLockedAndNext () {
    if (!state.lastMatched.length) return { ok: false, error: 'No pending matched trade to mark' }
    const villager = rerollerRef?.primitives?.findVillager?.(currentBayPose())
    recordLockedVillager(villager?.runtimeId || '', state.lastMatched, 'manual')
    state.status = 'running'
    saveDisk()
    const controller = new AbortController()
    const cont = await advanceAfterLock(controller.signal)
    if (cont) void runLoop()
    return { ok: true, state: getState() }
  }

  async function skipBay () {
    pauseByUser()
    state.batchCount++
    state.currentBayAttempts = 0
    state.lastMatched = []
    state.lastError = ''
    saveDisk()
    if (clientRef && movementRef) {
      const controller = new AbortController()
      await stepToNextBay(controller.signal)
    }
    return { ok: true, state: getState() }
  }

  function reset () {
    pauseByUser()
    const keepCfg = state.config
    state = defaultState()
    state.config = keepCfg
    saveDisk()
    note('Hall state reset')
    return { ok: true, state: getState() }
  }

  function updateConfig (patch = {}) {
    if (patch.maxVillagers != null) state.config.maxVillagers = Math.max(1, Math.min(60, Number(patch.maxVillagers) || 25))
    if (patch.maxEmeralds != null) state.config.maxEmeralds = Math.max(1, Math.min(64, Number(patch.maxEmeralds) || 26))
    if (patch.pauseEvery != null) state.config.pauseEvery = Math.max(0, Math.min(50, Number(patch.pauseEvery) || 0))
    if (patch.direction === 'left' || patch.direction === 'right') state.config.direction = patch.direction
    if (patch.stepBlocks != null) state.config.stepBlocks = Math.max(1, Math.min(4, Number(patch.stepBlocks) || 1))
    saveDisk()
    return { ok: true, state: getState() }
  }

  function getState () {
    return {
      ...state,
      allBooks: ALL_39_MAX_BOOKS,
      requiredNow: requiredNow(),
      loopRunning
    }
  }

  return {
    attach,
    startOrResume,
    pauseByUser,
    markLockedAndNext,
    skipBay,
    reset,
    updateConfig,
    getState
  }
}

module.exports = { createHallPacker, ALL_39_MAX_BOOKS, requiredMatchesFor }
