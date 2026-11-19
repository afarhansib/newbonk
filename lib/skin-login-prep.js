'use strict'

const crypto = require('crypto')

/**
 * Finalize skin payload merged into the login user-chain JWT (after bedrock-protocol defaults).
 *
 * bedrock-protocol does: payload = { ...minecraft-data steve, ...fields, ...options.skinData }
 * Steve is a *persona* skin (PersonaPieces, AnimatedImageData). Custom classic skins must
 * explicitly clear those or the JWT is a broken hybrid → Steve / invisible on BDS.
 */
function ensureBase64 (value) {
  if (typeof value !== 'string' || !value) return value || ''
  const trimmed = value.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return Buffer.from(value, 'utf8').toString('base64')
  }
  return value
}

function prepareSkinForLogin (skinData, { profile = 'bot', rewriteId, freshLoginIds } = {}) {
  if (!skinData || typeof skinData !== 'object') return skinData

  const out = { ...skinData }

  out.SkinResourcePatch = ensureBase64(out.SkinResourcePatch)
  out.SkinGeometryData = ensureBase64(out.SkinGeometryData)
  if (out.SkinAnimationData) out.SkinAnimationData = ensureBase64(out.SkinAnimationData)

  out.OverrideSkin = true
  if (process.env.SKIN_FORCE_TRUSTED === 'true') {
    out.TrustedSkin = true
  } else if (out.TrustedSkin === undefined) {
    out.TrustedSkin = false
  }

  if (!out.PersonaSkin) {
    out.PersonaSkin = false
    out.PersonaPieces = []
    out.PieceTintColors = []
    out.AnimatedImageData = []
  }

  out.ClientRandomId = Date.now()

  const rewrite =
    rewriteId !== undefined
      ? rewriteId
      : process.env.SKIN_REWRITE_ID === 'true'

  const fresh =
    freshLoginIds !== undefined
      ? freshLoginIds
      : process.env.SKIN_FRESH_LOGIN_IDS === 'true'

  if (rewrite && out.SkinId) {
    const marketplaceTag = out.SkinId.includes('.')
      ? out.SkinId.split('.').slice(1).join('.').slice(0, 48)
      : 'custom'
    out.SkinId = `${crypto.randomUUID()}.${profile}_${marketplaceTag}`
  }

  if (rewrite && out.CapeId) {
    out.CapeId = `${crypto.randomUUID()}.${profile}_cape`
  }

  if (fresh) {
    out.SelfSignedId = crypto.randomUUID()
    const fromSkin = String(out.SkinId || '').replace(/-/g, '').toLowerCase()
    out.PlayFabId = (fromSkin.slice(0, 16) || crypto.randomUUID().replace(/-/g, '').slice(0, 16))
  }

  delete out.SelfSignedId
  delete out.PlayFabId

  return out
}

module.exports = { prepareSkinForLogin }
