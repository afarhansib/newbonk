'use strict'

const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const path = require('path')
const zlib = require('zlib')

const { createBiomeService, dimensionId } = require('./biome-service')
const { createGlyphPack } = require('./glyph-pack')
const { analyzeTradeSurvey } = require('./trade-survey-analysis')
const { capturedDir, listCaptures, readActivePointer, resolveCaptureKey, persistActiveCapture } = require('./skin-catalog')
const { ensurePlainJson, loadCaptureWire, loginJsonToWireSkin } = require('./skin-wire')
const { writeSwapSignal } = require('./skin-swap-signal')
const { createEntityReplayStore } = require('./entity-replay')
const { createRaidHistoryStore } = require('./raid-history')

const WEB_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8'
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

function crc32 (buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk (type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0)
  return Buffer.concat([len, tag, data, crcBuf])
}

function encodeRgbaPng (width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type: RGBA
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const idat = zlib.deflateSync(raw)
  return Buffer.concat([PNG_SIG, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}

function loadSkinWire (projectRoot, key) {
  let skin = null
  try {
    const wire = loadCaptureWire(projectRoot, key)
    if (wire?.skin) skin = wire.skin
  } catch { /* fall back to login json */ }
  if (!skin) {
    const loginPath = path.join(capturedDir(projectRoot), `${key}.login.json`)
    if (fs.existsSync(loginPath)) {
      const login = JSON.parse(fs.readFileSync(loginPath, 'utf8'))
      skin = loginJsonToWireSkin(login)
    }
  }
  return skin
}

function loadSkinTexture (projectRoot, key) {
  let skin = null
  try {
    const wire = loadCaptureWire(projectRoot, key)
    if (wire?.skin?.skin_data?.data?.length) skin = wire.skin
  } catch { /* fall back to login json */ }
  if (!skin) {
    const loginPath = path.join(capturedDir(projectRoot), `${key}.login.json`)
    if (fs.existsSync(loginPath)) {
      const login = JSON.parse(fs.readFileSync(loginPath, 'utf8'))
      skin = loginJsonToWireSkin(login)
    }
  }
  const img = skin?.skin_data
  if (!img || !img.width || !img.height || !Buffer.isBuffer(img.data)) return null
  if (img.data.length < img.width * img.height * 4) return null
  return { width: img.width, height: img.height, data: img.data }
}

function safeEqual (left, right) {
  const a = Buffer.from(String(left))
  const b = Buffer.from(String(right))
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

function authorized (req, token) {
  if (!token) return true
  const header = String(req.headers.authorization || '')
  if (header.startsWith('Bearer ') && safeEqual(header.slice(7), token)) return true
  const url = new URL(req.url, 'http://127.0.0.1')
  const query = url.searchParams.get('token')
  return query != null && safeEqual(query, token)
}

function sendJson (res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload)
  })
  res.end(payload)
}

function readJson (req, limit = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('message is too long'))
        req.destroy()
      } else {
        chunks.push(chunk)
      }
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        reject(new Error('message was not understood'))
      }
    })
    req.on('error', reject)
  })
}

function startDashboard (state, { log = console.log, projectRoot = process.cwd(), host, port, control, hallPacker, connectionProfiles, orchestrator } = {}) {
  if (process.env.DASHBOARD === 'false') {
    log('Dashboard off (DASHBOARD=false)')
    return null
  }

  const listenHost = host || process.env.DASHBOARD_HOST || '127.0.0.1'
  const listenPort = port != null ? port : Number(process.env.DASHBOARD_PORT || 8787)
  const token = (process.env.DASHBOARD_TOKEN || '').trim()
  const webRoot = path.resolve(projectRoot, 'web-next', 'dist')
  const biomes = createBiomeService(projectRoot, log)
  const glyphs = createGlyphPack(projectRoot)

  function readInt (url, name) {
    const raw = url.searchParams.get(name)
    if (raw == null || raw === '') return null
    const value = Number(raw)
    if (!Number.isInteger(value)) return null
    return value
  }

  function publish () {
    try {
      const snap = state.snapshot()
      snap.glyphs = glyphs.list()
      return snap
    } catch (err) {
      log('Dashboard snapshot failed:', err.message)
      return { status: 'offline', logs: [], control: { desired: 'running' } }
    }
  }

  if (listenHost !== '127.0.0.1' && listenHost !== '::1' && !token) {
    log('Dashboard is open without DASHBOARD_TOKEN. Set a token before exposing it.')
  }

  function serveWeb (res, pathname) {
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '')
    const file = path.resolve(webRoot, rel)
    if (!file.startsWith(webRoot + path.sep) && file !== webRoot) {
      sendJson(res, 404, { error: 'not found' })
      return
    }
    fs.readFile(file, (err, data) => {
      if (!err) {
        const type = WEB_TYPES[path.extname(file)] || 'application/octet-stream'
        const base = path.basename(file)
        const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache' }
        // Keep the service worker scoped to the whole dashboard origin.
        if (base === 'sw.js' || base.startsWith('workbox-')) {
          headers['Service-Worker-Allowed'] = '/'
        }
        res.writeHead(200, headers)
        res.end(data)
        return
      }
      if (path.extname(rel)) {
        sendJson(res, 404, { error: 'not found' })
        return
      }
      fs.readFile(path.join(webRoot, 'index.html'), (fallbackErr, html) => {
        if (fallbackErr) {
          sendJson(res, 404, { error: 'dashboard is not built — run npm run build:web' })
          return
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' })
        res.end(html)
      })
    })
  }

  const offlineReplays = new Map()
  const offlineRaidHistories = new Map()
  function getOfflineRaidHistory (botId) {
    const safe = String(botId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
    if (!safe || !projectRoot) return null
    const file = path.join(projectRoot, 'data', `raid-history.${safe}.sqlite`)
    if (!fs.existsSync(file)) return null
    let entry = offlineRaidHistories.get(safe)
    if (!entry) {
      const store = createRaidHistoryStore(file, { log })
      entry = { store, timer: null }
      offlineRaidHistories.set(safe, entry)
    }
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      try { entry.store.close() } catch { /* ignore */ }
      offlineRaidHistories.delete(safe)
    }, 60_000)
    if (typeof entry.timer.unref === 'function') entry.timer.unref()
    return entry.store
  }
  function getOfflineReplay (botId) {
    const safe = String(botId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
    if (!safe || !projectRoot) return null
    const file = path.join(projectRoot, 'data', `entity-replay.${safe}.sqlite`)
    if (!fs.existsSync(file)) return null
    let entry = offlineReplays.get(safe)
    if (!entry) {
      const store = createEntityReplayStore(file, { log })
      entry = {
        store,
        api: {
          status: () => store.status(),
          range: (from, to) => store.queryRange(from, to),
          spawns: (opts) => store.querySpawns(opts),
          timeline: (opts) => store.queryTimeline(opts),
          overview: (opts) => store.overview(opts),
          analyze: (opts) => store.analyze(opts),
          combat: (opts) => store.queryCombat(opts)
        },
        timer: null
      }
      offlineReplays.set(safe, entry)
    }
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      try { entry.store.close() } catch { /* ignore */ }
      offlineReplays.delete(safe)
    }, 60_000)
    if (typeof entry.timer.unref === 'function') entry.timer.unref()
    return entry.api
  }

  function handleReplayGet (replayApi, pathname, url, res) {
    if (pathname === '/api/replay/status') {
      sendJson(res, 200, replayApi ? replayApi.status() : { recording: false })
      return true
    }
    if (pathname === '/api/replay/spawns') {
      if (!replayApi) {
        sendJson(res, 200, { spawns: [], total: 0, offset: 0, limit: 200, hasMore: false, byMob: [], histogram: [] })
        return true
      }
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      const category = String(url.searchParams.get('category') || '').trim()
      const search = String(url.searchParams.get('search') || '').trim()
      const limit = Number(url.searchParams.get('limit') || 200) || 200
      const offset = Number(url.searchParams.get('offset') || 0) || 0
      const order = String(url.searchParams.get('order') || 'desc').trim()
      const result = replayApi.spawns({ from, to, category, search, limit, offset, order })
      sendJson(res, 200, Array.isArray(result) ? { spawns: result, total: result.length, offset: 0, limit, hasMore: false } : result)
      return true
    }
    if (pathname === '/api/replay/timeline') {
      if (!replayApi || typeof replayApi.timeline !== 'function') {
        sendJson(res, 200, { from: 0, to: 0, bucketMs: 60000, total: 0, stallBuckets: 0, buckets: [], byMob: [] })
        return true
      }
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      const category = String(url.searchParams.get('category') || '').trim()
      const search = String(url.searchParams.get('search') || '').trim()
      sendJson(res, 200, replayApi.timeline({ from, to, category, search }))
      return true
    }
    if (pathname === '/api/replay/analyze') {
      if (!replayApi) {
        sendJson(res, 200, { hours: 6, minAgeSec: 60, capHogs: [], hotspots: [], totalSpawns: 0 })
        return true
      }
      const hours = Number(url.searchParams.get('hours') || 6) || 6
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      const minAgeSec = Number(url.searchParams.get('minAgeSec') ?? 60)
      const category = String(url.searchParams.get('category') ?? 'hostile').trim()
      const limit = Number(url.searchParams.get('limit') || 50) || 50
      sendJson(res, 200, replayApi.analyze({ hours, from, to, minAgeSec, category, limit }))
      return true
    }
    if (pathname === '/api/replay/combat') {
      if (!replayApi || typeof replayApi.combat !== 'function') {
        sendJson(res, 200, { events: [] })
        return true
      }
      const limit = Number(url.searchParams.get('limit') || 100) || 100
      const kind = String(url.searchParams.get('kind') || '').trim()
      const since = Number(url.searchParams.get('since') || 0) || 0
      sendJson(res, 200, { events: replayApi.combat({ limit, kind, since }) })
      return true
    }
    if (pathname === '/api/replay/overview') {
      if (!replayApi || typeof replayApi.overview !== 'function') {
        sendJson(res, 200, { oldestT: null, newestT: null, bins: [] })
        return true
      }
      const bins = Number(url.searchParams.get('bins') || 48) || 48
      sendJson(res, 200, replayApi.overview({ bins }))
      return true
    }
    if (pathname === '/api/replay') {
      if (!replayApi) {
        sendJson(res, 200, { from: 0, to: 0, entities: {}, frames: [] })
        return true
      }
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      sendJson(res, 200, replayApi.range(from, to))
      return true
    }
    return false
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname

    if (pathname === '/api/state' || pathname === '/api/events' || pathname === '/api/biomes' || pathname === '/api/structures' || pathname === '/api/terrain' || pathname === '/api/heightmap' || pathname === '/api/section' || pathname === '/api/glyphs' || pathname === '/api/chat' || pathname === '/api/control' || pathname === '/api/settings' || pathname === '/api/action' || pathname === '/api/inventory' || pathname === '/api/trade-survey' || pathname === '/api/hall' || pathname === '/api/skins' || pathname === '/api/skins/texture' || pathname === '/api/skins/model' || pathname === '/api/profiles' || pathname === '/api/fleet' || pathname === '/api/replay' || pathname === '/api/replay/status' || pathname === '/api/replay/spawns' || pathname === '/api/replay/timeline' || pathname === '/api/replay/analyze' || pathname === '/api/replay/combat' || pathname === '/api/replay/overview' || pathname === '/api/raid/history' || pathname.startsWith('/glyphs/')) {
      if (!authorized(req, token)) {
        sendJson(res, 401, { error: 'token required' })
        return
      }
    }

    if (pathname === '/api/fleet' && req.method === 'GET') {
      if (!orchestrator) {
        sendJson(res, 200, { bots: [] })
        return
      }
      orchestrator.listFleet()
        .then((out) => sendJson(res, 200, out))
        .catch((err) => sendJson(res, 500, { error: err.message }))
      return
    }

    if (pathname === '/api/fleet' && req.method === 'POST') {
      if (!orchestrator) {
        sendJson(res, 503, { error: 'orchestrator not available' })
        return
      }
      readJson(req).then(async (body) => {
        try {
          const action = String(body.action || '').trim()
          const id = String(body.id || '').trim()
          let out
          if (action === 'add') {
            out = await orchestrator.addBot(body)
          } else if (action === 'start') {
            if (id === 'main' && control?.start) { await control.start(); out = await orchestrator.listFleet() } else out = await orchestrator.startBot(id)
          } else if (action === 'stop') {
            if (id === 'main' && control?.stop) { await control.stop(); out = await orchestrator.listFleet() } else out = await orchestrator.stopBot(id)
          } else if (action === 'restart') {
            if (id === 'main' && control?.restart) { await control.restart(); out = await orchestrator.listFleet() } else out = await orchestrator.restartBot(id)
          } else if (action === 'delete') {
            out = await orchestrator.deleteBot(id)
          } else {
            sendJson(res, 400, { error: 'unknown fleet action' })
            return
          }
          sendJson(res, 200, out)
        } catch (err) {
          sendJson(res, 400, { error: err.message })
        }
      }).catch((err) => sendJson(res, 400, { error: err.message }))
      return
    }

    const targetBot = String(url.searchParams.get('bot') || req.headers['x-bot-id'] || '').trim()
    if (targetBot && targetBot !== 'main' && pathname.startsWith('/api/')) {
      const workerPort = orchestrator?.getWorkerPort(targetBot)
      if (!workerPort) {
        if (pathname === '/api/state') {
          const offReplay = getOfflineReplay(targetBot)
          const combat = offReplay ? offReplay.combat({ limit: 50 }) : []
          sendJson(res, 200, {
            status: 'offline',
            username: targetBot,
            worldName: 'Bot stopped',
            control: { desired: 'stopped' },
            players: [],
            logs: [],
            combat,
            replay: { recording: false }
          })
          return
        }
        if (req.method === 'GET' && (pathname === '/api/replay' || pathname.startsWith('/api/replay/'))) {
          handleReplayGet(getOfflineReplay(targetBot), pathname, url, res)
          return
        }
        if (req.method === 'GET' && pathname === '/api/raid/history') {
          const offRaid = getOfflineRaidHistory(targetBot)
          const from = Number(url.searchParams.get('from') || 0) || 0
          const to = Number(url.searchParams.get('to') || 0) || 0
          sendJson(res, 200, offRaid ? offRaid.query({ from, to }) : createRaidHistoryStore('').query({ from, to }))
          return
        }
        if (req.method === 'GET' && (pathname === '/api/section' || pathname === '/api/heightmap' || pathname === '/api/terrain')) {
          // Fall through to shared chunk store on disk so 3D replay terrain still loads while stopped
        } else {
          sendJson(res, 503, { error: `Bot "${targetBot}" is not running` })
          return
        }
      }
      if (workerPort) {
      const fwdUrl = new URL(req.url || '/', 'http://127.0.0.1')
      fwdUrl.searchParams.delete('bot')
      const fwdHeaders = { ...req.headers, host: `127.0.0.1:${workerPort}` }
      delete fwdHeaders['x-bot-id']
      const proxyReq = http.request({
        hostname: '127.0.0.1',
        port: workerPort,
        path: fwdUrl.pathname + fwdUrl.search,
        method: req.method,
        headers: fwdHeaders
      }, (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
        proxyRes.pipe(res)
      })
      proxyReq.on('error', () => {
        if (!res.headersSent) sendJson(res, 502, { error: `Bot "${targetBot}" unreachable` })
      })
      res.on('close', () => {
        if (!res.writableEnded) proxyReq.destroy()
      })
      if (req.method === 'GET' || req.method === 'HEAD') {
        proxyReq.end()
      } else {
        req.pipe(proxyReq)
      }
      return
      }
    }

    if (pathname === '/api/state') {
      sendJson(res, 200, publish())
      return
    }

    if (pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      })
      let last = ''
      const push = () => {
        if (res.writableEnded) return
        const body = JSON.stringify(publish())
        if (body === last) return
        last = body
        res.write(`data: ${body}\n\n`)
      }
      push()
      const poll = setInterval(push, 200)
      const beat = setInterval(() => {
        if (!res.writableEnded) res.write('event: ping\ndata: 1\n\n')
      }, 10000)
      req.on('close', () => {
        clearInterval(poll)
        clearInterval(beat)
      })
      return
    }

    if (pathname === '/api/biomes') {
      if (!biomes) {
        sendJson(res, 503, { error: 'biome generator is not built' })
        return
      }
      const snap = state.snapshot()
      if (snap.seed == null || snap.seed === '' || snap.seed === '0') {
        sendJson(res, 409, { error: 'no world seed' })
        return
      }
      const x = readInt(url, 'x')
      const z = readInt(url, 'z')
      const sx = readInt(url, 'sx')
      const sz = readInt(url, 'sz')
      const scale = readInt(url, 'scale')
      if (x == null || z == null || sx == null || sz == null || scale == null) {
        sendJson(res, 400, { error: 'x, z, sx, sz, and scale are required' })
        return
      }
      biomes.sample({
        seed: snap.seed,
        dim: dimensionId(snap.dimension),
        x,
        z,
        sx,
        sz,
        scale
      }).then((buf) => {
        if (res.writableEnded) return
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'no-store',
          'Content-Length': buf.length
        })
        res.end(buf)
      }).catch((err) => {
        if (res.writableEnded) return
        if (err.message === 'superseded') {
          res.writeHead(204)
          res.end()
          return
        }
        sendJson(res, 500, { error: err.message })
      })
      return
    }

    if (pathname === '/api/structures') {
      if (!biomes) {
        sendJson(res, 503, { error: 'biome generator is not built' })
        return
      }
      const snap = state.snapshot()
      if (snap.seed == null || snap.seed === '' || snap.seed === '0') {
        sendJson(res, 409, { error: 'no world seed' })
        return
      }
      const x = readInt(url, 'x')
      const z = readInt(url, 'z')
      const sx = readInt(url, 'sx')
      const sz = readInt(url, 'sz')
      if (x == null || z == null || sx == null || sz == null || sx < 1 || sz < 1) {
        sendJson(res, 400, { error: 'x, z, sx, and sz are required' })
        return
      }
      biomes.structures({
        seed: snap.seed,
        dim: dimensionId(snap.dimension),
        x,
        z,
        sx,
        sz
      }).then((buf) => {
        if (res.writableEnded) return
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'no-store',
          'Content-Length': buf.length
        })
        res.end(buf)
      }).catch((err) => {
        if (res.writableEnded) return
        if (err.message === 'superseded') {
          res.writeHead(204)
          res.end()
          return
        }
        sendJson(res, 500, { error: err.message })
      })
      return
    }

    if (pathname === '/api/terrain') {
      const cx = readInt(url, 'cx')
      const cz = readInt(url, 'cz')
      const sx = readInt(url, 'sx')
      const sz = readInt(url, 'sz')
      const skipGlass = url.searchParams.get('glass') === '0'
      if (cx == null || cz == null || sx == null || sz == null || sx < 1 || sz < 1 || sx > 32 || sz > 32) {
        sendJson(res, 400, { error: 'cx, cz, sx, and sz are required' })
        return
      }
      const buf = state.terrainImage(cx, cz, sx, sz, { skipGlass })
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Length': buf.length
      })
      res.end(buf)
      return
    }

    if (pathname === '/api/heightmap') {
      const cx = readInt(url, 'cx')
      const cz = readInt(url, 'cz')
      const sx = readInt(url, 'sx')
      const sz = readInt(url, 'sz')
      if (cx == null || cz == null || sx == null || sz == null || sx < 1 || sz < 1 || sx > 16 || sz > 16) {
        sendJson(res, 400, { error: 'cx, cz, sx, and sz are required' })
        return
      }
      const buf = state.terrainHeightmap(cx, cz, sx, sz)
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Length': buf.length
      })
      res.end(buf)
      return
    }

    if (pathname === '/api/section') {
      const x = readInt(url, 'x')
      const y = readInt(url, 'y')
      const z = readInt(url, 'z')
      const size = readInt(url, 'size') || 32
      const dim = String(url.searchParams.get('dim') || '').trim() || undefined
      if (x == null || y == null || z == null || size < 1 || size > 128) {
        sendJson(res, 400, { error: 'x, y, z are required' })
        return
      }
      const buf = state.terrainSection(x, y, z, size, dim)
      if (buf.length > 16384 && String(req.headers['accept-encoding'] || '').includes('gzip')) {
        const gz = zlib.gzipSync(buf, { level: 1 })
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'gzip',
          'Cache-Control': 'no-store',
          'Content-Length': gz.length
        })
        res.end(gz)
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Length': buf.length
      })
      res.end(buf)
      return
    }

    if (pathname === '/api/glyphs') {
      sendJson(res, 200, { pages: glyphs.list() })
      return
    }

    if (pathname === '/api/trade-survey') {
      const variantParam = url.searchParams.get('variant')
      sendJson(res, 200, analyzeTradeSurvey(projectRoot, { variant: variantParam }))
      return
    }

    if (pathname === '/api/profiles' && req.method === 'GET') {
      if (!connectionProfiles) {
        sendJson(res, 503, { error: 'connection profiles not initialized' })
        return
      }
      sendJson(res, 200, connectionProfiles.getState())
      return
    }

    if (pathname === '/api/profiles' && req.method === 'POST') {
      if (!connectionProfiles) {
        sendJson(res, 503, { error: 'connection profiles not initialized' })
        return
      }
      readJson(req).then(async (body) => {
        try {
          const action = String(body.action || '').trim()
          let out
          if (action === 'select') {
            out = connectionProfiles.select({ serverId: body.serverId, accountId: body.accountId })
            if (body.reconnect !== false && control?.restart) {
              void control.restart()
            }
          } else if (action === 'add_server') {
            out = connectionProfiles.addServer(body).state
          } else if (action === 'delete_server') {
            out = connectionProfiles.deleteServer(body.id)
          } else if (action === 'add_account') {
            out = connectionProfiles.addAccount(body).state
          } else if (action === 'delete_account') {
            out = connectionProfiles.deleteAccount(body.id)
          } else {
            sendJson(res, 400, { error: 'unknown profile action' })
            return
          }
          sendJson(res, 200, out)
        } catch (err) {
          sendJson(res, 400, { error: err.message })
        }
      }).catch((err) => sendJson(res, 400, { error: err.message }))
      return
    }

    if (pathname === '/api/skins' && req.method === 'GET') {
      const profile = process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME || ''
      const active = profile ? readActivePointer(projectRoot, profile)?.captureKey || null : null
      const skins = listCaptures(projectRoot).map((s) => ({
        key: s.key,
        displayName: s.displayName,
        width: s.width || 0,
        height: s.height || 0,
        hasWire: Boolean(s.wirePath && fs.existsSync(s.wirePath)),
        hasLogin: Boolean(s.loginPath),
        mtimeMs: s.updatedAt
      }))
      sendJson(res, 200, { active, skins })
      return
    }

    if (pathname === '/api/skins/texture' && req.method === 'GET') {
      const key = String(url.searchParams.get('key') || '').trim()
      if (!key) {
        sendJson(res, 400, { error: 'key is required' })
        return
      }
      let resolved
      try {
        resolved = resolveCaptureKey(projectRoot, key)
      } catch (err) {
        sendJson(res, 400, { error: err.message })
        return
      }
      if (!resolved) {
        sendJson(res, 404, { error: `Skin "${key}" not found` })
        return
      }
      let tex
      try {
        tex = loadSkinTexture(projectRoot, resolved)
      } catch (err) {
        sendJson(res, 500, { error: err.message })
        return
      }
      if (!tex) {
        sendJson(res, 404, { error: `Skin texture for "${resolved}" unavailable` })
        return
      }
      const png = encodeRgbaPng(tex.width, tex.height, tex.data)
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': png.length,
        'Cache-Control': 'private, max-age=300',
        'X-Skin-Width': String(tex.width),
        'X-Skin-Height': String(tex.height)
      })
      res.end(png)
      return
    }

    if (pathname === '/api/skins/model' && req.method === 'GET') {
      const key = String(url.searchParams.get('key') || '').trim()
      if (!key) {
        sendJson(res, 400, { error: 'key is required' })
        return
      }
      let resolved
      try {
        resolved = resolveCaptureKey(projectRoot, key)
      } catch (err) {
        sendJson(res, 400, { error: err.message })
        return
      }
      if (!resolved) {
        sendJson(res, 404, { error: `Skin "${key}" not found` })
        return
      }
      let skin
      try {
        skin = loadSkinWire(projectRoot, resolved)
      } catch (err) {
        sendJson(res, 500, { error: err.message })
        return
      }
      if (!skin) {
        sendJson(res, 404, { error: `Skin model for "${resolved}" unavailable` })
        return
      }
      const resourcePatch = ensurePlainJson(skin.skin_resource_pack) || ''
      const geometryRaw = ensurePlainJson(skin.geometry_data) || ''
      const payload = JSON.stringify({
        key: resolved,
        width: skin.skin_data?.width || 0,
        height: skin.skin_data?.height || 0,
        armSize: skin.arm_size || 'wide',
        resourcePatch,
        geometry: geometryRaw.trim() ? geometryRaw : null
      })
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, max-age=300',
        'Content-Length': Buffer.byteLength(payload)
      })
      res.end(payload)
      return
    }

    if (pathname === '/api/skins' && req.method === 'POST') {
      readJson(req).then((body) => {
        const key = String(body.key || '').trim()
        if (!key) {
          sendJson(res, 400, { error: 'key is required' })
          return
        }
        const resolved = resolveCaptureKey(projectRoot, key)
        if (!resolved) {
          sendJson(res, 404, { error: `Skin "${key}" not found` })
          return
        }
        const profile = process.env.SKIN_PROFILE || process.env.AUTH_PROFILE || process.env.USERNAME || ''
        if (profile) persistActiveCapture(projectRoot, { key: resolved, profile })
        writeSwapSignal(projectRoot, { key: resolved, profile })
        sendJson(res, 200, { ok: true, active: resolved })
      }).catch((err) => sendJson(res, 400, { error: err.message }))
      return
    }

    if (pathname === '/api/hall' && req.method === 'GET') {
      if (!hallPacker) {
        sendJson(res, 503, { error: 'hall packer not initialized' })
        return
      }
      sendJson(res, 200, hallPacker.getState())
      return
    }

    if (pathname === '/api/hall' && req.method === 'POST') {
      if (!hallPacker) {
        sendJson(res, 503, { error: 'hall packer not initialized' })
        return
      }
      readJson(req).then(async (body) => {
        try {
          const action = String(body.action || '').trim()
          let out
          if (action === 'start' || action === 'resume') out = hallPacker.startOrResume()
          else if (action === 'pause' || action === 'stop') out = hallPacker.pauseByUser()
          else if (action === 'mark_locked') out = await hallPacker.markLockedAndNext()
          else if (action === 'skip') out = await hallPacker.skipBay()
          else if (action === 'reset') out = hallPacker.reset()
          else if (action === 'config') out = hallPacker.updateConfig(body.config || body)
          else {
            sendJson(res, 400, { error: 'unknown hall action' })
            return
          }
          sendJson(res, out?.ok === false ? 409 : 200, out?.state || hallPacker.getState())
        } catch (err) {
          sendJson(res, 500, { error: err.message })
        }
      }).catch((err) => sendJson(res, 400, { error: err.message }))
      return
    }

    if (pathname.startsWith('/glyphs/') && pathname.endsWith('.png')) {
      const page = pathname.slice('/glyphs/'.length, -'.png'.length)
      const image = glyphs.get(page)
      if (!image) {
        sendJson(res, 404, { error: 'glyph page not found' })
        return
      }
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-cache',
        'Content-Length': image.length
      })
      res.end(image)
      return
    }

    if (pathname === '/api/settings' && req.method === 'POST') {
      readJson(req).then((body) => {
        try {
          let saved
          if (body.action === 'master') saved = state.setMasterById(body.id)
          else if (body.action === 'clear-master') saved = state.clearMaster()
          else if (body.action === 'save') saved = state.saveCommands(body)
          else if (body.action === 'patch') saved = state.patchSettings(body)
          else {
            sendJson(res, 400, { error: 'Use master, clear-master, save, or patch' })
            return
          }
          sendJson(res, 200, { ok: true, settings: saved })
        } catch (err) {
          if (!res.writableEnded) sendJson(res, err.status || 500, { error: err.message })
        }
      }).catch((err) => {
        if (!res.writableEnded) sendJson(res, 400, { error: err.message })
      })
      return
    }

    if (pathname === '/api/action' && req.method === 'POST') {
      readJson(req).then(async (body) => {
        try {
          const result = await state.performAction(body)
          sendJson(res, 200, { ok: true, result })
        } catch (err) {
          if (!res.writableEnded) sendJson(res, err.status || 500, { error: err.message })
        }
      }).catch((err) => {
        if (!res.writableEnded) sendJson(res, 400, { error: err.message })
      })
      return
    }

    if (pathname === '/api/inventory' && req.method === 'POST') {
      readJson(req).then(async (body) => {
        try {
          const result = await state.performInventory(body)
          sendJson(res, 200, { ok: true, result })
        } catch (err) {
          if (!res.writableEnded) sendJson(res, err.status || 500, { error: err.message })
        }
      }).catch((err) => {
        if (!res.writableEnded) sendJson(res, 400, { error: err.message })
      })
      return
    }

    if (pathname === '/api/control' && req.method === 'POST') {
      if (!control) {
        sendJson(res, 404, { error: 'not found' })
        return
      }
      readJson(req).then(async (body) => {
        const action = body.action
        if (action !== 'start' && action !== 'stop' && action !== 'restart') {
          sendJson(res, 400, { error: 'Use start, stop, or restart' })
          return
        }
        try {
          await control[action]()
          sendJson(res, 200, { ok: true, desired: state.snapshot().control?.desired || 'running' })
        } catch (err) {
          if (!res.writableEnded) sendJson(res, 500, { error: err.message })
        }
      }).catch((err) => {
        if (!res.writableEnded) sendJson(res, 400, { error: err.message })
      })
      return
    }

    if (pathname === '/api/chat' && req.method === 'GET') {
      const before = readInt(url, 'before')
      const limit = readInt(url, 'limit') || 200
      sendJson(res, 200, { lines: state.chatBefore(before, limit) })
      return
    }

    if (pathname === '/api/chat' && req.method === 'POST') {
      readJson(req).then((body) => {
        try {
          const kind = state.sendLine(body.text)
          sendJson(res, 200, { ok: true, kind })
        } catch (err) {
          sendJson(res, err.status || 500, { error: err.message })
        }
      }).catch((err) => {
        if (!res.writableEnded) sendJson(res, 400, { error: err.message })
      })
      return
    }

    if (pathname === '/api/raid/history' && req.method === 'GET') {
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      if (!state.raidHistory) {
        sendJson(res, 200, createRaidHistoryStore('').query({ from, to }))
        return
      }
      sendJson(res, 200, state.raidHistory.query({ from, to }))
      return
    }

    if (pathname === '/api/raid/history' && req.method === 'POST') {
      if (!state.raidHistory) {
        sendJson(res, 503, { error: 'raid history unavailable' })
        return
      }
      readJson(req).then((body) => {
        const action = String(body?.action || '').trim()
        if (action === 'clear') {
          state.raidHistory.clear()
          sendJson(res, 200, { ok: true })
          return
        }
        sendJson(res, 400, { error: `Unknown raid history action: ${action}` })
      }).catch((err) => {
        if (!res.writableEnded) sendJson(res, 400, { error: err.message })
      })
      return
    }

    if (pathname === '/api/replay/status' && req.method === 'GET') {
      sendJson(res, 200, state.replay ? state.replay.status() : { recording: false })
      return
    }

    if (pathname === '/api/replay/spawns' && req.method === 'GET') {
      if (!state.replay) {
        sendJson(res, 200, { spawns: [], total: 0, offset: 0, limit: 200, hasMore: false })
        return
      }
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      const category = String(url.searchParams.get('category') || '').trim()
      const search = String(url.searchParams.get('search') || '').trim()
      const limit = Number(url.searchParams.get('limit') || 200) || 200
      const offset = Number(url.searchParams.get('offset') || 0) || 0
      const order = String(url.searchParams.get('order') || 'desc').trim()
      const result = state.replay.spawns({ from, to, category, search, limit, offset, order })
      sendJson(res, 200, Array.isArray(result) ? { spawns: result, total: result.length, offset: 0, limit, hasMore: false } : result)
      return
    }

    if (pathname === '/api/replay/timeline' && req.method === 'GET') {
      if (!state.replay || typeof state.replay.timeline !== 'function') {
        sendJson(res, 200, { from: 0, to: 0, bucketMs: 60000, total: 0, stallBuckets: 0, buckets: [], byMob: [] })
        return
      }
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      const category = String(url.searchParams.get('category') || '').trim()
      const search = String(url.searchParams.get('search') || '').trim()
      sendJson(res, 200, state.replay.timeline({ from, to, category, search }))
      return
    }

    if (pathname === '/api/replay/analyze' && req.method === 'GET') {
      if (!state.replay) {
        sendJson(res, 200, { hours: 6, minAgeSec: 60, capHogs: [], hotspots: [], totalSpawns: 0 })
        return
      }
      const hours = Number(url.searchParams.get('hours') || 6) || 6
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      const minAgeSec = Number(url.searchParams.get('minAgeSec') ?? 60)
      const category = String(url.searchParams.get('category') ?? 'hostile').trim()
      const limit = Number(url.searchParams.get('limit') || 50) || 50
      sendJson(res, 200, state.replay.analyze({ hours, from, to, minAgeSec, category, limit }))
      return
    }

    if (pathname === '/api/replay/combat' && req.method === 'GET') {
      if (!state.replay || typeof state.replay.combat !== 'function') {
        sendJson(res, 200, { events: [] })
        return
      }
      const limit = Number(url.searchParams.get('limit') || 100) || 100
      const kind = String(url.searchParams.get('kind') || '').trim()
      const since = Number(url.searchParams.get('since') || 0) || 0
      sendJson(res, 200, { events: state.replay.combat({ limit, kind, since }) })
      return
    }

    if (pathname === '/api/replay/overview' && req.method === 'GET') {
      if (!state.replay || typeof state.replay.overview !== 'function') {
        sendJson(res, 200, { oldestT: null, newestT: null, bins: [] })
        return
      }
      const bins = Number(url.searchParams.get('bins') || 48) || 48
      sendJson(res, 200, state.replay.overview({ bins }))
      return
    }

    if (pathname === '/api/replay' && req.method === 'GET') {
      if (!state.replay) {
        sendJson(res, 200, { from: 0, to: 0, entities: {}, frames: [] })
        return
      }
      const from = Number(url.searchParams.get('from') || 0) || 0
      const to = Number(url.searchParams.get('to') || 0) || 0
      sendJson(res, 200, state.replay.range(from, to))
      return
    }

    if (pathname === '/api/replay' && req.method === 'POST') {
      if (!state.replay) {
        sendJson(res, 503, { error: 'replay store unavailable' })
        return
      }
      readJson(req).then((body) => {
        const action = String(body?.action || '').trim()
        if (action === 'start') state.replay.start()
        else if (action === 'stop') state.replay.stop()
        else if (action === 'clear') state.replay.clear()
        else if (action === 'config') state.replay.setConfig({ retentionHours: body?.retentionHours })
        else {
          sendJson(res, 400, { error: `Unknown replay action: ${action}` })
          return
        }
        sendJson(res, 200, { ok: true, status: state.replay.status() })
      }).catch((err) => {
        if (!res.writableEnded) sendJson(res, 400, { error: err.message })
      })
      return
    }

    if (pathname === '/next' || pathname.startsWith('/next/')) {
      res.writeHead(302, { Location: '/' })
      res.end()
      return
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'not found' })
      return
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 404, { error: 'not found' })
      return
    }

    serveWeb(res, pathname)
  })

  server.on('close', () => {
    biomes?.close()
  })

  server.on('error', (err) => {
    log('Dashboard failed:', err.message)
  })

  server.listen(listenPort, listenHost, () => {
    const addr = server.address()
    const shown = typeof addr === 'object' && addr ? addr.port : listenPort
    log(`Dashboard http://${listenHost}:${shown}/`)
  })

  server.glyphs = glyphs
  return server
}

module.exports = { startDashboard }
