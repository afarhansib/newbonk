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
      querySpawns: () => ({ spawns: [], total: 0, offset: 0, limit: 200, hasMore: false, byMob: [], histogram: [] }),
      queryTimeline: () => ({ from: 0, to: 0, bucketMs: 60000, total: 0, stallBuckets: 0, buckets: [], byMob: [] }),
      overview: () => ({ oldestT: null, newestT: null, bins: [] }),
      analyze: () => ({ hours: 6, minAgeSec: 60, capHogs: [], hotspots: [], totalSpawns: 0 }),
      recordCombat: () => null,
      queryCombat: () => [],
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
    CREATE TABLE IF NOT EXISTS combat_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      t INTEGER NOT NULL,
      kind TEXT NOT NULL,
      damage REAL,
      hp REAL,
      max_hp REAL,
      cause TEXT,
      dim TEXT,
      x REAL,
      y REAL,
      z REAL,
      nearest_mob TEXT,
      nearest_dist REAL,
      summary TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_combat_t ON combat_events(t);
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
  const pruneCombatStmt = db.prepare('DELETE FROM combat_events WHERE t < ?')
  const insertCombatStmt = db.prepare(`
    INSERT INTO combat_events (t, kind, damage, hp, max_hp, cause, dim, x, y, z, nearest_mob, nearest_dist, summary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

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
    const combatCutoff = now - Math.max(retentionHours, 30 * 24) * 60 * 60 * 1000
    try {
      pruneSegStmt.run(cutoff)
      pruneEntStmt.run(cutoff, cutoff)
      pruneCombatStmt.run(combatCutoff)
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

    // Also record the bot's own 4Hz position so deaths/walks are visible in 3D replay
    if (self && Number.isFinite(self.x) && Number.isFinite(self.y) && Number.isFinite(self.z)) {
      const botRid = '__bot__'
      seen.add(botRid)
      const botFeetY = Number(self.y) - 1.62
      const botEnt = {
        id: botRid,
        type: 'minecraft:player',
        name: 'Bot',
        category: 'player',
        x: Number(self.x),
        y: botFeetY,
        z: Number(self.z),
        yaw: Number(self.yaw || 0),
        nametag: 'Bot'
      }
      const tracked = ensureEntity(botRid, botEnt, dim, now)
      const moved =
        isKeyframe ||
        Number.isNaN(tracked.lastX) ||
        Math.abs(botEnt.x - tracked.lastX) > MOVE_EPS ||
        Math.abs(botEnt.y - tracked.lastY) > MOVE_EPS ||
        Math.abs(botEnt.z - tracked.lastZ) > MOVE_EPS ||
        Math.abs(botEnt.yaw - tracked.lastYaw) > YAW_EPS
      if (moved) {
        tracked.lastX = botEnt.x
        tracked.lastY = botEnt.y
        tracked.lastZ = botEnt.z
        tracked.lastYaw = botEnt.yaw
        entries.push({ eid: tracked.eid, x: botEnt.x, y: botEnt.y, z: botEnt.z, yaw: botEnt.yaw })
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
      const segBot = (seg.bot_x != null && seg.bot_y != null && seg.bot_z != null)
        ? [Number(seg.bot_x), Number(seg.bot_y) - 1.62, Number(seg.bot_z)]
        : null
      if (!anchor && segBot) {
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
          frames.push({ t: tick.t, e: snap, _segBot: segBot })
        }
      }
    }

    const entities = loadEntitiesByIds([...eidSet])
    const realBotEids = new Set()
    for (const [k, meta] of Object.entries(entities)) {
      if (meta && (meta.id === '__bot__' || meta.category === 'player')) realBotEids.add(Number(k))
    }

    let firstFallbackBot = null
    // Filter out entities that already ended before a frame's timestamp, and synthesize fallback Bot from segment bot_x/y/z
    for (const frame of frames) {
      frame.e = frame.e.filter(([eid]) => {
        const meta = entities[eid]
        if (!meta) return false
        if (meta.endT != null && meta.endT < frame.t - SAMPLE_MS) return false
        return true
      })
      const hasRealBot = frame.e.some(([eid]) => realBotEids.has(eid))
      if (!hasRealBot && frame._segBot) {
        if (!firstFallbackBot) firstFallbackBot = { t: frame.t, pos: frame._segBot }
        frame.e.push([0, frame._segBot[0], frame._segBot[1], frame._segBot[2], 0])
      }
      delete frame._segBot
    }

    if (firstFallbackBot) {
      entities[0] = {
        eid: 0,
        id: '__bot__',
        type: 'minecraft:player',
        name: 'Bot',
        category: 'player',
        dim: anchor?.dim || 'overworld',
        spawnT: firstFallbackBot.t,
        spawnX: firstFallbackBot.pos[0],
        spawnY: firstFallbackBot.pos[1],
        spawnZ: firstFallbackBot.pos[2],
        endT: null,
        endReason: null,
        nametag: 'Bot'
      }
    }

    if (!anchor && frames.length && frames[0].e.length) {
      const [eid, x, y, z] = frames[0].e[0]
      const meta = entities[eid]
      anchor = { x, y, z, dim: meta?.dim || 'overworld' }
    }

    return { from, to, anchor, entities, frames }
  }

  function querySpawns ({ from = 0, to = 0, category = '', search = '', limit = 200, offset = 0, order = 'desc' } = {}) {
    flushSegment()
    const maxLimit = Math.max(1, Math.min(1000, Number(limit) || 200))
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0))
    const dir = String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC'
    const st = from > 0 && to > 0 ? null : status()
    const effTo = to > 0 ? Math.round(to) : (st?.newestT || Date.now())
    const effFrom = from > 0 ? Math.round(from) : (effTo - 30 * 60 * 1000)
    const baseWhere = []
    const baseParams = []
    if (effFrom > 0) {
      baseWhere.push('spawn_t >= ?')
      baseParams.push(effFrom)
    }
    if (effTo > 0) {
      baseWhere.push('spawn_t <= ?')
      baseParams.push(effTo)
    }
    if (category) {
      baseWhere.push('category = ?')
      baseParams.push(category)
    } else {
      baseWhere.push("category != 'player'")
    }
    const baseWhereSql = baseWhere.length ? 'WHERE ' + baseWhere.join(' AND ') : ''
    const byMob = db.prepare(`
      SELECT name, type, category, COUNT(*) AS count
      FROM entities
      ${baseWhereSql}
      GROUP BY name
      ORDER BY count DESC
      LIMIT 16
    `).all(...baseParams).map((r) => ({
      name: r.name,
      type: r.type,
      category: r.category,
      count: Number(r.count) || 0
    }))

    const where = [...baseWhere]
    const params = [...baseParams]
    const q = String(search || '').trim().toLowerCase()
    if (q) {
      const like = `%${q}%`
      where.push('(LOWER(name) LIKE ? OR LOWER(type) LIKE ? OR LOWER(COALESCE(nametag, \'\')) LIKE ?)')
      params.push(like, like, like)
    }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''
    const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM entities ${whereSql}`).get(...params)
    const total = Number(totalRow?.n) || 0

    let histogram = []
    if (from > 0 && to > from) {
      const bins = 60
      const span = Math.max(1, to - from)
      const histRows = db.prepare(`
        SELECT CAST(((spawn_t - ?) * ${bins}) / ? AS INTEGER) AS b, COUNT(*) AS n
        FROM entities
        ${whereSql}
        GROUP BY b
      `).all(from, span, ...params)
      histogram = new Array(bins).fill(0)
      for (const hr of histRows) {
        const idx = Math.max(0, Math.min(bins - 1, Number(hr.b) || 0))
        histogram[idx] += Number(hr.n) || 0
      }
    }

    const sql = `
      SELECT eid, ext_id, type, name, category, dim, spawn_t, spawn_x, spawn_y, spawn_z, end_t, end_reason, nametag
      FROM entities
      ${whereSql}
      ORDER BY spawn_t ${dir}, eid ${dir}
      LIMIT ? OFFSET ?
    `
    const spawns = db.prepare(sql).all(...params, maxLimit, safeOffset).map((r) => ({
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
    return {
      spawns,
      total,
      offset: safeOffset,
      limit: maxLimit,
      hasMore: safeOffset + spawns.length < total,
      byMob,
      histogram
    }
  }

  function queryTimeline ({ from = 0, to = 0, category = '', search = '' } = {}) {
    flushSegment()
    const st = status()
    const endT = to > 0 ? Math.round(to) : (st.newestT || Date.now())
    const startT = from > 0 ? Math.round(from) : (endT - 30 * 60 * 1000)
    if (endT <= startT) {
      return { from: startT, to: endT, bucketMs: 60000, total: 0, stallBuckets: 0, buckets: [], byMob: [] }
    }
    const span = endT - startT
    const bucketMs = span > 2 * 60 * 60 * 1000 ? 5 * 60 * 1000 : 60 * 1000
    const alignedStart = Math.floor(startT / bucketMs) * bucketMs
    const alignedEnd = Math.ceil(endT / bucketMs) * bucketMs
    const bucketCount = Math.max(1, Math.min(240, Math.ceil((alignedEnd - alignedStart) / bucketMs)))

    const baseWhere = ['spawn_t >= ?', 'spawn_t <= ?']
    const baseParams = [startT, endT]
    if (category) {
      baseWhere.push('category = ?')
      baseParams.push(category)
    } else {
      baseWhere.push("category != 'player'")
    }
    const baseWhereSql = 'WHERE ' + baseWhere.join(' AND ')
    const byMob = db.prepare(`
      SELECT name, type, category, COUNT(*) AS count
      FROM entities
      ${baseWhereSql}
      GROUP BY name
      ORDER BY count DESC
      LIMIT 16
    `).all(...baseParams).map((r) => ({
      name: r.name,
      type: r.type,
      category: r.category,
      count: Number(r.count) || 0
    }))

    const where = [...baseWhere]
    const params = [...baseParams]
    const q = String(search || '').trim().toLowerCase()
    if (q) {
      const like = `%${q}%`
      where.push('(LOWER(name) LIKE ? OR LOWER(type) LIKE ? OR LOWER(COALESCE(nametag, \'\')) LIKE ?)')
      params.push(like, like, like)
    }
    const whereSql = 'WHERE ' + where.join(' AND ')

    const buckets = Array.from({ length: bucketCount }, (_, i) => {
      const t0 = alignedStart + i * bucketMs
      const t1 = Math.min(endT, t0 + bucketMs - 1)
      return {
        t0: Math.max(startT, t0),
        t1,
        count: 0,
        maxAgeMs: 0,
        deaths: 0,
        mobsMap: new Map()
      }
    })

    const rows = db.prepare(`
      SELECT
        CAST((spawn_t - ?) / ? AS INTEGER) AS b,
        name,
        COUNT(*) AS n,
        MAX(COALESCE(end_t, ?) - spawn_t) AS max_age
      FROM entities
      ${whereSql}
      GROUP BY b, name
    `).all(alignedStart, bucketMs, endT, ...params)

    let total = 0
    for (const r of rows) {
      const idx = Math.max(0, Math.min(bucketCount - 1, Number(r.b) || 0))
      const bk = buckets[idx]
      const n = Number(r.n) || 0
      bk.count += n
      total += n
      const age = Math.max(0, Number(r.max_age) || 0)
      if (age > bk.maxAgeMs) bk.maxAgeMs = age
      bk.mobsMap.set(r.name, (bk.mobsMap.get(r.name) || 0) + n)
    }

    try {
      const dRows = db.prepare(`
        SELECT CAST((t - ?) / ? AS INTEGER) AS b, COUNT(*) AS n
        FROM combat_events
        WHERE t >= ? AND t <= ? AND kind = 'death'
        GROUP BY b
      `).all(alignedStart, bucketMs, startT, endT)
      for (const dr of dRows) {
        const idx = Math.max(0, Math.min(bucketCount - 1, Number(dr.b) || 0))
        buckets[idx].deaths += Number(dr.n) || 0
      }
    } catch { /* ignore */ }

    let stallBuckets = 0
    const outBuckets = buckets.map((bk) => {
      if (bk.count === 0) stallBuckets += 1
      const mobs = [...bk.mobsMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([name, count]) => ({ name, count }))
      return {
        t0: bk.t0,
        t1: bk.t1,
        count: bk.count,
        maxAgeMs: bk.maxAgeMs,
        deaths: bk.deaths,
        mobs
      }
    })

    return {
      from: startT,
      to: endT,
      bucketMs,
      total,
      stallBuckets,
      buckets: outBuckets,
      byMob
    }
  }

  function analyze ({ hours = 6, from: explicitFrom = 0, to: explicitTo = 0, minAgeSec = 60, category = 'hostile', limit = 50 } = {}) {
    flushSegment()
    const now = Date.now()
    const useExplicit = explicitFrom > 0 && explicitTo > explicitFrom
    const windowHours = useExplicit
      ? Math.max(0.01, (explicitTo - explicitFrom) / (60 * 60 * 1000))
      : Math.max(0.25, Math.min(2160, Number(hours) || 6))
    const from = useExplicit ? Math.round(explicitFrom) : (now - Math.round(windowHours * 60 * 60 * 1000))
    const to = useExplicit ? Math.round(explicitTo) : now
    const minAgeMs = Math.max(0, Math.round((Number(minAgeSec) || 0) * 1000))
    const maxLimit = Math.max(1, Math.min(200, Number(limit) || 50))
    const cat = String(category || '').trim()

    const where = ['spawn_t >= ?', 'spawn_t <= ?']
    const params = [from, to]
    if (cat) {
      where.push('category = ?')
      params.push(cat)
    } else {
      where.push("category != 'player'")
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

    // Per-mob breakdown & recorded-minute farm health + auto stall diagnosis
    const totalSpawns = Number(totalRow?.n) || 0
    const recordedMinRows = db.prepare(`
      SELECT DISTINCT CAST(start_t / 60000 AS INTEGER) AS m
      FROM segments
      WHERE end_t >= ? AND start_t <= ?
      ORDER BY m ASC
    `).all(from, to)
    const recordedMins = recordedMinRows.map((r) => Number(r.m))

    const spawnMinRows = db.prepare(`
      SELECT CAST(spawn_t / 60000 AS INTEGER) AS m, COUNT(*) AS n
      FROM entities
      WHERE ${whereSql}
      GROUP BY m
    `).all(...params)
    const spawnsByMin = new Map()
    for (const r of spawnMinRows) spawnsByMin.set(Number(r.m), Number(r.n) || 0)

    const nonZeroRates = recordedMins
      .map((m) => spawnsByMin.get(m) || 0)
      .filter((n) => n > 0)
      .sort((a, b) => a - b)
    const medianRate = nonZeroRates.length ? nonZeroRates[Math.floor(nonZeroRates.length / 2)] : 0
    const stallThreshold = medianRate >= 4 ? Math.max(1, Math.floor(medianRate * 0.12)) : 0

    let activeMinutes = 0
    let stallMinutes = 0
    let activeSpawns = 0
    const stalls = []
    let curStall = null

    for (let i = 0; i < recordedMins.length; i++) {
      const m = recordedMins[i]
      const n = spawnsByMin.get(m) || 0
      const contiguous = i > 0 && recordedMins[i - 1] === m - 1
      const isStallMin = medianRate >= 4 && n <= stallThreshold
      if (isStallMin) {
        stallMinutes += 1
        if (curStall && contiguous) {
          curStall.endMin = m
          curStall.spawnsDuring += n
        } else {
          if (curStall && curStall.endMin - curStall.startMin + 1 >= 3) stalls.push(curStall)
          curStall = { startMin: m, endMin: m, spawnsDuring: n }
        }
      } else {
        activeMinutes += 1
        activeSpawns += n
        if (curStall && curStall.endMin - curStall.startMin + 1 >= 3) stalls.push(curStall)
        curStall = null
      }
    }
    if (curStall && curStall.endMin - curStall.startMin + 1 >= 3) stalls.push(curStall)

    const culpritStmt = db.prepare(`
      SELECT eid, ext_id, type, name, category, spawn_t, spawn_x, spawn_y, spawn_z, end_t,
             (COALESCE(end_t, ?) - spawn_t) AS age_ms
      FROM entities
      WHERE spawn_t <= ? AND COALESCE(end_t, ?) >= ?
        AND (COALESCE(end_t, ?) - spawn_t) >= 60000
        ${cat ? 'AND category = ?' : "AND category != 'player'"}
      ORDER BY age_ms DESC
      LIMIT 3
    `)

    const diagnosedStalls = stalls
      .sort((a, b) => b.endMin - a.endMin)
      .slice(0, 12)
      .map((s) => {
        const startT = Math.max(from, s.startMin * 60000)
        const endT = Math.min(to, (s.endMin + 1) * 60000 - 1)
        const cParams = cat
          ? [now, endT, now, startT, now, cat]
          : [now, endT, now, startT, now]
        const culprits = culpritStmt.all(...cParams).map((r) => ({
          eid: r.eid,
          name: r.name,
          type: r.type,
          category: r.category,
          spawnT: r.spawn_t,
          spawnX: r.spawn_x,
          spawnY: r.spawn_y,
          spawnZ: r.spawn_z,
          ageMs: Math.max(0, Number(r.age_ms) || 0)
        }))
        return {
          startT,
          endT,
          durationMs: Math.max(60000, endT - startT),
          spawnsDuring: s.spawnsDuring,
          culprits
        }
      })

    const recordedHours = Math.max(1 / 60, recordedMins.length / 60)
    const activeHours = Math.max(1 / 60, activeMinutes / 60)
    const byMob = db.prepare(`
      SELECT name, type, category, COUNT(*) AS count
      FROM entities
      WHERE ${whereSql}
      GROUP BY name
      ORDER BY count DESC
      LIMIT 10
    `).all(...params).map((r) => {
      const count = Number(r.count) || 0
      return {
        name: r.name,
        type: r.type,
        category: r.category,
        count,
        pct: totalSpawns > 0 ? Math.round((count / totalSpawns) * 1000) / 10 : 0,
        perHr: Math.round(count / recordedHours)
      }
    })

    let deaths = []
    try {
      deaths = db.prepare(`
        SELECT id, t, kind, damage, hp, max_hp, cause, dim, x, y, z, nearest_mob, nearest_dist, summary
        FROM combat_events
        WHERE kind = 'death' AND t >= ? AND t <= ?
        ORDER BY t DESC
        LIMIT 20
      `).all(from, to).map((r) => ({
        id: r.id,
        t: r.t,
        kind: r.kind,
        damage: r.damage,
        hp: r.hp,
        maxHp: r.max_hp,
        cause: r.cause,
        dim: r.dim,
        x: r.x,
        y: r.y,
        z: r.z,
        nearestMob: r.nearest_mob,
        nearestDist: r.nearest_dist,
        summary: r.summary
      }))
    } catch { /* ignore */ }

    const health = {
      recordedMinutes: recordedMins.length,
      activeMinutes,
      stallMinutes,
      uptimePct: recordedMins.length > 0 ? Math.round((activeMinutes / recordedMins.length) * 100) : 100,
      activeRatePerHr: activeMinutes > 0 ? Math.round(activeSpawns / activeHours) : 0,
      overallRatePerHr: recordedMins.length > 0 ? Math.round(totalSpawns / recordedHours) : 0,
      byMob
    }

    return {
      hours: windowHours,
      minAgeSec: Math.round(minAgeMs / 1000),
      category: cat,
      totalSpawns,
      capHogs,
      hotspots,
      health,
      stalls: diagnosedStalls,
      deaths
    }
  }

  function recordCombat (ev = {}) {
    const t = Number(ev.t) || Date.now()
    const kind = String(ev.kind || 'hurt')
    const damage = ev.damage != null && Number.isFinite(Number(ev.damage)) ? Number(ev.damage) : null
    const hp = ev.hp != null && Number.isFinite(Number(ev.hp)) ? Number(ev.hp) : null
    const maxHp = ev.maxHp != null && Number.isFinite(Number(ev.maxHp)) ? Number(ev.maxHp) : null
    const cause = ev.cause ? String(ev.cause) : null
    const dim = ev.dim ? String(ev.dim) : null
    const x = ev.x != null && Number.isFinite(Number(ev.x)) ? Number(ev.x) : null
    const y = ev.y != null && Number.isFinite(Number(ev.y)) ? Number(ev.y) : null
    const z = ev.z != null && Number.isFinite(Number(ev.z)) ? Number(ev.z) : null
    const nearestMob = ev.nearestMob ? String(ev.nearestMob) : null
    const nearestDist = ev.nearestDist != null && Number.isFinite(Number(ev.nearestDist)) ? Number(ev.nearestDist) : null
    const summary = ev.summary ? String(ev.summary) : null
    try {
      const info = insertCombatStmt.run(t, kind, damage, hp, maxHp, cause, dim, x, y, z, nearestMob, nearestDist, summary)
      return {
        id: Number(info.lastInsertRowid),
        t,
        kind,
        damage,
        hp,
        maxHp,
        cause,
        dim,
        x,
        y,
        z,
        nearestMob,
        nearestDist,
        summary
      }
    } catch (err) {
      log('[replay] recordCombat failed:', err.message)
      return null
    }
  }

  function queryCombat ({ limit = 100, kind = '', since = 0 } = {}) {
    const maxRows = Math.max(1, Math.min(500, Number(limit) || 100))
    const where = []
    const params = []
    if (kind && kind !== 'all') {
      where.push('kind = ?')
      params.push(String(kind))
    }
    if (since > 0) {
      where.push('t >= ?')
      params.push(Number(since))
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    try {
      return db.prepare(`
        SELECT id, t, kind, damage, hp, max_hp, cause, dim, x, y, z, nearest_mob, nearest_dist, summary
        FROM combat_events
        ${whereSql}
        ORDER BY t DESC, id DESC
        LIMIT ?
      `).all(...params, maxRows).map((r) => ({
        id: r.id,
        t: r.t,
        kind: r.kind,
        damage: r.damage,
        hp: r.hp,
        maxHp: r.max_hp,
        cause: r.cause,
        dim: r.dim,
        x: r.x,
        y: r.y,
        z: r.z,
        nearestMob: r.nearest_mob,
        nearestDist: r.nearest_dist,
        summary: r.summary
      }))
    } catch (err) {
      log('[replay] queryCombat failed:', err.message)
      return []
    }
  }

  function overview ({ bins = 48 } = {}) {
    flushSegment()
    const st = status()
    if (!st.oldestT || !st.newestT || st.newestT <= st.oldestT) {
      return { oldestT: st.oldestT, newestT: st.newestT, bins: [] }
    }
    const count = Math.max(12, Math.min(96, Math.floor(Number(bins) || 48)))
    const from = st.oldestT
    const to = st.newestT
    const span = Math.max(1, to - from)
    const out = Array.from({ length: count }, (_, i) => ({
      t0: Math.round(from + (i / count) * span),
      t1: Math.round(from + ((i + 1) / count) * span),
      spawns: 0,
      deaths: 0,
      hasFrames: false
    }))
    try {
      const segRows = db.prepare(`
        SELECT CAST(((start_t - ?) * ${count}) / ? AS INTEGER) AS b
        FROM segments
        WHERE start_t >= ? AND start_t <= ?
        GROUP BY b
      `).all(from, span, from, to)
      for (const r of segRows) {
        const idx = Math.max(0, Math.min(count - 1, Number(r.b) || 0))
        out[idx].hasFrames = true
      }
      const spRows = db.prepare(`
        SELECT CAST(((spawn_t - ?) * ${count}) / ? AS INTEGER) AS b, COUNT(*) AS n
        FROM entities
        WHERE spawn_t >= ? AND spawn_t <= ? AND category != 'player'
        GROUP BY b
      `).all(from, span, from, to)
      for (const r of spRows) {
        const idx = Math.max(0, Math.min(count - 1, Number(r.b) || 0))
        out[idx].spawns += Number(r.n) || 0
      }
      const dRows = db.prepare(`
        SELECT CAST(((t - ?) * ${count}) / ? AS INTEGER) AS b, COUNT(*) AS n
        FROM combat_events
        WHERE t >= ? AND t <= ? AND kind = 'death'
        GROUP BY b
      `).all(from, span, from, to)
      for (const r of dRows) {
        const idx = Math.max(0, Math.min(count - 1, Number(r.b) || 0))
        out[idx].deaths += Number(r.n) || 0
      }
    } catch (err) {
      log('[replay] overview failed:', err.message)
    }
    return { oldestT: from, newestT: to, bins: out }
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
    queryTimeline,
    overview,
    analyze,
    recordCombat,
    queryCombat,
    close
  }
}

module.exports = { createEntityReplayStore, encodeSegment, decodeSegment }
