'use strict'

const { EMPTY, blockKind, blockName } = require('./block-colors')

function readUVarint (buf, offset) {
  let value = 0n
  let shift = 0n
  for (let i = 0; i < 10; i++) {
    if (offset >= buf.length) throw new Error('varint past end')
    const byte = buf[offset++]
    value |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) {
      const decoded = (value >> 1n) ^ -(value & 1n)
      return [Number(BigInt.asUintN(32, decoded)), offset]
    }
    shift += 7n
  }
  throw new Error('varint too long')
}

function wordCount (bits) {
  if (bits === 0) return 0
  // Indices stay inside one 32-bit word. 3 bits fit 10 per word, not 10.66.
  const perWord = Math.floor(32 / bits)
  return Math.ceil(4096 / perWord)
}

function readStorage (buf, offset) {
  if (offset >= buf.length) throw new Error('storage past end')
  const header = buf[offset++]
  const bits = header >> 1
  if (bits === 0x7f) return { offset, blocks: null }
  if (bits > 16) throw new Error(`storage bits ${bits}`)
  const words = wordCount(bits)
  const byteLength = words * 4
  if (offset + byteLength > buf.length) throw new Error('storage words past end')
  const packed = new Uint32Array(words)
  for (let i = 0; i < words; i++) {
    packed[i] = buf.readUInt32LE(offset)
    offset += 4
  }
  let paletteSize = 1
  if (bits !== 0) {
    const counted = readUVarint(buf, offset)
    paletteSize = counted[0]
    offset = counted[1]
  }
  if (paletteSize < 1 || paletteSize > 4096) throw new Error(`palette ${paletteSize}`)
  const palette = new Uint32Array(paletteSize)
  for (let i = 0; i < paletteSize; i++) {
    const entry = readUVarint(buf, offset)
    palette[i] = entry[0]
    offset = entry[1]
  }
  const blocks = new Uint32Array(4096)
  if (bits === 0) {
    blocks.fill(palette[0])
    return { offset, blocks }
  }
  const mask = (1 << bits) - 1
  const perWord = Math.floor(32 / bits)
  for (let index = 0; index < 4096; index++) {
    const word = Math.floor(index / perWord)
    const shift = (index % perWord) * bits
    blocks[index] = palette[(packed[word] >>> shift) & mask] || 0
  }
  return { offset, blocks }
}

function readSubChunk (buf, offset, fallbackIndex) {
  if (offset >= buf.length) throw new Error('subchunk past end')
  const version = buf[offset++]
  if (version === 8 || version === 9) {
    const layers = buf[offset++]
    let index = fallbackIndex
    if (version === 9) {
      if (offset >= buf.length) throw new Error('subchunk index past end')
      index = buf[offset++] << 24 >> 24
    }
    let blocks = null
    for (let layer = 0; layer < layers; layer++) {
      const storage = readStorage(buf, offset)
      offset = storage.offset
      if (layer === 0) blocks = storage.blocks
    }
    return { offset, index, blocks }
  }
  if (version === 1) {
    const storage = readStorage(buf, offset)
    return { offset: storage.offset, index: fallbackIndex, blocks: storage.blocks }
  }
  throw new Error(`subchunk version ${version}`)
}

function columnIndex (x, z) {
  return z * 16 + x
}

function blockIndex (x, y, z) {
  return (x << 8) | (z << 4) | y
}

function surfaceFromSubs (subs, { skipGlass = false } = {}) {
  const state = new Uint32Array(256)
  const height = new Int16Array(256)
  const water = new Uint8Array(256)
  state.fill(EMPTY)
  height.fill(-32768)
  const order = [...subs.keys()].sort((a, b) => b - a)
  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      let sawWater = false
      let fluid = null
      let chosen = null
      for (const subY of order) {
        const blocks = subs.get(subY)
        if (!blocks) continue
        for (let y = 15; y >= 0; y--) {
          const id = blocks[blockIndex(x, y, z)]
          const kind = blockKind(id)
          if (kind === 'sky' || kind === 'plant') continue
          if (skipGlass) {
            const name = blockName(id)
            if (name && (name.includes('glass') || name.includes('stained_glass') || name === 'tinted_glass')) continue
          }
          const worldY = subY * 16 + y
          if (kind === 'water') {
            sawWater = true
            if (!fluid) fluid = { id, y: worldY }
            continue
          }
          chosen = { id, y: worldY, water: sawWater }
          break
        }
        if (chosen) break
      }
      const pick = chosen || fluid
      if (!pick) continue
      const cell = columnIndex(x, z)
      state[cell] = pick.id
      height[cell] = pick.y
      water[cell] = chosen && chosen.water ? 1 : 0
    }
  }
  return { state, height, water }
}

/**
 * One subchunk section, as carried by a subchunk response.
 * @param {Buffer | Uint8Array | null} payload
 */
function decodeOneSubChunk (payload, fallbackIndex = 0) {
  if (!payload || !payload.length) return null
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const sub = readSubChunk(buf, 0, fallbackIndex)
  return { index: sub.index, blocks: sub.blocks }
}

/**
 * Network level_chunk payload -> the top block of each column.
 * Water and kelp are looked through so an underwater farm still shows its floor.
 * @param {Buffer} payload
 * @param {number} subChunkCount
 */
function decodeChunkSurface (payload, subChunkCount) {
  const count = Number(subChunkCount)
  if (!Buffer.isBuffer(payload)) payload = Buffer.from(payload || [])
  if (!Number.isInteger(count) || count <= 0 || count > 32) return null
  const subs = new Map()
  let offset = 0
  for (let i = 0; i < count; i++) {
    const sub = readSubChunk(payload, offset, i)
    offset = sub.offset
    if (sub.blocks) subs.set(sub.index, sub.blocks)
  }
  return { ...surfaceFromSubs(subs), bytes: offset, subs }
}

module.exports = { decodeChunkSurface, decodeOneSubChunk, surfaceFromSubs, columnIndex, blockIndex, readUVarint }
