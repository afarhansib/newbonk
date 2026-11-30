'use strict'

const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const { Relay, ping } = require('bedrock-protocol')
const { varint: [readVarInt] } = require('protodef').types
const { NethernetServer } = require('bedrock-protocol/src/nethernet')
const { SignalStructure, SignalType } = require('nethernet')
const { attachIdentity } = require('nethernet/src/identity')
const { fetchServerInfo } = require('./fetch-server-info')
const { resolveBedrockVersion } = require('./resolve-version')
const { attachHttpNethernetSignalling, waitForIce } = require('./http-nethernet-signalling')

const RESOURCE_PACK_CLIENT_RESPONSE_ID = 0x08

function packetId (packet) {
  try {
    return readVarInt(packet, 0).value
  } catch {
    return null
  }
}

function readBody (req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * Clients reject a Nethernet answer without `a=identity`. BDS answers with a self-signed one:
 * idp domain "self", token = ES384 JWT { cpk: <own public JWK>, iat, exp } with x5u = own public key.
 */
function createSelfIdentity () {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' })
  const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
  const { crv, kty, x, y } = publicKey.export({ format: 'jwk' })
  const now = Math.floor(Date.now() / 1000)
  const signingInput = b64url({
    alg: 'ES384',
    x5u: publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  }) + '.' + b64url({ cpk: { crv, kty, x, y }, exp: now + 60, iat: now })
  const signature = crypto.sign('SHA384', Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363'
  })
  return { privateKey, token: `${signingInput}.${signature.toString('base64url')}`, domain: 'self' }
}

function createHttpSignallingServer ({ upHost, upPort, listenHost, listenPort, motdTag, log }) {
  return class HttpSignallingServer extends NethernetServer {
    constructor (options, server) {
      super(options, server)
      // Hold early ReliableDataChannel packets until openConnection announces the client.
      const opened = new Set()
      const pending = new Map()
      this.nethernet.removeAllListeners('openConnection')
      this.nethernet.removeAllListeners('encapsulated')
      this.nethernet.on('openConnection', (client) => {
        client.sendReliable = function (buffer) { return this.send(buffer) }
        this.onOpenConnection(client)
        const key = String(client.address)
        opened.add(key)
        for (const [data, address] of pending.get(key) || []) this.onEncapsulated(data, address)
        pending.delete(key)
      })
      this.nethernet.on('encapsulated', (data, address) => {
        const key = String(address)
        if (opened.has(key)) return this.onEncapsulated(data, address)
        if (!pending.has(key)) pending.set(key, [])
        pending.get(key).push([data, address])
      })
      this.nethernet.on('closeConnection', (address) => {
        opened.delete(String(address))
        pending.delete(String(address))
      })
    }

    async listen () {
      this.http = http.createServer((req, res) => {
        this.handleHttp(req, res).catch((err) => {
          log(`HTTP ${req.method} ${req.url} failed:`, err.message || err)
          if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' })
          res.end(String(err.message || err))
        })
      })
      await new Promise((resolve, reject) => {
        this.http.once('error', reject)
        this.http.listen(listenPort, listenHost, resolve)
      })
    }

    async handleHttp (req, res) {
      const url = new URL(req.url, 'http://relay')
      log(`HTTP ${req.method} ${url.pathname}`)
      if (req.method === 'GET' && url.pathname === '/v1/join') {
        const info = await fetchServerInfo(upHost, upPort)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ...info, name: `[${motdTag}] ${info.name}` }))
        return
      }

      const match = url.pathname.match(/^\/v1\/join\/(\d+)$/)
      if (req.method !== 'POST' || !match) {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('Not Found')
        return
      }

      const rawOffer = await readBody(req)
      const offer = rawOffer
        .split(/\r?\n/)
        .filter((line) => line && !line.startsWith('a=identity:'))
        .join('\r\n') + '\r\n'
      const connectionId = crypto.randomBytes(8).readBigUInt64LE()
      const networkId = BigInt(match[1])

      await new Promise((resolve, reject) => {
        const respond = (signal) => {
          if (signal.type === SignalType.ConnectResponse) resolve()
          else if (signal.type === SignalType.ConnectError) reject(new Error(`Nethernet ConnectError ${signal.data}`))
        }
        this.nethernet.handleOffer(new SignalStructure(SignalType.ConnectRequest, connectionId, offer, networkId), respond)
      })

      const rtc = this.nethernet.connections.get(connectionId)?.rtcConnection
      if (!rtc) throw new Error('Connection vanished before answer')
      await waitForIce(rtc, AbortSignal.timeout(10000))

      const answer = attachIdentity(rtc.localDescription.sdp, createSelfIdentity())
      res.writeHead(200, { 'content-type': 'application/sdp' })
      res.end(answer)
    }

    close () {
      this.http?.close()
      super.close()
    }
  }
}

/**
 * Create a Bedrock MITM Relay configured for Nethernet (HTTP/LAN) or RakNet.
 */
async function createProxyRelay ({
  upHost = '127.0.0.1',
  upPort = 19132,
  upTransport = 'nethernet',
  listenMode = 'http',
  listenHost = '0.0.0.0',
  listenPort = 19140,
  version,
  profilesFolder,
  motdName = 'proxy-miner',
  offline = false,
  omitParseErrors = true,
  batchingInterval = 10,
  onMsaCode,
  log = console.log
} = {}) {
  const normalizedUpTransport = String(upTransport || 'nethernet').trim().toLowerCase()
  const normalizedListenMode = String(listenMode || 'http').trim().toLowerCase()

  if (normalizedUpTransport !== 'nethernet' && normalizedUpTransport !== 'raknet') {
    throw new Error(`Invalid PROXY_TRANSPORT/TRANSPORT "${upTransport}" (expected "nethernet" or "raknet")`)
  }
  if (normalizedListenMode !== 'http' && normalizedListenMode !== 'lan' && normalizedListenMode !== 'raknet') {
    throw new Error(`Invalid LISTEN_MODE "${listenMode}" (expected "http", "lan", or "raknet")`)
  }

  let protocol
  if (normalizedUpTransport === 'nethernet') {
    const info = await fetchServerInfo(upHost, upPort)
    log(`Upstream ${info.name} — Bedrock ${info.version} (protocol ${info.protocol})`)
    version ||= info.version
    protocol = info.protocol
  } else if (!version) {
    try {
      const pong = await ping({ transport: 'raknet', host: upHost, port: upPort, timeout: 10000 })
      if (pong?.version || pong?.protocol != null) {
        log(`Upstream RakNet ${pong.motd || ''} — Bedrock ${pong.version} (protocol ${pong.protocol})`)
        version ||= pong.version
        protocol = pong.protocol
      }
    } catch (err) {
      log(`RakNet ping discovery failed (${err.message || err}); falling back to VERSION env if set`)
    }
  }
  const resolvedVersion = resolveBedrockVersion(version, protocol)

  if (profilesFolder) {
    fs.mkdirSync(profilesFolder, { recursive: true })
  }

  class UpstreamHttpRelay extends Relay {
    async openUpstreamConnection (ds, clientAddr) {
      log(`[proxy] Client ${ds.profile?.name || 'unknown'} (xuid=${ds.profile?.xuid || '?'}) joined proxy — connecting upstream to ${upHost}:${upPort}...`)
      await super.openUpstreamConnection(ds, clientAddr)
      const upstream = this.upstreams.get(clientAddr.hash)
      if (!upstream) return

      if (normalizedUpTransport === 'nethernet') {
        upstream.prependOnceListener('session', () => {
          attachHttpNethernetSignalling(upstream, `http://${upHost}:${upPort}`)
        })
      }

      upstream.on('session', (profile) => {
        log(`[proxy] Upstream signed in as ${profile?.name || upstream.username || '?'} (xuid=${profile?.xuid || '?'})`)
      })

      upstream.on('kick', (packet) => {
        const reason = packet?.reason || 'unknown'
        const msg = packet?.message || ''
        const hide = Boolean(packet?.hide_disconnect_reason)
        log(`[proxy] Upstream kicked before join: reason=${reason}${msg ? ` message=${JSON.stringify(msg)}` : ''} hide=${hide}`)
        upstream._kickedWithReason = true
        const origDisconnect = ds.disconnect.bind(ds)
        origDisconnect(`Upstream disconnected (${reason})${msg ? ': ' + msg : ''}`)
        ds.disconnect = () => {}
      })

      upstream.on('error', (err) => {
        log(`[proxy] Upstream error: ${err?.message || err}`)
      })
    }
  }

  const relay = new UpstreamHttpRelay({
    version: resolvedVersion,
    host: listenHost,
    port: listenPort,
    transport: normalizedListenMode === 'raknet' ? 'raknet' : 'nethernet',
    nethernet: { acceptTimeoutMs: 20000 },
    offline,
    omitParseErrors,
    batchingInterval,
    profilesFolder,
    motd: { motd: motdName, levelName: motdName },
    destination: {
      host: upHost,
      port: upPort,
      offline,
      transport: normalizedUpTransport,
      nethernet: normalizedUpTransport === 'nethernet' ? { networkId: 1n, signalling: 'lan' } : undefined
    },
    onMsaCode: onMsaCode || ((data, ds) => {
      log('\nMicrosoft sign-in required for upstream connection:')
      log(data.message)
      ds?.disconnect(`Proxy needs Microsoft sign-in — check the terminal.\n\n${data.message}`)
    })
  })

  if (normalizedListenMode === 'http') {
    relay.transportServer = createHttpSignallingServer({
      upHost,
      upPort,
      listenHost,
      listenPort,
      motdTag: motdName,
      log
    })
  }

  // Forward resource_pack_client_response bytes verbatim so real clients pass pack validation.
  relay.on('connect', (player) => {
    log(`[proxy] Client connected to proxy (${player.connection?.address || '?'})`)
    player.on('clientbound', ({ name, params }) => {
      if (name === 'disconnect') {
        log(`[proxy] Server disconnect: reason=${params?.reason || 'unknown'} message=${JSON.stringify(params?.message || '')}`)
      }
    })
    const origReadPacket = player.readPacket
    player.readPacket = function (packet) {
      if (this.startRelaying && packetId(packet) === RESOURCE_PACK_CLIENT_RESPONSE_ID) {
        if (this.upstream) {
          this.flushUpQueue()
          this.upstream.sendBuffer(packet)
        } else {
          this.upQ.push(packet)
        }
        return
      }
      return origReadPacket.call(this, packet)
    }
  })

  const listenInfo = {
    http: `http ${listenHost}:${listenPort} (add in Bedrock as server IP + port ${listenPort})`,
    lan: `LAN ${listenHost}:7551 (Friends tab -> LAN Games)`,
    raknet: `raknet ${listenHost}:${listenPort}`
  }[normalizedListenMode] || `${normalizedListenMode} ${listenHost}:${listenPort}`

  return { relay, version: resolvedVersion, listenInfo }
}

module.exports = { createProxyRelay, createSelfIdentity, packetId }
