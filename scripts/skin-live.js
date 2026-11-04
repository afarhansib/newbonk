#!/usr/bin/env node
'use strict'

/**
 * Switch bot skin while it is online (no restart).
 * Writes data/skins/swap.signal.json — bot picks it up when SKIN_HOT_SWAP=1.
 *
 *   npm run skin:live -- skin.mouse.yotbu
 *   npm run skin:live -- latest
 */

const path = require('path')
const { loadDotEnv } = require('../lib/load-env')
const { applyCapture, resolveCaptureKey } = require('../lib/skin-catalog')

loadDotEnv()

const root = path.join(__dirname, '..')
const query = process.argv[2]
const profile = process.argv[3] || process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME

if (!query) {
  console.error('Usage: npm run skin:live -- <capture-key|latest> [profile]')
  process.exit(1)
}

if (!profile) {
  console.error('Set AUTH_PROFILE in .env')
  process.exit(1)
}

let key
try {
  key = resolveCaptureKey(root, query)
} catch (err) {
  console.error(err.message)
  process.exit(1)
}

if (!key) {
  console.error(`No capture matching "${query}"`)
  process.exit(1)
}

applyCapture(root, { key, profile, log: console.log })
