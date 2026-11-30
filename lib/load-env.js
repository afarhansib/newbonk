'use strict'

const fs = require('fs')
const path = require('path')

/** Load project root `.env` into process.env (does not override existing env). */
function loadDotEnv (file = path.join(__dirname, '..', '.env')) {
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    } else {
      val = val.replace(/\s+#.*$/, '').trim()
    }
    if (process.env[key] === undefined) process.env[key] = val
  }
}

module.exports = { loadDotEnv }
