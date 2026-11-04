'use strict'

const fs = require('fs')
const path = require('path')

function swapSignalPath (projectRoot) {
  return path.join(projectRoot, 'data', 'skins', 'swap.signal.json')
}

function writeSwapSignal (projectRoot, { profile, key }) {
  const filePath = swapSignalPath(projectRoot)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify({ profile, key, at: Date.now() }, null, 2))
}

function readSwapSignal (projectRoot) {
  const filePath = swapSignalPath(projectRoot)
  if (!fs.existsSync(filePath)) return null
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

module.exports = { swapSignalPath, writeSwapSignal, readSwapSignal }
