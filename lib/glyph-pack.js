'use strict'

const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const GLYPH_NAME = /(?:^|\/)glyph[_-]?([0-9a-f]{2})\.png$/i
const MAX_ZIP_BYTES = 80 * 1024 * 1024
const MAX_PNG_BYTES = 8 * 1024 * 1024

function pngGrid (buffer) {
  if (buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47) return null
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (!width || !height || width % 16 || height % 16) return { columns: 16, rows: 16 }
  return { columns: 16, rows: 16, cell: width / 16 }
}

function readZipFiles (buffer) {
  let end = -1
  const min = Math.max(0, buffer.length - 22 - 65535)
  for (let i = buffer.length - 22; i >= min; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) return []

  const count = buffer.readUInt16LE(end + 10)
  let cursor = buffer.readUInt32LE(end + 16)
  const files = []
  for (let n = 0; n < count; n++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) break
    const method = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.slice(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    files.push({ name, method, compressedSize, localOffset })
    cursor += 46 + nameLength + extraLength + commentLength
  }

  return files.map((entry) => {
    const match = entry.name.match(GLYPH_NAME)
    if (!match || entry.compressedSize > MAX_PNG_BYTES) return null
    const local = entry.localOffset
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) return null
    const nameLength = buffer.readUInt16LE(local + 26)
    const extraLength = buffer.readUInt16LE(local + 28)
    const start = local + 30 + nameLength + extraLength
    const compressed = buffer.slice(start, start + entry.compressedSize)
    let data = null
    if (entry.method === 0) data = compressed
    else if (entry.method === 8) {
      try { data = zlib.inflateRawSync(compressed) } catch { data = null }
    }
    if (!data) return null
    return { page: match[1].toUpperCase(), data }
  }).filter(Boolean)
}

function createGlyphPack (projectRoot) {
  const roots = [
    path.join(projectRoot, 'data', 'glyphs'),
    path.join(projectRoot, 'data', 'resource-pack'),
    path.join(projectRoot, 'data', 'resource-packs')
  ]
  let cacheKey = ''
  let pages = new Map()
  let serverPacks = []

  function remember (page, data) {
    if (!page || !data || data.length > MAX_PNG_BYTES) return
    pages.set(page.toUpperCase(), data)
  }

  function scan () {
    const stamps = []
    const found = new Map()
    const loose = []
    const archives = []

    for (const root of roots) {
      if (!fs.existsSync(root)) continue
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        const filePath = path.join(root, entry.name)
        if (!entry.isFile()) continue
        const stat = fs.statSync(filePath)
        stamps.push(`${filePath}:${stat.mtimeMs}:${stat.size}`)
        const glyph = entry.name.match(GLYPH_NAME)
        if (glyph) loose.push({ page: glyph[1].toUpperCase(), filePath })
        else if (/\.(zip|mcpack)$/i.test(entry.name) && stat.size <= MAX_ZIP_BYTES) archives.push(filePath)
      }
    }

    for (const pack of serverPacks) stamps.push(`mem:${pack.length}:${pack[0]}:${pack[pack.length - 1]}`)

    const key = stamps.join('|')
    if (key === cacheKey) return pages
    cacheKey = key
    pages = found

    for (const item of loose) {
      remember(item.page, fs.readFileSync(item.filePath))
    }
    for (const archive of archives) {
      let packed
      try { packed = fs.readFileSync(archive) } catch { continue }
      for (const file of readZipFiles(packed)) remember(file.page, file.data)
    }
    for (const packed of serverPacks) {
      for (const file of readZipFiles(packed)) remember(file.page, file.data)
    }
    return pages
  }

  return {
    setServerPacks (buffers) {
      serverPacks = (buffers || []).filter((item) => Buffer.isBuffer(item) && item.length)
      cacheKey = ''
    },
    list () {
      const current = scan()
      return [...current.keys()].sort().map((page) => {
        const grid = pngGrid(current.get(page)) || { columns: 16, rows: 16 }
        return {
          page,
          url: `/glyphs/${page}.png`,
          columns: grid.columns,
          rows: grid.rows
        }
      })
    },
    get (page) {
      const current = scan()
      return current.get(String(page || '').toUpperCase()) || null
    }
  }
}

module.exports = { createGlyphPack }
