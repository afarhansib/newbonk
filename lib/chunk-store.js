'use strict'

const fs = require('fs')
const path = require('path')
const { EMPTY, blockKind, blockRgb } = require('./block-colors')
const { columnIndex, decodeChunkSurface, decodeOneSubChunk, surfaceFromSubs } = require('./chunk-decode')

const MAGIC = Buffer.from('NBK2')

function keyOf (dimension, cx, cz) {
  return `${dimension}:${cx}:${cz}`
}

function clampByte (value) {
  if (value < 0) return 0
  if (value > 255) return 255
  return value
}

function shade (rgb, delta) {
  const factor = delta > 1 ? 1.16 : delta < -1 ? 0.78 : 1
  return rgb.map((channel) => clampByte(Math.round(channel * factor)))
}

function createChunkStore ({ directory = '', log = () => {} } = {}) {
  const memory = new Map()
  let seed = ''
  let revision = 0
  let revTimer = null
  let loggedError = false
  let loggedSamples = 0
  let loggedShape = false
  let loggedCount = 0

  function bump () {
    if (revTimer) return
    revTimer = setTimeout(() => {
      revTimer = null
      revision += 1
    }, 400)
    if (typeof revTimer.unref === 'function') revTimer.unref()
  }

  function folder () {
    const safeSeed = String(seed || 'pending').replace(/[^a-z0-9._-]+/gi, '_')
    return path.join(directory, safeSeed)
  }

  function fileOf (dimension, cx, cz) {
    return path.join(folder(), String(dimension), `${cx}_${cz}.bin`)
  }

  function setSeed (next) {
    const value = String(next || '')
    if (!value || value === '0' || value === seed) return
    seed = value
    for (const column of memory.values()) write(column)
  }

  function write (column) {
    if (!directory) return
    const file = fileOf(column.dimension, column.cx, column.cz)
    const body = Buffer.alloc(4 + 256 * 7)
    MAGIC.copy(body, 0)
    for (let i = 0; i < 256; i++) {
      const at = 4 + i * 7
      body.writeUInt32LE(column.state[i] >>> 0, at)
      body.writeInt16LE(column.height[i], at + 4)
      body.writeUInt8(column.water[i], at + 6)
    }
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, body)
    } catch (err) {
      if (!loggedError) {
        loggedError = true
        log('Terrain cache write failed:', err.message)
      }
    }
  }

  function readFile (dimension, cx, cz) {
    if (!directory || !seed) return null
    try {
      const body = fs.readFileSync(fileOf(dimension, cx, cz))
      if (body.length < 4 + 256 * 7 || !body.subarray(0, 4).equals(MAGIC)) return null
      const state = new Uint32Array(256)
      const height = new Int16Array(256)
      const water = new Uint8Array(256)
      for (let i = 0; i < 256; i++) {
        const at = 4 + i * 7
        state[i] = body.readUInt32LE(at)
        height[i] = body.readInt16LE(at + 4)
        water[i] = body.readUInt8(at + 6)
      }
      return { dimension, cx, cz, state, height, water }
    } catch {
      return null
    }
  }

  function remember (column) {
    memory.set(keyOf(column.dimension, column.cx, column.cz), column)
    write(column)
    bump()
  }

  function get (dimension, cx, cz) {
    const key = keyOf(dimension, cx, cz)
    const found = memory.get(key)
    if (found) return found
    const disk = readFile(dimension, cx, cz)
    if (!disk) return null
    memory.set(key, disk)
    return disk
  }

  function blankColumn (dimension, cx, cz) {
    const state = new Uint32Array(256)
    const height = new Int16Array(256)
    const water = new Uint8Array(256)
    state.fill(EMPTY >>> 0)
    height.fill(-32768)
    return { dimension, cx, cz, subs: new Map(), state, height, water }
  }

  function rebuild (column) {
    const surface = surfaceFromSubs(column.subs)
    column.state = surface.state
    column.height = surface.height
    column.water = surface.water
    remember(column)
    return surface
  }

  function describe (column) {
    let solid = 0
    const names = []
    const { blockName } = require('./block-colors')
    for (let i = 0; i < 256; i++) {
      if (column.state[i] === EMPTY) continue
      solid += 1
      if (names.length < 4) {
        const name = blockName(column.state[i]) || `#${column.state[i]}`
        if (!names.includes(name)) names.push(name)
      }
    }
    return { solid, names }
  }

  function addSubChunk (dimension, cx, cz, subY, blocks) {
    if (!Number.isInteger(cx) || !Number.isInteger(cz) || !Number.isInteger(subY)) return
    const key = keyOf(dimension, cx, cz)
    let column = memory.get(key)
    if (!column || !column.subs) {
      column = blankColumn(dimension, cx, cz)
      if (memory.has(key)) {
        const previous = memory.get(key)
        column.state = previous.state
        column.height = previous.height
        column.water = previous.water
      }
    }
    if (blocks) column.subs.set(subY, blocks)
    rebuild(column)
    if (loggedSamples < 3) {
      loggedSamples += 1
      const info = describe(column)
      log(`Terrain chunk ${cx},${cz}: ${info.solid} columns, ${info.names.join(', ') || 'empty'}`)
    } else if (memory.size >= loggedCount + 200) {
      loggedCount = memory.size
      log(`Terrain cache: ${memory.size} chunks`)
    }
  }

  function ingest (packet) {
    try {
      const payload = packet.payload
      if (!loggedShape) {
        loggedShape = true
        const length = payload && payload.length != null ? payload.length : -1
        log(`Terrain packet sub=${packet.sub_chunk_count} highest=${packet.highest_subchunk_count} bytes=${length} blobs=${(packet.blobs || []).length} cache=${packet.cache_enabled}`)
      }
      const decoded = decodeChunkSurface(payload, packet.sub_chunk_count)
      if (!decoded) return
      const column = {
        dimension: Number(packet.dimension) || 0,
        cx: Number(packet.x),
        cz: Number(packet.z),
        state: decoded.state,
        height: decoded.height,
        water: decoded.water
      }
      if (!Number.isInteger(column.cx) || !Number.isInteger(column.cz)) return
      remember(column)
      if (loggedSamples < 3) {
        loggedSamples += 1
        let solid = 0
        const names = []
        const { blockName } = require('./block-colors')
        for (let i = 0; i < 256; i++) {
          if (decoded.state[i] === EMPTY) continue
          solid += 1
          if (names.length < 4) {
            const name = blockName(decoded.state[i]) || `#${decoded.state[i]}`
            if (!names.includes(name)) names.push(name)
          }
        }
        log(`Terrain chunk ${column.cx},${column.cz}: ${solid} columns, ${names.join(', ') || 'empty'}`)
      } else if (memory.size === 50 || memory.size % 200 === 0) {
        log(`Terrain cache: ${memory.size} chunks`)
      }
    } catch (err) {
      if (!loggedError) {
        loggedError = true
        const length = packet.payload ? packet.payload.length : 0
        log(`Terrain decode failed at ${packet.x},${packet.z}: ${err.message} (${length} bytes, ${packet.sub_chunk_count} subchunks)`)
      }
    }
  }

  function paintBlock (dimension, x, y, z, runtimeId, layer) {
    if (Number(layer) > 0) return
    const cx = Math.floor(Number(x) / 16)
    const cz = Math.floor(Number(z) / 16)
    const column = memory.get(keyOf(dimension, cx, cz))
    if (!column) return
    const lx = Number(x) - cx * 16
    const lz = Number(z) - cz * 16
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return
    const cell = columnIndex(lx, lz)
    const worldY = Number(y)
    const kind = blockKind(runtimeId)
    const id = Number(runtimeId)
    if (!Number.isInteger(worldY) || !Number.isInteger(id)) return
    if (kind === 'sky' || kind === 'plant') {
      if (worldY === column.height[cell]) {
        column.state[cell] = EMPTY
        column.water[cell] = 0
        remember(column)
      }
      return
    }
    if (kind === 'water') {
      if (column.state[cell] !== EMPTY && worldY > column.height[cell]) {
        column.water[cell] = 1
        remember(column)
      } else if (column.state[cell] === EMPTY) {
        if (!Number.isInteger(id) || id < 0) return
        column.state[cell] = id >>> 0
        column.height[cell] = worldY
        column.water[cell] = 0
        remember(column)
      }
      return
    }
    if (worldY >= column.height[cell]) {
      if (!Number.isInteger(id) || id < 0) return
      column.state[cell] = id >>> 0
      column.height[cell] = worldY
      column.water[cell] = 0
      remember(column)
    }
  }

  function image (dimension, cx, cz, sx, sz) {
    const header = Buffer.alloc(16)
    header.writeInt32LE(cx, 0)
    header.writeInt32LE(cz, 4)
    header.writeInt32LE(sx, 8)
    header.writeInt32LE(sz, 12)
    const chunks = []
    for (let dz = 0; dz < sz; dz++) {
      for (let dx = 0; dx < sx; dx++) {
        const column = get(dimension, cx + dx, cz + dz)
        if (!column) {
          chunks.push(Buffer.from([0]))
          continue
        }
        const body = Buffer.alloc(1 + 256 * 4)
        body[0] = 1
        for (let z = 0; z < 16; z++) {
          for (let x = 0; x < 16; x++) {
            const cell = columnIndex(x, z)
            const at = 1 + cell * 4
            const block = column.state[cell]
            if (block === EMPTY) continue
            const north = z > 0 ? column.height[columnIndex(x, z - 1)] : column.height[cell]
            const delta = north === -32768 ? 0 : column.height[cell] - north
            const rgb = shade(blockRgb(block, column.water[cell] === 1), delta)
            body[at] = rgb[0]
            body[at + 1] = rgb[1]
            body[at + 2] = rgb[2]
            body[at + 3] = 255
          }
        }
        chunks.push(body)
      }
    }
    return Buffer.concat([header, ...chunks])
  }

  function ingestSubChunk (dimension, cx, cz, subY, payload) {
    try {
      const decoded = decodeOneSubChunk(payload, subY)
      const index = decoded && Number.isInteger(decoded.index) ? decoded.index : subY
      addSubChunk(Number(dimension) || 0, Number(cx), Number(cz), index, decoded && decoded.blocks)
    } catch (err) {
      if (!loggedError) {
        loggedError = true
        if (Buffer.isBuffer(payload) && directory) {
          try {
            fs.mkdirSync(directory, { recursive: true })
            fs.writeFileSync(path.join(directory, 'sample-subchunk.bin'), payload)
          } catch { /* the log line still explains the failure */ }
        }
        const sample = Buffer.isBuffer(payload) ? payload.subarray(0, 24).toString('hex') : ''
        log(`Terrain section failed at ${cx},${cz} y=${subY}: ${err.message} ${sample}`)
      }
    }
  }

  return {
    setSeed,
    ingest,
    ingestSubChunk,
    paintBlock,
    image,
    get revision () { return revision }
  }
}

module.exports = { createChunkStore }
