'use strict'

const fs = require('fs')
const path = require('path')

function openBotLogStream (projectRoot) {
  const target = process.env.BOT_LOG
  if (target === 'false') return null
  if (!target || target === '0') return null

  const inst = String(process.env.BOT_INSTANCE || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
  const filePath = target === '1' || target === 'true'
    ? path.join(projectRoot, 'data', inst ? `bot.${inst}.log` : 'bot.log')
    : path.isAbsolute(target)
      ? target
      : path.join(projectRoot, target)

  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  return { stream: fs.createWriteStream(filePath, { flags: 'a' }), filePath }
}

function createLogger (projectRoot) {
  const opened = openBotLogStream(projectRoot)
  if (opened) {
    console.log(new Date().toISOString(), `Bot log file: ${opened.filePath}`)
  }

  const recent = []

  function log (...args) {
    const text = args.map(String).join(' ')
    const at = new Date().toISOString()
    recent.push({ at, text })
    if (recent.length > 500) recent.shift()
    console.log(at, ...args)
    if (opened) {
      opened.stream.write(`${at} ${text}\n`)
    }
  }

  function alert (...args) {
    log('ALERT', ...args)
  }

  function close () {
    if (opened) opened.stream.end()
  }

  return { log, alert, close, tail: (limit = 150) => recent.slice(-limit) }
}

module.exports = { createLogger }
