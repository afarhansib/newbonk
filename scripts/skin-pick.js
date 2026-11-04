#!/usr/bin/env node
'use strict'

const readline = require('readline')
const path = require('path')
const { loadDotEnv } = require('../lib/load-env')
const { applyCapture, listCaptures } = require('../lib/skin-catalog')

loadDotEnv()

const root = path.join(__dirname, '..')
const profile = process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME

if (!profile) {
  console.error('Set AUTH_PROFILE or USERNAME in .env')
  process.exit(1)
}

const entries = listCaptures(root)
if (!entries.length) {
  console.error('No captures yet. Use SKIN_CAPTURE=* and change skin in dressing room.')
  process.exit(1)
}

console.log(`Pick skin for bot profile "${profile}":\n`)
entries.forEach((e, i) => {
  const dims = e.width && e.height ? `${e.width}×${e.height}` : '?'
  console.log(`  ${i + 1}. ${e.key}  (${e.displayName}, ${dims})`)
})
console.log(`  0. cancel\n`)

const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
rl.question('Number: ', (answer) => {
  rl.close()
  const n = Number.parseInt(answer.trim(), 10)
  if (!n) process.exit(0)
  const entry = entries[n - 1]
  if (!entry) {
    console.error('Invalid choice')
    process.exit(1)
  }
  applyCapture(root, { key: entry.key, profile })
})
