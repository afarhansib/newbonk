'use strict'

const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const path = require('path')

const FILES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' }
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

function startDashboard (state, { log = console.log, projectRoot = process.cwd(), host, port } = {}) {
  if (process.env.DASHBOARD === 'false') {
    log('Dashboard off (DASHBOARD=false)')
    return null
  }

  const listenHost = host || process.env.DASHBOARD_HOST || '127.0.0.1'
  const listenPort = port != null ? port : Number(process.env.DASHBOARD_PORT || 8787)
  const token = (process.env.DASHBOARD_TOKEN || '').trim()
  const webRoot = path.join(projectRoot, 'web')

  if (listenHost !== '127.0.0.1' && listenHost !== '::1' && !token) {
    log('Dashboard is open without DASHBOARD_TOKEN. Set a token before exposing it.')
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname

    if (pathname === '/api/state' || pathname === '/api/events') {
      if (!authorized(req, token)) {
        sendJson(res, 401, { error: 'token required' })
        return
      }
    }

    if (pathname === '/api/state') {
      sendJson(res, 200, state.snapshot())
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
        const body = JSON.stringify(state.snapshot())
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

  server.on('error', (err) => {
    log('Dashboard failed:', err.message)
  })

  server.listen(listenPort, listenHost, () => {
    const addr = server.address()
    const shown = typeof addr === 'object' && addr ? addr.port : listenPort
    log(`Dashboard http://${listenHost}:${shown}/`)
  })

  return server
}

module.exports = { startDashboard }
