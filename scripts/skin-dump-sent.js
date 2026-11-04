#!/usr/bin/env node
'use strict'

/**
 * Dump the skin payload this bot sends at login (decoded client user chain JWT).
 * Without data/skins/<profile>.json this is usually prismarine Steve/persona default.
 */

const fs = require('fs')
const path = require('path')
const JWT = require('jsonwebtoken')
const bedrock = require('bedrock-protocol')
const { loadDotEnv } = require('../lib/load-env')
const { loadSkinData } = require('../lib/load-skin')
const { normalizeSkinDocument } = require('../lib/skin-normalize')
const { resolveProfilesFolder, ensureProfilesFolder } = require('../lib/profiles-folder')
const { resolveBedrockVersion } = require('../lib/resolve-version')
const { attachHttpNethernetSignalling } = require('../lib/http-nethernet-signalling')

loadDotEnv()

const projectRoot = path.join(__dirname, '..')
const username = process.env.USERNAME
if (!username) {
  console.error('Set USERNAME in .env')
  process.exit(1)
}

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 19132)
const transport = (process.env.TRANSPORT || 'nethernet').toLowerCase()
let version = process.env.VERSION
const profilesFolder = ensureProfilesFolder(resolveProfilesFolder(projectRoot))

let skinData
try {
  skinData = loadSkinData(projectRoot, { log: () => {} })
} catch (err) {
  console.error(err.message)
  process.exit(1)
}

version = resolveBedrockVersion(version || '1.26.60')

const clientOptions = {
  host,
  port,
  username,
  offline: process.env.OFFLINE === 'true',
  version,
  followPort: false,
  profilesFolder,
  autoInitPlayer: true,
  skinData: skinData || undefined
}

if (transport === 'nethernet') {
  Object.assign(clientOptions, {
    transport: 'nethernet',
    skipPing: true,
    nethernet: { networkId: 1n, signalling: 'lan' }
  })
}

const client = bedrock.createClient(clientOptions)

if (transport === 'nethernet') {
  client.prependOnceListener('session', () => {
    attachHttpNethernetSignalling(client, `http://${host}:${port}`)
  })
}

client.on('join', () => {
  const decoded = JWT.decode(client.clientUserChain)
  const skin = normalizeSkinDocument(decoded)
  const name = process.env.AUTH_PROFILE || username
  const outPath = path.join(projectRoot, 'data', 'skins', `${name}.sent.json`)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(skin, null, 2))
  console.log(`Wrote ${outPath} (${Object.keys(skin).length} fields)`)
  client.disconnect('skin dump done')
})

client.on('close', () => process.exit(0))
client.on('error', (err) => {
  console.error(err.message)
  process.exit(1)
})
