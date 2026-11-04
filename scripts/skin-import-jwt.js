#!/usr/bin/env node
'use strict'

/**
 * Import Bedrock login JWT (client user chain) into data/skins/<name>.json
 *
 * Usage:
 *   node scripts/skin-import-jwt.js <jwt-or-file> [output-name]
 *   npm run skin:import -- "$(cat captured.jwt)" sayaafkjuga
 *
 * Capture the JWT from a real Minecraft Bedrock client join (login packet
 * client chain token) or from npm run skin:dump-sent after SKIN_FILE is set.
 */

const fs = require('fs')
const path = require('path')
const JWT = require('jsonwebtoken')
const { loadDotEnv } = require('../lib/load-env')
const { pickSkinFields } = require('../lib/skin-fields')
const { normalizeSkinDocument } = require('../lib/skin-normalize')

loadDotEnv()

const input = process.argv[2]
const outName = process.argv[3] || process.env.AUTH_PROFILE || process.env.USERNAME || 'default'

if (!input) {
  console.error('Usage: node scripts/skin-import-jwt.js <jwt-string-or-file> [output-name]')
  process.exit(1)
}

let token = input
if (fs.existsSync(input)) {
  token = fs.readFileSync(input, 'utf8').trim()
}

const decoded = JWT.decode(token)
if (!decoded || typeof decoded !== 'object') {
  console.error('Could not decode JWT payload')
  process.exit(1)
}

const skin = normalizeSkinDocument(decoded)
if (!skin.SkinData && !skin.PersonaPieces?.length) {
  console.error('JWT payload has no skin fields (SkinData / PersonaPieces). Wrong token?')
  process.exit(1)
}

skin.TrustedSkin = true
skin.OverrideSkin = true

const outDir = path.join(__dirname, '..', 'data', 'skins')
fs.mkdirSync(outDir, { recursive: true })
const outPath = path.join(outDir, `${outName}.json`)
fs.writeFileSync(outPath, JSON.stringify(skin, null, 2))

console.log(`Wrote ${outPath}`)
console.log(`SkinId: ${skin.SkinId}`)
console.log(`PersonaSkin: ${skin.PersonaSkin}  PremiumSkin: ${skin.PremiumSkin}`)
