'use strict'

const bedrock = require('bedrock-protocol')
const { loadDotEnv } = require('./lib/load-env')
const { fetchServerInfo } = require('./lib/fetch-server-info')
const { resolveBedrockVersion } = require('./lib/resolve-version')
const { attachHttpNethernetSignalling } = require('./lib/http-nethernet-signalling')
const { attachClientReadyHandshake } = require('./lib/client-ready')
const { attachWorldSync } = require('./lib/world-sync')
const { attachAutoRespawn } = require('./lib/auto-respawn')
const { attachChatLog } = require('./lib/chat-log')
const { attachGracefulShutdown } = require('./lib/shutdown')
const { resolveProfilesFolder, ensureProfilesFolder } = require('./lib/profiles-folder')
const { createLogger } = require('./lib/logger')
const { createReconnectPolicy } = require('./lib/reconnect-policy')
const { createWatchdog } = require('./lib/watchdog')

loadDotEnv()

const { log, alert, close: closeLog } = createLogger(__dirname)
const reconnectPolicy = createReconnectPolicy()

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 19214)
const username = process.env.USERNAME
const offline = process.env.OFFLINE === 'true'
let version = process.env.VERSION || undefined
const transport = (process.env.TRANSPORT || 'nethernet').toLowerCase()
const pingTimeout = Number(process.env.PING_TIMEOUT || 10000)
const connectTimeout = Number(process.env.CONNECT_TIMEOUT || 20000)
const raknetBackend = process.env.RAKNET_BACKEND || 'raknet-native'

let profilesFolder
try {
  profilesFolder = ensureProfilesFolder(resolveProfilesFolder(__dirname))
} catch (err) {
  console.error(err.message)
  process.exit(1)
}

if (!username) {
  console.error('Set USERNAME in .env (Xbox gamertag or any label for token cache).')
  process.exit(1)
}

if (offline && transport === 'nethernet') {
  console.error('This server uses online-mode + Nethernet. Set OFFLINE=false in .env.')
  process.exit(1)
}

function onMsaCode (data) {
  log('Microsoft sign-in required (first run or expired token):')
  log(data.message)
  log('Open:', data.verification_uri)
  log('Enter code:', data.user_code)
}

let client
let reconnectTimer
let intentionalClose = false
let suppressReconnect = false
let sessionWatchdog = null

const watchdog = createWatchdog({
  log,
  onStale: (reason) => forceReconnect(reason)
})

function touchActivity () {
  watchdog.touch()
}

function clearReconnectTimer () {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

function scheduleReconnect (reason) {
  if (!reconnectPolicy.baseMs || reconnectTimer) return
  const delay = reconnectPolicy.nextDelayMs()
  reconnectPolicy.recordReconnectScheduled()
  log(`Reconnect in ${delay}ms (${reason})…`)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect().catch((err) => log('Reconnect failed:', err.message))
  }, delay)
}

function forceReconnect (reason) {
  if (intentionalClose) return
  clearReconnectTimer()
  sessionWatchdog?.stop()
  sessionWatchdog = null
  if (client) {
    intentionalClose = true
    try { client.close() } catch { /* ignore */ }
    intentionalClose = false
    client = null
  }
  scheduleReconnect(reason)
}

async function connect () {
  if (client) {
    intentionalClose = true
    try { client.close() } catch { /* ignore */ }
    intentionalClose = false
    client = null
  }

  sessionWatchdog?.stop()
  sessionWatchdog = null

  const joinBase = `http://${host}:${port}`
  let serverInfo

  if (transport === 'nethernet') {
    try {
      serverInfo = await fetchServerInfo(host, port)
      if (!version) version = serverInfo.version
      log(`Server ${serverInfo.name} — Bedrock ${serverInfo.version} (protocol ${serverInfo.protocol}), ${serverInfo.players}/${serverInfo.maxPlayers} online`)
      touchActivity()
    } catch (err) {
      log('Could not GET /v1/join:', err.message)
      if (!version) {
        log('Set VERSION in .env (e.g. 1.26.60) or fix HTTP access to the game port.')
        scheduleReconnect('metadata')
        return
      }
    }
  }

  try {
    const resolved = resolveBedrockVersion(version, serverInfo?.protocol)
    if (serverInfo && resolved !== serverInfo.version) {
      log(`Library has no data for ${serverInfo.version}; using ${resolved} (same protocol ${serverInfo.protocol})`)
    }
    version = resolved
  } catch (err) {
    log('Error:', err.message)
    scheduleReconnect('version')
    return
  }

  log(`Auth cache: ${profilesFolder}`)
  log(`Connecting to ${host}:${port} as ${username} (transport=${transport}, offline=${offline})…`)

  const clientOptions = {
    host,
    port,
    username,
    offline,
    version,
    followPort: false,
    pingTimeout,
    connectTimeout,
    profilesFolder,
    onMsaCode,
    conLog: (msg) => log('[bedrock]', msg),
    autoInitPlayer: true,
    batchingInterval: Number(process.env.BATCHING_INTERVAL_MS || 10) || 10
  }

  if (transport === 'nethernet') {
    Object.assign(clientOptions, {
      transport: 'nethernet',
      skipPing: true,
      nethernet: { networkId: 1n, signalling: 'lan' }
    })
  } else {
    Object.assign(clientOptions, { raknetBackend })
  }

  client = bedrock.createClient(clientOptions)

  const syncOpts = { log, onActivity: touchActivity }

  attachClientReadyHandshake(client, syncOpts)
  attachWorldSync(client, syncOpts)
  attachAutoRespawn(client, syncOpts)
  attachChatLog(client, { log, projectRoot: __dirname })

  if (transport === 'nethernet') {
    client.prependOnceListener('session', () => {
      attachHttpNethernetSignalling(client, joinBase)
    })
  }

  client.on('connect_allowed', () => {
    log('Ready to open game connection')
    touchActivity()
  })

  client.on('join', () => {
    log('Joined — in game (AFK)')
    touchActivity()
  })

  client.on('spawn', () => {
    log('Spawned in world')
    reconnectPolicy.resetAttempts()
    touchActivity()
    sessionWatchdog = watchdog
    watchdog.start()
  })

  client.on('heartbeat', () => {
    touchActivity()
  })

  client.on('text', () => {
    touchActivity()
  })

  client.on('kick', (packet) => {
    const reason = packet.reason || packet.message || packet
    log('Kicked:', reason)
    sessionWatchdog?.stop()
    sessionWatchdog = null

    const decision = reconnectPolicy.shouldReconnectAfterKick(packet)
    if (!decision.ok) {
      alert(decision.message)
      suppressReconnect = true
      return
    }
    scheduleReconnect(`kick:${packet.reason || 'unknown'}`)
  })

  client.on('error', (err) => {
    log('Error:', err.message || err)
  })

  client.on('close', () => {
    log('Connection closed')
    sessionWatchdog?.stop()
    sessionWatchdog = null
    client = null
    if (suppressReconnect) {
      suppressReconnect = false
      log('Auto-reconnect suppressed for this disconnect')
      return
    }
    if (!intentionalClose) scheduleReconnect('close')
  })
}

attachGracefulShutdown({
  getClient: () => client,
  log,
  setIntentionalClose: (v) => { intentionalClose = v },
  clearReconnectTimer,
  onShutdown: () => {
    watchdog.stop()
    closeLog()
  }
})

connect().catch((err) => {
  log('Fatal:', err.message)
  process.exit(1)
})
