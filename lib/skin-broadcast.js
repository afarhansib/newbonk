'use strict'

const fs = require('fs')
const path = require('path')
const { loadSkinData, resolveSkinPath } = require('./load-skin')
const { readActivePointer } = require('./skin-catalog')
const { buildPlayerSkinPacket, loadCaptureWire, loginJsonToWireSkin } = require('./skin-wire')
const { prepareSkinForLogin } = require('./skin-login-prep')

function resolveProfile (projectRoot) {
  return process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME
}

function resolveSkinPayload (projectRoot, captureKey) {
  const wire = loadCaptureWire(projectRoot, captureKey)
  if (wire?.skin) {
    return {
      skin: wire.skin,
      skinName: wire.skin_name || captureKey,
      source: `captured/${captureKey}.skin.json`
    }
  }

  const loginPath = path.join(projectRoot, 'data', 'skins', 'captured', `${captureKey}.login.json`)
  if (fs.existsSync(loginPath)) {
    const login = prepareSkinForLogin(JSON.parse(fs.readFileSync(loginPath, 'utf8')), {
      profile: resolveProfile(projectRoot) || 'bot'
    })
    return {
      skin: loginJsonToWireSkin(login),
      skinName: captureKey,
      source: `captured/${captureKey}.login.json`
    }
  }

  return null
}

function broadcastCaptureKey (client, projectRoot, captureKey, { log = console.log, oldSkinName = '' } = {}) {
  const payload = resolveSkinPayload(projectRoot, captureKey)
  if (!payload?.skin) {
    throw new Error(`No wire/login capture for "${captureKey}"`)
  }

  const packet = buildPlayerSkinPacket(client, {
    skin: payload.skin,
    skinName: payload.skinName,
    oldSkinName
  })

  client.write('player_skin', packet)
  if (process.env.SKIN_DOUBLE_BROADCAST === '1' || process.env.SKIN_DOUBLE_BROADCAST === 'true') {
    setTimeout(() => {
      try {
        client.write('player_skin', packet)
      } catch (_) { /* disconnected */ }
    }, Number(process.env.SKIN_DOUBLE_BROADCAST_MS || 250))
  }
  client._bonkLastSkinName = packet.skin_name
  client._bonkLastCaptureKey = captureKey

  if (client.options) {
    client.options.skinData = loadSkinData(projectRoot, { log: () => {} }) || client.options.skinData
  }

  log(`Sent player_skin (live): ${captureKey} from ${payload.source} → skin_name="${packet.skin_name}" old="${packet.old_skin_name || '(none)'}"`)
  return packet
}

function broadcastActiveSkin (client, projectRoot, { log = console.log } = {}) {
  const profile = resolveProfile(projectRoot)
  if (!profile) return false

  const pointer = readActivePointer(projectRoot, profile)
  if (pointer?.captureKey) {
    broadcastCaptureKey(client, projectRoot, pointer.captureKey, {
      log,
      oldSkinName: client._bonkLastSkinName || ''
    })
    return true
  }

  const loginPath = resolveSkinPath(projectRoot)
  if (!loginPath || !fs.existsSync(loginPath)) return false

  const login = prepareSkinForLogin(JSON.parse(fs.readFileSync(loginPath, 'utf8')), { profile })
  const pointerKey = pointer?.captureKey
  const wireName = pointerKey
    ? (loadCaptureWire(projectRoot, pointerKey)?.skin_name || pointerKey)
    : profile
  const packet = buildPlayerSkinPacket(client, {
    skin: loginJsonToWireSkin(login),
    skinName: wireName,
    oldSkinName: client._bonkLastSkinName || ''
  })
  client.write('player_skin', packet)
  client._bonkLastSkinName = packet.skin_name
  log(`Sent player_skin (live) from ${loginPath}`)
  return true
}

module.exports = {
  broadcastActiveSkin,
  broadcastCaptureKey,
  resolveSkinPayload
}
