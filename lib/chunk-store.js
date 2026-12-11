'use strict'

const fs = require('fs')
const path = require('path')
const { EMPTY, blockKind, blockRgb, blockInfo3D } = require('./block-colors')
const { columnIndex, blockIndex, decodeChunkSurface, decodeOneSubChunk, surfaceFromSubs } = require('./chunk-decode')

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
  const missingDisk = new Set()
  let seed = ''
  let revision = 0
  let revTimer = null
  const dirty = new Set()
  let writeTimer = null
  let loggedError = false
  let loggedSamples = 0
  let loggedShape = false
  let loggedCount = 0

  function bump () {
    if (revTimer) return
    revTimer = setTimeout(() => {
      revTimer = null
      revision += 1
    }, 100)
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
    missingDisk.clear()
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
    const key = keyOf(column.dimension, column.cx, column.cz)
    memory.set(key, column)
    missingDisk.delete(key)
    dirty.add(column)
    if (!writeTimer) {
      writeTimer = setTimeout(() => {
        writeTimer = null
        for (const pending of dirty) write(pending)
        dirty.clear()
      }, 400)
      if (typeof writeTimer.unref === 'function') writeTimer.unref()
    }
    bump()
  }

  function get (dimension, cx, cz) {
    const key = keyOf(dimension, cx, cz)
    const found = memory.get(key)
    if (found) return found
    if (missingDisk.has(key)) return null
    const disk = readFile(dimension, cx, cz)
    if (!disk) {
      missingDisk.add(key)
      return null
    }
    disk.subs = new Map()
    disk.baseHeight = disk.height.slice()
    disk.baseState = disk.state.slice()
    disk.baseWater = disk.water.slice()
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
    const next = surfaceFromSubs(column.subs || new Map())
    if (column.baseHeight && column.subs) {
      for (let i = 0; i < 256; i++) {
        const baseY = column.baseHeight[i]
        if (baseY === -32768) continue
        if (column.subs.has(Math.floor(baseY / 16))) continue
        if (baseY > next.height[i]) {
          next.state[i] = column.baseState[i]
          next.height[i] = baseY
          next.water[i] = column.baseWater[i]
        }
      }
    }
    column.state = next.state
    column.height = next.height
    column.water = next.water
    remember(column)
    return next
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
    let column = get(dimension, cx, cz)
    if (!column) column = blankColumn(dimension, cx, cz)
    if (!column.subs) column.subs = new Map()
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
        water: decoded.water,
        subs: decoded.subs || new Map()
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
      } else if (memory.size >= loggedCount + 200) {
        loggedCount = memory.size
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

  function asHash (value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return null
    return n >>> 0
  }

  function paintSurface (column, lx, lz, worldY, hash) {
    const cell = columnIndex(lx, lz)
    const kind = blockKind(hash)
    const hidden = kind === 'sky' || kind === 'plant'
    if (hidden && worldY !== column.height[cell]) return false
    if (!hidden && worldY < column.height[cell]) return false
    if (hidden) {
      column.state[cell] = EMPTY >>> 0
      column.height[cell] = -32768
      column.water[cell] = 0
    } else {
      column.state[cell] = hash
      column.height[cell] = worldY
      column.water[cell] = kind === 'water' ? 1 : 0
    }
    if (column.baseHeight) {
      column.baseState[cell] = column.state[cell]
      column.baseHeight[cell] = column.height[cell]
      column.baseWater[cell] = column.water[cell]
    }
    remember(column)
    return true
  }

  function paintBlock (dimension, x, y, z, runtimeId, layer) {
    if (Number(layer) > 0) return false
    const cx = Math.floor(Number(x) / 16)
    const cz = Math.floor(Number(z) / 16)
    const column = get(dimension, cx, cz)
    if (!column) return false
    const lx = Number(x) - cx * 16
    const lz = Number(z) - cz * 16
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return false
    const worldY = Math.trunc(Number(y))
    const hash = asHash(runtimeId)
    if (!Number.isInteger(worldY) || hash == null) return false
    const subY = Math.floor(worldY / 16)
    if (column.subs && column.subs.has(subY)) {
      const blocks = column.subs.get(subY)
      const index = blockIndex(lx, worldY - subY * 16, lz)
      if (blocks[index] === hash) return false
      blocks[index] = hash
      rebuild(column)
      return true
    }
    return paintSurface(column, lx, lz, worldY, hash)
  }

  function image (dimension, cx, cz, sx, sz, { skipGlass = false } = {}) {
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
        const surf = skipGlass && column.subs && column.subs.size > 0
          ? surfaceFromSubs(column.subs, { skipGlass: true })
          : column
        const body = Buffer.alloc(1 + 256 * 4)
        body[0] = 1
        for (let z = 0; z < 16; z++) {
          for (let x = 0; x < 16; x++) {
            const cell = columnIndex(x, z)
            const at = 1 + cell * 4
            const block = surf.state[cell]
            if (block === EMPTY) continue
            const north = z > 0 ? surf.height[columnIndex(x, z - 1)] : surf.height[cell]
            const delta = north === -32768 ? 0 : surf.height[cell] - north
            const rgb = shade(blockRgb(block, surf.water[cell] === 1), delta)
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

  function blockAt (dimension, wx, wy, wz) {
    const x = Math.floor(Number(wx))
    const y = Math.trunc(Number(wy))
    const z = Math.floor(Number(wz))
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null
    const cx = Math.floor(x / 16)
    const cz = Math.floor(z / 16)
    const column = get(dimension, cx, cz)
    if (!column) return null
    const lx = x - cx * 16
    const lz = z - cz * 16
    const subY = Math.floor(y / 16)
    const blocks = column.subs && column.subs.get(subY)
    if (blocks) return blocks[blockIndex(lx, y - subY * 16, lz)]
    const cell = columnIndex(lx, lz)
    if (column.height[cell] === y && column.state[cell] !== EMPTY) return column.state[cell]
    return null
  }

  function blockInfoAt (dimension, wx, wy, wz) {
    const id = blockAt(dimension, wx, wy, wz)
    return id == null ? null : blockInfo3D(id)
  }

  function findNearbyBlock (dimension, wx, wy, wz, predicate, radius = 6) {
    const cx = Math.floor(Number(wx))
    const cy = Math.floor(Number(wy))
    const cz = Math.floor(Number(wz))
    let best = null
    let bestDist = Infinity
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const x = cx + dx
          const y = cy + dy
          const z = cz + dz
          const id = blockAt(dimension, x, y, z)
          if (id == null) continue
          const info = blockInfo3D(id)
          if (!predicate(info, x, y, z)) continue
          const d = dx * dx + dy * dy + dz * dz
          if (d < bestDist) {
            bestDist = d
            best = { x, y, z, id, info }
          }
        }
      }
    }
    return best
  }

  // NB3D cube around (x,y,z): 20B header (NB3D, ox, oy, oz, edge),
  // edge³ × 6B (r, g, b, alpha, layer|pattern<<3, nameIdx), then uint16 name table.
  function sectionCube (dimension, x, y, z, size = 32) {
    const edge = Math.max(1, Math.min(128, Number(size) || 32))
    const half = Math.floor(edge / 2)
    const ox = Math.floor(Number(x)) - half
    const oy = Math.trunc(Number(y)) - half
    const oz = Math.floor(Number(z)) - half
    const header = Buffer.alloc(20)
    header.write('NB3D', 0, 'ascii')
    header.writeInt32LE(ox, 4)
    header.writeInt32LE(oy, 8)
    header.writeInt32LE(oz, 12)
    header.writeInt32LE(edge, 16)
    const body = Buffer.alloc(edge * edge * edge * 6)
    const infoCache = new Map()
    const nameMap = new Map()
    const nameBuffers = []

    const cxMin = Math.floor(ox / 16)
    const cxMax = Math.floor((ox + edge - 1) / 16)
    const cxSpan = cxMax - cxMin + 1
    const czMin = Math.floor(oz / 16)
    const czMax = Math.floor((oz + edge - 1) / 16)
    const czSpan = czMax - czMin + 1

    const colGrid = new Array(cxSpan * czSpan)
    for (let cz = czMin; cz <= czMax; cz++) {
      for (let cx = cxMin; cx <= cxMax; cx++) {
        colGrid[(cz - czMin) * cxSpan + (cx - cxMin)] = get(dimension, cx, cz)
      }
    }

    const dxChunk = new Int32Array(edge)
    const dxLocal = new Uint8Array(edge)
    for (let dx = 0; dx < edge; dx++) {
      const wx = ox + dx
      const cx = Math.floor(wx / 16)
      dxChunk[dx] = cx - cxMin
      dxLocal[dx] = wx - cx * 16
    }

    const dzChunk = new Int32Array(edge)
    const dzLocal = new Uint8Array(edge)
    for (let dz = 0; dz < edge; dz++) {
      const wz = oz + dz
      const cz = Math.floor(wz / 16)
      dzChunk[dz] = cz - czMin
      dzLocal[dz] = wz - cz * 16
    }

    const subGrid = new Array(colGrid.length)
    let at = 0
    for (let dy = 0; dy < edge; dy++) {
      const wy = oy + dy
      const subY = Math.floor(wy / 16)
      const ly = wy - subY * 16
      for (let c = 0; c < colGrid.length; c++) {
        const col = colGrid[c]
        subGrid[c] = col && col.subs ? col.subs.get(subY) || null : null
      }
      for (let dz = 0; dz < edge; dz++) {
        const rowBase = dzChunk[dz] * cxSpan
        const lz = dzLocal[dz]
        const zShift = lz << 4
        for (let dx = 0; dx < edge; dx++) {
          const colIdx = rowBase + dxChunk[dx]
          const blocks = subGrid[colIdx]
          let id = null
          if (blocks) {
            id = blocks[(dxLocal[dx] << 8) | zShift | ly]
          } else {
            const col = colGrid[colIdx]
            if (col) {
              const cell = zShift | dxLocal[dx]
              if (col.height[cell] === wy && col.state[cell] !== EMPTY) id = col.state[cell]
            }
          }
          if (id == null) {
            at += 6
            continue
          }
          let cached = infoCache.get(id)
          if (!cached) {
            const info = blockInfo3D(id)
            let nameIdx = 0
            if (info.layer > 0 && info.name) {
              nameIdx = nameMap.get(info.name) || 0
              if (!nameIdx && nameBuffers.length < 255) {
                const buf = Buffer.from(info.name, 'utf8').subarray(0, 255)
                nameBuffers.push(buf)
                nameIdx = nameBuffers.length
                nameMap.set(info.name, nameIdx)
              }
            }
            cached = {
              r: info.rgb[0],
              g: info.rgb[1],
              b: info.rgb[2],
              a: info.alpha,
              meta: (info.layer & 0x07) | ((info.pattern & 0x0f) << 3),
              nameIdx
            }
            infoCache.set(id, cached)
          }
          if (cached.a === 0) {
            at += 6
            continue
          }
          body[at] = cached.r
          body[at + 1] = cached.g
          body[at + 2] = cached.b
          body[at + 3] = cached.a
          body[at + 4] = cached.meta
          body[at + 5] = cached.nameIdx
          at += 6
        }
      }
    }
    let paletteSize = 2
    for (const buf of nameBuffers) paletteSize += 1 + buf.length
    const palette = Buffer.alloc(paletteSize)
    palette.writeUInt16LE(nameBuffers.length, 0)
    let pAt = 2
    for (const buf of nameBuffers) {
      palette[pAt++] = buf.length
      buf.copy(palette, pAt)
      pAt += buf.length
    }
    return Buffer.concat([header, body, palette])
  }

  // Binary sibling of image(): per cell height + flat RGB (no north-slope shade).
  // Header: cx,cz,sx,sz int32 LE. Per chunk: present byte, then 256× (int16 height + rgb).
  function heightmap (dimension, cx, cz, sx, sz) {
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
        const body = Buffer.alloc(1 + 256 * 5)
        body[0] = 1
        for (let z = 0; z < 16; z++) {
          for (let x = 0; x < 16; x++) {
            const cell = columnIndex(x, z)
            const at = 1 + cell * 5
            const block = column.state[cell]
            const y = column.height[cell]
            if (block === EMPTY || y === -32768) {
              body.writeInt16LE(-32768, at)
              continue
            }
            body.writeInt16LE(y, at)
            const rgb = blockRgb(block, column.water[cell] === 1)
            body[at + 2] = rgb[0]
            body[at + 3] = rgb[1]
            body[at + 4] = rgb[2]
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
    heightmap,
    sectionCube,
    blockAt,
    blockInfoAt,
    findNearbyBlock,
    bump,
    get revision () { return revision }
  }
}

module.exports = { createChunkStore }
