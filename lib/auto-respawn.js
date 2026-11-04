'use strict'

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Auto-click respawn after death (Bedrock respawn handshake + player_action).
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

  function scheduleRespawn (reason) {
    if (!inWorld || respawning || respawnTimer) return
    dead = true
    onActivity?.()
    log(`Died (${reason}) — respawn in ${delayMs}ms`)
    respawnTimer = setTimeout(() => {
      respawnTimer = null
      performRespawn().catch((err) => log('Respawn failed:', err.message))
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

    await waitForServerRespawn(client, 15000)
    await sleep(200)

    const block = { x: 0, y: 0, z: 0 }
    client.write('player_action', {
      runtime_entity_id: runtimeId,
      action: 'respawn',
      position: block,
      result_position: block,
      face: 0
    })

    log('Respawn sent')
    onActivity?.()
    respawning = false
  }

  client.on('death_info', (p) => {
    scheduleRespawn(p.cause || 'death')
  })

  client.on('set_health', (p) => {
    if (p.health === 0) scheduleRespawn('health')
  })

  client.on('close', () => {
    if (respawnTimer) clearTimeout(respawnTimer)
    respawnTimer = null
  })
}

function waitForServerRespawn (client, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.removeListener('respawn', onRespawn)
      reject(new Error('timed out waiting for server respawn'))
    }, timeoutMs)

    function onRespawn () {
      clearTimeout(timer)
      client.removeListener('respawn', onRespawn)
      resolve()
    }

    client.on('respawn', onRespawn)
  })
}

module.exports = { attachAutoRespawn }
