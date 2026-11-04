'use strict'

const fs = require('fs')
const path = require('path')
const { normalizeSkinDocument } = require('./skin-normalize')

/**
 * While connected, save player_skin packets for players matching SKIN_CAPTURE (name substring or uuid).
 * Writes data/skins/captured/<sanitized-name>.json (wire + login-normalized copy).
 */
function attachSkinCapture (client, { log = console.log, projectRoot = process.cwd() } = {}) {
  const filter = process.env.SKIN_CAPTURE
  if (!filter) return

  const needle = filter.toLowerCase()
  const outDir = path.join(projectRoot, 'data', 'skins', 'captured')
  fs.mkdirSync(outDir, { recursive: true })
  log(`Skin capture on: matching "${filter}" → ${outDir}/`)

  client.on('player_skin', (packet) => {
    const name = (packet.skin_name || packet.old_skin_name || '').toLowerCase()
    const id = String(packet.uuid || '').toLowerCase()
    if (!name.includes(needle) && !id.includes(needle) && needle !== '*') return

    const safe = (packet.skin_name || packet.uuid || 'unknown').replace(/[^\w.-]+/g, '_')
    const wirePath = path.join(outDir, `${safe}.skin.json`)
    const loginPath = path.join(outDir, `${safe}.login.json`)

    fs.writeFileSync(wirePath, JSON.stringify(packet, null, 2))
    const login = normalizeSkinDocument(packet)
    login.TrustedSkin = false
    login.OverrideSkin = true
    fs.writeFileSync(loginPath, JSON.stringify(login, null, 2))

    const manifestPath = path.join(outDir, 'manifest.json')
    let manifest = { entries: [] }
    if (fs.existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      } catch (_) {}
    }
    if (!Array.isArray(manifest.entries)) manifest.entries = []
    const row = {
      key: safe,
      displayName: packet.skin_name || safe,
      skinId: login.SkinId || packet.skin_id || '',
      personaSkin: !!login.PersonaSkin,
      width: login.SkinImageWidth,
      height: login.SkinImageHeight,
      updatedAt: Date.now()
    }
    const idx = manifest.entries.findIndex((e) => e.key === safe)
    if (idx >= 0) manifest.entries[idx] = row
    else manifest.entries.push(row)
    manifest.entries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))

    log(`Captured skin for ${packet.skin_name || packet.uuid} → ${loginPath}`)
  })
}

module.exports = { attachSkinCapture }
