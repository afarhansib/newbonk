#!/usr/bin/env node
'use strict'

/**
 * Convert a logged player_skin / skin.json into bot login format.
 *
 *   npm run skin:from-packet -- ./skin.json sayaafkjuga
 *   cp data/skins/captured/You.login.json data/skins/sayaafkjuga.json
 */

const fs = require('fs')
const path = require('path')
const { loadDotEnv } = require('../lib/load-env')
const { normalizeSkinDocument } = require('../lib/skin-normalize')
const { prepareSkinForLogin } = require('../lib/skin-login-prep')

loadDotEnv()

const inPath = process.argv[2]
const outName = process.argv[3] || process.env.AUTH_PROFILE || process.env.USERNAME || 'imported'

if (!inPath) {
  console.error('Usage: node scripts/skin-from-packet.js <skin.json> [output-profile-name]')
  process.exit(1)
}

const raw = JSON.parse(fs.readFileSync(inPath, 'utf8'))
const normalized = normalizeSkinDocument(raw)
if (!normalized.SkinData && !normalized.PersonaPieces?.length) {
  console.error('Could not find skin fields. Expected player_skin export or { skin: { skin_id, skin_data, ... } }')
  process.exit(1)
}
const login = prepareSkinForLogin(normalized, { profile: outName })

const outDir = path.join(__dirname, '..', 'data', 'skins')
fs.mkdirSync(outDir, { recursive: true })
const outPath = path.join(outDir, `${outName}.json`)
fs.writeFileSync(outPath, JSON.stringify(login, null, 2))

console.log(`Wrote ${outPath}`)
console.log(`SkinId: ${login.SkinId}  PersonaSkin: ${login.PersonaSkin}`)
