'use strict'

const UNSAFE_BLOCK_RE = /glass|chest|hopper|barrel|shulker|spawner|bedrock|beacon|portal|command_block|observer|piston|dropper|dispenser|crafter/
const LIQUID_OR_AIR_RE = /^(?:minecraft:)?(?:air|cave_air|void_air|water|flowing_water|lava|flowing_lava)$/

function isUnsafeToMine (info) {
  if (!info || info.layer === 0 || info.layer === 3) return true
  const name = String(info.name || '').toLowerCase()
  if (LIQUID_OR_AIR_RE.test(name)) return true
  return UNSAFE_BLOCK_RE.test(name)
}

function isBlockPresent (info) {
  if (!info || info.layer === 0 || info.layer === 3) return false
  const name = String(info.name || '').toLowerCase()
  return !LIQUID_OR_AIR_RE.test(name)
}

function raycastTargetBlock (pose, getBlockInfo, maxDist = 5.5) {
  if (!pose || typeof getBlockInfo !== 'function') return null
  const yawRad = (pose.yaw * Math.PI) / 180
  const pitchRad = (Math.max(-89, Math.min(89, pose.pitch)) * Math.PI) / 180
  const cosP = Math.cos(pitchRad)
  const dx = -Math.sin(yawRad) * cosP
  const dy = -Math.sin(pitchRad)
  const dz = Math.cos(yawRad) * cosP
  for (let d = 0.25; d <= maxDist; d += 0.2) {
    const bx = Math.floor(pose.x + dx * d)
    const by = Math.floor(pose.y + dy * d)
    const bz = Math.floor(pose.z + dz * d)
    const info = getBlockInfo(bx, by, bz)
    if (!isBlockPresent(info)) continue
    return { x: bx, y: by, z: bz, info }
  }
  return null
}

function sleep (ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      resolve()
    }, { once: true })
  })
}

function attachAfkMiner (client, {
  log = console.log,
  movement,
  inventory,
  worldQuery,
  onUpdate
} = {}) {
  let active = null
  let target = null
  let blocksBroken = 0
  let startedAt = 0
  let currentlyMining = false
  let blockStartedAt = 0

  function notify (msg, say) {
    log(`[afkmine] ${msg}`)
    onUpdate?.(msg)
    if (typeof say === 'function') say(msg)
  }

  function heldIsPickaxe () {
    if (!inventory) return true
    const snap = inventory.snapshot()
    const slot = inventory.getSelectedSlot()
    const item = snap.hotbar?.find((s) => s.slot === slot)
    if (!item || item.empty) return false
    const label = String(item.label || item.name || '').toLowerCase()
    return label.includes('pickaxe')
  }

  async function ensurePickaxe () {
    if (!inventory) return { ok: true }
    if (heldIsPickaxe()) return { ok: true }
    try {
      await inventory.refresh()
    } catch { /* ignore refresh timeout, try local snapshot */ }
    if (heldIsPickaxe()) return { ok: true }
    const res = inventory.hold('pickaxe')
    if (res?.error) return { ok: false, reason: res.error }
    return { ok: true }
  }

  function stop (reason) {
    if (!active) return false
    active.abort()
    active = null
    if (currentlyMining) {
      movement?.stopMining?.()
      currentlyMining = false
    }
    if (reason) log(`[afkmine] stopped (${reason}), blocksBroken=${blocksBroken}`)
    return true
  }

  async function runLoop (controller, say) {
    const { signal } = controller
    const pollMs = 80
    const stuckResetMs = 15000

    while (!signal.aborted) {
      const info = worldQuery?.getBlockInfo?.(target.x, target.y, target.z)
      if (isBlockPresent(info)) {
        if (isUnsafeToMine(info)) {
          notify(`safe-block guard blocked ${info.name} at ${target.x}, ${target.y}, ${target.z} — stopping`, say)
          break
        }
        if (!currentlyMining) {
          const tool = await ensurePickaxe()
          if (signal.aborted) break
          if (!tool.ok) {
            notify(`no pickaxe available (${tool.reason}) — stopping after ${blocksBroken} blocks`, say)
            break
          }
          movement.startMining({ x: target.x, y: target.y, z: target.z, face: target.face })
          currentlyMining = true
          blockStartedAt = Date.now()
        } else if (Date.now() - blockStartedAt >= stuckResetMs) {
          // Re-send start_break if a server break event was missed
          movement.stopMining()
          currentlyMining = false
        }
      } else if (currentlyMining) {
        movement.stopMining()
        currentlyMining = false
        blocksBroken++
      }
      await sleep(pollMs, signal)
    }

    if (active === controller) {
      active = null
      if (currentlyMining) {
        movement?.stopMining?.()
        currentlyMining = false
      }
    }
  }

  function start (opts = {}) {
    const { x, y, z, face = 1, say } = opts
    if (!movement?.startMining || !worldQuery?.getBlockInfo) {
      return { ok: false, error: 'movement or worldQuery not available' }
    }

    let bx, by, bz, info
    if (x != null && y != null && z != null) {
      bx = Math.floor(Number(x))
      by = Math.floor(Number(y))
      bz = Math.floor(Number(z))
      if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) {
        return { ok: false, error: 'invalid coordinates' }
      }
      info = worldQuery.getBlockInfo(bx, by, bz)
      if (info && isUnsafeToMine(info) && isBlockPresent(info)) {
        return { ok: false, error: `safe-block guard blocked mining ${info.name}` }
      }
    } else {
      const hit = raycastTargetBlock(movement.getPose?.(), worldQuery.getBlockInfo, 5.5)
      if (!hit) {
        return { ok: false, error: 'look at a mineable block within 5.5 blocks (or pass x y z)' }
      }
      if (isUnsafeToMine(hit.info)) {
        return { ok: false, error: `safe-block guard blocked mining ${hit.info.name}` }
      }
      bx = hit.x
      by = hit.y
      bz = hit.z
      info = hit.info
    }

    stop('restart')
    target = { x: bx, y: by, z: bz, face: Number(face) || 1 }
    blocksBroken = 0
    startedAt = Date.now()
    currentlyMining = false

    const controller = new AbortController()
    active = controller
    const blockLabel = info?.name || 'target'
    notify(`AFK mining ${blockLabel} at ${bx}, ${by}, ${bz}`, say)
    runLoop(controller, say).catch((err) => {
      log(`[afkmine] loop error: ${err.message}`)
      stop('error')
    })

    return { ok: true, target, message: `AFK mining ${blockLabel} at ${bx}, ${by}, ${bz}` }
  }

  function getStatus () {
    return {
      running: Boolean(active),
      target,
      blocksBroken,
      currentlyMining,
      elapsedMs: active ? Date.now() - startedAt : 0
    }
  }

  client?.on?.('end', () => stop('disconnect'))
  client?.on?.('close', () => stop('close'))

  return { start, stop, getStatus }
}

module.exports = { attachAfkMiner, isUnsafeToMine, isBlockPresent, raycastTargetBlock }
