'use strict'

const { pickSkinFields } = require('./skin-fields')

function bytesToBase64 (data) {
  if (data == null) return ''
  if (typeof data === 'string') return data
  if (Buffer.isBuffer(data)) return data.toString('base64')
  if (Array.isArray(data)) return Buffer.from(data).toString('base64')
  if (data.type === 'Buffer' && Array.isArray(data.data)) {
    return Buffer.from(data.data).toString('base64')
  }
  return ''
}

function skinImageToLogin (image) {
  if (!image) return { SkinData: '', SkinImageWidth: 0, SkinImageHeight: 0 }
  return {
    SkinData: bytesToBase64(image.data),
    SkinImageWidth: image.width ?? 0,
    SkinImageHeight: image.height ?? 0
  }
}

function mapPersonaPieces (pieces) {
  if (!pieces?.length) return undefined
  return pieces.map((p) => ({
    PieceId: p.piece_id ?? p.PieceId,
    PieceType: p.piece_type ?? p.PieceType,
    PackId: p.pack_id ?? p.PackId,
    IsDefault: p.is_default_piece ?? p.IsDefault ?? false,
    ProductId: p.product_id ?? p.ProductId ?? ''
  }))
}

function mapTintColors (tints) {
  if (!tints?.length) return undefined
  return tints.map((t) => ({
    PieceType: t.piece_type ?? t.PieceType,
    Colors: t.colors ?? t.Colors
  }))
}

function mapAnimations (animations) {
  if (!animations?.length) return undefined
  return animations.map((a) => ({
    AnimationExpression: a.expression_type ?? a.AnimationExpression ?? 0,
    Frames: a.animation_frames ?? a.Frames ?? 0,
    Image: bytesToBase64(a.skin_image?.data ?? a.Image)
  }))
}

/**
 * Convert player_skin / logged skin.json (wire format) → login JWT skinData fields.
 */
function packetSkinToLogin (skin) {
  if (!skin || typeof skin !== 'object') return {}

  const img = skinImageToLogin(skin.skin_data)
  const cape = skinImageToLogin(skin.cape_data)

  const out = {
    SkinId: skin.skin_id ?? skin.SkinId ?? '',
    SkinResourcePatch: skin.skin_resource_pack ?? skin.SkinResourcePatch ?? '',
    ...img,
    SkinGeometryData: skin.geometry_data ?? skin.SkinGeometryData ?? '',
    SkinGeometryDataEngineVersion: skin.geometry_data_version ?? skin.SkinGeometryDataEngineVersion ?? '',
    SkinAnimationData: skin.animation_data ?? skin.SkinAnimationData ?? '',
    CapeId: skin.cape_id ?? skin.CapeId ?? '',
    CapeImageWidth: skin.cape_data?.width ?? skin.CapeImageWidth ?? 0,
    CapeImageHeight: skin.cape_data?.height ?? skin.CapeImageHeight ?? 0,
    CapeData: cape.SkinData,
    ArmSize: skin.arm_size ?? skin.ArmSize ?? 'wide',
    SkinColor: skin.skin_color ?? skin.SkinColor ?? 0,
    PremiumSkin: skin.premium ?? skin.PremiumSkin ?? false,
    PersonaSkin: skin.persona ?? skin.PersonaSkin ?? false,
    CapeOnClassicSkin: skin.cape_on_classic ?? skin.CapeOnClassicSkin ?? false,
    PersonaPieces: mapPersonaPieces(skin.personal_pieces ?? skin.PersonaPieces),
    PieceTintColors: mapTintColors(skin.piece_tint_colors ?? skin.PieceTintColors),
    AnimatedImageData: mapAnimations(skin.animations) ?? skin.AnimatedImageData
  }

  if (out.AnimatedImageData === undefined) delete out.AnimatedImageData
  if (out.PersonaPieces === undefined) delete out.PersonaPieces
  if (out.PieceTintColors === undefined) delete out.PieceTintColors

  return out
}

/**
 * Accept JWT export, player_skin dump, or { skin: Skin } wrapper.
 */
function normalizeSkinDocument (raw) {
  if (!raw || typeof raw !== 'object') return {}

  if (raw.SkinData || raw.PersonaPieces?.length) {
    return pickSkinFields(raw)
  }

  const skin = raw.skin && typeof raw.skin === 'object' ? raw.skin : raw
  if (skin.skin_id || skin.skin_data || skin.geometry_data) {
    return pickSkinFields(packetSkinToLogin(skin))
  }

  return pickSkinFields(raw)
}

module.exports = { normalizeSkinDocument, packetSkinToLogin, bytesToBase64 }
