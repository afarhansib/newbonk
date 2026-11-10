'use strict'

const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const path = require('path')

const { createBiomeService, dimensionId } = require('./biome-service')
const { createGlyphPack } = require('./glyph-pack')

const FILES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/fonts/Habbo.ttf': { file: 'fonts/Habbo.ttf', type: 'font/ttf' }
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

function startDashboard (state, { log = console.log, projectRoot = process.cwd(), host, port, control } = {}) {
  if (process.env.DASHBOARD === 'false') {
    log('Dashboard off (DASHBOARD=false)')
    return null
  }

  const listenHost = host || process.env.DASHBOARD_HOST || '127.0.0.1'
  const listenPort = port != null ? port : Number(process.env.DASHBOARD_PORT || 8787)
  const token = (process.env.DASHBOARD_TOKEN || '').trim()
  const webRoot = path.join(projectRoot, 'web')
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

  const NEXT_ROOT = path.join(projectRoot, 'web-next', 'dist')
  const NEXT_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf'
  }

  function serveNext (res, pathname) {
    const rel = pathname === '/next' || pathname === '/next/' ? 'index.html' : pathname.slice('/next/'.length)
    const root = path.resolve(NEXT_ROOT)
    const file = path.resolve(root, rel)
    if (!file.startsWith(root + path.sep) && file !== root) {
      sendJson(res, 404, { error: 'not found' })
      return
    }
    fs.readFile(file, (err, data) => {
      if (!err) {
        const type = NEXT_TYPES[path.extname(file)] || 'application/octet-stream'
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' })
        res.end(data)
        return
      }
      if (path.extname(rel)) {
        sendJson(res, 404, { error: 'not found' })
        return
      }
      fs.readFile(path.join(root, 'index.html'), (fallbackErr, html) => {
        if (fallbackErr) {
          sendJson(res, 404, { error: 'new dashboard is not built' })
          return
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' })
        res.end(html)
      })
    })
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname

    if (pathname === '/api/state' || pathname === '/api/events' || pathname === '/api/biomes' || pathname === '/api/terrain' || pathname === '/api/glyphs' || pathname === '/api/chat' || pathname === '/api/control' || pathname === '/api/settings' || pathname.startsWith('/glyphs/')) {
      if (!authorized(req, token)) {
        sendJson(res, 401, { error: 'token required' })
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
        if (!res.writableEnded) res.write(': ping\n\n')
      }, 15000)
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

    if (pathname === '/api/terrain') {
      const cx = readInt(url, 'cx')
      const cz = readInt(url, 'cz')
      const sx = readInt(url, 'sx')
      const sz = readInt(url, 'sz')
      if (cx == null || cz == null || sx == null || sz == null || sx < 1 || sz < 1 || sx > 32 || sz > 32) {
        sendJson(res, 400, { error: 'cx, cz, sx, and sz are required' })
        return
      }
      const buf = state.terrainImage(cx, cz, sx, sz)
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
          else {
            sendJson(res, 400, { error: 'Use master, clear-master, or save' })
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

    if (pathname === '/next' || pathname.startsWith('/next/')) {
      serveNext(res, pathname)
      return
    }

    const asset = FILES[pathname]
    if (!asset || req.method !== 'GET') {
      sendJson(res, 404, { error: 'not found' })
      return
    }

    const filePath = path.join(webRoot, asset.file)
    fs.readFile(filePath, (err, data) => {
      if (err) {
        sendJson(res, 404, { error: 'missing file' })
        return
      }
      res.writeHead(200, {
        'Content-Type': asset.type,
        'Cache-Control': 'no-cache'
      })
      res.end(data)
    })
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
