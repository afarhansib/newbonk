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

loadDotEnv()

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 19214)
const username = process.env.USERNAME
const offline = process.env.OFFLINE === 'true'
let version = process.env.VERSION || undefined
const transport = (process.env.TRANSPORT || 'nethernet').toLowerCase()
const pingTimeout = Number(process.env.PING_TIMEOUT || 10000)
const connectTimeout = Number(process.env.CONNECT_TIMEOUT || 20000)
const raknetBackend = process.env.RAKNET_BACKEND || 'raknet-native'
const reconnectMs = Number(process.env.RECONNECT_MS || 15000)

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

function log (...args) {
  console.log(new Date().toISOString(), ...args)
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

async function connect () {
  if (client) {
    intentionalClose = true
    try { client.close() } catch { /* ignore */ }
    intentionalClose = false
    client = null
  }

  const joinBase = `http://${host}:${port}`
  let serverInfo

  if (transport === 'nethernet') {
    try {
      serverInfo = await fetchServerInfo(host, port)
      if (!version) version = serverInfo.version
      log(`Server ${serverInfo.name} — Bedrock ${serverInfo.version} (protocol ${serverInfo.protocol}), ${serverInfo.players}/${serverInfo.maxPlayers} online`)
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
    // Must stay true or bedrock-protocol never emits `spawn` (see client.js onPlayStatus).
    // lib/client-ready.js still sends loading_screen + early init on start_game.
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

  attachClientReadyHandshake(client, { log })
  attachWorldSync(client, { log })
  attachAutoRespawn(client, { log })
  attachChatLog(client, { log, projectRoot: __dirname })

  if (transport === 'nethernet') {
    client.prependOnceListener('session', () => {
      attachHttpNethernetSignalling(client, joinBase)
    })
  }

  client.on('connect_allowed', () => log('Ready to open game connection'))
  client.on('join', () => log('Joined — in game (AFK)'))
  client.on('spawn', () => log('Spawned in world'))
  client.on('heartbeat', () => { /* keep-alive OK */ })

  client.on('kick', (packet) => {
    log('Kicked:', packet.message || packet)
    scheduleReconnect('kick')
  })

  client.on('error', (err) => {
    log('Error:', err.message || err)
  })

  client.on('close', () => {
    log('Connection closed')
    client = null
    if (!intentionalClose) scheduleReconnect('close')
  })
}

function clearReconnectTimer () {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

function scheduleReconnect (reason) {
  if (!reconnectMs || reconnectTimer) return
  log(`Reconnect in ${reconnectMs}ms (${reason})…`)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect().catch((err) => log('Reconnect failed:', err.message))
  }, reconnectMs)
}

attachGracefulShutdown({
  getClient: () => client,
  log,
  setIntentionalClose: (v) => { intentionalClose = v },
  clearReconnectTimer
})

connect().catch((err) => {
  log('Fatal:', err.message)
  process.exit(1)
})
