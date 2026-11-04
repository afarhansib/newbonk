#!/usr/bin/env node
'use strict'

const path = require('path')
const { loadDotEnv } = require('../lib/load-env')
const { applyCapture, resolveCaptureKey } = require('../lib/skin-catalog')

loadDotEnv()

const root = path.join(__dirname, '..')
const query = process.argv[2]
const profile = process.argv[3] || process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME

if (!query) {
  console.error('Usage: npm run skin:use -- <capture-key|latest> [profile-name]')
  console.error('  npm run skin:list')
  process.exit(1)
}

if (!profile) {
  console.error('Set AUTH_PROFILE or USERNAME in .env, or pass profile as second argument.')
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
  console.error(`No capture matching "${query}". Run npm run skin:list`)
  process.exit(1)
}

try {
  applyCapture(root, { key, profile })
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
