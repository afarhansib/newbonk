'use strict'

const fs = require('fs')
const path = require('path')
const { readSwapSignal, swapSignalPath } = require('./skin-swap-signal')
const { broadcastCaptureKey, broadcastActiveSkin } = require('./skin-broadcast')
const { resolveCaptureKey, persistActiveCapture } = require('./skin-catalog')
const { commandBody, commandHead, senderAllowed } = require('./chat-commands')

function hotSwapEnabled () {
  const v = process.env.SKIN_HOT_SWAP
  if (v === '0' || v === 'false') return false
  return v === '1' || v === 'true' || v === undefined || v === ''
}

function chatCommandsEnabled () {
  const v = process.env.SKIN_CHAT
  if (v === '0' || v === 'false') return false
  return v === '1' || v === 'true' || v === undefined || v === ''
}

function spawnBroadcastEnabled () {
  const v = process.env.SKIN_BROADCAST_SPAWN
  if (v === '0' || v === 'false') return false
  return true
}

function liveSoftReconnectEnabled () {
  const v = process.env.SKIN_LIVE_SOFT_RECONNECT
  return v === '1' || v === 'true'
}

function attachSkinHotSwap (client, {
  log = console.log,
  projectRoot = process.cwd(),
  profile,
  onLiveSkinApplied,
  settings
} = {}) {
  if (!hotSwapEnabled()) return

  const prof = profile || process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME
  const prefix = settings?.get().prefix || '!'
  log(`Skin hot-swap on: wardrobe player_skin + swap.signal + ${prefix}skin (see SKIN_LIVE_SOFT_RECONNECT)`)

  let applying = false
  let pendingKey = null
  let selfUniqueId = null

  client.on('start_game', (packet) => {
    if (packet.entity_id != null) selfUniqueId = String(packet.entity_id)
  })

  client.on('player_list', (packet) => {
    for (const rec of packet.records || []) {
      if (rec.type === 'remove') continue
      const matchId = selfUniqueId && rec.entity_unique_id != null && String(rec.entity_unique_id) === selfUniqueId
      const matchName = client.profile?.name && rec.username && String(rec.username).replace(/§./g, '').trim() === client.profile.name
      if (matchId || matchName) {
        if (rec.uuid && client._bonkPlayerListUuid !== rec.uuid) {
          client._bonkPlayerListUuid = rec.uuid
          if (client.profile?.uuid && rec.uuid !== client.profile.uuid) {
            log(`Skin UUID mismatch detected: player_list=${rec.uuid} vs profile=${client.profile.uuid} — using player_list UUID`)
          }
        }
      }
    }
  })

  client.on('player_skin', (packet) => {
    const selfUuid = client._bonkPlayerListUuid || client.profile?.uuid
    if (selfUuid && packet.uuid === selfUuid) {
      log(`Server confirmed S->C player_skin for self: skin_id=${packet.skin?.skin_id} trusted=${packet.skin?.trusted}`)
    }
  })

  function ready () {
    return Boolean(client._bonkPlayerListUuid || client.profile?.uuid)
  }

  function applyKey (key, { reason = 'swap' } = {}) {
    const raw = (key || '').trim()
    if (!raw) return

    if (!ready()) {
      pendingKey = raw
      log(`Skin hot-swap queued (${reason}) until login: ${raw}`)
      return
    }

    if (applying) {
      pendingKey = raw
      return
    }

    applying = true
    try {
      const resolved = resolveCaptureKey(projectRoot, raw)
      if (!resolved) {
        log(`Skin hot-swap: unknown capture "${raw}"`)
        return
      }
      broadcastCaptureKey(client, projectRoot, resolved, {
        log,
        oldSkinName: client._bonkLastSkinName || ''
      })
      if (prof) {
        try {
          persistActiveCapture(projectRoot, { key: resolved, profile: prof })
        } catch (err) {
          log(`Skin persist for next login failed: ${err.message}`)
        }
      }
      log(`Skin hot-swap applied (${reason}): ${resolved}`)
      if (typeof onLiveSkinApplied === 'function') {
        onLiveSkinApplied({ reason, captureKey: resolved, profile: prof })
      }
    } catch (err) {
      log(`Skin hot-swap failed: ${err.message}`)
    } finally {
      applying = false
      if (pendingKey && pendingKey !== raw) {
        const next = pendingKey
        pendingKey = null
        applyKey(next, { reason: 'queued' })
      } else {
        pendingKey = null
      }
    }
  }

  function onReady () {
    const delay = Number(process.env.SKIN_BROADCAST_DELAY_MS || 2500)
    setTimeout(() => {
      if (pendingKey) {
        applyKey(pendingKey, { reason: 'after login' })
        return
      }
      if (!spawnBroadcastEnabled()) return
      try {
        broadcastActiveSkin(client, projectRoot, { log })
      } catch (err) {
        log(`Skin spawn broadcast failed: ${err.message}`)
      }
    }, delay)
  }

  client.on('spawn', onReady)
  client.on('join', () => {
    if (pendingKey && ready()) onReady()
  })

  const signalPath = swapSignalPath(projectRoot)
  fs.mkdirSync(path.dirname(signalPath), { recursive: true })
  let lastSignalMtime = fs.existsSync(signalPath) ? fs.statSync(signalPath).mtimeMs : 0

  function consumeSignal (reason) {
    if (!fs.existsSync(signalPath)) return
    const st = fs.statSync(signalPath)
    if (st.mtimeMs <= lastSignalMtime) return
    lastSignalMtime = st.mtimeMs

    const sig = readSwapSignal(projectRoot)
    if (!sig?.key) return
    if (sig.profile && prof && sig.profile !== prof) return
    applyKey(sig.key, { reason })
  }

  fs.watchFile(signalPath, { interval: 800 }, () => consumeSignal('swap.signal'))

  client.on('connect_allowed', () => {
    setTimeout(() => consumeSignal('startup'), 150)
  })

  if (chatCommandsEnabled()) {
    let told = false
    client.on('text', (packet) => {
      const live = settings ? settings.get() : { master: '', xuid: '', platformChatId: '', prefix: '!' }
      const body = commandBody(packet.message, live.prefix)
      const head = body ? commandHead(body, live.prefix) : null
      if (!head || head.name !== 'skin') return
      if (settings && !senderAllowed(packet, live)) {
        if (!told) {
          told = true
          log('Skin chat is limited to the chat master.')
        }
        return
      }
      const key = head.tail
      if (!key) {
        log(`Skin chat: usage ${live.prefix}skin <capture-key|latest>`)
        return
      }
      applyKey(key, { reason: 'chat' })
    })
  }

  client.on('close', () => {
    fs.unwatchFile(signalPath)
  })
}

module.exports = { attachSkinHotSwap, hotSwapEnabled, liveSoftReconnectEnabled }
