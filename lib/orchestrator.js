'use strict'

const { spawn } = require('child_process')
const fs = require('fs')
const http = require('http')
const path = require('path')

const BASE_WORKER_PORT = 18791

function sanitizeId (raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
}

function createOrchestrator (projectRoot, { log = console.log, mainInfo = () => ({}), token = '' } = {}) {
  const isWorker = process.env.BOT_WORKER === '1'
  const file = path.join(projectRoot || process.cwd(), 'data', 'fleet.json')
  const children = new Map() // id -> { proc, port, startedAt, stopping }
  const liveCache = new Map() // id -> { status, username, worldName, host, port, onlineSince }

  let bots = isWorker ? [] : loadDisk()

  function loadDisk () {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (Array.isArray(parsed.bots)) return parsed.bots
    } catch { /* first run */ }
    return []
  }

  function saveDisk () {
    if (isWorker) return
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ bots }, null, 2))
      fs.renameSync(tmp, file)
    } catch (err) {
      log(`[fleet] Save failed: ${err.message}`)
    }
  }

  function allocatePort () {
    const used = new Set(bots.map((b) => Number(b.internalPort)).filter(Boolean))
    let p = BASE_WORKER_PORT
    while (used.has(p)) p++
    return p
  }

  function pollWorker (bot) {
    return new Promise((resolve) => {
      if (!children.has(bot.id)) return resolve(null)
      const headers = token ? { Authorization: 'Bearer ' + token } : {}
      const req = http.get({
        hostname: '127.0.0.1',
        port: bot.internalPort,
        path: '/api/state',
        headers,
        timeout: 1200
      }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          try {
            const snap = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            liveCache.set(bot.id, {
              status: snap.status || 'offline',
              username: snap.username || bot.username,
              worldName: snap.worldName || '',
              host: snap.host || bot.host,
              port: snap.port || bot.port,
              onlineSince: snap.onlineSince || null
            })
          } catch { /* ignore */ }
          resolve(liveCache.get(bot.id) || null)
        })
      })
      req.on('error', () => resolve(null))
      req.on('timeout', () => { req.destroy(); resolve(null) })
    })
  }

  function spawnWorker (bot) {
    if (isWorker) return
    if (children.has(bot.id)) return
    const env = {
      ...process.env,
      BOT_WORKER: '1',
      BOT_INSTANCE: bot.id,
      DASHBOARD: 'true',
      DASHBOARD_HOST: '127.0.0.1',
      DASHBOARD_PORT: String(bot.internalPort),
      HOST: bot.host,
      PORT: String(bot.port),
      USERNAME: bot.username,
      AUTH_PROFILE: bot.authProfile || bot.username,
      TRANSPORT: bot.transport || 'nethernet',
      OFFLINE: bot.offline ? 'true' : 'false',
      BOT_AUTOSTART: 'true'
    }
    log(`[fleet] Starting worker "${bot.id}" (${bot.username} @ ${bot.host}:${bot.port}, internal :${bot.internalPort})`)
    const proc = spawn(process.execPath, [path.join(projectRoot, 'index.js')], {
      cwd: projectRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const entry = { proc, port: bot.internalPort, startedAt: Date.now(), stopping: false }
    children.set(bot.id, entry)

    proc.stdout?.on('data', (buf) => {
      const line = buf.toString('utf8').trim()
      if (line) log(`[fleet:${bot.id}] ${line.split('\n').pop()}`)
    })
    proc.stderr?.on('data', (buf) => {
      const line = buf.toString('utf8').trim()
      if (line) log(`[fleet:${bot.id}:err] ${line}`)
    })
    proc.on('exit', (code, signal) => {
      const wasStopping = entry.stopping
      if (children.get(bot.id) === entry) children.delete(bot.id)
      liveCache.delete(bot.id)
      log(`[fleet] Worker "${bot.id}" exited (code=${code} signal=${signal || 'none'})`)
      const latest = bots.find((b) => b.id === bot.id)
      if (!wasStopping && latest && latest.desired === 'running') {
        setTimeout(() => {
          const cur = bots.find((b) => b.id === bot.id)
          if (cur && cur.desired === 'running' && !children.has(bot.id)) {
            spawnWorker(cur)
          }
        }, 4000)
      }
    })
  }

  function stopWorker (id) {
    const entry = children.get(id)
    if (!entry) return Promise.resolve()
    entry.stopping = true
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { entry.proc.kill('SIGKILL') } catch { /* ignore */ }
        resolve()
      }, 4000)
      entry.proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      try { entry.proc.kill('SIGTERM') } catch { clearTimeout(timer); resolve() }
    })
  }

  function startAllDesired () {
    if (isWorker) return
    for (const bot of bots) {
      if (bot.desired === 'running') spawnWorker(bot)
    }
  }

  async function addBot ({ id, name, host, port, transport = 'nethernet', offline = false, username, authProfile, autostart = true } = {}) {
    if (isWorker) throw new Error('Cannot manage fleet from a worker')
    const cleanId = sanitizeId(id || name || username)
    if (!cleanId || cleanId === 'main') throw new Error('Bot ID must be unique and not "main"')
    if (bots.some((b) => b.id === cleanId)) throw new Error(`Bot "${cleanId}" already exists`)
    const h = String(host || '').trim()
    const p = Number(port)
    const u = String(username || '').trim()
    if (!h || !Number.isInteger(p) || p < 1 || p > 65535) throw new Error('Valid host and port are required')
    if (!u) throw new Error('Account username / profile is required')

    const bot = {
      id: cleanId,
      name: String(name || cleanId).trim(),
      host: h,
      port: p,
      transport: String(transport).toLowerCase() === 'raknet' ? 'raknet' : 'nethernet',
      offline: Boolean(offline),
      username: u,
      authProfile: String(authProfile || u).trim(),
      internalPort: allocatePort(),
      desired: autostart ? 'running' : 'stopped',
      createdAt: new Date().toISOString()
    }
    bots.push(bot)
    saveDisk()
    if (bot.desired === 'running') spawnWorker(bot)
    return listFleet()
  }

  async function startBot (id) {
    const bot = bots.find((b) => b.id === id)
    if (!bot) throw new Error(`Unknown bot "${id}"`)
    bot.desired = 'running'
    saveDisk()
    spawnWorker(bot)
    return listFleet()
  }

  async function stopBot (id) {
    const bot = bots.find((b) => b.id === id)
    if (!bot) throw new Error(`Unknown bot "${id}"`)
    bot.desired = 'stopped'
    saveDisk()
    await stopWorker(id)
    return listFleet()
  }

  async function restartBot (id) {
    const bot = bots.find((b) => b.id === id)
    if (!bot) throw new Error(`Unknown bot "${id}"`)
    bot.desired = 'running'
    saveDisk()
    await stopWorker(id)
    spawnWorker(bot)
    return listFleet()
  }

  async function deleteBot (id) {
    if (id === 'main') throw new Error('Cannot delete the main bot')
    const idx = bots.findIndex((b) => b.id === id)
    if (idx === -1) throw new Error(`Unknown bot "${id}"`)
    await stopWorker(id)
    bots.splice(idx, 1)
    liveCache.delete(id)
    saveDisk()
    return listFleet()
  }

  async function listFleet () {
    const main = mainInfo() || {}
    await Promise.all(bots.map((b) => pollWorker(b)))
    const rows = [
      {
        id: 'main',
        name: 'Primary Bot',
        primary: true,
        host: main.host || '',
        port: main.port || 0,
        username: main.username || '',
        worldName: main.worldName || '',
        status: main.status || 'offline',
        desired: main.desired || 'running',
        onlineSince: main.onlineSince || null
      },
      ...bots.map((b) => {
        const live = liveCache.get(b.id)
        const running = children.has(b.id)
        return {
          id: b.id,
          name: b.name,
          primary: false,
          host: live?.host || b.host,
          port: live?.port || b.port,
          transport: b.transport,
          username: live?.username || b.username,
          authProfile: b.authProfile,
          worldName: live?.worldName || '',
          status: running ? (live?.status || 'connecting') : 'offline',
          desired: b.desired,
          onlineSince: live?.onlineSince || null
        }
      })
    ]
    return { bots: rows }
  }

  function getWorkerPort (id) {
    if (!id || id === 'main') return null
    const bot = bots.find((b) => b.id === id)
    if (!bot || !children.has(id)) return null
    return bot.internalPort
  }

  async function shutdownAll () {
    if (isWorker) return
    await Promise.all([...children.keys()].map((id) => stopWorker(id)))
  }

  return {
    isWorker,
    startAllDesired,
    listFleet,
    addBot,
    startBot,
    stopBot,
    restartBot,
    deleteBot,
    getWorkerPort,
    shutdownAll
  }
}

module.exports = { createOrchestrator }
