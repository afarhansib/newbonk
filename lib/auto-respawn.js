'use strict'

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function sameId (a, b) {
  if (a == null || b == null) return false
  try { return BigInt(a) === BigInt(b) } catch { return String(a) === String(b) }
}

/**
 * Auto-click respawn after death (supports both normal & immediate-respawn servers).
 */
function attachAutoRespawn (client, { log = console.log, onActivity } = {}) {
  const delayMs = Math.max(0, Number(process.env.RESPAWN_DELAY_MS ?? 3000) || 3000)
  if (process.env.AUTO_RESPAWN === 'false') return

  let runtimeId = null
  let respawnTimer = null
  let respawning = false
  let dead = false
  let inWorld = false

  client.on('start_game', (p) => {
    runtimeId = p.runtime_entity_id
  })

  client.on('spawn', () => {
    inWorld = true
    dead = false
    respawning = false
  })

  function sendRespawnAck (pos) {
    if (!runtimeId) return
    const safePos = pos && Number.isFinite(pos.x)
      ? { x: Number(pos.x), y: Number(pos.y), z: Number(pos.z) }
      : { x: 0, y: 0, z: 0 }
    client.write('respawn', {
      position: safePos,
      state: 2,
      runtime_entity_id: runtimeId
    })
    const block = { x: Math.floor(safePos.x), y: Math.floor(safePos.y), z: Math.floor(safePos.z) }
    client.write('player_action', {
      runtime_entity_id: runtimeId,
      action: 'respawn',
      position: block,
      result_position: block,
      face: 0
    })
  }

  function scheduleRespawn (reason) {
    if (!inWorld || respawning || respawnTimer) return
    dead = true
    onActivity?.()
    log(`Died (${reason}) — respawn in ${delayMs}ms`)
    respawnTimer = setTimeout(() => {
      respawnTimer = null
      performRespawn().catch((err) => {
        respawning = false
        log('Respawn failed:', err.message)
      })
    }, delayMs)
  }

  async function performRespawn () {
    if (!runtimeId || !dead) return
    respawning = true

    client.write('respawn', {
      position: { x: 0, y: 0, z: 0 },
      state: 2,
      runtime_entity_id: runtimeId
    })

    const reply = await waitForServerRespawn(client, 15000)
    await sleep(200)

    const pos = reply?.position || { x: 0, y: 0, z: 0 }
    const block = { x: Math.floor(pos.x || 0), y: Math.floor(pos.y || 0), z: Math.floor(pos.z || 0) }
    client.write('player_action', {
      runtime_entity_id: runtimeId,
      action: 'respawn',
      position: block,
      result_position: block,
      face: 0
    })

    log(`Respawn sent (${block.x}, ${block.y}, ${block.z})`)
    onActivity?.()
    dead = false
    respawning = false
  }

  // Handle server-initiated immediate respawn (doImmediateRespawn=true sends state=1 directly)
  client.on('respawn', (p) => {
    if (!inWorld || respawning) return
    if (p.state === 1) {
      if (respawnTimer) {
        clearTimeout(respawnTimer)
        respawnTimer = null
      }
      dead = false
      const pos = p.position || { x: 0, y: 0, z: 0 }
      log(`Immediate respawn ready from server → (${Number(pos.x).toFixed(1)}, ${Number(pos.y).toFixed(1)}, ${Number(pos.z).toFixed(1)})`)
      setTimeout(() => {
        try {
          sendRespawnAck(pos)
          log('Immediate respawn acknowledged')
          onActivity?.()
        } catch (err) {
          log('Immediate respawn ack failed:', err.message)
        }
      }, 150)
    }
  })

  client.on('death_info', (p) => {
    scheduleRespawn(p.cause || 'death')
  })

  client.on('set_health', (p) => {
    if (Number(p.health) <= 0) scheduleRespawn('set_health=0')
    else if (Number(p.health) > 0) dead = false
  })

  client.on('update_attributes', (p) => {
    if (!sameId(p?.runtime_entity_id, runtimeId)) return
    for (const attr of p.attributes || []) {
      if (!String(attr.name || '').includes('health')) continue
      const cur = Number(attr.current)
      if (Number.isFinite(cur) && cur <= 0) scheduleRespawn('health=0')
      else if (Number.isFinite(cur) && cur > 0) dead = false
    }
  })

  client.on('close', () => {
    if (respawnTimer) clearTimeout(respawnTimer)
    respawnTimer = null
    respawning = false
    dead = false
  })
}

function waitForServerRespawn (client, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.removeListener('respawn', onRespawn)
      reject(new Error('timed out waiting for server respawn'))
    }, timeoutMs)

    function onRespawn (packet) {
      if (packet?.state === 0) return // still searching for spawn
      clearTimeout(timer)
      client.removeListener('respawn', onRespawn)
      resolve(packet)
    }

    client.on('respawn', onRespawn)
  })
}

module.exports = { attachAutoRespawn }
