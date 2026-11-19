'use strict'

const fs = require('fs')
const path = require('path')

function createDesiredState (projectRoot) {
  const inst = String(process.env.BOT_INSTANCE || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
  const file = path.join(projectRoot, 'data', inst ? `control.${inst}.json` : 'control.json')
  let desired = read()

  function read () {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (saved.desired === 'running' || saved.desired === 'stopped') return saved.desired
    } catch { /* first run has no saved choice */ }
    return process.env.BOT_AUTOSTART === 'false' ? 'stopped' : 'running'
  }

  function set (next) {
    if (next !== 'running' && next !== 'stopped') return
    desired = next
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ desired }))
  }

  return { get: () => desired, set }
}

function accountFile (projectRoot) {
  return path.join(projectRoot, 'data', 'account.json')
}

function readGamertag (projectRoot) {
  try {
    const saved = JSON.parse(fs.readFileSync(accountFile(projectRoot), 'utf8'))
    const name = String(saved.gamertag || '').trim()
    if (name) return name
  } catch { /* no signed-in name saved yet */ }
  return ''
}

function writeGamertag (projectRoot, name) {
  const gamertag = String(name || '').trim()
  if (!gamertag) return
  const file = accountFile(projectRoot)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ gamertag }))
}

module.exports = { createDesiredState, readGamertag, writeGamertag }
