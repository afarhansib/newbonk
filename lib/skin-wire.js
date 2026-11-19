'use strict'

const fs = require('fs')
const path = require('path')

function hydrateBuffer (value) {
  if (value == null) return Buffer.alloc(0)
  if (Buffer.isBuffer(value)) return value
  if (typeof value === 'string') return Buffer.from(value, 'base64')
  if (value.type === 'Buffer' && Array.isArray(value.data)) {
    return Buffer.from(value.data)
  }
  return Buffer.alloc(0)
}

function hydrateSkinImage (image) {
  if (!image) return { width: 0, height: 0, data: Buffer.alloc(0) }
  return {
    width: image.width ?? 0,
    height: image.height ?? 0,
    data: hydrateBuffer(image.data)
  }
}

function normalizeArmSize (armSize) {
  if (armSize === 0 || armSize === 'slim' || armSize === '0') return 'slim'
  return 'wide'
}

function derivePlayFabId (skinId) {
  const hex = String(skinId || '').replace(/-/g, '').replace(/[^a-f0-9]/gi, '').toLowerCase()
  if (hex.length >= 16) return hex.slice(0, 16)
  return hex.padEnd(16, '0').slice(0, 16) || '0000000000000000'
}

function normalizeWireSkin (skin) {
  if (!skin || typeof skin !== 'object') return skin
  const out = { ...skin }
  out.arm_size = normalizeArmSize(out.arm_size)
  out.skin_data = hydrateSkinImage(out.skin_data)
  out.cape_data = hydrateSkinImage(out.cape_data)
  if (!Array.isArray(out.animations)) out.animations = []
  if (!Array.isArray(out.personal_pieces)) out.personal_pieces = []
  if (!Array.isArray(out.piece_tint_colors)) out.piece_tint_colors = []
  if (!out.play_fab_id) out.play_fab_id = derivePlayFabId(out.skin_id)
  if (out.trusted === undefined) out.trusted = 'false'
  if (out.profile_hash === undefined) out.profile_hash = ''
  if (out.full_skin_id === undefined) {
    out.full_skin_id = `${out.skin_id || ''}${out.cape_id || ''}`
  }
  if (out.overriding_player_appearance === undefined) out.overriding_player_appearance = true
  if (out.primary_user === undefined) out.primary_user = true
  return out
}

function ensurePlainJson (value) {
  if (typeof value !== 'string' || !value) return ''
  const trimmed = value.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return value
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8')
    const dt = decoded.trim()
    if (dt.startsWith('{') || dt.startsWith('[')) return decoded
  } catch { /* not base64 */ }
  return value
}

function loginJsonToWireSkin (login) {
  const capeData = login.CapeData
    ? {
        width: login.CapeImageWidth || 0,
        height: login.CapeImageHeight || 0,
        data: Buffer.from(login.CapeData, 'base64')
      }
    : { width: 0, height: 0, data: Buffer.alloc(0) }

  return normalizeWireSkin({
    skin_id: login.SkinId || '',
    play_fab_id: derivePlayFabId(login.SkinId),
    skin_resource_pack: ensurePlainJson(login.SkinResourcePatch),
    skin_data: {
      width: login.SkinImageWidth || 0,
      height: login.SkinImageHeight || 0,
      data: Buffer.from(login.SkinData || '', 'base64')
    },
    animations: [],
    cape_data: capeData,
    geometry_data: ensurePlainJson(login.SkinGeometryData),
    geometry_data_version: login.SkinGeometryDataEngineVersion || '0.0.0',
    animation_data: ensurePlainJson(login.SkinAnimationData),
    cape_id: login.CapeId || '',
    full_skin_id: `${login.SkinId || ''}${login.CapeId || ''}`,
    arm_size: login.ArmSize || 'wide',
    skin_color: login.SkinColor || 0,
    personal_pieces: [],
    piece_tint_colors: [],
    premium: !!login.PremiumSkin,
    persona: !!login.PersonaSkin,
    cape_on_classic: !!login.CapeOnClassicSkin,
    primary_user: true,
    overriding_player_appearance: true,
    trusted: 'false',
    profile_hash: login.ProfileHash || login.profile_hash || ''
  })
}

function loadCaptureWire (projectRoot, captureKey) {
  const wirePath = path.join(projectRoot, 'data', 'skins', 'captured', `${captureKey}.skin.json`)
  if (!fs.existsSync(wirePath)) return null
  const raw = JSON.parse(fs.readFileSync(wirePath, 'utf8'))
  if (raw.skin) {
    return {
      skin: normalizeWireSkin(raw.skin),
      skin_name: raw.skin_name || captureKey,
      old_skin_name: raw.old_skin_name || ''
    }
  }
  return {
    skin: normalizeWireSkin(raw),
    skin_name: captureKey,
    old_skin_name: ''
  }
}

function buildPlayerSkinPacket (client, { skin, skinName }) {
  const uuid = client._bonkPlayerListUuid || client.profile?.uuid
  if (!uuid) throw new Error('No player UUID — not logged in yet')
  // BDS expects wardrobe names (same as real client player_skin), not gamertag.
  const name = (skinName || '').trim() || client.profile?.name || client.username || 'bot'
  const wireSkin = normalizeWireSkin(skin)
  // Real clients always send trusted: "true" and old_skin_name: "" on C->S player_skin;
  // captured S->C packets have trusted: "false", which BDS ignores when echoed back.
  wireSkin.trusted = 'true'
  return {
    uuid,
    skin: wireSkin,
    skin_name: name,
    old_skin_name: ''
  }
}

module.exports = {
  buildPlayerSkinPacket,
  ensurePlainJson,
  hydrateSkinImage,
  loadCaptureWire,
  loginJsonToWireSkin,
  normalizeWireSkin
}
