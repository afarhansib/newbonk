export interface SectionCubeLite {
  ox: number
  oy: number
  oz: number
  size: number
  meta: Uint8Array
  nameIdx: Uint8Array
  names: string[]
}

interface SectionCubeFull extends SectionCubeLite {
  rgba: Uint8Array
}

export interface MeshData {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  colors: Float32Array
  indices: Uint32Array
}

export interface WorkerReply {
  id: number
  ok: boolean
  cube?: SectionCubeLite
  opaque: MeshData | null
  glass: MeshData | null
  water: MeshData | null
}

const ATLAS_TILES = 16
const TILE_PX = 16
const ATLAS_W = ATLAS_TILES * TILE_PX

const LAYER_EMPTY = 0
const LAYER_OPAQUE = 1
const LAYER_GLASS = 2
const LAYER_WATER = 3
const LAYER_CUTOUT = 4

const TEXT_DECODER = new TextDecoder()
const AO_CURVE = [1.0, 0.84, 0.7, 0.56]

interface FaceDef {
  dx: number; dy: number; dz: number
  nx: number; ny: number; nz: number
  shade: number
  corners: (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => [
    number, number, number, number, number, number, number, number, number, number, number, number
  ]
  uvMode: 'top' | 'side'
}

const FACES: FaceDef[] = [
  {
    dx: 0, dy: 1, dz: 0, nx: 0, ny: 1, nz: 0, shade: 1.0, uvMode: 'top',
    corners: (x0, _y0, z0, x1, y1, z1) => [
      x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0
    ]
  },
  {
    dx: 0, dy: -1, dz: 0, nx: 0, ny: -1, nz: 0, shade: 0.56, uvMode: 'top',
    corners: (x0, y0, z0, x1, _y1, z1) => [
      x0, y0, z1, x0, y0, z0, x1, y0, z0, x1, y0, z1
    ]
  },
  {
    dx: 0, dy: 0, dz: -1, nx: 0, ny: 0, nz: -1, shade: 0.74, uvMode: 'side',
    corners: (x0, y0, z0, x1, y1) => [
      x0, y0, z0, x0, y1, z0, x1, y1, z0, x1, y0, z0
    ]
  },
  {
    dx: 0, dy: 0, dz: 1, nx: 0, ny: 0, nz: 1, shade: 0.88, uvMode: 'side',
    corners: (x0, y0, _z0, x1, y1, z1) => [
      x1, y0, z1, x1, y1, z1, x0, y1, z1, x0, y0, z1
    ]
  },
  {
    dx: -1, dy: 0, dz: 0, nx: -1, ny: 0, nz: 0, shade: 0.80, uvMode: 'side',
    corners: (x0, y0, z0, _x1, y1, z1) => [
      x0, y0, z1, x0, y1, z1, x0, y1, z0, x0, y0, z0
    ]
  },
  {
    dx: 1, dy: 0, dz: 0, nx: 1, ny: 0, nz: 0, shade: 0.92, uvMode: 'side',
    corners: (_x0, y0, z0, x1, y1, z1) => [
      x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1
    ]
  }
]

class GeometryBuilder {
  private cap = 2048
  private quads = 0
  private positions = new Float32Array(this.cap * 12)
  private normals = new Float32Array(this.cap * 12)
  private uvs = new Float32Array(this.cap * 8)
  private colors = new Float32Array(this.cap * 12)
  private indices = new Uint32Array(this.cap * 6)

  private grow () {
    const nextCap = this.cap * 2
    const nextPos = new Float32Array(nextCap * 12)
    nextPos.set(this.positions)
    this.positions = nextPos

    const nextNorm = new Float32Array(nextCap * 12)
    nextNorm.set(this.normals)
    this.normals = nextNorm

    const nextUv = new Float32Array(nextCap * 8)
    nextUv.set(this.uvs)
    this.uvs = nextUv

    const nextCol = new Float32Array(nextCap * 12)
    nextCol.set(this.colors)
    this.colors = nextCol

    const nextIdx = new Uint32Array(nextCap * 6)
    nextIdx.set(this.indices)
    this.indices = nextIdx

    this.cap = nextCap
  }

  pushQuad (
    c: [number, number, number, number, number, number, number, number, number, number, number, number],
    nx: number, ny: number, nz: number,
    r: number, g: number, b: number,
    shade: number,
    ao0: number, ao1: number, ao2: number, ao3: number,
    uMin: number, uMax: number, vMin: number, vMax: number,
    uvMode: 'top' | 'side'
  ) {
    if (this.quads >= this.cap) this.grow()
    const q = this.quads++
    const base = q * 4
    const pAt = q * 12
    const uAt = q * 8
    const iAt = q * 6

    this.positions.set(c, pAt)

    const n = this.normals
    n[pAt] = nx; n[pAt + 1] = ny; n[pAt + 2] = nz
    n[pAt + 3] = nx; n[pAt + 4] = ny; n[pAt + 5] = nz
    n[pAt + 6] = nx; n[pAt + 7] = ny; n[pAt + 8] = nz
    n[pAt + 9] = nx; n[pAt + 10] = ny; n[pAt + 11] = nz

    const m0 = shade * ao0
    const m1 = shade * ao1
    const m2 = shade * ao2
    const m3 = shade * ao3
    const col = this.colors
    col[pAt] = r * m0; col[pAt + 1] = g * m0; col[pAt + 2] = b * m0
    col[pAt + 3] = r * m1; col[pAt + 4] = g * m1; col[pAt + 5] = b * m1
    col[pAt + 6] = r * m2; col[pAt + 7] = g * m2; col[pAt + 8] = b * m2
    col[pAt + 9] = r * m3; col[pAt + 10] = g * m3; col[pAt + 11] = b * m3

    const uv = this.uvs
    if (uvMode === 'top') {
      uv[uAt] = uMin; uv[uAt + 1] = vMax
      uv[uAt + 2] = uMin; uv[uAt + 3] = vMin
      uv[uAt + 4] = uMax; uv[uAt + 5] = vMin
      uv[uAt + 6] = uMax; uv[uAt + 7] = vMax
    } else {
      uv[uAt] = uMin; uv[uAt + 1] = vMin
      uv[uAt + 2] = uMin; uv[uAt + 3] = vMax
      uv[uAt + 4] = uMax; uv[uAt + 5] = vMax
      uv[uAt + 6] = uMax; uv[uAt + 7] = vMin
    }

    const idx = this.indices
    if (ao0 + ao2 > ao1 + ao3) {
      idx[iAt] = base; idx[iAt + 1] = base + 1; idx[iAt + 2] = base + 2
      idx[iAt + 3] = base; idx[iAt + 4] = base + 2; idx[iAt + 5] = base + 3
    } else {
      idx[iAt] = base + 1; idx[iAt + 1] = base + 2; idx[iAt + 2] = base + 3
      idx[iAt + 3] = base + 1; idx[iAt + 4] = base + 3; idx[iAt + 5] = base
    }
  }

  finish (): MeshData | null {
    if (this.quads === 0) return null
    return {
      positions: this.positions.slice(0, this.quads * 12),
      normals: this.normals.slice(0, this.quads * 12),
      uvs: this.uvs.slice(0, this.quads * 8),
      colors: this.colors.slice(0, this.quads * 12),
      indices: this.indices.slice(0, this.quads * 6)
    }
  }
}

function cellIndex (size: number, x: number, y: number, z: number) {
  return y * size * size + z * size + x
}

function parseSection (buf: ArrayBuffer): SectionCubeFull | null {
  if (buf.byteLength < 16) return null
  const bytes = new Uint8Array(buf)
  const view = new DataView(buf)
  if (buf.byteLength >= 22 && bytes[0] === 0x4e && bytes[1] === 0x42 && bytes[2] === 0x33 && bytes[3] === 0x44) {
    const ox = view.getInt32(4, true)
    const oy = view.getInt32(8, true)
    const oz = view.getInt32(12, true)
    const size = view.getInt32(16, true)
    if (size < 1 || size > 128) return null
    const cells = size * size * size
    const dataEnd = 20 + cells * 6
    if (buf.byteLength < dataEnd + 2) return null
    const rgba = new Uint8Array(cells * 4)
    const meta = new Uint8Array(cells)
    const nameIdx = new Uint8Array(cells)
    for (let i = 0; i < cells; i++) {
      const s = 20 + i * 6
      const d = i * 4
      rgba[d] = bytes[s]
      rgba[d + 1] = bytes[s + 1]
      rgba[d + 2] = bytes[s + 2]
      rgba[d + 3] = bytes[s + 3]
      meta[i] = bytes[s + 4]
      nameIdx[i] = bytes[s + 5]
    }
    const nameCount = view.getUint16(dataEnd, true)
    const names: string[] = []
    let p = dataEnd + 2
    for (let i = 0; i < nameCount && p < bytes.length; i++) {
      const len = bytes[p++]
      if (p + len > bytes.length) break
      names.push(TEXT_DECODER.decode(bytes.subarray(p, p + len)))
      p += len
    }
    return { ox, oy, oz, size, rgba, meta, nameIdx, names }
  }

  const ox = view.getInt32(0, true)
  const oy = view.getInt32(4, true)
  const oz = view.getInt32(8, true)
  const size = view.getInt32(12, true)
  if (size < 1 || size > 128) return null
  const cells = size * size * size
  if (buf.byteLength < 16 + cells * 4) return null
  const rgba = new Uint8Array(buf, 16, cells * 4)
  const meta = new Uint8Array(cells)
  const nameIdx = new Uint8Array(cells)
  for (let i = 0; i < cells; i++) {
    const a = rgba[i * 4 + 3]
    if (a === 0) meta[i] = LAYER_EMPTY
    else if (a < 255) meta[i] = LAYER_WATER
    else meta[i] = LAYER_OPAQUE
  }
  return { ox, oy, oz, size, rgba, meta, nameIdx, names: [] }
}

function buildVoxelBuffers (cube: SectionCubeFull, cutaway: boolean) {
  const { ox, oy, oz, size, rgba, meta, nameIdx, names } = cube
  const opaque = new GeometryBuilder()
  const glass = new GeometryBuilder()
  const water = new GeometryBuilder()

  const inBounds = (x: number, y: number, z: number) =>
    x >= 0 && y >= 0 && z >= 0 && x < size && y < size && z < size

  const layerAt = (x: number, y: number, z: number) => {
    if (!inBounds(x, y, z)) return -1
    return meta[cellIndex(size, x, y, z)] & 0x07
  }

  const isOccluder = (x: number, y: number, z: number) => layerAt(x, y, z) === LAYER_OPAQUE

  const cornerAo = (
    x: number, y: number, z: number,
    nx: number, ny: number, nz: number,
    cx: number, cy: number, cz: number,
    x0: number, y0: number, z0: number
  ) => {
    const fx = x + nx
    const fy = y + ny
    const fz = z + nz
    let s1 = false
    let s2 = false
    let cr = false
    if (ny !== 0) {
      const sx = cx > x0 ? 1 : -1
      const sz = cz > z0 ? 1 : -1
      s1 = isOccluder(fx + sx, fy, fz)
      s2 = isOccluder(fx, fy, fz + sz)
      cr = isOccluder(fx + sx, fy, fz + sz)
    } else if (nz !== 0) {
      const sx = cx > x0 ? 1 : -1
      const sy = cy > y0 ? 1 : -1
      s1 = isOccluder(fx + sx, fy, fz)
      s2 = isOccluder(fx, fy + sy, fz)
      cr = isOccluder(fx + sx, fy + sy, fz)
    } else {
      const sy = cy > y0 ? 1 : -1
      const sz = cz > z0 ? 1 : -1
      s1 = isOccluder(fx, fy + sy, fz)
      s2 = isOccluder(fx, fy, fz + sz)
      cr = isOccluder(fx, fy + sy, fz + sz)
    }
    const occ = (s1 && s2) ? 3 : (s1 ? 1 : 0) + (s2 ? 1 : 0) + (cr ? 1 : 0)
    return AO_CURVE[occ]
  }

  for (let y = 0; y < size; y++) {
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const idx = cellIndex(size, x, y, z)
        const m = meta[idx]
        const layer = m & 0x07
        if (layer === LAYER_EMPTY) continue
        const pattern = (m >> 3) & 0x0f
        const r = rgba[idx * 4] / 255
        const g = rgba[idx * 4 + 1] / 255
        const b = rgba[idx * 4 + 2] / 255

        let x0 = ox + x
        let y0 = oy + y
        let z0 = oz + z
        let x1 = x0 + 1
        let y1 = y0 + 1
        let z1 = z0 + 1
        let target = opaque

        if (layer === LAYER_GLASS) {
          target = glass
        } else if (layer === LAYER_WATER) {
          target = water
          if (layerAt(x, y + 1, z) === LAYER_EMPTY) y1 -= 0.1
        } else if (layer === LAYER_CUTOUT) {
          const nId = nameIdx[idx]
          const bName = nId > 0 ? (names[nId - 1] || '') : ''
          if (bName.includes('slab')) {
            y1 -= 0.5
          } else if (bName.includes('bed')) {
            y1 -= 0.45
          } else if (bName.includes('torch') || bName.includes('lantern') || bName.includes('kelp') || bName.includes('seagrass') || bName.includes('sea_pickle')) {
            x0 += 0.25; x1 -= 0.25
            z0 += 0.25; z1 -= 0.25
            y1 -= 0.15
          } else {
            x0 += 0.06; x1 -= 0.06
            z0 += 0.06; z1 -= 0.06
            y1 -= 0.08
          }
        }

        const uMin = (pattern * TILE_PX + 0.25) / ATLAS_W
        const uMax = (pattern * TILE_PX + TILE_PX - 0.25) / ATLAS_W
        const vMin = 0.25 / TILE_PX
        const vMax = (TILE_PX - 0.25) / TILE_PX

        for (const face of FACES) {
          const nx = x + face.dx
          const ny = y + face.dy
          const nz = z + face.dz
          const nLayer = layerAt(nx, ny, nz)

          if (nLayer === -1) {
            if (cutaway && face.dy <= 0) continue
          } else if (layer !== LAYER_CUTOUT) {
            if (nLayer === layer) continue
            if (layer !== LAYER_OPAQUE && nLayer === LAYER_OPAQUE) continue
          }

          const c = face.corners(x0, y0, z0, x1, y1, z1)
          const ao0 = layer === LAYER_OPAQUE ? cornerAo(x, y, z, face.nx, face.ny, face.nz, c[0], c[1], c[2], x0, y0, z0) : 1
          const ao1 = layer === LAYER_OPAQUE ? cornerAo(x, y, z, face.nx, face.ny, face.nz, c[3], c[4], c[5], x0, y0, z0) : 1
          const ao2 = layer === LAYER_OPAQUE ? cornerAo(x, y, z, face.nx, face.ny, face.nz, c[6], c[7], c[8], x0, y0, z0) : 1
          const ao3 = layer === LAYER_OPAQUE ? cornerAo(x, y, z, face.nx, face.ny, face.nz, c[9], c[10], c[11], x0, y0, z0) : 1

          target.pushQuad(
            c, face.nx, face.ny, face.nz, r, g, b, face.shade,
            ao0, ao1, ao2, ao3, uMin, uMax, vMin, vMax, face.uvMode
          )
        }
      }
    }
  }

  return {
    opaque: opaque.finish(),
    glass: glass.finish(),
    water: water.finish()
  }
}

let currentCube: SectionCubeFull | null = null

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<{ id: number; buf?: ArrayBuffer; rebuildOnly?: boolean; cutaway: boolean }>) => void) | null
  postMessage: (msg: WorkerReply, transfer?: Transferable[]) => void
}

function collectTransfer (data: MeshData | null, out: Transferable[]) {
  if (!data) return
  out.push(
    data.positions.buffer,
    data.normals.buffer,
    data.uvs.buffer,
    data.colors.buffer,
    data.indices.buffer
  )
}

workerScope.onmessage = (event) => {
  const { id, buf, rebuildOnly, cutaway } = event.data
  if (!rebuildOnly) {
    if (!buf) {
      workerScope.postMessage({ id, ok: false, opaque: null, glass: null, water: null })
      return
    }
    currentCube = parseSection(buf)
  }
  if (!currentCube) {
    workerScope.postMessage({ id, ok: false, opaque: null, glass: null, water: null })
    return
  }

  const { opaque, glass, water } = buildVoxelBuffers(currentCube, cutaway)
  const transfer: Transferable[] = []
  collectTransfer(opaque, transfer)
  collectTransfer(glass, transfer)
  collectTransfer(water, transfer)

  let cubeOut: SectionCubeLite | undefined
  if (!rebuildOnly) {
    const metaCopy = currentCube.meta.slice()
    const nameIdxCopy = currentCube.nameIdx.slice()
    transfer.push(metaCopy.buffer, nameIdxCopy.buffer)
    cubeOut = {
      ox: currentCube.ox,
      oy: currentCube.oy,
      oz: currentCube.oz,
      size: currentCube.size,
      meta: metaCopy,
      nameIdx: nameIdxCopy,
      names: currentCube.names
    }
  }

  workerScope.postMessage({ id, ok: true, cube: cubeOut, opaque, glass, water }, transfer)
}
