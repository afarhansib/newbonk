'use strict'

const HAZARD_RE = /lava|fire|magma|cactus|wither_rose|sweet_berry|portal|powder_snow/
const PASSABLE_CUTOUT_RE = /carpet|torch|grass|fern|kelp|seagrass|sea_pickle|flower|sapling|button|lever|wire|repeater|comparator|rail|sign|banner|pressure_plate|vine|scaffolding/
const SUPPORT_CUTOUT_RE = /slab|stairs|chest|hopper|bed|trapdoor|scaffolding|farmland|mud|soul_sand|composter|cauldron|anvil|stonecutter|furnace|smoker|barrel|shulker/

const CARDINALS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
]

const DIAGONALS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1]
]

function isHazard (info) {
  return Boolean(info && info.name && HAZARD_RE.test(info.name))
}

function isPassable (info) {
  if (!info || info.layer === 0) return true
  if (isHazard(info)) return false
  if (info.layer === 4 && PASSABLE_CUTOUT_RE.test(info.name)) return true
  return false
}

function isSupport (info) {
  if (!info || info.layer === 0 || isHazard(info)) return false
  if (info.layer === 1 || info.layer === 2) return true
  if (info.layer === 4 && SUPPORT_CUTOUT_RE.test(info.name)) return true
  return false
}

class MinHeap {
  constructor () {
    this.items = []
  }

  get size () {
    return this.items.length
  }

  push (node) {
    this.items.push(node)
    let idx = this.items.length - 1
    while (idx > 0) {
      const parent = (idx - 1) >> 1
      if (this.items[parent].f <= this.items[idx].f) break
      const tmp = this.items[parent]
      this.items[parent] = this.items[idx]
      this.items[idx] = tmp
      idx = parent
    }
  }

  pop () {
    const top = this.items[0]
    const last = this.items.pop()
    if (this.items.length > 0 && last) {
      this.items[0] = last
      let idx = 0
      const len = this.items.length
      while (true) {
        let smallest = idx
        const left = idx * 2 + 1
        const right = idx * 2 + 2
        if (left < len && this.items[left].f < this.items[smallest].f) smallest = left
        if (right < len && this.items[right].f < this.items[smallest].f) smallest = right
        if (smallest === idx) break
        const tmp = this.items[idx]
        this.items[idx] = this.items[smallest]
        this.items[smallest] = tmp
        idx = smallest
      }
    }
    return top
  }
}

function keyOf (x, y, z) {
  return `${x},${y},${z}`
}

function heuristic (ax, ay, az, bx, by, bz) {
  const dx = Math.abs(ax - bx)
  const dz = Math.abs(az - bz)
  const minD = Math.min(dx, dz)
  const maxD = Math.max(dx, dz)
  return (maxD - minD) + minD * 1.414 + Math.abs(ay - by) * 1.2
}

/**
 * Find a collision-free 3D voxel walking path over loaded subchunks.
 * Never breaks blocks; prefers safe solid/glass surfaces and 1-block jumps / 1-3 block drops.
 */
function findPath ({ getBlockInfo, start, goal, maxNodes = 3500 }) {
  if (typeof getBlockInfo !== 'function' || !start || !goal) {
    return { ok: false, partial: false, path: [] }
  }

  const canStandAt = (x, y, z) => (
    isSupport(getBlockInfo(x, y - 1, z)) &&
    isPassable(getBlockInfo(x, y, z)) &&
    isPassable(getBlockInfo(x, y + 1, z))
  )

  const resolveColumn = (wx, wy, wz, offsets) => {
    const bx = Math.floor(Number(wx))
    const by = Math.round(Number(wy))
    const bz = Math.floor(Number(wz))
    if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) return null
    for (const dy of offsets) {
      if (canStandAt(bx, by + dy, bz)) return { x: bx, y: by + dy, z: bz }
    }
    return null
  }

  const s = resolveColumn(start.x, start.y, start.z, [0, 1, -1, 2, -2])
  if (!s) return { ok: false, partial: false, path: [] }

  const g = resolveColumn(goal.x, goal.y, goal.z, [0, 1, -1, 2, -2, 3, -3]) || {
    x: Math.floor(Number(goal.x)),
    y: Math.round(Number(goal.y)),
    z: Math.floor(Number(goal.z))
  }
  if (!Number.isFinite(g.x) || !Number.isFinite(g.y) || !Number.isFinite(g.z)) {
    return { ok: false, partial: false, path: [] }
  }

  if (s.x === g.x && s.y === g.y && s.z === g.z) {
    return { ok: true, partial: false, path: [] }
  }

  const startKey = keyOf(s.x, s.y, s.z)
  const goalKey = keyOf(g.x, g.y, g.z)
  const startH = heuristic(s.x, s.y, s.z, g.x, g.y, g.z)

  const startNode = { x: s.x, y: s.y, z: s.z, key: startKey, g: 0, h: startH, f: startH, parent: null }
  const open = new MinHeap()
  open.push(startNode)

  const bestG = new Map([[startKey, 0]])
  const closed = new Set()
  let bestNode = startNode
  let expanded = 0

  const consider = (cur, nx, ny, nz, stepCost) => {
    const nKey = keyOf(nx, ny, nz)
    if (closed.has(nKey)) return
    const nextG = cur.g + stepCost
    const prevG = bestG.get(nKey)
    if (prevG != null && nextG >= prevG) return
    bestG.set(nKey, nextG)
    const h = heuristic(nx, ny, nz, g.x, g.y, g.z)
    open.push({ x: nx, y: ny, z: nz, key: nKey, g: nextG, h, f: nextG + h, parent: cur })
  }

  let found = null
  while (open.size > 0 && expanded < maxNodes) {
    const cur = open.pop()
    if (!cur) break
    if (closed.has(cur.key)) continue
    closed.add(cur.key)
    expanded++

    if (cur.h < bestNode.h) bestNode = cur
    if (cur.key === goalKey) {
      found = cur
      break
    }

    const { x, y, z } = cur
    for (const [dx, dz] of CARDINALS) {
      const nx = x + dx
      const nz = z + dz
      if (canStandAt(nx, y, nz)) {
        consider(cur, nx, y, nz, 1.0)
      }
      if (canStandAt(nx, y + 1, nz) && isPassable(getBlockInfo(x, y + 2, z))) {
        consider(cur, nx, y + 1, nz, 1.45)
      }
      if (isPassable(getBlockInfo(nx, y, nz)) && isPassable(getBlockInfo(nx, y + 1, nz))) {
        let clear = true
        for (let drop = 1; drop <= 3; drop++) {
          if (!isPassable(getBlockInfo(nx, y - drop + 1, nz))) {
            clear = false
            break
          }
          if (clear && canStandAt(nx, y - drop, nz)) {
            consider(cur, nx, y - drop, nz, 1.15 + drop * 0.25)
            break
          }
        }
      }
    }

    for (const [dx, dz] of DIAGONALS) {
      const nx = x + dx
      const nz = z + dz
      if (
        canStandAt(nx, y, nz) &&
        isPassable(getBlockInfo(x + dx, y, z)) &&
        isPassable(getBlockInfo(x + dx, y + 1, z)) &&
        isPassable(getBlockInfo(x, y, z + dz)) &&
        isPassable(getBlockInfo(x, y + 1, z + dz))
      ) {
        consider(cur, nx, y, nz, 1.414)
      }
    }
  }

  const end = found || (bestNode !== startNode ? bestNode : null)
  if (!end) return { ok: false, partial: false, path: [] }

  const path = []
  let cursor = end
  while (cursor) {
    path.push({ x: cursor.x, y: cursor.y, z: cursor.z })
    cursor = cursor.parent
  }
  path.reverse()
  if (path.length > 1) path.shift()

  return {
    ok: Boolean(found),
    partial: !found && path.length > 0,
    path
  }
}

module.exports = { findPath, isPassable, isSupport, isHazard }
