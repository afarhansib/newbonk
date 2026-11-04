'use strict'

const fs = require('fs')
const path = require('path')
const { normalizeSkinDocument } = require('./skin-normalize')
const { pickSkinFields, SKIN_PAYLOAD_KEYS } = require('./skin-fields')
const { prepareSkinForLogin } = require('./skin-login-prep')

function resolveSkinPath (projectRoot) {
  const explicit = process.env.SKIN_FILE
  if (explicit) {
    return path.isAbsolute(explicit) ? explicit : path.join(projectRoot, explicit)
  }
  const profile = process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME
  if (!profile) return null
  return path.join(projectRoot, 'data', 'skins', `${profile}.json`)
}

function loadSkinData (projectRoot, { log = console.log } = {}) {
  if (process.env.SKIN_FILE === 'false' || process.env.USE_DEFAULT_SKIN === 'true') {
    return null
  }

  const filePath = resolveSkinPath(projectRoot)
  if (!filePath || !fs.existsSync(filePath)) {
    return null
  }

  let raw
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (err) {
    throw new Error(`Invalid skin JSON ${filePath}: ${err.message}`)
  }

  let skinData = normalizeSkinDocument(raw)
  if (!skinData.SkinData && !skinData.PersonaPieces?.length) {
    throw new Error(`Skin file ${filePath} has no SkinData or PersonaPieces — need login JWT or player_skin export`)
  }

  if (skinData.OverrideSkin === undefined) skinData.OverrideSkin = true

  const profile = process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME || 'bot'
  skinData = prepareSkinForLogin(skinData, { profile })

  log(`Using skin from ${filePath} (SkinId=${String(skinData.SkinId || '').slice(0, 48)}…, Override=${skinData.OverrideSkin}, Trusted=${skinData.TrustedSkin}, personaPieces=${skinData.PersonaPieces?.length ?? 0})`)
  return skinData
}

module.exports = { loadSkinData, pickSkinFields, SKIN_PAYLOAD_KEYS, resolveSkinPath }
