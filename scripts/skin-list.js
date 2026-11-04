#!/usr/bin/env node
'use strict'

const path = require('path')
const { loadDotEnv } = require('../lib/load-env')
const { listCaptures, readActivePointer } = require('../lib/skin-catalog')
const { resolveSkinPath } = require('../lib/load-skin')

loadDotEnv()

const root = path.join(__dirname, '..')
const profile = process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME || '(no profile)'

const entries = listCaptures(root)
const activePath = profile !== '(no profile)' ? resolveSkinPath(root) : null
const pointer = profile !== '(no profile)' ? readActivePointer(root, profile) : null

console.log(`Captured skins (${entries.length}) in data/skins/captured/`)
if (!entries.length) {
  console.log('  (none — set SKIN_CAPTURE=* while bot is online)')
} else {
  for (const e of entries) {
    const tag = pointer?.captureKey === e.key ? ' ← active' : ''
    const dims = e.width && e.height ? `${e.width}×${e.height}` : '?'
    const id = e.skinId ? e.skinId.slice(0, 56) : '(no SkinId)'
    console.log(`  ${e.key}${tag}`)
    console.log(`    ${e.displayName}  ${dims}  persona=${!!e.personaSkin}`)
    console.log(`    ${id}`)
  }
}

console.log('')
console.log(`Bot login profile: ${profile}`)
if (activePath && require('fs').existsSync(activePath)) {
  console.log(`  file: ${activePath}`)
  if (pointer?.captureKey) console.log(`  from capture: ${pointer.captureKey} (${pointer.appliedAt})`)
} else {
  console.log('  no data/skins/<profile>.json — default Steve-like skin at login')
}
console.log('')
console.log('Apply: npm run skin:use -- <key|latest>')
console.log('Pick:  npm run skin:pick')
