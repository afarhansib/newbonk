'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const PACK_TIMEOUT_MS = 60000
const INFO_WAIT_MS = 8000
const STACK_WAIT_MS = 10000

function asNumber (value) {
  if (Array.isArray(value)) {
    const parts = value.map((part) => asNumber(part))
    if (parts.length === 2) return parts[0] * 2 ** 32 + parts[1]
    return parts[0] || 0
  }
  if (typeof value === 'bigint') return Number(value)
  if (value && typeof value.valueOf === 'function') {
    const raw = value.valueOf()
    if (typeof raw === 'bigint' || typeof raw === 'number') return Number(raw)
  }
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function uuidText (value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (Buffer.isBuffer(value)) {
    const hex = value.toString('hex')
    if (hex.length === 32) {
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    }
  }
  return String(value)
}

/** Id the real 1.26.60 client puts in the download request: content identity, then version. */
function downloadId (pack) {
  const id = String(pack.content_identity || '').trim() || uuidText(pack.uuid)
  const version = String(pack.version || '')
  return version ? `${id}_${version}` : id
}

function packId (pack) {
  return downloadId(pack)
}

function looksLikeZip (buffer) {
  return buffer && buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b
}

function decodeKey (contentKey) {
  const text = String(contentKey || '').trim()
  if (!text) return null
  const decoded = Buffer.from(text, 'base64')
  if (decoded.length === 16 || decoded.length === 32) return decoded
  if (text.length === 16 || text.length === 32) return Buffer.from(text)
  return null
}

function decryptCfb8 (data, key, iv) {
  const algorithm = key.length === 16 ? 'aes-128-ecb' : 'aes-256-ecb'
  const cipher = crypto.createDecipheriv(algorithm, key, null)
  cipher.setAutoPadding(false)
  const out = Buffer.alloc(data.length)
  let register = Buffer.from(iv)
  for (let i = 0; i < data.length; i++) {
    const encrypted = cipher.update(register)
    out[i] = data[i] ^ encrypted[0]
    register = Buffer.concat([register.subarray(1), Buffer.from([data[i]])])
  }
  return out
}

function unlockPack (buffer, contentKey) {
  if (looksLikeZip(buffer)) return buffer
  const key = decodeKey(contentKey)
  if (!key) return buffer
  const direct = decryptCfb8(buffer, key, Buffer.alloc(16))
  if (looksLikeZip(direct)) return direct
  if (buffer.length > 16) {
    const split = decryptCfb8(buffer.subarray(16), key, buffer.subarray(0, 16))
    if (looksLikeZip(split)) return split
  }
  return buffer
}

function bufferFrom (value) {
  if (Buffer.isBuffer(value)) return value
  if (value == null) return Buffer.alloc(0)
  return Buffer.from(value)
}

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function reply (client, status, name, ids) {
  client.write('resource_pack_client_response', {
    response_status: status,
    response_status_name: name,
    resourcepackids: ids || []
  })
}

function alive (client) {
  return !client._closed && client.status !== 0
}

function collectPack (client, info, pack, log) {
  const count = Math.max(1, asNumber(info.chunk_count) || 1)
  const chunks = new Array(count)
  let got = 0
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => finish(null), PACK_TIMEOUT_MS)
    function finish (buffer) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      client.removeListener('resource_pack_chunk_data', onChunk)
      client.removeListener('close', onClose)
      if (!buffer) {
        log(`Resource pack ${info.pack_id} stopped at ${got}/${count} chunks`)
        resolve(null)
        return
      }
      const body = unlockPack(buffer, pack.content_key)
      if (!looksLikeZip(body)) {
        log(`Resource pack ${info.pack_id} was not a zip (${body.length} bytes)`)
        resolve(null)
        return
      }
      log(`Resource pack ${info.pack_id} (${body.length} bytes)`)
      resolve(body)
    }
    function onClose () { finish(null) }
    function onChunk (chunk) {
      if (String(chunk.pack_id || '') !== String(info.pack_id)) return
      const index = asNumber(chunk.chunk_index)
      if (index < 0 || index >= count || chunks[index]) return
      chunks[index] = bufferFrom(chunk.payload)
      got++
      if (got >= count) finish(Buffer.concat(chunks))
    }
    client.on('resource_pack_chunk_data', onChunk)
    client.on('close', onClose)
    for (let index = 0; index < count; index++) {
      client.queue('resource_pack_chunk_request', { pack_id: info.pack_id, chunk_index: index })
    }
  })
}

async function downloadChunked (client, packs, log) {
  const wanted = new Map()
  for (const pack of packs) wanted.set(downloadId(pack), pack)
  const ids = [...wanted.keys()].sort()
  const pending = new Map()
  let closed = false
  const onInfo = (info) => {
    const id = String(info.pack_id || '')
    if (!wanted.has(id) || pending.has(id)) return
    pending.set(id, collectPack(client, info, wanted.get(id), log))
  }
  const onClose = () => { closed = true }
  client.on('resource_pack_data_info', onInfo)
  client.on('close', onClose)
  try {
    reply(client, 'send_packs', 'downloading', ids)
    log(`Asked for ${ids.length} resource pack(s)`)
    const started = Date.now()
    while (!closed && pending.size < ids.length && Date.now() - started < INFO_WAIT_MS) {
      await sleep(50)
    }
    if (closed) {
      log('Connection closed while resource packs were starting')
      return []
    }
    if (!pending.size) {
      log('Server did not start sending resource packs')
      return []
    }
    if (pending.size < ids.length) log(`Only ${pending.size} of ${ids.length} resource packs started`)
    const saved = []
    for (const [id, promise] of pending) {
      const body = await promise
      if (body) saved.push({ id, body })
    }
    return saved
  } finally {
    client.removeListener('resource_pack_data_info', onInfo)
    client.removeListener('close', onClose)
  }
}

function waitFor (client, event, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => done(null), ms)
    function done (packet) {
      clearTimeout(timer)
      client.removeListener(event, onEvent)
      client.removeListener('close', onClose)
      resolve(packet)
    }
    function onEvent (packet) { done(packet) }
    function onClose () { done(null) }
    client.on(event, onEvent)
    client.on('close', onClose)
  })
}

function finishLogin (client) {
  client.queue('client_cache_status', { enabled: false })
  setTimeout(() => {
    if (!alive(client)) return
    client.queue('request_chunk_radius', { chunk_radius: client.viewDistance || 10 })
  }, 500)
}

function packFile (directory, id) {
  const safe = String(id || 'pack').replace(/[^a-z0-9._-]+/gi, '_')
  return path.join(directory, `${safe}.zip`)
}

function readCached (directory, id) {
  if (!directory) return null
  try {
    const body = fs.readFileSync(packFile(directory, id))
    return looksLikeZip(body) ? body : null
  } catch {
    return null
  }
}

function savePacks (directory, packs, log) {
  if (!directory || !packs.length) return
  fs.mkdirSync(directory, { recursive: true })
  for (const pack of packs) {
    const file = packFile(directory, pack.id)
    fs.writeFileSync(file, pack.body)
    log(`Saved ${file}`)
  }
}

async function downloadUrls (packs, log) {
  const bodies = []
  for (const pack of packs) {
    try {
      const response = await fetch(pack.cdn_url, { signal: AbortSignal.timeout(PACK_TIMEOUT_MS) })
      if (!response.ok) throw new Error(`pack URL ${response.status}`)
      const body = unlockPack(Buffer.from(await response.arrayBuffer()), pack.content_key)
      if (looksLikeZip(body)) bodies.push(body)
      else log(`Resource pack ${downloadId(pack)} from URL was not a zip`)
    } catch (err) {
      log(`Resource pack URL failed (${downloadId(pack)}): ${err.message}`)
    }
  }
  return bodies
}

async function receivePacks (client, packet, previous, log, onPacks, directory) {
  const packs = packet.texture_packs || []
  const remote = packs.filter((pack) => pack && pack.cdn_url)
  const chunked = packs.filter((pack) => pack && !pack.cdn_url && asNumber(pack.size) > 0)
  const cached = []
  const missing = []
  for (const pack of chunked) {
    const id = downloadId(pack)
    const body = readCached(directory, id)
    if (body) cached.push({ id, body })
    else missing.push(pack)
  }
  log(`Server resource packs: ${packs.length} (${missing.length} to download, ${cached.length} cached, ${remote.length} by URL)`)
  if (!chunked.length) {
    const urls = await downloadUrls(remote, log)
    if (urls.length) onPacks?.(urls)
    for (const listener of previous) listener(packet)
    return
  }

  try {
    const files = missing.length ? await downloadChunked(client, missing, log) : []
    const zips = [
      ...await downloadUrls(remote, log),
      ...cached.map((pack) => pack.body),
      ...files.map((pack) => pack.body)
    ]
    savePacks(directory, files, log)
    if (cached.length && !missing.length) log('Resource packs unchanged, using cache')
    if (zips.length) {
      log(`Resource packs ready: ${zips.length}`)
      onPacks?.(zips)
    }
  } catch (err) {
    log('Resource pack download failed:', err.message)
  }

  if (!alive(client)) return
  const stack = waitFor(client, 'resource_pack_stack', STACK_WAIT_MS)
  reply(client, 'have_all_packs', 'downloadingfinished', [])
  const stackPacket = await stack
  if (!alive(client)) return
  if (!stackPacket) log('Server did not send the resource pack stack')
  reply(client, 'completed', 'resourcepackstackfinished', [])
  finishLogin(client)
}

/**
 * Replace bedrock-protocol's immediate "packs finished" reply with the same
 * exchange a 1.26.60 client uses: downloading, chunks, downloadingfinished, then
 * resourcepackstackfinished.
 */
function attachResourcePackDownload (client, { log = console.log, onPacks, directory } = {}) {
  client.setMaxListeners(32)
  const tryArm = () => {
    if (client._packDownloadArmed) return
    const previous = client.listeners('resource_packs_info').slice()
    if (!previous.length) return
    client.removeAllListeners('resource_packs_info')
    client._packDownloadArmed = true
    client.on('resource_packs_info', (packet) => {
      receivePacks(client, packet, previous, log, onPacks, directory).catch((err) => {
        log('Resource pack download failed:', err.message)
      })
    })
  }
  tryArm()
  client.on('connect_allowed', tryArm)
}

module.exports = { attachResourcePackDownload, packId, downloadId, unlockPack, looksLikeZip }
