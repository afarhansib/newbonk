#!/usr/bin/env node
'use strict'

/**
 * MITM relay for studying villager trading packets.
 *
 * Your game client connects to this relay; the relay connects upstream to the BDS
 * (Nethernet + HTTP signalling, like the bot). Trade / villager / interaction packets
 * are printed and appended to data/trade-sniff/<timestamp>.jsonl
 *
 * Listen modes (LISTEN_MODE):
 *   http   (default) Nethernet with BDS-style HTTP signalling on TCP LISTEN_PORT —
 *          add it in the game as a normal server (host + port)
 *   lan    Nethernet LAN discovery on UDP 7551 (conflicts with a local BDS, which always binds 7551)
 *   raknet legacy RakNet on UDP LISTEN_PORT
 *
 * Env (in addition to .env):
 *   SNIFF_HOST / SNIFF_PORT      upstream server (default: HOST / PORT from .env)
 *   SNIFF_TRANSPORT              upstream transport (default: TRANSPORT from .env, else nethernet)
 *   LISTEN_MODE                  http | lan | raknet (default http)
 *   LISTEN_HOST / LISTEN_PORT    relay bind address (default 0.0.0.0:19140)
 *   SNIFF_PROFILE                MSA token cache under data/profiles/<name> (default relay)
 *   SNIFF_ALL=1                  also log every other packet name (no params)
 *
 * Resource-pack packets are always logged. The client's original
 * resource_pack_client_response bytes are forwarded unchanged and written out,
 * so the capture is the real client's packet rather than a re-encoded one.
 */

const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const path = require('path')
const { Relay } = require('bedrock-protocol')
const { varint: [readVarInt] } = require('protodef').types
const { NethernetServer } = require('bedrock-protocol/src/nethernet')
const { SignalStructure, SignalType } = require('nethernet')
const { attachIdentity } = require('nethernet/src/identity')
const nbt = require('prismarine-nbt')
const { loadDotEnv } = require('../lib/load-env')
const { fetchServerInfo } = require('../lib/fetch-server-info')
const { resolveBedrockVersion } = require('../lib/resolve-version')
const { attachHttpNethernetSignalling, waitForIce } = require('../lib/http-nethernet-signalling')

loadDotEnv()

const projectRoot = path.join(__dirname, '..')
const upHost = process.env.SNIFF_HOST || process.env.HOST || '127.0.0.1'
const upPort = Number(process.env.SNIFF_PORT || process.env.PORT || 19132)
const upTransport = (process.env.SNIFF_TRANSPORT || process.env.TRANSPORT || 'nethernet').toLowerCase()
const listenMode = (process.env.LISTEN_MODE || 'http').toLowerCase()
const listenHost = process.env.LISTEN_HOST || '0.0.0.0'
const listenPort = Number(process.env.LISTEN_PORT || 19140)
const profile = process.env.SNIFF_PROFILE || 'relay'
const sniffAll = process.env.SNIFF_ALL === '1'
const sniffAuth = process.env.SNIFF_AUTH === '1'

const profilesFolder = path.join(projectRoot, 'data', 'profiles', profile)
fs.mkdirSync(profilesFolder, { recursive: true })

const outDir = path.join(projectRoot, 'data', 'trade-sniff')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`)
const out = fs.createWriteStream(outFile, { flags: 'a' })

const CLIENTBOUND_ALWAYS = new Set([
  'update_trade', 'container_open', 'container_close', 'inventory_content',
  'inventory_slot', 'item_stack_response', 'update_block', 'player_skin'
])
const SERVERBOUND_ALWAYS = new Set([
  'inventory_transaction', 'interact', 'container_close', 'item_stack_request',
  'player_action', 'complete_trade', 'player_skin'
])
const VILLAGER_ENTITY_PACKETS = new Set([
  'set_entity_data', 'entity_event', 'remove_entity', 'mob_equipment', 'mob_armor_equipment'
])
const NOISY = new Set([
  'level_chunk', 'subchunk', 'network_chunk_publisher_update', 'move_entity_delta', 'move_entity',
  'set_entity_motion', 'player_auth_input', 'set_time', 'network_stack_latency', 'level_sound_event',
  'update_attributes', 'block_entity_data', 'level_event', 'tick_sync', 'animate', 'sound_event',
  'update_subchunk_blocks', 'client_cache_blob_status', 'client_cache_miss_response'
])

const PACK_BY_ID = new Map([
  [0x06, 'resource_packs_info'],
  [0x07, 'resource_pack_stack'],
  [0x08, 'resource_pack_client_response'],
  [0x52, 'resource_pack_data_info'],
  [0x53, 'resource_pack_chunk_data'],
  [0x54, 'resource_pack_chunk_request'],
  [0x154, 'resource_packs_ready_for_validation']
])
const PACK_NAMES = new Set(PACK_BY_ID.values())

const villagers = new Map() // runtime id (string) -> entity_type

function packetId (packet) {
  try { return readVarInt(packet, 0).value } catch { return null }
}

function hexOf (packet, limit) {
  const hex = packet.subarray(0, limit).toString('hex')
  return packet.length > limit ? `${hex}… (${packet.length} bytes)` : hex
}

/** Read the response the way a varint-then-string layout would, without trusting the schema. */
function walkClientResponse (packet) {
  let offset = readVarInt(packet, 0).size
  const lines = []
  const takeVarint = () => {
    const part = readVarInt(packet, offset)
    offset += part.size
    return part.value
  }
  const takeString = () => {
    const length = takeVarint()
    const text = packet.subarray(offset, offset + length).toString('utf8')
    offset += length
    return text
  }
  lines.push(`varint ${takeVarint()}`)
  lines.push(`string ${JSON.stringify(takeString())}`)
  if (offset < packet.length) {
    const count = takeVarint()
    lines.push(`varint ${count}`)
    for (let i = 0; i < count && i < 32 && offset < packet.length; i++) {
      lines.push(`string ${JSON.stringify(takeString())}`)
    }
  }
  if (offset !== packet.length) lines.push(`${packet.length - offset} byte(s) unread`)
  return lines
}

function printPack (dir, name, params) {
  if (name === 'resource_packs_info') {
    const packs = params.texture_packs || []
    console.log(`  ${packs.length} pack(s), must_accept=${params.must_accept}`)
    for (const pack of packs) {
      console.log(`  ${pack.uuid}_${pack.version} size=${pack.size} key=${pack.content_key ? 'yes' : 'no'} url=${pack.cdn_url || 'none'}`)
    }
    return
  }
  if (name === 'resource_pack_client_response') {
    console.log(`  parsed status=${params.response_status} name=${JSON.stringify(params.response_status_name)} ids=${JSON.stringify(params.resourcepackids || [])}`)
    return
  }
  if (name === 'resource_pack_stack') {
    const packs = params.resource_packs || []
    console.log(`  stack ${packs.length} pack(s) game=${JSON.stringify(params.game_version)}`)
    return
  }
  if (name === 'resource_pack_data_info') {
    console.log(`  data info ${params.pack_id} chunks=${params.chunk_count} max=${params.max_chunk_size} size=${params.size} type=${params.pack_type}`)
    return
  }
  if (name === 'resource_pack_chunk_data') {
    const bytes = params.payload?.length ?? params.payload?.data?.length
    console.log(`  chunk ${params.pack_id} #${params.chunk_index} ${bytes ?? '?'} bytes`)
    return
  }
  if (name === 'resource_pack_chunk_request') {
    console.log(`  request ${params.pack_id} #${params.chunk_index}`)
  }
}

function onPackWire (dir, packet) {
  const name = PACK_BY_ID.get(packetId(packet))
  if (!name) return false
  console.log(`${ts()} ${dir} ${name} (${packet.length} bytes)`)
  if (name === 'resource_pack_chunk_data') {
    record(dir, name, { bytes: packet.length, head: hexOf(packet, 48) })
    return true
  }
  console.log(`  wire ${hexOf(packet, name === 'resource_pack_client_response' ? packet.length : 600)}`)
  if (name === 'resource_pack_client_response') {
    try {
      for (const line of walkClientResponse(packet)) console.log(`  walk ${line}`)
    } catch (err) {
      console.log(`  walk stopped: ${err.message}`)
    }
  }
  record(dir, name, { hex: packet.toString('hex') })
  return true
}

function jsonReplacer (key, value) {
  if (typeof value === 'bigint') return value.toString()
  if (value && value.type === 'Buffer' && Array.isArray(value.data)) {
    const hex = Buffer.from(value.data).toString('hex')
    return hex.length > 256 ? `<buffer ${value.data.length}b ${hex.slice(0, 256)}…>` : `<buffer ${hex}>`
  }
  return value
}

function record (dir, name, params, extra) {
  const entry = { t: Date.now(), dir, name, ...extra, params }
  out.write(JSON.stringify(entry, jsonReplacer) + '\n')
}

function ts () {
  return new Date().toISOString().slice(11, 23)
}

function entityIdOf (params) {
  const id = params.runtime_entity_id ?? params.runtime_id ?? params.entity_id_self ?? params.target_entity_id
  return id == null ? null : String(id)
}

function summarizeItem (item) {
  if (!item) return null
  const name = String(item.Name || item.name || '?').replace(/^minecraft:/, '')
  const count = item.Count ?? item.count ?? 1
  const ench = item.tag?.ench || item.tag?.StoredEnchantments || item.tag?.Enchantments
  const enchText = Array.isArray(ench) && ench.length
    ? ' [' + ench.map((e) => `${e.id}:${e.lvl}`).join(', ') + ']'
    : ''
  return `${count}x ${name}${enchText}`
}

function printTrades (params) {
  let offers
  try {
    offers = nbt.simplify(params.offers)
  } catch (err) {
    console.log(`  (could not simplify offers NBT: ${err.message})`)
    return
  }
  const recipes = offers?.Recipes || []
  console.log(`  villager=${params.villager_unique_id} tier=${params.trade_tier} name="${params.display_name}" recipes=${recipes.length}`)
  recipes.forEach((r, i) => {
    const cost = [summarizeItem(r.buyA), summarizeItem(r.buyB)].filter(Boolean).join(' + ')
    console.log(`  #${i} tier${r.tier ?? '?'} ${cost} -> ${summarizeItem(r.sell)}  (uses ${r.uses ?? 0}/${r.maxUses ?? '?'})`)
  })
}

function hasPlayerAction (params) {
  if (Array.isArray(params.block_action) && params.block_action.length) return true
  if (params.item_stack_request) return true
  const tx = params.transaction
  return Boolean(tx && ((tx.actions && tx.actions.length) || tx.data))
}

function onClientbound ({ name, params }) {
  if (PACK_NAMES.has(name)) {
    printPack('S->C', name, params)
    if (name !== 'resource_pack_chunk_data') record('S->C', name, params)
    return
  }

  if (name === 'add_entity' && /villager/.test(params.entity_type)) {
    villagers.set(String(params.runtime_id), params.entity_type)
    console.log(`${ts()} S->C add_entity ${params.entity_type} runtime=${params.runtime_id} unique=${params.unique_id}`)
    record('S->C', name, params)
    return
  }

  if (name === 'update_trade') {
    console.log(`${ts()} S->C update_trade`)
    printTrades(params)
    record('S->C', name, params, { offersSimplified: safeSimplify(params.offers) })
    return
  }

  if (CLIENTBOUND_ALWAYS.has(name)) {
    console.log(`${ts()} S->C ${name}`)
    record('S->C', name, params)
    return
  }

  if (VILLAGER_ENTITY_PACKETS.has(name)) {
    const id = entityIdOf(params)
    if (id && villagers.has(id)) {
      console.log(`${ts()} S->C ${name} (villager ${id})`)
      record('S->C', name, params)
      if (name === 'remove_entity') villagers.delete(id)
    }
    return
  }

  if (sniffAll && !NOISY.has(name)) {
    console.log(`${ts()} S->C ${name}`)
  }
}

function onServerbound ({ name, params }) {
  if (PACK_NAMES.has(name)) {
    printPack('C->S', name, params)
    record('C->S', name, params)
    return
  }

  if (sniffAuth && name === 'player_auth_input') {
    if ((params.input_data || []).includes('start_jumping')) {
      console.log(`${ts()} C->S player_auth_input (jump!)`)
    }
    record('C->S', name, params)
    return
  }

  if (name === 'player_auth_input') {
    if (hasPlayerAction(params)) {
      console.log(`${ts()} C->S player_auth_input (block_action / transaction / item_stack_request)`)
      record('C->S', name, {
        position: params.position,
        input_data: params.input_data,
        transaction: params.transaction,
        item_stack_request: params.item_stack_request,
        block_action: params.block_action
      })
    }
    return
  }

  if (SERVERBOUND_ALWAYS.has(name)) {
    console.log(`${ts()} C->S ${name}`)
    record('C->S', name, params)
    return
  }

  if (sniffAll && !NOISY.has(name)) {
    console.log(`${ts()} C->S ${name}`)
  }
}

function safeSimplify (tag) {
  try { return nbt.simplify(tag) } catch { return null }
}

class SniffRelay extends Relay {
  async openUpstreamConnection (ds, clientAddr) {
    await super.openUpstreamConnection(ds, clientAddr)
    if (upTransport !== 'nethernet') return
    const upstream = this.upstreams.get(clientAddr.hash)
    upstream?.prependOnceListener('session', () => {
      attachHttpNethernetSignalling(upstream, `http://${upHost}:${upPort}`)
    })
  }
}

/** Nethernet transport that takes WebRTC offers over HTTP like BDS (GET /v1/join, POST /v1/join/<id>). */
class HttpSignallingServer extends NethernetServer {
  constructor (options, server) {
    super(options, server)
    // Clients send their first packet as soon as ReliableDataChannel opens, before the connection
    // is announced (that waits for both channels) — hold those packets until it is.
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
        console.error(`${ts()} HTTP ${req.method} ${req.url} failed:`, err.message || err)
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
    console.log(`${ts()} HTTP ${req.method} ${url.pathname}`)

    if (req.method === 'GET' && url.pathname === '/v1/join') {
      const info = await fetchServerInfo(upHost, upPort)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ...info, name: `[sniff] ${info.name}` }))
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
      .split(/\r?\n/).filter((line) => line && !line.startsWith('a=identity:')).join('\r\n') + '\r\n'
    const connectionId = crypto.randomBytes(8).readBigUInt64LE()
    const networkId = BigInt(match[1])

    const answered = new Promise((resolve, reject) => {
      const respond = (signal) => {
        if (signal.type === SignalType.ConnectResponse) resolve()
        else if (signal.type === SignalType.ConnectError) reject(new Error(`Nethernet ConnectError ${signal.data}`))
      }
      this.nethernet.handleOffer(new SignalStructure(SignalType.ConnectRequest, connectionId, offer, networkId), respond)
    })
    await answered

    const rtc = this.nethernet.connections.get(connectionId)?.rtcConnection
    if (!rtc) throw new Error('Connection vanished before answer')
    await waitForIce(rtc, AbortSignal.timeout(10000))

    const answer = attachIdentity(rtc.localDescription.sdp, createSelfIdentity())
    record('HTTP', 'join_offer_answer', { networkId: match[1], offer: rawOffer, answer })
    res.writeHead(200, { 'content-type': 'application/sdp' })
    res.end(answer)
  }

  close () {
    this.http?.close()
    super.close()
  }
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
  const signingInput = b64url({ alg: 'ES384', x5u: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }) +
    '.' + b64url({ cpk: { crv, kty, x, y }, exp: now + 60, iat: now })
  const signature = crypto.sign('SHA384', Buffer.from(signingInput), { key: privateKey, dsaEncoding: 'ieee-p1363' })
  return { privateKey, token: `${signingInput}.${signature.toString('base64url')}`, domain: 'self' }
}

function readBody (req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function main () {
  let version = process.env.VERSION
  let protocol
  if (upTransport === 'nethernet') {
    const info = await fetchServerInfo(upHost, upPort)
    console.log(`Upstream ${info.name} — Bedrock ${info.version} (protocol ${info.protocol})`)
    version ||= info.version
    protocol = info.protocol
  }
  version = resolveBedrockVersion(version, protocol)

  const relay = new SniffRelay({
    version,
    host: listenHost,
    port: listenPort,
    transport: listenMode === 'raknet' ? 'raknet' : 'nethernet',
    nethernet: { acceptTimeoutMs: 20000 },
    offline: false,
    omitParseErrors: true,
    profilesFolder,
    motd: { motd: 'trade-sniff relay', levelName: 'trade-sniff' },
    destination: {
      host: upHost,
      port: upPort,
      offline: false,
      transport: upTransport,
      nethernet: upTransport === 'nethernet' ? { networkId: 1n, signalling: 'lan' } : undefined
    },
    onMsaCode (data, ds) {
      console.log('\nMicrosoft sign-in required for the upstream connection:')
      console.log(data.message)
      ds?.disconnect(`Relay needs Microsoft sign-in — check the relay terminal.\n\n${data.message}`)
    }
  })
  if (listenMode === 'http') relay.transportServer = HttpSignallingServer

  relay.on('connect', (player) => {
    console.log(`${ts()} Client connected to relay`)
    const readUpstream = player.readUpstream
    const readPacket = player.readPacket
    player.readUpstream = function (packet) {
      onPackWire('S->C', packet)
      return readUpstream.call(this, packet)
    }
    player.readPacket = function (packet) {
      // Keep the client's original response bytes. Re-encoding them with the
      // library schema would hide the layout we are trying to capture.
      if (this.startRelaying && PACK_BY_ID.has(packetId(packet))) {
        onPackWire('C->S', packet)
        try {
          const des = this.server.deserializer.parsePacketBuffer(packet)
          onServerbound(des.data)
        } catch (err) {
          console.log(`  library parse failed: ${err.message}`)
        }
        if (this.upstream) {
          this.flushUpQueue()
          this.upstream.sendBuffer(packet)
        } else {
          this.upQ.push(packet)
        }
        return
      }
      return readPacket.call(this, packet)
    }
    player.on('clientbound', onClientbound)
    player.on('serverbound', onServerbound)
    player.on('close', () => console.log(`${ts()} Client left relay`))
  })
  relay.on('join', () => console.log(`${ts()} Upstream joined — relaying`))
  relay.on('error', (err) => console.error('Relay error:', err.message || err))

  await relay.listen()
  const listenAddr = {
    http: `http ${listenHost}:${listenPort} (add as server: this machine's IP, port ${listenPort})`,
    lan: `LAN ${listenHost}:7551 (Friends tab → LAN Games)`,
    raknet: `raknet ${listenHost}:${listenPort}`
  }[listenMode]
  console.log(`Relay (Bedrock ${version}) listening on ${listenAddr} -> ${upTransport}://${upHost}:${upPort}`)
  console.log(`Logging to ${path.relative(projectRoot, outFile)}`)
  console.log('Add that address in Minecraft and join with a real client.')
  console.log('Use a different account from the bot. The bot is already on this server.')
  console.log('If this terminal prints a Microsoft sign-in code, finish that, then join again.')

  process.on('SIGINT', () => {
    console.log('\nClosing relay…')
    out.end()
    try { relay.close() } catch { /* ignore */ }
    setTimeout(() => process.exit(0), 300)
  })
}

main().catch((err) => {
  console.error('Fatal:', err.message || err)
  process.exit(1)
})
