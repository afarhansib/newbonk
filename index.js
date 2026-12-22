'use strict'

const path = require('path')
const bedrock = require('bedrock-protocol')
const JWT = require('jsonwebtoken')
const { loadDotEnv } = require('./lib/load-env')
const { fetchServerInfo } = require('./lib/fetch-server-info')
const { resolveBedrockVersion, supportedVersions } = require('./lib/resolve-version')
const { attachHttpNethernetSignalling } = require('./lib/http-nethernet-signalling')
const { attachClientReadyHandshake } = require('./lib/client-ready')
const { attachWorldSync } = require('./lib/world-sync')
const { attachAutoRespawn } = require('./lib/auto-respawn')
const { attachAutoEat } = require('./lib/auto-eat')
const { attachRaidFarmer } = require('./lib/raid-farmer')
const { attachChatLog, loadVanillaLang } = require('./lib/chat-log')
const { attachChatCommands } = require('./lib/chat-commands')
const { attachInventory } = require('./lib/inventory')
const { attachGracefulShutdown } = require('./lib/shutdown')
const { resolveProfilesFolder, ensureProfilesFolder } = require('./lib/profiles-folder')
const { createLogger } = require('./lib/logger')
const { createReconnectPolicy } = require('./lib/reconnect-policy')
const { createWatchdog } = require('./lib/watchdog')
const { loadSkinData } = require('./lib/load-skin')
const { attachSkinCapture } = require('./lib/skin-capture')
const { attachSkinHotSwap, liveSoftReconnectEnabled } = require('./lib/skin-hot-swap')
const { attachResourcePackDownload } = require('./lib/resource-pack-download')
const { createDashboardState } = require('./lib/dashboard-state')
const { startDashboard } = require('./lib/dashboard-server')
const { createDesiredState, readGamertag, writeGamertag } = require('./lib/bot-control')
const { createBotSettings } = require('./lib/bot-settings')
const { attachTradeReroller, clearRerollJob } = require('./lib/trade-reroller')
const { attachAfkMiner } = require('./lib/afk-miner')
const { createHallPacker } = require('./lib/hall-packer')
const { createConnectionProfiles } = require('./lib/connection-profiles')
const { createOrchestrator } = require('./lib/orchestrator')
const { sendChat } = require('./lib/chat-send')

loadDotEnv()

const logger = createLogger(__dirname)
const { log, alert, close: closeLog } = logger
const reconnectPolicy = createReconnectPolicy()

const connectionProfiles = createConnectionProfiles(__dirname, { log })
const initialActive = connectionProfiles.getActive()
let host = initialActive.host
let port = initialActive.port
let username = initialActive.username
let offline = initialActive.offline
let version = process.env.VERSION || undefined
let transport = initialActive.transport
const pingTimeout = Number(process.env.PING_TIMEOUT || 10000)
const connectTimeout = Number(process.env.CONNECT_TIMEOUT || 20000)
const raknetBackend = process.env.RAKNET_BACKEND || 'raknet-native'

if (initialActive.authProfile) process.env.AUTH_PROFILE = initialActive.authProfile
if (initialActive.username) process.env.USERNAME = initialActive.username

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
  dashboard.note(`Sign in at ${data.verification_uri} with code ${data.user_code}`)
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

const settings = createBotSettings(__dirname)
const dashboard = createDashboardState({
  username: readGamertag(__dirname) || username,
  host,
  port,
  projectRoot: __dirname,
  settings
})
const desired = createDesiredState(__dirname)
const hallPacker = createHallPacker(__dirname, {
  log,
  onNote: (msg) => dashboard.note(msg)
})
dashboard.setPanel({
  control: () => ({ desired: desired.get() }),
  logs: () => logger.tail()
})
const orchestrator = createOrchestrator(__dirname, {
  log,
  token: (process.env.DASHBOARD_TOKEN || '').trim(),
  mainInfo: () => {
    const s = dashboard.snapshot()
    return {
      host: s.host,
      port: s.port,
      username: s.username,
      worldName: s.worldName,
      status: s.status,
      desired: desired.get(),
      onlineSince: s.onlineSince
    }
  }
})
const dashboardServer = startDashboard(dashboard, {
  log,
  projectRoot: __dirname,
  hallPacker,
  connectionProfiles,
  orchestrator,
  control: { start: () => startBot(), stop: () => stopBot(), restart: () => restartBot() }
})
orchestrator.startAllDesired()

function touchActivity () {
  watchdog.touch()
}

function clearReconnectTimer () {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

let holdReconnect = false

function scheduleReconnect (reason, { delayMs } = {}) {
  if (desired.get() !== 'running' || holdReconnect) return
  if (reconnectTimer) return

  const isSkinLive = reason === 'skin-live'
  if (!isSkinLive && !reconnectPolicy.baseMs) return

  const delay =
    delayMs ??
    (isSkinLive
      ? Number(process.env.SKIN_LIVE_RECONNECT_MS || 5000)
      : reconnectPolicy.nextDelayMs())

  if (!isSkinLive) reconnectPolicy.recordReconnectScheduled()
  log(`Reconnect in ${delay}ms (${reason})…`)
  dashboard.note(`Reconnect in ${Math.max(1, Math.round(delay / 1000))}s`)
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
  if (desired.get() !== 'running') {
    dashboard.setStatus('offline')
    return
  }
  const active = connectionProfiles.getActive()
  host = active.host
  port = active.port
  username = active.username
  offline = active.offline
  transport = active.transport
  version = process.env.VERSION || undefined
  process.env.AUTH_PROFILE = active.authProfile || active.username
  process.env.USERNAME = active.username
  profilesFolder = ensureProfilesFolder(resolveProfilesFolder(__dirname))
  dashboard.setTarget({ host, port, username })
  try {
    await loadVanillaLang(__dirname, log)
  } catch (err) {
    log('Vanilla language was not loaded:', err.message)
  }
  dashboard.setStatus('connecting')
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
        dashboard.setStatus('offline')
        scheduleReconnect('metadata')
        return
      }
    }
  } else {
    try {
      const ad = await bedrock.ping({ host, port, transport: 'raknet', timeout: pingTimeout })
      if (ad && (ad.version || ad.protocol != null)) {
        serverInfo = {
          name: ad.motd || host,
          version: ad.version || '',
          protocol: ad.protocol != null ? Number(ad.protocol) : undefined,
          players: ad.playersOnline ?? 0,
          maxPlayers: ad.playersMax ?? 0
        }
        if (!version && serverInfo.version) version = serverInfo.version
        log(`Server ${serverInfo.name} — Bedrock ${serverInfo.version} (protocol ${serverInfo.protocol}), ${serverInfo.players}/${serverInfo.maxPlayers} online`)
        touchActivity()
      }
    } catch (err) {
      log('RakNet ping failed:', err.message)
    }
  }

  const envProtocol = Number(process.env.PROTOCOL_VERSION)
  const serverProtocol = Number.isFinite(envProtocol) && envProtocol > 0
    ? envProtocol
    : (serverInfo?.protocol != null && Number.isFinite(Number(serverInfo.protocol)) ? Number(serverInfo.protocol) : null)

  let protocolOverride = null
  let advertisedGameVersion = null

  try {
    const requestedVersion = version || serverInfo?.version
    const resolved = resolveBedrockVersion(requestedVersion, serverProtocol)
    const codecProtocol = supportedVersions[resolved]
    if (serverProtocol != null && codecProtocol != null && serverProtocol !== codecProtocol) {
      protocolOverride = serverProtocol
      advertisedGameVersion = serverInfo?.version || (requestedVersion !== resolved ? requestedVersion : null)
      log(`Library has no data for ${advertisedGameVersion || requestedVersion || 'server'} (protocol ${protocolOverride}); using ${resolved} codec with protocol override ${protocolOverride}`)
    } else if (serverInfo && resolved !== serverInfo.version) {
      log(`Library has no data for ${serverInfo.version}; using ${resolved} (same protocol ${serverInfo.protocol})`)
    }
    version = resolved
  } catch (err) {
    log('Error:', err.message)
    dashboard.setStatus('offline')
    scheduleReconnect('version')
    return
  }

  log(`Auth cache: ${profilesFolder}`)

  if (desired.get() !== 'running') {
    dashboard.setStatus('offline')
    return
  }

  let skinData
  try {
    skinData = loadSkinData(__dirname, { log })
  } catch (err) {
    log('Skin error:', err.message)
    dashboard.setStatus('offline')
    return
  }
  if (!skinData) {
    log('No data/skins/<profile>.json — login uses library default skin (often Steve-like). See .env.example SKIN_*')
  }

  log(`Connecting to ${host}:${port} as ${username} (transport=${transport}, offline=${offline})…`)
  dashboard.note(`Connecting to ${host}:${port}`)

  const initialSkinData = advertisedGameVersion
    ? { ...(skinData || {}), GameVersion: advertisedGameVersion }
    : (skinData || undefined)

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
    batchingInterval: Number(process.env.BATCHING_INTERVAL_MS || 10) || 10,
    skinData: initialSkinData
  }

  if (transport === 'nethernet') {
    Object.assign(clientOptions, {
      transport: 'nethernet',
      skipPing: true,
      nethernet: { networkId: 1n, signalling: 'lan' }
    })
  } else {
    Object.assign(clientOptions, {
      raknetBackend,
      skipPing: Boolean(serverInfo)
    })
  }

  if (desired.get() !== 'running') {
    dashboard.setStatus('offline')
    return
  }

  client = bedrock.createClient(clientOptions)
  if (protocolOverride != null) {
    client.options.protocolVersion = protocolOverride
    const origValidate = client.validateOptions.bind(client)
    client.validateOptions = () => {
      origValidate()
      client.options.protocolVersion = protocolOverride
    }
  }
  client.on('session', (profile) => {
    const name = String(profile?.name || '').trim()
    if (!name) return
    dashboard.setUsername(name)
    writeGamertag(__dirname, name)
    log(`Signed in as ${name}`)
  })
  attachResourcePackDownload(client, {
    log,
    directory: path.join(__dirname, 'data', 'resource-packs'),
    onPacks (zips) {
      dashboardServer?.glyphs?.setServerPacks(zips)
      const pages = dashboardServer?.glyphs?.list()?.map((page) => page.page) || []
      log(`Glyph pages from resource packs: ${pages.join(', ') || 'none'}`)
    }
  })

  if (typeof client.createClientUserChain === 'function') {
    const origUserChain = client.createClientUserChain.bind(client)
    client.createClientUserChain = (privateKey) => {
      try {
        const refreshed = loadSkinData(__dirname, { log: () => {} })
        if (refreshed) client.options.skinData = refreshed
      } catch (_) { /* keep previous */ }
      if (advertisedGameVersion) {
        client.options.skinData = { ...(client.options.skinData || {}), GameVersion: advertisedGameVersion }
      }
      origUserChain(privateKey)
      if (process.env.SKIN_LOG_LOGIN === '1' && client.clientUserChain) {
        const d = JWT.decode(client.clientUserChain)
        log(`Login JWT skin: SkinId=${String(d?.SkinId || '').slice(0, 52)}… Override=${d?.OverrideSkin} Trusted=${d?.TrustedSkin}`)
      }
    }
  }

  const syncOpts = { log, onActivity: touchActivity }

  attachClientReadyHandshake(client, syncOpts)
  const movement = attachWorldSync(client, {
    ...syncOpts,
    getBlockInfo: (x, y, z) => dashboard.worldQuery.getBlockInfo(x, y, z)
  })
  const inventory = attachInventory(client, { log, version: () => client.version || version })
  const autoEat = attachAutoEat(client, {
    inventory,
    movement,
    settings,
    log,
    onUpdate: (msg) => dashboard.note(`[eat] ${msg}`)
  })
  const raidFarmer = attachRaidFarmer(client, {
    movement,
    inventory,
    worldQuery: dashboard.worldQuery,
    raidHistory: dashboard.raidHistory,
    projectRoot: __dirname,
    log,
    onUpdate: (msg) => dashboard.note(`[raid] ${msg}`)
  })
  dashboard.attach(client, { movement, inventory, autoEat, raidFarmer, log })
  const reroller = attachTradeReroller(client, {
    log,
    projectRoot: __dirname,
    movement,
    inventory,
    worldQuery: dashboard.worldQuery,
    version: () => client.version || version,
    onUpdate: (msg) => dashboard.note(`[reroll] ${msg}`)
  })
  const afkMiner = attachAfkMiner(client, {
    log,
    movement,
    inventory,
    worldQuery: dashboard.worldQuery,
    onUpdate: (msg) => dashboard.note(`[afkmine] ${msg}`)
  })
  hallPacker.attach(client, {
    movement,
    reroller,
    say: (msg) => {
      try { sendChat(client, msg) } catch { /* ignore */ }
    }
  })
  attachChatCommands(client, {
    log,
    movement,
    settings,
    inventory,
    autoEat,
    raidFarmer,
    reroller,
    afkMiner,
    hallPacker,
    actions: dashboard.actions,
    onReply: (msg) => dashboard.note('[cmd] ' + msg)
  })
  attachAutoRespawn(client, syncOpts)
  attachChatLog(client, { log, projectRoot: __dirname })
  attachSkinCapture(client, { log, projectRoot: __dirname })
  attachSkinHotSwap(client, {
    log,
    projectRoot: __dirname,
    profile: process.env.AUTH_PROFILE || username,
    settings,
    onLiveSkinApplied ({ reason, captureKey }) {
      if (!liveSoftReconnectEnabled()) return
      if (!['chat', 'swap.signal', 'queued'].includes(reason)) return
      const delay = Number(process.env.SKIN_LIVE_RECONNECT_DELAY_MS || 600)
      log(`Skin "${captureKey}" — disconnect in ${delay}ms, then fast reconnect (SKIN_LIVE_RECONNECT_MS)`)
      setTimeout(() => forceReconnect('skin-live'), delay)
    }
  })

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
    dashboard.note('Joined')
    touchActivity()
  })

  client.on('spawn', () => {
    log('Spawned in world')
    dashboard.note('Spawned')
    reconnectPolicy.resetAttempts()
    touchActivity()
    sessionWatchdog = watchdog
    watchdog.start()
  })

  client.on('heartbeat', () => {
    touchActivity()
  })

  for (const ev of ['set_time', 'network_stack_latency', 'update_attributes', 'mob_effect', 'move_entity_delta', 'move_entity_absolute']) {
    client.on(ev, touchActivity)
  }

  client.on('text', () => {
    touchActivity()
  })

  client.on('kick', (packet) => {
    const reason = packet.reason || packet.message || packet
    log('Kicked:', reason)
    dashboard.note(`Kicked: ${reason}`)
    dashboard.markDisconnect(`Kicked: ${reason}`)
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

  const current = client
  current.on('close', () => {
    log('Connection closed')
    dashboard.note('Connection closed')
    dashboard.markDisconnect('Connection closed', { fallback: true })
    sessionWatchdog?.stop()
    sessionWatchdog = null
    if (client === current) client = null
    if (suppressReconnect) {
      suppressReconnect = false
      log('Auto-reconnect suppressed for this disconnect')
      return
    }
    if (!intentionalClose && !holdReconnect && desired.get() === 'running') scheduleReconnect('close')
  })
}

function haltSession () {
  clearReconnectTimer()
  sessionWatchdog?.stop()
  sessionWatchdog = null
  if (!client) {
    dashboard.setStatus('offline')
    return Promise.resolve()
  }
  holdReconnect = true
  const current = client
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      holdReconnect = false
      intentionalClose = false
      if (client === current) client = null
      dashboard.setStatus('offline')
      resolve()
    }
    current.once('close', finish)
    setTimeout(finish, 4000)
    intentionalClose = true
    try {
      current.disconnect('Stopped from dashboard')
    } catch {
      try { current.close() } catch { finish() }
    }
  })
}

function startBot () {
  desired.set('running')
  if (client) return Promise.resolve()
  return connect().catch((err) => {
    log('Connect failed:', err.message)
  })
}

function stopBot () {
  desired.set('stopped')
  clearRerollJob(__dirname)
  hallPacker.pauseByUser()
  return haltSession()
}

async function restartBot () {
  desired.set('running')
  await haltSession()
  return startBot()
}

attachGracefulShutdown({
  getClient: () => client,
  log,
  setIntentionalClose: (v) => { intentionalClose = v },
  clearReconnectTimer,
  onShutdown: () => {
    watchdog.stop()
    void orchestrator.shutdownAll()
    dashboardServer?.close()
    closeLog()
  }
})

if (desired.get() === 'running') {
  connect().catch((err) => log('Connect failed:', err.message))
} else {
  log('Dashboard is up. The bot stays stopped until you press Start.')
  dashboard.setStatus('offline')
}
