'use strict'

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
  log = console.log,
  onUpdate
} = {}) {
  let runtimeId = null
  let running = false
  let phase = 'idle'
  let startLedge = null
  let vineCol = null // { x, z, topY, bottomY }
  let swordSlot = null
  let raidsCompleted = 0
  let phaseStartedAt = 0
  let loopTimer = null
  let drinkTimers = []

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
    phase = next
    phaseStartedAt = Date.now()
    const msg = detail ? `${next}: ${detail}` : next
    log(`[raid] ${msg}`)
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
      const pose = movement?.pose ? movement.pose() : { x: 0, y: 64, z: 0 }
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
        const curPose = movement?.pose ? movement.pose() : pose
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
    const pose = movement?.pose ? movement.pose() : null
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

  function start () {
    if (running) return { ok: true, message: `Raid farm already running (${phase})` }
    const pose = movement?.pose ? movement.pose() : null
    if (!pose) return { ok: false, message: 'No bot position yet' }
    const found = findVineColumn(pose)
    if (!found) {
      return { ok: false, message: 'No twisting_vines / vines found within 4 blocks of bot' }
    }

    startLedge = {
      x: Math.floor(pose.x),
      y: Math.round(pose.y - 1.62),
      z: Math.floor(pose.z)
    }
    vineCol = found
    swordSlot = inventory?.getSelectedSlot?.() ?? null
    running = true
    raidVictorySeen = false

    log(`[raid] started at ledge (${startLedge.x}, ${startLedge.y}, ${startLedge.z}), vine (${vineCol.x}, ${vineCol.z}) Y=${vineCol.bottomY}..${vineCol.topY}`)
    setPhase('drink_potion', `ledge Y=${startLedge.y}, drop Y=${vineCol.bottomY}`)

    loopTimer = setInterval(tick, 300)
    if (typeof loopTimer.unref === 'function') loopTimer.unref()
    return {
      ok: true,
      message: `Raid farm started (ledge Y=${startLedge.y}, vine ${vineCol.x},${vineCol.z} → Y=${vineCol.bottomY})`
    }
  }

  function stop (reason = 'stopped') {
    if (!running && phase === 'idle') return { ok: true, message: 'Raid farm is not running' }
    running = false
    clearDrinkTimers()
    if (loopTimer) {
      clearInterval(loopTimer)
      loopTimer = null
    }
    movement?.stopClimb?.()
    phase = 'idle'
    log(`[raid] stopped (${reason})`)
    onUpdate?.(`Stopped (${reason})`)
    return { ok: true, message: `Raid farm stopped (${reason})` }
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
    const title = String(p?.title || p?.filtered_title || '').trim()
    const barId = p?.target_entity_id != null ? String(p.target_entity_id) : ''

    if (running || /raid/i.test(title) || (activeRaidBarId && barId === activeRaidBarId)) {
      log(`[raid:pkt] boss_event type=${type} id=${barId} title="${title}" progress=${p?.progress != null ? Number(p.progress).toFixed(2) : ''}`)
    }

    if (type === 'show_bar' || type === 'set_bar_title') {
      if (/raid/i.test(title)) {
        activeRaidBarId = barId || activeRaidBarId
        activeRaidTitle = title
        raidBarVisible = true
        if (/victory|win/i.test(title)) {
          raidVictorySeen = true
        }
      }
    } else if (type === 'hide_bar') {
      if (!activeRaidBarId || barId === activeRaidBarId) {
        raidBarVisible = false
      }
    }
  })

  client.on('close', () => {
    stop('disconnected')
  })

  return {
    start,
    stop,
    status: () => ({
      running,
      phase,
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
