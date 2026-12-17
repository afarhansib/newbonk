'use strict'

const fs = require('fs')
const path = require('path')
const { DatabaseSync } = require('node:sqlite')

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000 // 90 days
const PRUNE_EVERY_MS = 30 * 60 * 1000

const PHASE_META = [
  { key: 'drink_potion', label: 'Drink Omen', baselineMs: 2600, minSlowMs: 6500 },
  { key: 'wait_omen', label: 'Wait Bad Omen', baselineMs: 1200, minSlowMs: 5000 },
  { key: 'go_down', label: 'Descend Vines', baselineMs: 3200, minSlowMs: 8500 },
  { key: 'wait_raid_bar', label: 'Trigger Raid Bar', baselineMs: 5500, minSlowMs: 16000 },
  { key: 'go_up', label: 'Climb to Ledge', baselineMs: 3800, minSlowMs: 9500 },
  { key: 'wait_victory', label: 'Wait Victory', baselineMs: 95000, minSlowMs: 165000 },
  { key: 'wait_victory_clear', label: 'Victory Bar Clear', baselineMs: 12000, minSlowMs: 24000 },
  { key: 'resuming', label: 'Auto-Resuming', baselineMs: 4000, minSlowMs: 15000 }
]

const PHASE_LABEL = Object.fromEntries(PHASE_META.map((p) => [p.key, p.label]))
const PHASE_BASELINE = Object.fromEntries(PHASE_META.map((p) => [p.key, p]))
const PHASE_ORDER = new Map(PHASE_META.map((p, i) => [p.key, i]))

function percentile (sorted, p) {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))
  return sorted[idx]
}

function createRaidHistoryStore (file, { log = () => {} } = {}) {
  if (!file) {
    return {
      onStart: () => {},
      onPhase: () => {},
      onVictory: () => {},
      onStop: () => {},
      clear: () => {},
      query: ({ from = 0, to = 0 } = {}) => ({
        from,
        to,
        bounds: { oldestT: null, newestT: null, totalRaids: 0 },
        summary: { raidsCompleted: 0, raidsPerHour: 0, avgCycleMs: 0, medianCycleMs: 0, minCycleMs: 0, maxCycleMs: 0, activeMs: 0, dutyPct: 0, anomalyCount: 0 },
        phaseStats: [],
        anomalies: [],
        cycles: [],
        segments: []
      }),
      close: () => {}
    }
  }

  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE IF NOT EXISTS raid_cycles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      raid_num INTEGER,
      start_t INTEGER NOT NULL,
      end_t INTEGER,
      status TEXT NOT NULL DEFAULT 'running'
    );
    CREATE INDEX IF NOT EXISTS idx_raid_cycles_start ON raid_cycles(start_t);
    CREATE INDEX IF NOT EXISTS idx_raid_cycles_end ON raid_cycles(end_t);

    CREATE TABLE IF NOT EXISTS raid_phases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle_id INTEGER,
      phase TEXT NOT NULL,
      start_t INTEGER NOT NULL,
      end_t INTEGER,
      detail TEXT,
      outcome TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_raid_phases_start ON raid_phases(start_t);
    CREATE INDEX IF NOT EXISTS idx_raid_phases_end ON raid_phases(end_t);
    CREATE INDEX IF NOT EXISTS idx_raid_phases_cycle ON raid_phases(cycle_id);
  `)

  // Cleanly close any dangling rows left open by an unclean process kill
  try {
    const now = Date.now()
    db.prepare(`
      UPDATE raid_phases
      SET end_t = COALESCE((SELECT MAX(start_t) FROM raid_phases), ?), outcome = COALESCE(outcome, 'interrupted')
      WHERE end_t IS NULL
    `).run(now)
    db.prepare(`
      UPDATE raid_cycles
      SET end_t = COALESCE((SELECT MAX(end_t) FROM raid_phases WHERE cycle_id = raid_cycles.id), start_t),
          status = CASE WHEN status = 'running' THEN 'interrupted' ELSE status END
      WHERE end_t IS NULL
    `).run()
  } catch (err) {
    log('[raid-history] startup recovery error:', err.message)
  }

  const insertCycleStmt = db.prepare('INSERT INTO raid_cycles (raid_num, start_t, status) VALUES (?, ?, ?)')
  const updateCycleVictoryStmt = db.prepare('UPDATE raid_cycles SET status = ?, raid_num = COALESCE(?, raid_num) WHERE id = ?')
  const closeCycleStmt = db.prepare('UPDATE raid_cycles SET end_t = ?, status = CASE WHEN status = \'running\' THEN ? ELSE status END WHERE id = ? AND end_t IS NULL')
  const insertPhaseStmt = db.prepare('INSERT INTO raid_phases (cycle_id, phase, start_t, detail) VALUES (?, ?, ?, ?)')
  const closePhaseStmt = db.prepare('UPDATE raid_phases SET end_t = ?, outcome = ? WHERE id = ? AND end_t IS NULL')
  const prunePhasesStmt = db.prepare('DELETE FROM raid_phases WHERE COALESCE(end_t, start_t) < ?')
  const pruneCyclesStmt = db.prepare('DELETE FROM raid_cycles WHERE COALESCE(end_t, start_t) < ?')

  let activeCycleId = null
  let activeCycleHasVictory = false
  let activePhaseId = null
  let activePhaseKey = null
  let lastPrune = 0

  function pruneIfNeeded (now) {
    if (now - lastPrune < PRUNE_EVERY_MS) return
    lastPrune = now
    const cutoff = now - RETENTION_MS
    try {
      prunePhasesStmt.run(cutoff)
      pruneCyclesStmt.run(cutoff)
    } catch { /* ignore */ }
  }

  function closeOpenPhase (now, outcome = 'ok') {
    if (activePhaseId != null) {
      try {
        closePhaseStmt.run(now, outcome, activePhaseId)
      } catch { /* ignore */ }
      activePhaseId = null
      activePhaseKey = null
    }
  }

  function closeOpenCycle (now, fallbackStatus = 'completed') {
    if (activeCycleId != null) {
      try {
        closeCycleStmt.run(now, activeCycleHasVictory ? 'victory' : fallbackStatus, activeCycleId)
      } catch { /* ignore */ }
      activeCycleId = null
      activeCycleHasVictory = false
    }
  }

  function startNewCycle (now, raidNum = null) {
    closeOpenCycle(now, 'completed')
    try {
      const res = insertCycleStmt.run(raidNum, now, 'running')
      activeCycleId = Number(res.lastInsertRowid)
      activeCycleHasVictory = false
    } catch (err) {
      log('[raid-history] insert cycle failed:', err.message)
    }
  }

  function onStart (raidNum = null) {
    const now = Date.now()
    pruneIfNeeded(now)
    closeOpenPhase(now, 'restart')
    startNewCycle(now, raidNum)
  }

  function onPhase (phase, detail = '', { nextRaidNum = null } = {}) {
    const now = Date.now()
    pruneIfNeeded(now)
    const cleanPhase = String(phase || '').trim()
    if (!cleanPhase || cleanPhase === 'idle') {
      closeOpenPhase(now, 'idle')
      return
    }

    // Starting a fresh cycle after victory bar cleared (or if no cycle open yet)
    const prevPhase = activePhaseKey
    const outcome = /timeout|retry/i.test(detail) ? 'retry' : 'ok'
    closeOpenPhase(now, outcome)

    if (
      activeCycleId == null ||
      (cleanPhase === 'drink_potion' && (prevPhase === 'wait_victory_clear' || prevPhase === 'wait_victory' || activeCycleHasVictory))
    ) {
      startNewCycle(now, nextRaidNum)
    }

    try {
      const res = insertPhaseStmt.run(activeCycleId, cleanPhase, now, detail ? String(detail).slice(0, 240) : null)
      activePhaseId = Number(res.lastInsertRowid)
      activePhaseKey = cleanPhase
    } catch (err) {
      log('[raid-history] insert phase failed:', err.message)
    }
  }

  function onVictory (raidNum = null) {
    activeCycleHasVictory = true
    if (activeCycleId != null) {
      try {
        updateCycleVictoryStmt.run('victory', raidNum, activeCycleId)
      } catch { /* ignore */ }
    }
  }

  function onStop (reason = 'stopped') {
    const now = Date.now()
    const isDisconnect = /disconnect/i.test(reason)
    closeOpenPhase(now, isDisconnect ? 'disconnect' : 'stopped')
    closeOpenCycle(now, isDisconnect ? 'disconnected' : 'stopped')
  }

  function clear () {
    activePhaseId = null
    activePhaseKey = null
    activeCycleId = null
    activeCycleHasVictory = false
    try {
      db.exec('DELETE FROM raid_phases; DELETE FROM raid_cycles;')
    } catch (err) {
      log('[raid-history] clear failed:', err.message)
    }
  }

  function query ({ from: rawFrom = 0, to: rawTo = 0 } = {}) {
    const now = Date.now()
    const boundsRow = db.prepare(`
      SELECT
        (SELECT MIN(start_t) FROM raid_phases) AS min_t,
        (SELECT MAX(COALESCE(end_t, ?)) FROM raid_phases) AS max_t,
        (SELECT COUNT(*) FROM raid_cycles WHERE status = 'victory') AS total_raids
    `).get(now)

    const oldestT = boundsRow?.min_t != null ? Number(boundsRow.min_t) : null
    const newestT = boundsRow?.max_t != null ? Number(boundsRow.max_t) : null
    const totalRaids = Number(boundsRow?.total_raids) || 0

    const to = rawTo > 0 ? Math.round(rawTo) : now
    const from = rawFrom > 0 ? Math.round(rawFrom) : (to - 30 * 60 * 1000)
    const spanMs = Math.max(1000, to - from)

    // Fetch all phases overlapping [from, to]
    const phaseRows = db.prepare(`
      SELECT p.id, p.cycle_id, p.phase, p.start_t, p.end_t, p.detail, p.outcome, c.raid_num, c.status AS cycle_status
      FROM raid_phases p
      LEFT JOIN raid_cycles c ON c.id = p.cycle_id
      WHERE COALESCE(p.end_t, ?) >= ? AND p.start_t <= ?
      ORDER BY p.start_t ASC, p.id ASC
    `).all(now, from, to)

    // Group raw phase durations by phase type to establish usual (median) time
    const durationsByPhase = new Map()
    for (const r of phaseRows) {
      const rawEnd = r.end_t != null ? Number(r.end_t) : now
      const rawDur = Math.max(0, rawEnd - Number(r.start_t))
      // Ignore still-running phase that just started (<2s) for median baseline unless it's already long
      if (r.end_t == null && rawDur < 3000) continue
      let list = durationsByPhase.get(r.phase)
      if (!list) {
        list = []
        durationsByPhase.set(r.phase, list)
      }
      list.push(rawDur)
    }

    const statsMap = new Map()
    for (const [phase, list] of durationsByPhase.entries()) {
      const sorted = [...list].sort((a, b) => a - b)
      const totalMs = sorted.reduce((acc, v) => acc + v, 0)
      const avgMs = Math.round(totalMs / sorted.length)
      const medianMs = Math.round(percentile(sorted, 0.5))
      const p90Ms = Math.round(percentile(sorted, 0.9))
      const meta = PHASE_BASELINE[phase]
      // Usual reference: empirical median when >=3 samples, blended with sensible floor
      const usualMs = sorted.length >= 3
        ? Math.max(800, medianMs)
        : (meta?.baselineMs || Math.max(1000, medianMs))
      const slowThresholdMs = Math.max(
        meta?.minSlowMs || 8000,
        Math.round(usualMs * 1.65),
        usualMs + 4000
      )
      statsMap.set(phase, {
        phase,
        label: PHASE_LABEL[phase] || phase,
        count: sorted.length,
        totalMs: 0, // clipped to [from, to] below
        rawTotalMs: totalMs,
        avgMs,
        medianMs,
        p90Ms,
        minMs: sorted[0],
        maxMs: sorted[sorted.length - 1],
        usualMs,
        slowThresholdMs,
        anomalyCount: 0,
        sharePct: 0
      })
    }

    let activeMs = 0
    const anomalies = []
    const segments = []

    for (const r of phaseRows) {
      const isCurrent = r.end_t == null
      const rawStart = Number(r.start_t)
      const rawEnd = isCurrent ? Math.min(now, to) : Number(r.end_t)
      const rawDurationMs = Math.max(0, (isCurrent ? now : Number(r.end_t)) - rawStart)
      const clipStart = Math.max(from, rawStart)
      const clipEnd = Math.min(to, Math.max(clipStart, rawEnd))
      const clippedMs = Math.max(0, clipEnd - clipStart)

      activeMs += clippedMs
      let st = statsMap.get(r.phase)
      if (!st) {
        const meta = PHASE_BASELINE[r.phase]
        st = {
          phase: r.phase,
          label: PHASE_LABEL[r.phase] || r.phase,
          count: 1,
          totalMs: 0,
          rawTotalMs: rawDurationMs,
          avgMs: rawDurationMs,
          medianMs: rawDurationMs,
          p90Ms: rawDurationMs,
          minMs: rawDurationMs,
          maxMs: rawDurationMs,
          usualMs: meta?.baselineMs || Math.max(1000, rawDurationMs),
          slowThresholdMs: meta?.minSlowMs || 10000,
          anomalyCount: 0,
          sharePct: 0
        }
        statsMap.set(r.phase, st)
      }
      st.totalMs += clippedMs

      const isSlow = rawDurationMs >= st.slowThresholdMs || r.outcome === 'retry'
      if (isSlow) {
        st.anomalyCount += 1
        const ratio = st.usualMs > 0 ? Math.round((rawDurationMs / st.usualMs) * 10) / 10 : 1
        anomalies.push({
          id: r.id,
          cycleId: r.cycle_id,
          raidNum: r.raid_num ?? null,
          phase: r.phase,
          label: PHASE_LABEL[r.phase] || r.phase,
          startT: rawStart,
          endT: isCurrent ? now : Number(r.end_t),
          durationMs: rawDurationMs,
          usualMs: st.usualMs,
          ratio,
          outcome: r.outcome || 'slow',
          detail: r.detail || null
        })
      }

      segments.push({
        id: r.id,
        cycleId: r.cycle_id,
        raidNum: r.raid_num ?? null,
        phase: r.phase,
        label: PHASE_LABEL[r.phase] || r.phase,
        startT: clipStart,
        endT: clipEnd,
        rawStartT: rawStart,
        rawEndT: isCurrent ? now : Number(r.end_t),
        durationMs: rawDurationMs,
        usualMs: st.usualMs,
        isCurrent,
        isAnomaly: isSlow,
        outcome: r.outcome || 'ok',
        detail: r.detail || null
      })
    }

    const phaseStats = [...statsMap.values()]
      .map((s) => ({
        ...s,
        sharePct: activeMs > 0 ? Math.round((s.totalMs / activeMs) * 1000) / 10 : 0
      }))
      .sort((a, b) => {
        const oa = PHASE_ORDER.has(a.phase) ? PHASE_ORDER.get(a.phase) : 99
        const ob = PHASE_ORDER.has(b.phase) ? PHASE_ORDER.get(b.phase) : 99
        return oa - ob
      })

    // Query cycles overlapping [from, to]
    const cycleRows = db.prepare(`
      SELECT id, raid_num, start_t, end_t, status
      FROM raid_cycles
      WHERE COALESCE(end_t, ?) >= ? AND start_t <= ?
      ORDER BY start_t DESC, id DESC
      LIMIT 120
    `).all(now, from, to)

    const phasesByCycle = new Map()
    for (const seg of segments) {
      if (seg.cycleId == null) continue
      let arr = phasesByCycle.get(seg.cycleId)
      if (!arr) {
        arr = []
        phasesByCycle.set(seg.cycleId, arr)
      }
      arr.push({
        phase: seg.phase,
        label: seg.label,
        durationMs: seg.durationMs,
        isAnomaly: seg.isAnomaly
      })
    }

    const completedDurations = []
    let raidsCompleted = 0
    const cycles = cycleRows.map((c) => {
      const cStart = Number(c.start_t)
      const cEnd = c.end_t != null ? Number(c.end_t) : now
      const dur = Math.max(0, cEnd - cStart)
      // Count victorious cycles whose completion (or active span) falls in [from, to]
      if (c.status === 'victory' && cEnd >= from && cEnd <= to + 1000) {
        raidsCompleted += 1
        if (c.end_t != null) completedDurations.push(dur)
      }
      return {
        id: c.id,
        raidNum: c.raid_num ?? null,
        startT: cStart,
        endT: c.end_t != null ? Number(c.end_t) : null,
        durationMs: dur,
        status: c.status,
        phases: phasesByCycle.get(c.id) || []
      }
    })

    completedDurations.sort((a, b) => a - b)
    const avgCycleMs = completedDurations.length
      ? Math.round(completedDurations.reduce((a, b) => a + b, 0) / completedDurations.length)
      : 0
    const medianCycleMs = completedDurations.length ? Math.round(percentile(completedDurations, 0.5)) : 0
    const minCycleMs = completedDurations.length ? completedDurations[0] : 0
    const maxCycleMs = completedDurations.length ? completedDurations[completedDurations.length - 1] : 0

    const activeHours = activeMs > 30_000 ? activeMs / 3_600_000 : spanMs / 3_600_000
    const raidsPerHour = raidsCompleted > 0 && activeHours > 0
      ? Math.round((raidsCompleted / activeHours) * 10) / 10
      : 0
    const dutyPct = Math.min(100, Math.round((activeMs / spanMs) * 100))

    anomalies.sort((a, b) => (b.ratio - a.ratio) || (b.startT - a.startT))

    return {
      from,
      to,
      bounds: { oldestT, newestT, totalRaids },
      summary: {
        raidsCompleted,
        raidsPerHour,
        avgCycleMs,
        medianCycleMs,
        minCycleMs,
        maxCycleMs,
        activeMs,
        dutyPct,
        anomalyCount: anomalies.length
      },
      phaseStats,
      anomalies: anomalies.slice(0, 60),
      cycles,
      segments
    }
  }

  function close () {
    try { db.close() } catch { /* ignore */ }
  }

  return {
    onStart,
    onPhase,
    onVictory,
    onStop,
    clear,
    query,
    close
  }
}

module.exports = { createRaidHistoryStore, PHASE_META, PHASE_LABEL }
