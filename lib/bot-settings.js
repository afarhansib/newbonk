'use strict'

const fs = require('fs')
const path = require('path')

function normalizePrefix (value, fallback = '!') {
  const prefix = String(value ?? '').trim()
  if (!prefix) {
    if (fallback) return fallback
    const err = new Error('Prefix cannot be empty')
    err.status = 400
    throw err
  }
  if (prefix.length > 8) {
    const err = new Error('Prefix can be at most 8 characters')
    err.status = 400
    throw err
  }
  if (/\s/.test(prefix) || prefix.startsWith('/')) {
    const err = new Error('Prefix cannot contain spaces or start with /')
    err.status = 400
    throw err
  }
  return prefix
}

function softPrefix (value) {
  try {
    return normalizePrefix(value, '!')
  } catch {
    return '!'
  }
}

function normalizeMark (value) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/§./g, '').replace(/\s+/g, ' ').trim()
  if (!text || text.length > 64) return ''
  return text
}

function cleanMarks (marks) {
  const out = []
  for (const mark of marks || []) {
    const clean = normalizeMark(mark)
    if (clean && !out.includes(clean)) out.push(clean)
  }
  return out.slice(0, 8)
}

function cleanPoint (pt) {
  if (!pt || typeof pt !== 'object') return null
  const x = Number(pt.x)
  const y = Number(pt.y)
  const z = Number(pt.z)
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null
  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    z: Math.round(z * 100) / 100,
    dimension: String(pt.dimension || 'overworld')
  }
}

function createBotSettings (projectRoot) {
  const file = path.join(projectRoot, 'data', 'settings.json')
  let settings = read()

  function read () {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (saved && typeof saved === 'object') {
        return {
          master: String(saved.master || '').trim(),
          xuid: String(saved.xuid || '').trim(),
          platformChatId: String(saved.platformChatId || '').trim(),
          prefix: softPrefix(saved.prefix),
          marks: cleanMarks(saved.marks),
          quietCommands: Boolean(saved.quietCommands),
          antiAfk: saved.antiAfk !== undefined ? Boolean(saved.antiAfk) : true,
          autoWalkHome: saved.autoWalkHome !== undefined ? Boolean(saved.autoWalkHome) : true,
          autoSleep: Boolean(saved.autoSleep),
          autoEat: saved.autoEat !== undefined ? Boolean(saved.autoEat) : true,
          autoFlush: Boolean(saved.autoFlush),
          flushStaleSec: Math.max(15, Math.min(3600, Number(saved.flushStaleSec) || 90)),
          flushMinMobs: Math.max(1, Math.min(16, Math.round(Number(saved.flushMinMobs) || 2))),
          flushCooldownMin: Math.max(1, Math.min(120, Math.round(Number(saved.flushCooldownMin) || 5))),
          home: cleanPoint(saved.home),
          bed: cleanPoint(saved.bed),
          flushPoint: cleanPoint(saved.flushPoint)
        }
      }
    } catch { /* first run uses .env */ }
    return {
      master: String(process.env.MASTER || '').trim(),
      xuid: '',
      platformChatId: '',
      prefix: softPrefix(process.env.COMMAND_PREFIX),
      marks: [],
      quietCommands: false,
      antiAfk: true,
      autoWalkHome: true,
      autoSleep: false,
      autoEat: true,
      autoFlush: false,
      flushStaleSec: 90,
      flushMinMobs: 2,
      flushCooldownMin: 5,
      home: null,
      bed: null,
      flushPoint: null
    }
  }

  function write (next) {
    settings = {
      master: String(next.master || '').trim(),
      xuid: String(next.xuid || '').trim(),
      platformChatId: String(next.platformChatId || '').trim(),
      prefix: normalizePrefix(next.prefix, '!'),
      marks: cleanMarks(next.marks),
      quietCommands: Boolean(next.quietCommands),
      antiAfk: next.antiAfk !== undefined ? Boolean(next.antiAfk) : true,
      autoWalkHome: next.autoWalkHome !== undefined ? Boolean(next.autoWalkHome) : true,
      autoSleep: Boolean(next.autoSleep),
      autoEat: next.autoEat !== undefined ? Boolean(next.autoEat) : true,
      autoFlush: Boolean(next.autoFlush),
      flushStaleSec: Math.max(15, Math.min(3600, Number(next.flushStaleSec) || 90)),
      flushMinMobs: Math.max(1, Math.min(16, Math.round(Number(next.flushMinMobs) || 2))),
      flushCooldownMin: Math.max(1, Math.min(120, Math.round(Number(next.flushCooldownMin) || 5))),
      home: cleanPoint(next.home),
      bed: cleanPoint(next.bed),
      flushPoint: cleanPoint(next.flushPoint)
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(settings))
  }

  return {
    get () {
      return {
        ...settings,
        marks: settings.marks.slice(),
        home: settings.home ? { ...settings.home } : null,
        bed: settings.bed ? { ...settings.bed } : null,
        flushPoint: settings.flushPoint ? { ...settings.flushPoint } : null
      }
    },
    replace (next) {
      write({ ...settings, ...next })
    },
    patch (partial) {
      write({ ...settings, ...partial })
    },
    link (xuid, platformChatId, marks) {
      const nextXuid = String(xuid || '').trim()
      const nextPlatform = String(platformChatId || '').trim()
      const nextMarks = !marks || !marks.length ? null : cleanMarks(marks)
      if (!settings.master || (!nextXuid && !nextPlatform && !nextMarks)) return false
      const xuidSame = !nextXuid || nextXuid === settings.xuid
      const platformSame = !nextPlatform || nextPlatform === settings.platformChatId
      const marksSame = !nextMarks || (nextMarks.length === settings.marks.length && nextMarks.every((mark, index) => mark === settings.marks[index]))
      if (xuidSame && platformSame && marksSame) return false
      write({
        ...settings,
        xuid: nextXuid || settings.xuid,
        platformChatId: nextPlatform || settings.platformChatId,
        marks: nextMarks || settings.marks
      })
      return true
    }
  }
}

module.exports = { createBotSettings, normalizePrefix, normalizeMark }
