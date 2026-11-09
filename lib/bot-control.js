'use strict'

const fs = require('fs')
const path = require('path')

function createDesiredState (projectRoot) {
  const file = path.join(projectRoot, 'data', 'control.json')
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

module.exports = { createDesiredState }
