'use strict'

const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const { DatabaseSync } = require('node:sqlite')

const SAMPLE_MS = 250 // 4 Hz
const SEGMENT_TICKS = 40 // 10s per compressed segment
const DEFAULT_RETENTION_HOURS = Math.max(1, Math.min(2160, Number(process.env.REPLAY_RETENTION_HOURS) || 24))
const PRUNE_EVERY_MS = 5 * 60 * 1000
const MAX_QUERY_WINDOW_MS = 30 * 60 * 1000 // cap single replay fetch to 30m
const MOVE_EPS = 0.02
const YAW_EPS = 5

function encodeSegment (ticks, startT) {
  let totalBytes = 3 // version (1) + tickCount (2)
  for (const tick of ticks) {
    totalBytes += 5 + tick.entries.length * 18
  }
  const buf = Buffer.allocUnsafe(totalBytes)
  let off = 0
  buf.writeUInt8(1, off); off += 1
  buf.writeUInt16LE(ticks.length, off); off += 2

  for (const tick of ticks) {
    const dt = Math.max(0, Math.min(65535, Math.round(tick.t - startT)))
    buf.writeUInt16LE(dt, off); off += 2
    buf.writeUInt8(tick.keyframe ? 1 : 0, off); off += 1
    buf.writeUInt16LE(tick.entries.length, off); off += 2
    for (const e of tick.entries) {
      buf.writeUInt32LE(e.eid >>> 0, off); off += 4
      buf.writeFloatLE(e.x, off); off += 4
      buf.writeFloatLE(e.y, off); off += 4
      buf.writeFloatLE(e.z, off); off += 4
      const yaw10 = Math.max(-32768, Math.min(32767, Math.round((e.yaw || 0) * 10)))
      buf.writeInt16LE(yaw10, off); off += 2
    }
  }
  return zlib.deflateRawSync(buf, { level: 6 })
}

function decodeSegment (compressed, startT) {
  const buf = zlib.inflateRawSync(compressed)
  if (buf.length < 3) return []
  let off = 0
  const ver = buf.readUInt8(off); off += 1
  if (ver !== 1) return []
  const tickCount = buf.readUInt16LE(off); off += 2
  const ticks = []

  for (let i = 0; i < tickCount; i++) {
    if (off + 5 > buf.length) break
    const dt = buf.readUInt16LE(off); off += 2
    const flags = buf.readUInt8(off); off += 1
    const count = buf.readUInt16LE(off); off += 2
    const entries = []
    for (let j = 0; j < count; j++) {
      if (off + 18 > buf.length) break
      const eid = buf.readUInt32LE(off); off += 4
      const x = buf.readFloatLE(off); off += 4
      const y = buf.readFloatLE(off); off += 4
      const z = buf.readFloatLE(off); off += 4
      const yaw = buf.readInt16LE(off) / 10; off += 2
      entries.push({ eid, x, y, z, yaw })
    }
    ticks.push({ t: startT + dt, keyframe: Boolean(flags & 1), entries })
  }
  return ticks
}

function createEntityReplayStore (file, { log = () => {} } = {}) {
  if (!file) {
    return {
      isRecording: () => false,
      start: () => {},
      autoStart: () => {},
      stop: () => {},
      clear: () => {},
      onSpawn: () => null,
      onRemove: () => {},
      onSessionReset: () => {},
      sample: () => {},
      flush: () => {},
      status: () => ({ recording: false, sampleHz: 4, retentionHours: DEFAULT_RETENTION_HOURS, segmentCount: 0, entityCount: 0, oldestT: null, newestT: null, dbBytes: 0 }),
      setConfig: () => ({ retentionHours: DEFAULT_RETENTION_HOURS }),
      queryRange: () => ({ from: 0, to: 0, anchor: null, entities: {}, frames: [] }),
      querySpawns: () => [],
      analyze: () => ({ hours: 6, minAgeSec: 60, capHogs: [], hotspots: [], totalSpawns: 0 }),
      close: () => {}
    }
  }

  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS entities (
      eid INTEGER PRIMARY KEY AUTOINCREMENT,
      ext_id TEXT NOT NULL,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      dim TEXT NOT NULL,
      spawn_t INTEGER NOT NULL,
      spawn_x REAL NOT NULL,
      spawn_y REAL NOT NULL,
      spawn_z REAL NOT NULL,
      end_t INTEGER,
      end_reason TEXT,
      scale REAL,
      bb_width REAL,
      variant INTEGER,
      nametag TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_entities_spawn ON entities(spawn_t);
    CREATE TABLE IF NOT EXISTS segments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      start_t INTEGER NOT NULL,
      end_t INTEGER NOT NULL,
      dim TEXT NOT NULL,
      bot_x REAL,
      bot_y REAL,
      bot_z REAL,
      tick_count INTEGER NOT NULL,
      data BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_segments_start ON segments(start_t);
    CREATE INDEX IF NOT EXISTS idx_segments_end ON segments(end_t);
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      val TEXT NOT NULL
    );
  `)

  const getMetaStmt = db.prepare('SELECT val FROM meta WHERE key = ?')
  const setMetaStmt = db.prepare('INSERT INTO meta (key, val) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET val = excluded.val')

  let retentionHours = DEFAULT_RETENTION_HOURS
  let autoRecord = process.env.REPLAY_AUTO_RECORD !== '0'
  try {
    const saved = getMetaStmt.get('retention_hours')
    if (saved && Number.isFinite(Number(saved.val)) && Number(saved.val) >= 1) {
      retentionHours = Math.max(1, Math.min(2160, Math.round(Number(saved.val))))
    }
    const savedRec = getMetaStmt.get('auto_record')
    if (savedRec && (savedRec.val === '0' || savedRec.val === '1')) {
      autoRecord = savedRec.val === '1'
    }
  } catch { /* keep default */ }

  const insertEntStmt = db.prepare(`
    INSERT INTO entities (ext_id, type, name, category, dim, spawn_t, spawn_x, spawn_y, spawn_z, scale, bb_width, variant, nametag)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateEntMetaStmt = db.prepare(`
    UPDATE entities SET scale = COALESCE(?, scale), bb_width = COALESCE(?, bb_width), variant = COALESCE(?, variant), nametag = COALESCE(?, nametag)
    WHERE eid = ?
  `)
  const endEntStmt = db.prepare('UPDATE entities SET end_t = ?, end_reason = ? WHERE eid = ? AND end_t IS NULL')
  const insertSegStmt = db.prepare(`
    INSERT INTO segments (start_t, end_t, dim, bot_x, bot_y, bot_z, tick_count, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const segRangeStmt = db.prepare(`
    SELECT id, start_t, end_t, dim, bot_x, bot_y, bot_z, data
    FROM segments
    WHERE end_t >= ? AND start_t <= ?
    ORDER BY start_t ASC
  `)
  const statsStmt = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM segments) AS seg_count,
      (SELECT COUNT(*) FROM entities) AS ent_count,
      (SELECT MIN(start_t) FROM segments) AS min_t,
      (SELECT MAX(end_t) FROM segments) AS max_t
  `)
  const pruneSegStmt = db.prepare('DELETE FROM segments WHERE end_t < ?')
  const pruneEntStmt = db.prepare('DELETE FROM entities WHERE COALESCE(end_t, spawn_t) < ? AND spawn_t < ?')

  let recording = false
  let timer = null
  let sampleProvider = null
  let lastPrune = 0

  // Map runtimeId -> { eid, lastX, lastY, lastZ, lastYaw }
  const activeMap = new Map()
  let curTicks = []
  let curStartT = 0
  let curDim = 'overworld'
  let curBot = null

  function pruneIfNeeded (now) {
    if (now - lastPrune < PRUNE_EVERY_MS) return
    lastPrune = now
    const cutoff = now - retentionHours * 60 * 60 * 1000
    try {
      pruneSegStmt.run(cutoff)
      pruneEntStmt.run(cutoff, cutoff)
    } catch (err) {
      log('[replay] prune failed:', err.message)
    }
  }

  function setConfig ({ retentionHours: nextHours } = {}) {
    if (nextHours != null && Number.isFinite(Number(nextHours))) {
      retentionHours = Math.max(1, Math.min(2160, Math.round(Number(nextHours))))
      try {
        setMetaStmt.run('retention_hours', String(retentionHours))
      } catch (err) {
        log('[replay] save config failed:', err.message)
      }
      lastPrune = 0
      pruneIfNeeded(Date.now())
      log(`[replay] retention set to ${retentionHours}h`)
    }
    return { retentionHours }
  }

  function flushSegment () {
    if (!curTicks.length) return
    const startT = curStartT
    const endT = curTicks[curTicks.length - 1].t
    try {
      const blob = encodeSegment(curTicks, startT)
      insertSegStmt.run(
        startT,
        endT,
        curDim || 'overworld',
        curBot ? curBot.x : null,
        curBot ? curBot.y : null,
        curBot ? curBot.z : null,
        curTicks.length,
        blob
      )
    } catch (err) {
      log('[replay] flush failed:', err.message)
    }
    curTicks = []
    curStartT = 0
  }

  function ensureEntity (rid, ent, dim, now) {
    let tracked = activeMap.get(rid)
    if (tracked) {
      if (
        (ent.scale != null && ent.scale !== tracked.scale) ||
        (ent.bbWidth != null && ent.bbWidth !== tracked.bbWidth) ||
        (ent.variant != null && ent.variant !== tracked.variant) ||
        (ent.nametag && ent.nametag !== tracked.nametag)
      ) {
        tracked.scale = ent.scale ?? tracked.scale
        tracked.bbWidth = ent.bbWidth ?? tracked.bbWidth
        tracked.variant = ent.variant ?? tracked.variant
        tracked.nametag = ent.nametag || tracked.nametag
        try {
          updateEntMetaStmt.run(
            ent.scale ?? null,
            ent.bbWidth ?? null,
            ent.variant ?? null,
            ent.nametag || null,
            tracked.eid
          )
        } catch { /* ignore */ }
      }
      return tracked
    }
    const sx = ent.spawnedAt ? ent.spawnedAt.x : ent.x
    const sy = ent.spawnedAt ? ent.spawnedAt.y : ent.y
    const sz = ent.spawnedAt ? ent.spawnedAt.z : ent.z
    const st = ent.spawnedAt ? ent.spawnedAt.t : now
    const res = insertEntStmt.run(
      String(ent.id || rid),
      String(ent.type || 'unknown'),
      String(ent.name || ent.type || 'unknown'),
      String(ent.category || 'other'),
      String(dim || 'overworld'),
      st,
      sx,
      sy,
      sz,
      ent.scale ?? null,
      ent.bbWidth ?? null,
      ent.variant ?? null,
      ent.nametag || null
    )
    tracked = {
      eid: Number(res.lastInsertRowid),
      lastX: NaN,
      lastY: NaN,
      lastZ: NaN,
      lastYaw: NaN,
      scale: ent.scale ?? null,
      bbWidth: ent.bbWidth ?? null,
      variant: ent.variant ?? null,
      nametag: ent.nametag || ''
    }
    activeMap.set(rid, tracked)
    return tracked
  }

  function onSpawn (rid, ent, dim) {
    if (!recording || !rid || !ent) return null
    const now = Date.now()
    const tracked = ensureEntity(rid, ent, dim, now)
    return tracked.eid
  }

  function onRemove (rid, reason = 'despawned') {
    const tracked = activeMap.get(rid)
    if (!tracked) return
    activeMap.delete(rid)
    try {
      endEntStmt.run(Date.now(), reason, tracked.eid)
    } catch { /* ignore */ }
  }

  function onSessionReset () {
    const now = Date.now()
    for (const tracked of activeMap.values()) {
      try {
        endEntStmt.run(now, 'session_end', tracked.eid)
      } catch { /* ignore */ }
    }
    activeMap.clear()
    flushSegment()
  }

  function sample (snapshot) {
    if (!recording || !snapshot) return
    const now = Date.now()
    pruneIfNeeded(now)

    const { entitiesMap, self, dimension } = snapshot
    const dim = dimension || 'overworld'

    if (curTicks.length && (curDim !== dim || now - curStartT > 60000)) {
      flushSegment()
    }

    const isKeyframe = curTicks.length === 0
    if (isKeyframe) {
      curStartT = now
      curDim = dim
      curBot = self ? { x: self.x, y: self.y, z: self.z } : null
    }

    const entries = []
    const seen = new Set()

    for (const [rid, ent] of entitiesMap.entries()) {
      seen.add(rid)
      const tracked = ensureEntity(rid, ent, dim, now)
      const moved =
        isKeyframe ||
        Number.isNaN(tracked.lastX) ||
        Math.abs(ent.x - tracked.lastX) > MOVE_EPS ||
        Math.abs(ent.y - tracked.lastY) > MOVE_EPS ||
        Math.abs(ent.z - tracked.lastZ) > MOVE_EPS ||
        Math.abs((ent.yaw || 0) - tracked.lastYaw) > YAW_EPS

      if (moved) {
        tracked.lastX = ent.x
        tracked.lastY = ent.y
        tracked.lastZ = ent.z
        tracked.lastYaw = ent.yaw || 0
        entries.push({ eid: tracked.eid, x: ent.x, y: ent.y, z: ent.z, yaw: ent.yaw || 0 })
      }
    }

    // Clean up any tracked entities no longer in live map
    for (const rid of [...activeMap.keys()]) {
      if (!seen.has(rid)) onRemove(rid, 'despawned')
    }

    if (entries.length > 0 || isKeyframe) {
      curTicks.push({ t: now, keyframe: isKeyframe, entries })
      if (curTicks.length >= SEGMENT_TICKS) {
        flushSegment()
      }
    }
  }

  function beginRecording (provider, persist) {
    if (provider) sampleProvider = provider
    if (persist) {
      autoRecord = true
      try { setMetaStmt.run('auto_record', '1') } catch { /* ignore */ }
    }
    if (recording) return
    recording = true
    if (sampleProvider) {
      sample(sampleProvider())
    }
    if (!timer) {
      timer = setInterval(() => {
        if (recording && sampleProvider) sample(sampleProvider())
      }, SAMPLE_MS)
      if (typeof timer.unref === 'function') timer.unref()
    }
    log(`[replay] recording started (4 Hz, ${retentionHours}h retention)`)
  }

  function start (provider) {
    beginRecording(provider, true)
  }

  function autoStart (provider) {
    if (provider) sampleProvider = provider
    if (!autoRecord) return
    beginRecording(provider, false)
  }

  function haltRecording (persist) {
    if (persist) {
      autoRecord = false
      try { setMetaStmt.run('auto_record', '0') } catch { /* ignore */ }
    }
    if (!recording) return
    recording = false
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    flushSegment()
    log('[replay] recording stopped')
  }

  function stop () {
    haltRecording(true)
  }

  function clear () {
    flushSegment()
    activeMap.clear()
    curTicks = []
    curStartT = 0
    db.exec('DELETE FROM segments; DELETE FROM entities;')
    log('[replay] recording cleared')
  }

  function status () {
    const row = statsStmt.get()
    let dbBytes = 0
    try { dbBytes = fs.statSync(file).size } catch { /* ignore */ }
    const newest = curTicks.length ? curTicks[curTicks.length - 1].t : (row.max_t || null)
    const oldest = row.min_t || (curStartT || null)
    return {
      recording,
      sampleHz: Math.round(1000 / SAMPLE_MS),
      retentionHours,
      segmentCount: (row.seg_count || 0) + (curTicks.length ? 1 : 0),
      entityCount: row.ent_count || 0,
      oldestT: oldest,
      newestT: newest,
      dbBytes
    }
  }

  function loadEntitiesByIds (eids) {
    const out = {}
    if (!eids.length) return out
    const chunkSize = 400
    for (let i = 0; i < eids.length; i += chunkSize) {
      const slice = eids.slice(i, i + chunkSize)
      const placeholders = slice.map(() => '?').join(',')
      const rows = db.prepare(`
        SELECT eid, ext_id, type, name, category, dim, spawn_t, spawn_x, spawn_y, spawn_z, end_t, end_reason, scale, bb_width, variant, nametag
        FROM entities WHERE eid IN (${placeholders})
      `).all(...slice)
      for (const r of rows) {
        out[r.eid] = {
          eid: r.eid,
          id: r.ext_id,
          type: r.type,
          name: r.name,
          category: r.category,
          dim: r.dim,
          spawnT: r.spawn_t,
          spawnX: r.spawn_x,
          spawnY: r.spawn_y,
          spawnZ: r.spawn_z,
          endT: r.end_t ?? null,
          endReason: r.end_reason ?? null,
          scale: r.scale ?? undefined,
          bbWidth: r.bb_width ?? undefined,
          variant: r.variant ?? undefined,
          nametag: r.nametag || undefined
        }
      }
    }
    return out
  }

  function queryRange (fromMs, toMs) {
    flushSegment()
    const st = status()
    const newest = st.newestT || Date.now()
    const to = Number.isFinite(toMs) && toMs > 0 ? Math.min(toMs, newest + 1000) : newest
    const rawFrom = Number.isFinite(fromMs) && fromMs > 0 ? fromMs : (to - 5 * 60 * 1000)
    const from = Math.max(rawFrom, to - MAX_QUERY_WINDOW_MS)

    const segs = segRangeStmt.all(from, to)
    const frames = []
    const eidSet = new Set()
    const currentState = new Map() // eid -> [x, y, z, yaw]
    let anchor = null

    for (const seg of segs) {
      if (!anchor && seg.bot_x != null && seg.bot_y != null && seg.bot_z != null) {
        anchor = { x: Number(seg.bot_x), y: Number(seg.bot_y), z: Number(seg.bot_z), dim: seg.dim || 'overworld' }
      }
      const ticks = decodeSegment(seg.data, seg.start_t)
      for (const tick of ticks) {
        if (tick.keyframe) {
          currentState.clear()
        }
        for (const e of tick.entries) {
          currentState.set(e.eid, [e.x, e.y, e.z, e.yaw])
          eidSet.add(e.eid)
        }
        if (tick.t >= from && tick.t <= to) {
          const snap = []
          for (const [eid, pos] of currentState.entries()) {
            snap.push([eid, pos[0], pos[1], pos[2], pos[3]])
          }
          frames.push({ t: tick.t, e: snap })
        }
      }
    }

    const entities = loadEntitiesByIds([...eidSet])

    // Filter out entities that already ended before a frame's timestamp
    for (const frame of frames) {
      frame.e = frame.e.filter(([eid]) => {
        const meta = entities[eid]
        if (!meta) return false
        if (meta.endT != null && meta.endT < frame.t - SAMPLE_MS) return false
        return true
      })
    }

    if (!anchor && frames.length && frames[0].e.length) {
      const [eid, x, y, z] = frames[0].e[0]
      const meta = entities[eid]
      anchor = { x, y, z, dim: meta?.dim || 'overworld' }
    }

    return { from, to, anchor, entities, frames }
  }

  function querySpawns ({ from = 0, to = 0, category = '', limit = 300 } = {}) {
    flushSegment()
    const maxLimit = Math.max(1, Math.min(1000, Number(limit) || 300))
    const where = []
    const params = []
    if (from > 0) {
      where.push('spawn_t >= ?')
      params.push(from)
    }
    if (to > 0) {
      where.push('spawn_t <= ?')
      params.push(to)
    }
    if (category) {
      where.push('category = ?')
      params.push(category)
    }
    const sql = `
      SELECT eid, ext_id, type, name, category, dim, spawn_t, spawn_x, spawn_y, spawn_z, end_t, end_reason, nametag
      FROM entities
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY spawn_t DESC
      LIMIT ?
    `
    params.push(maxLimit)
    return db.prepare(sql).all(...params).map((r) => ({
      eid: r.eid,
      id: r.ext_id,
      type: r.type,
      name: r.name,
      category: r.category,
      dim: r.dim,
      spawnT: r.spawn_t,
      spawnX: r.spawn_x,
      spawnY: r.spawn_y,
      spawnZ: r.spawn_z,
      endT: r.end_t ?? null,
      endReason: r.end_reason ?? null,
      nametag: r.nametag || undefined
    }))
  }

  function analyze ({ hours = 6, minAgeSec = 60, category = 'hostile', limit = 50 } = {}) {
    flushSegment()
    const now = Date.now()
    const windowHours = Math.max(0.25, Math.min(2160, Number(hours) || 6))
    const from = now - Math.round(windowHours * 60 * 60 * 1000)
    const minAgeMs = Math.max(0, Math.round((Number(minAgeSec) || 0) * 1000))
    const maxLimit = Math.max(1, Math.min(200, Number(limit) || 50))
    const cat = String(category || '').trim()

    const where = ['spawn_t >= ?']
    const params = [from]
    if (cat) {
      where.push('category = ?')
      params.push(cat)
    }
    const whereSql = where.join(' AND ')

    const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM entities WHERE ${whereSql}`).get(...params)

    // Longest-lived mobs (even if they already despawned hours ago!)
    const capHogs = db.prepare(`
      SELECT
        eid, ext_id, type, name, category, dim,
        spawn_t, spawn_x, spawn_y, spawn_z,
        end_t, end_reason, nametag,
        (COALESCE(end_t, ?) - spawn_t) AS age_ms
      FROM entities
      WHERE ${whereSql} AND (COALESCE(end_t, ?) - spawn_t) >= ?
      ORDER BY age_ms DESC
      LIMIT ?
    `).all(now, ...params, now, minAgeMs, maxLimit).map((r) => ({
      eid: r.eid,
      id: r.ext_id,
      type: r.type,
      name: r.name,
      category: r.category,
      dim: r.dim,
      spawnT: r.spawn_t,
      spawnX: r.spawn_x,
      spawnY: r.spawn_y,
      spawnZ: r.spawn_z,
      endT: r.end_t ?? null,
      endReason: r.end_reason ?? null,
      nametag: r.nametag || undefined,
      ageMs: Math.max(0, Number(r.age_ms) || 0),
      alive: r.end_t == null
    }))

    // Leak hotspots: group spawns by integer block (floor(x), floor(y), floor(z))
    const hotspots = db.prepare(`
      SELECT
        CAST(FLOOR(spawn_x) AS INTEGER) AS bx,
        CAST(FLOOR(spawn_y) AS INTEGER) AS by,
        CAST(FLOOR(spawn_z) AS INTEGER) AS bz,
        AVG(spawn_x) AS avg_x,
        AVG(spawn_y) AS avg_y,
        AVG(spawn_z) AS avg_z,
        COUNT(*) AS count,
        MAX(COALESCE(end_t, ?) - spawn_t) AS max_age_ms,
        MAX(spawn_t) AS last_spawn_t,
        GROUP_CONCAT(DISTINCT name) AS mobs
      FROM entities
      WHERE ${whereSql}
      GROUP BY bx, by, bz
      ORDER BY count DESC, max_age_ms DESC
      LIMIT 30
    `).all(now, ...params).map((r) => ({
      bx: r.bx,
      by: r.by,
      bz: r.bz,
      x: Number(r.avg_x),
      y: Number(r.avg_y),
      z: Number(r.avg_z),
      count: r.count,
      maxAgeMs: Math.max(0, Number(r.max_age_ms) || 0),
      lastSpawnT: r.last_spawn_t,
      mobs: String(r.mobs || '')
    }))

    return {
      hours: windowHours,
      minAgeSec: Math.round(minAgeMs / 1000),
      category: cat,
      totalSpawns: totalRow?.n || 0,
      capHogs,
      hotspots
    }
  }

  function close () {
    haltRecording(false)
    try { db.close() } catch { /* ignore */ }
  }

  return {
    isRecording: () => recording,
    start,
    autoStart,
    stop,
    clear,
    onSpawn,
    onRemove,
    onSessionReset,
    sample,
    flush: flushSegment,
    status,
    setConfig,
    queryRange,
    querySpawns,
    analyze,
    close
  }
}

module.exports = { createEntityReplayStore, encodeSegment, decodeSegment }
