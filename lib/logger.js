'use strict'

const fs = require('fs')
const path = require('path')

function openBotLogStream (projectRoot) {
  const target = process.env.BOT_LOG
  if (target === 'false') return null
  if (!target || target === '0') return null

  const filePath = target === '1' || target === 'true'
    ? path.join(projectRoot, 'data', 'bot.log')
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

  function log (...args) {
    const ts = new Date().toISOString()
    console.log(ts, ...args)
    if (opened) {
      opened.stream.write(`${ts} ${args.map(String).join(' ')}\n`)
    }
  }

  function alert (...args) {
    log('ALERT', ...args)
  }

  function close () {
    if (opened) opened.stream.end()
  }

  return { log, alert, close }
}

module.exports = { createLogger }
