'use strict'

const fs = require('fs')
const path = require('path')

function asId (value) {
  if (value == null || value === '') return null
  try {
    return BigInt(value).toString()
  } catch {
    return String(value)
  }
}

function mobName (type) {
  const raw = String(type || 'unknown').replace(/^minecraft:/, '').replace(/[_-]+/g, ' ').trim()
  if (!raw) return 'Unknown'
  return raw.replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function isPlayerType (type) {
  const name = String(type || '').toLowerCase()
  return name === 'minecraft:player' || name === 'player'
}

function createFarmTally ({ file = '' } = {}) {
  const byRuntime = new Map()
  const counted = new Set()
  const counts = new Map()
  let since = new Date().toISOString()
  let total = 0
  let saveTimer = null
  const recentKills = []

  function load () {
    if (!file) return
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (saved.since) since = String(saved.since)
      total = 0
      counts.clear()
      for (const row of saved.mobs || []) {
        const count = Number(row.count)
        if (!row.type || !Number.isFinite(count) || count <= 0) continue
        counts.set(String(row.type), count)
        total += count
      }
    } catch { /* first run has no tally yet */ }
  }

  function payload () {
    return {
      since,
      mobs: [...counts.entries()].map(([type, count]) => ({ type, count }))
    }
  }

  function saveNow () {
    if (!file) return
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(payload()))
    } catch { /* the next death will try again */ }
  }

  function scheduleSave () {
    if (!file || saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      saveNow()
    }, 1000)
    if (typeof saveTimer.unref === 'function') saveTimer.unref()
  }

  function flush () {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    saveNow()
  }

  function remember (packet) {
    const unique = asId(packet.unique_id)
    const runtime = asId(packet.runtime_id)
    const type = String(packet.entity_type || '')
    if (!unique || !runtime || isPlayerType(type)) return
    byRuntime.set(runtime, { unique, type: type || 'unknown' })
  }

  function forget (uniqueId) {
    const unique = asId(uniqueId)
    if (!unique) return
    for (const [runtime, row] of byRuntime) {
      if (row.unique === unique) byRuntime.delete(runtime)
    }
  }

  function clearSeen () {
    byRuntime.clear()
  }

  function pruneRecent (now = Date.now()) {
    while (recentKills.length && now - recentKills[0] > 5 * 60 * 1000) {
      recentKills.shift()
    }
  }

  function kill (runtimeId) {
    const runtime = asId(runtimeId)
    const row = runtime ? byRuntime.get(runtime) : null
    if (!row || counted.has(row.unique)) return false
    counted.add(row.unique)
    counts.set(row.type, (counts.get(row.type) || 0) + 1)
    total += 1
    recentKills.push(Date.now())
    pruneRecent()
    scheduleSave()
    return true
  }

  function healthReachedZero (packet) {
    for (const attr of packet.attributes || []) {
      if (!String(attr.name || '').includes('health')) continue
      const current = Number(attr.current ?? attr.value)
      if (Number.isFinite(current) && current <= 0) return true
    }
    return false
  }

  function snapshot () {
    const now = Date.now()
    pruneRecent(now)
    let perMin = 0
    if (recentKills.length > 0) {
      const spanMin = Math.max(0.5, Math.min(5, (now - recentKills[0]) / 60000))
      perMin = Math.round((recentKills.length / spanMin) * 10) / 10
    }
    const perHour = Math.round(perMin * 60)
    const mobs = [...counts.entries()]
      .map(([type, count]) => ({ type, name: mobName(type), count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    return { since, total, perMin, perHour, mobs }
  }

  function reset () {
    counted.clear()
    counts.clear()
    recentKills.length = 0
    total = 0
    since = new Date().toISOString()
    saveNow()
    return snapshot()
  }

  load()

  return { remember, forget, clearSeen, kill, healthReachedZero, snapshot, reset, flush, mobName }
}

module.exports = { createFarmTally, mobName }
