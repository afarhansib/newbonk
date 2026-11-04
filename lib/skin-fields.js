'use strict'

const SKIN_PAYLOAD_KEYS = [
  'AnimatedImageData',
  'ArmSize',
  'CapeData',
  'CapeId',
  'CapeImageHeight',
  'CapeImageWidth',
  'CapeOnClassicSkin',
  'PersonaPieces',
  'PersonaSkin',
  'PieceTintColors',
  'PremiumSkin',
  'SkinAnimationData',
  'SkinColor',
  'SkinData',
  'SkinGeometryData',
  'SkinGeometryDataEngineVersion',
  'SkinId',
  'SkinImageHeight',
  'SkinImageWidth',
  'SkinResourcePatch',
  'TrustedSkin',
  'OverrideSkin'
]

function pickSkinFields (source) {
  const out = {}
  for (const key of SKIN_PAYLOAD_KEYS) {
    if (source[key] !== undefined && source[key] !== null) {
      out[key] = source[key]
    }
  }
  return out
}

module.exports = { pickSkinFields, SKIN_PAYLOAD_KEYS }
