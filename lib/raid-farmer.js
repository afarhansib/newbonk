'use strict'

const fs = require('fs')
const path = require('path')
const { translateInlineText } = require('./chat-log')

// Bedrock MobEffect numeric IDs: 28 = bad_omen, 31 = trial_omen, 36 = raid_omen
const OMEN_EFFECT_IDS = new Set([28, 31, 36])

function sameId (a, b) {
  if (a == null || b == null) return false
  try { return BigInt(a) === BigInt(b) } catch { return String(a) === String(b) }
}

function attachRaidFarmer (client, {
  movement,
  inventory,
  worldQuery,
  raidHistory = null,
  projectRoot = '',
  log = console.log,
  onUpdate
} = {}) {
  const inst = String(process.env.BOT_INSTANCE || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
  const instSuffix = inst ? `.${inst}` : ''
  const stateFile = projectRoot ? path.join(projectRoot, 'data', `raid-state${instSuffix}.json`) : ''

  let runtimeId = null
  let running = false
  let desired = false
  let phase = 'idle'
  let startLedge = null
  let vineCol = null // { x, z, topY, bottomY }
  let swordSlot = null
  let raidsCompleted = 0
  let phaseStartedAt = 0
  let cycleStartedAt = 0
  let loopTimer = null
  let resumeTimer = null
  let drinkTimers = []

  // Restore saved raid state across bot/server restarts
  if (stateFile) {
    try {
      const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
      if (saved && typeof saved === 'object') {
        desired = Boolean(saved.enabled)
        if (Number.isFinite(Number(saved.raidsCompleted)) && Number(saved.raidsCompleted) >= 0) {
          raidsCompleted = Math.floor(Number(saved.raidsCompleted))
        }
        if (saved.startLedge && Number.isFinite(Number(saved.startLedge.x))) {
          startLedge = {
            x: Number(saved.startLedge.x),
            y: Number(saved.startLedge.y),
            z: Number(saved.startLedge.z)
          }
        }
        if (saved.vineCol && Number.isFinite(Number(saved.vineCol.x))) {
          vineCol = {
            x: Number(saved.vineCol.x),
            z: Number(saved.vineCol.z),
            topY: Number(saved.vineCol.topY),
            bottomY: Number(saved.vineCol.bottomY),
            name: saved.vineCol.name || 'twisting_vines'
          }
        }
      }
    } catch { /* no saved state yet */ }
  }

  function persistState () {
    if (!stateFile) return
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true })
      fs.writeFileSync(stateFile, JSON.stringify({
        enabled: desired,
        raidsCompleted,
        startLedge,
        vineCol
      }))
    } catch { /* ignore */ }
  }

  function clearResumeTimer () {
    if (resumeTimer) {
      clearInterval(resumeTimer)
      resumeTimer = null
    }
  }

  // Live tracked Bedrock raid/effect state
  let hasBadOmen = false
  let hasRaidOmen = false
  let activeRaidBarId = null
  let activeRaidTitle = ''
  let raidVictorySeen = false
  let raidBarVisible = false

  function clearDrinkTimers () {
    for (const id of drinkTimers) clearTimeout(id)
    drinkTimers = []
  }

  function setPhase (next, detail = '') {
    const prev = phase
    phase = next
    phaseStartedAt = Date.now()
    if (!cycleStartedAt || (next === 'drink_potion' && (prev === 'wait_victory_clear' || prev === 'wait_victory' || prev === 'idle'))) {
      cycleStartedAt = phaseStartedAt
    }
    const msg = detail ? `${next}: ${detail}` : next
    log(`[raid] ${msg}`)
    raidHistory?.onPhase?.(next, detail, { nextRaidNum: raidsCompleted + 1 })
    onUpdate?.(msg)
  }

  function findVineColumn (pose) {
    if (!worldQuery?.findNearbyBlock || !worldQuery?.getBlockInfo) return null
    const feetY = Math.round(pose.y - 1.62)
    const found = worldQuery.findNearbyBlock(
      pose.x,
      feetY - 1,
      pose.z,
      (info) => Boolean(info && info.name && /twisting_vines|weeping_vines|vine/.test(info.name)),
      4
    )
    if (!found) return null
    const vx = found.x
    const vz = found.z

    // Trace down to find the solid floor under the vine column
    let bottomY = found.y
    for (let y = found.y; y >= found.y - 40; y--) {
      const info = worldQuery.getBlockInfo(vx, y, vz)
      if (!info) break
      if (/vine/.test(info.name || '')) {
        bottomY = y
        continue
      }
      if (info.layer === 1 || info.layer === 2 || (info.layer === 4 && /leaves|slab|stairs|trapdoor/.test(info.name || ''))) {
        bottomY = y + 1
        break
      }
      // Air gap below vine
      if (info.layer === 0) {
        const below = worldQuery.getBlockInfo(vx, y - 1, vz)
        if (below && below.layer !== 0 && !/vine/.test(below.name || '')) {
          bottomY = y
          break
        }
      }
    }

    // Trace up to find the top of the vine column
    let topY = found.y
    for (let y = found.y; y <= found.y + 40; y++) {
      const info = worldQuery.getBlockInfo(vx, y, vz)
      if (info && /vine/.test(info.name || '')) topY = y
      else break
    }

    return { x: vx, z: vz, topY, bottomY }
  }

  function findOminousBottle () {
    const snap = inventory?.snapshot?.()
    if (!snap?.synced) return null
    const match = (s) => !s.empty && (
      String(s.rawName || '').toLowerCase().includes('ominous_bottle') ||
      String(s.name || '').toLowerCase().includes('ominous bottle')
    )
    const hot = snap.hotbar.find(match)
    if (hot) return { area: 'hotbar', slot: hot.slot, name: hot.name || 'Ominous Bottle' }
    const bag = snap.inventory.find(match)
    if (bag) return { area: 'inventory', slot: bag.slot, name: bag.name || 'Ominous Bottle' }
    return null
  }

  function holdLootingSword () {
    const snap = inventory?.snapshot?.()
    if (!snap?.synced) return false
    const isSword = (s) => !s.empty && (
      String(s.rawName || '').toLowerCase().includes('sword') ||
      String(s.name || '').toLowerCase().includes('sword')
    )
    // Prefer original sword slot if still holding a sword
    if (swordSlot != null && isSword(snap.hotbar[swordSlot])) {
      inventory.selectHotbar(swordSlot)
      return true
    }
    const hot = snap.hotbar.find(isSword)
    if (hot) {
      swordSlot = hot.slot
      inventory.selectHotbar(hot.slot)
      return true
    }
    const bag = snap.inventory.find(isSword)
    if (bag) {
      const res = inventory.equipBagSlot(bag.slot)
      if (res?.slot != null) swordSlot = res.slot
      return true
    }
    return false
  }

  function drinkOminousBottle () {
    clearDrinkTimers()
    const pick = findOminousBottle()
    if (!pick) {
      stop('out of Ominous Bottles!')
      return false
    }

    const prevSlot = inventory.getSelectedSlot()
    let targetSlot = prevSlot
    const snap = inventory.snapshot()

    if (pick.area === 'hotbar') {
      targetSlot = pick.slot
      if (targetSlot !== prevSlot) inventory.selectHotbar(targetSlot)
    } else {
      const emptyHot = snap.hotbar.find((s) => s.empty && s.slot !== swordSlot && s.slot !== prevSlot)
      if (emptyHot) {
        inventory.selectHotbar(emptyHot.slot)
        targetSlot = emptyHot.slot
      }
      const res = inventory.equipBagSlot(pick.slot)
      targetSlot = res?.slot ?? inventory.getSelectedSlot()
    }

    const later = (fn, ms) => {
      const id = setTimeout(() => {
        drinkTimers = drinkTimers.filter((t) => t !== id)
        if (running) fn()
      }, ms)
      if (typeof id.unref === 'function') id.unref()
      drinkTimers.push(id)
    }

    later(() => {
      const pose = movement?.getPose ? movement.getPose() : { x: 0, y: 64, z: 0 }
      const held = inventory.getHeldItem()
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
        log('[raid] ominous bottle item_use failed:', err.message)
        return
      }

      for (let t = 250; t < 1700; t += 250) {
        later(() => {
          if (runtimeId == null) return
          try {
            client.queue('entity_event', {
              runtime_entity_id: runtimeId,
              event_id: 'eating_item',
              data: (Number(held?.network_id) || 0) << 16
            })
          } catch { /* ignore */ }
        }, t)
      }

      later(() => {
        const curPose = movement?.getPose ? movement.getPose() : pose
        const curHeld = inventory.getHeldItem()
        try {
          client.queue('inventory_transaction', {
            transaction: {
              legacy: { legacy_request_id: 0 },
              transaction_type: 'item_release',
              actions: [],
              transaction_data: {
                action_type: 'consume',
                hotbar_slot: targetSlot,
                held_item: curHeld?.network_id ? curHeld : (held || { network_id: 0 }),
                head_pos: { x: curPose.x, y: curPose.y, z: curPose.z },
                hand: 'main_hand'
              }
            }
          })
        } catch (err) {
          log('[raid] ominous bottle consume failed:', err.message)
        }
        setPhase('wait_omen', 'waiting for Bad Omen')
      }, 1700)
    }, pick.area === 'inventory' ? 250 : 120)

    return true
  }

  function tick () {
    if (!running) return
    const now = Date.now()
    const elapsed = now - phaseStartedAt
    const pose = movement?.getPose ? movement.getPose() : null
    if (!pose) return
    const feetY = pose.y - 1.62

    if (phase === 'drink_potion') {
      if (hasBadOmen || hasRaidOmen) {
        setPhase('go_down', `already have Omen — descending vines to Y=${vineCol.bottomY}`)
        movement.climbVine({
          vineX: vineCol.x,
          vineZ: vineCol.z,
          targetFeetY: vineCol.bottomY,
          label: 'Raid: going down vines'
        })
        return
      }
      if (!drinkTimers.length) {
        drinkOminousBottle()
      }
      return
    }

    if (phase === 'wait_omen') {
      if (hasBadOmen || hasRaidOmen) {
        setPhase('go_down', `Bad Omen active — descending vines to Y=${vineCol.bottomY}`)
        movement.climbVine({
          vineX: vineCol.x,
          vineZ: vineCol.z,
          targetFeetY: vineCol.bottomY,
          label: 'Raid: going down vines'
        })
        return
      }
      if (elapsed > 6500) {
        setPhase('drink_potion', 'no Bad Omen received — retrying Ominous Bottle')
      }
      return
    }

    if (phase === 'go_down') {
      if (!movement.isClimbing() || Math.abs(feetY - vineCol.bottomY) <= 0.45) {
        movement.stopClimb()
        setPhase('wait_raid_bar', `at Y=${Math.round(feetY)} — waiting for Raid boss bar`)
      }
      return
    }

    if (phase === 'wait_raid_bar') {
      if (raidBarVisible && !raidVictorySeen) {
        setPhase('go_up', `Raid bar detected ("${activeRaidTitle}") — climbing back to Y=${startLedge.y}`)
        movement.climbVine({
          vineX: vineCol.x,
          vineZ: vineCol.z,
          targetFeetY: startLedge.y,
          stepOff: startLedge,
          label: 'Raid: climbing to ledge'
        })
        return
      }
      // If Omen wore off without triggering a raid after 50s, climb back up and retry
      if (elapsed > 50000) {
        setPhase('go_up', 'raid bar timeout — climbing back to ledge to retry')
        movement.climbVine({
          vineX: vineCol.x,
          vineZ: vineCol.z,
          targetFeetY: startLedge.y,
          stepOff: startLedge,
          label: 'Raid: climbing to ledge'
        })
      }
      return
    }

    if (phase === 'go_up') {
      if (!movement.isClimbing()) {
        holdLootingSword()
        if (raidBarVisible) {
          setPhase('wait_victory', 'holding Looting sword — waiting for Raid Victory')
        } else {
          setPhase('drink_potion', 'back on ledge — starting next cycle')
        }
      }
      return
    }

    if (phase === 'wait_victory') {
      if (raidVictorySeen) {
        raidsCompleted += 1
        raidHistory?.onVictory?.(raidsCompleted)
        persistState()
        setPhase('wait_victory_clear', `Raid #${raidsCompleted} Victory! Waiting for victory bar to fade`)
        return
      }
      if (!raidBarVisible && elapsed > 15000) {
        // Raid bar vanished (victory/defeat/cancel) — ready for next cycle
        setPhase('drink_potion', 'raid bar ended — starting next cycle')
      }
      return
    }

    if (phase === 'wait_victory_clear') {
      if (!raidBarVisible || elapsed > 35000) {
        raidVictorySeen = false
        activeRaidBarId = null
        activeRaidTitle = ''
        setPhase('drink_potion', `victory bar cleared — starting Raid #${raidsCompleted + 1}`)
      }
    }
  }

  function start ({ isResume = false } = {}) {
    if (running) return { ok: true, message: `Raid farm already running (${phase})` }
    const pose = movement?.getPose ? movement.getPose() : null
    if (!pose) return { ok: false, message: 'No bot position yet' }

    if (isResume && startLedge) {
      const horizDist = Math.hypot(pose.x - (startLedge.x + 0.5), pose.z - (startLedge.z + 0.5))
      if (horizDist > 14) {
        desired = false
        persistState()
        const msg = `Auto-resume cancelled — bot is ${horizDist.toFixed(1)}b away from saved raid ledge (${startLedge.x}, ${startLedge.y}, ${startLedge.z})`
        log(`[raid] ${msg}`)
        onUpdate?.(msg)
        return { ok: false, message: msg }
      }
    }

    const found = findVineColumn(pose) || (isResume && vineCol ? vineCol : null)
    if (!found) {
      return { ok: false, message: 'No twisting_vines / vines found within 4 blocks of bot' }
    }

    clearResumeTimer()
    const feetY = pose.y - 1.62
    if (!isResume || !startLedge) {
      startLedge = {
        x: Math.floor(pose.x),
        y: Math.round(feetY),
        z: Math.floor(pose.z)
      }
    }
    vineCol = found
    swordSlot = inventory?.getSelectedSlot?.() ?? null
    running = true
    desired = true
    cycleStartedAt = Date.now()
    persistState()

    log(`[raid] ${isResume ? 'auto-resumed' : 'started'} at ledge (${startLedge.x}, ${startLedge.y}, ${startLedge.z}), vine (${vineCol.x}, ${vineCol.z}) Y=${vineCol.bottomY}..${vineCol.topY}`)
    raidHistory?.onStart?.(raidsCompleted + 1)

    if (isResume && feetY < startLedge.y - 1.5) {
      setPhase('go_up', `reconnected below ledge (Y=${Math.round(feetY)}) — climbing back to Y=${startLedge.y}`)
      movement.climbVine({
        vineX: vineCol.x,
        vineZ: vineCol.z,
        targetFeetY: startLedge.y,
        stepOff: startLedge,
        label: 'Raid: climbing to ledge'
      })
    } else if (raidBarVisible && !raidVictorySeen) {
      holdLootingSword()
      setPhase('wait_victory', `raid already active ("${activeRaidTitle}") — waiting for Victory`)
    } else if (raidBarVisible && raidVictorySeen) {
      holdLootingSword()
      setPhase('wait_victory_clear', 'victory bar still visible — waiting to clear')
    } else {
      raidVictorySeen = false
      setPhase('drink_potion', `ledge Y=${startLedge.y}, drop Y=${vineCol.bottomY}`)
    }

    loopTimer = setInterval(tick, 300)
    if (typeof loopTimer.unref === 'function') loopTimer.unref()
    return {
      ok: true,
      message: `Raid farm ${isResume ? 'resumed' : 'started'} (ledge Y=${startLedge.y}, vine ${vineCol.x},${vineCol.z} → Y=${vineCol.bottomY})`
    }
  }

  function haltLoop () {
    running = false
    clearDrinkTimers()
    if (loopTimer) {
      clearInterval(loopTimer)
      loopTimer = null
    }
    movement?.stopClimb?.()
    phase = 'idle'
    phaseStartedAt = 0
    cycleStartedAt = 0
  }

  function stop (reason = 'stopped') {
    clearResumeTimer()
    desired = false
    persistState()
    raidHistory?.onStop?.(reason)
    if (!running && phase === 'idle') return { ok: true, message: 'Raid farm is not running' }
    haltLoop()
    log(`[raid] stopped (${reason})`)
    onUpdate?.(`Stopped (${reason})`)
    return { ok: true, message: `Raid farm stopped (${reason})` }
  }

  function scheduleAutoResume () {
    if (!desired || running || resumeTimer) return
    let attempts = 0
    const startedWait = Date.now()
    log('[raid] auto-resume armed — waiting for chunks & pose...')
    raidHistory?.onPhase?.('resuming', 'waiting for chunks & pose', { nextRaidNum: raidsCompleted + 1 })
    onUpdate?.('Auto-resuming after reconnect...')
    resumeTimer = setInterval(() => {
      if (!desired || running) {
        clearResumeTimer()
        return
      }
      // Give spawn + boss_event + chunks at least 2.5s to stream in
      if (Date.now() - startedWait < 2500) return
      attempts += 1
      const pose = movement?.getPose ? movement.getPose() : null
      if (!pose) {
        if (attempts >= 25) {
          clearResumeTimer()
          log('[raid] auto-resume timed out waiting for pose')
        }
        return
      }
      // Prefer waiting until actual vine blocks are loaded in chunk store (up to 15 attempts)
      const liveVine = findVineColumn(pose)
      if (!liveVine && attempts < 15) return
      const res = start({ isResume: true })
      if (res.ok || !desired || attempts >= 25) {
        clearResumeTimer()
      }
    }, 1000)
    if (typeof resumeTimer.unref === 'function') resumeTimer.unref()
  }

  // --- Packet listeners (always active so we log & track Omen + Raid boss bar!) ---
  client.on('start_game', (p) => {
    runtimeId = p.runtime_entity_id
  })

  client.on('mob_effect', (p) => {
    if (!sameId(p?.runtime_entity_id, runtimeId)) return
    const id = Number(p.effect_id)
    const ev = String(p.event_id || '')
    if (running || OMEN_EFFECT_IDS.has(id)) {
      log(`[raid:pkt] mob_effect event=${ev} id=${id} amp=${p.amplifier} dur=${p.duration}`)
    }
    if (id === 28 || id === 31) {
      hasBadOmen = ev !== 'remove'
    } else if (id === 36) {
      hasRaidOmen = ev !== 'remove'
    } else if (phase === 'wait_omen' && (ev === 'add' || ev === 'update')) {
      // Fallback in case Bedrock assigns a different numeric ID to Bad Omen
      hasBadOmen = true
    }
  })

  client.on('boss_event', (p) => {
    const type = String(p?.type || '')
    const rawTitle = String(p?.title || p?.filtered_title || '').trim()
    const title = translateInlineText(rawTitle)
    const matchText = `${rawTitle} ${title}`
    const barId = p?.target_entity_id != null ? String(p.target_entity_id) : ''

    if (running || /raid/i.test(matchText) || (activeRaidBarId && barId === activeRaidBarId)) {
      log(`[raid:pkt] boss_event type=${type} id=${barId} title="${title}" progress=${p?.progress != null ? Number(p.progress).toFixed(2) : ''}`)
    }

    if (type === 'show_bar' || type === 'set_bar_title') {
      if (/raid/i.test(matchText)) {
        activeRaidBarId = barId || activeRaidBarId
        activeRaidTitle = title
        raidBarVisible = true
        if (/victory|win/i.test(matchText)) {
          raidVictorySeen = true
        }
      }
    } else if (type === 'hide_bar') {
      if (!activeRaidBarId || barId === activeRaidBarId) {
        raidBarVisible = false
      }
    }
  })

  client.on('spawn', () => {
    if (desired && !running) {
      scheduleAutoResume()
    }
  })

  client.on('close', () => {
    clearResumeTimer()
    raidHistory?.onStop?.('disconnected')
    if (running) {
      haltLoop()
      log('[raid] paused on disconnect — will auto-resume on reconnect')
    }
  })

  return {
    start: () => start({ isResume: false }),
    stop,
    status: () => ({
      running: running || Boolean(resumeTimer),
      resuming: Boolean(resumeTimer),
      autoResume: desired,
      phase: resumeTimer ? 'resuming' : phase,
      phaseStartedAt: phaseStartedAt || null,
      cycleStartedAt: cycleStartedAt || null,
      raidsCompleted,
      hasBadOmen,
      hasRaidOmen,
      raidBarVisible,
      activeRaidTitle,
      startLedge,
      vineCol
    })
  }
}

module.exports = { attachRaidFarmer }
