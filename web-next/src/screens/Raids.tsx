import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { api } from '../api'
import DateTimeRangePicker from '../components/DateTimeRangePicker'
import { activeBot, postJson, state, token } from '../store'
import type { RaidCycleRecord, RaidHistoryPayload, RaidPhaseAnomaly, RaidTimelineSegment } from '../types'

const PERIOD_PRESETS = [
  { mins: 15, label: '15m' },
  { mins: 30, label: '30m' },
  { mins: 60, label: '1h' },
  { mins: 180, label: '3h' },
  { mins: 360, label: '6h' },
  { mins: 1440, label: '24h' },
  { mins: 10080, label: '7d' }
] as const

const PHASE_COLORS: Record<string, string> = {
  drink_potion: '#f6b756',
  wait_omen: '#ff8a65',
  go_down: '#4fc3f7',
  wait_raid_bar: '#f06292',
  go_up: '#4db6ac',
  wait_victory: '#b388ff',
  wait_victory_clear: '#81c784',
  resuming: '#90a4ae'
}

function phaseColor (phase: string): string {
  return PHASE_COLORS[phase] || '#89d7a6'
}

function formatDuration (ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s'
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`
  const totalSec = Math.round(ms / 1000)
  if (totalSec < 60) return `${totalSec}s`
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  if (m < 60) return s > 0 ? `${m}m ${s}s` : `${m}m`
  const h = Math.floor(m / 60)
  const rm = m % 60
  return rm > 0 ? `${h}h ${rm}m` : `${h}h`
}

function formatClock (ms: number): string {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return '—'
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const hms = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) return hms
  const mon = d.toLocaleString(undefined, { month: 'short' })
  return `${mon} ${d.getDate()} ${hms}`
}

function formatFullRange (fromMs: number, toMs: number): string {
  const a = new Date(fromMs)
  const b = new Date(toMs)
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  const monA = a.toLocaleString(undefined, { month: 'short' })
  const monB = b.toLocaleString(undefined, { month: 'short' })
  const hmA = `${pad(a.getHours())}:${pad(a.getMinutes())}`
  const hmB = `${pad(b.getHours())}:${pad(b.getMinutes())}`
  const sameDay =
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  if (sameDay) return `${monA} ${a.getDate()}, ${hmA} – ${hmB}`
  return `${monA} ${a.getDate()} ${hmA} – ${monB} ${b.getDate()} ${hmB}`
}

export default function RaidsScreen () {
  const [presetMins, setPresetMins] = createSignal<number | null>(30)
  const [customRange, setCustomRange] = createSignal<{ from: number; to: number } | null>(null)
  const [pickerOpen, setPickerOpen] = createSignal(false)
  const [confirmClear, setConfirmClear] = createSignal(false)
  const [data, setData] = createSignal<RaidHistoryPayload | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const [actionMsg, setActionMsg] = createSignal('')
  const [spotlightPhase, setSpotlightPhase] = createSignal<string | null>(null)
  const [selectedSegId, setSelectedSegId] = createSignal<number | null>(null)
  const [hoveredSeg, setHoveredSeg] = createSignal<RaidTimelineSegment | null>(null)
  const [rightTab, setRightTab] = createSignal<'anomalies' | 'cycles'>('anomalies')

  async function loadHistory (silent = false) {
    if (!silent) setBusy(true)
    setError('')
    try {
      const custom = customRange()
      let from: number
      let to: number
      if (custom) {
        from = custom.from
        to = custom.to
      } else {
        const mins = presetMins() || 30
        to = Date.now()
        from = to - mins * 60_000
      }
      const res = await api<RaidHistoryPayload>(token(), `/api/raid/history?from=${Math.round(from)}&to=${Math.round(to)}`)
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load raid history')
    } finally {
      if (!silent) setBusy(false)
    }
  }

  // Reload whenever active fleet bot changes
  createEffect(() => {
    void activeBot()
    if (!token()) return
    void loadHistory(false)
  })

  // Auto-refresh while in live preset mode
  createEffect(() => {
    if (customRange() != null) return
    const running = Boolean(state()?.raid?.running)
    const intervalMs = running ? 3000 : 10000
    const id = window.setInterval(() => {
      if (token()) void loadHistory(true)
    }, intervalMs)
    onCleanup(() => window.clearInterval(id))
  })

  function selectPreset (mins: number) {
    setCustomRange(null)
    setPresetMins(mins)
    setPickerOpen(false)
    void loadHistory(false)
  }

  function shiftWindow (dir: -1 | 1) {
    const cur = data()
    const span = cur ? Math.max(60_000, cur.to - cur.from) : ((presetMins() || 30) * 60_000)
    const baseTo = cur ? cur.to : Date.now()
    const baseFrom = cur ? cur.from : (baseTo - span)
    let nextFrom = baseFrom + dir * span
    let nextTo = baseTo + dir * span
    const now = Date.now()
    if (nextTo >= now) {
      if (presetMins() != null) {
        setCustomRange(null)
        void loadHistory(false)
        return
      }
      nextTo = now
      nextFrom = now - span
    }
    setPresetMins(null)
    setCustomRange({ from: nextFrom, to: nextTo })
    void loadHistory(false)
  }

  function applyCustomRange (fromMs: number, toMs: number) {
    if (toMs <= fromMs) return
    setPresetMins(null)
    setCustomRange({ from: fromMs, to: toMs })
    setPickerOpen(false)
    void loadHistory(false)
  }

  function zoomToWindow (fromMs: number, toMs: number, segId?: number) {
    const pad = Math.max(5_000, Math.round((toMs - fromMs) * 0.2))
    setPresetMins(null)
    setCustomRange({ from: fromMs - pad, to: Math.min(Date.now() + 1000, toMs + pad) })
    if (segId != null) setSelectedSegId(segId)
    void loadHistory(false)
  }

  async function toggleRaidFarm () {
    setActionMsg('')
    setError('')
    try {
      const res = await postJson<{ ok: boolean; result?: { message?: string } }>('/api/action', { action: 'raid' })
      if (res?.result?.message) setActionMsg(res.result.message)
      window.setTimeout(() => void loadHistory(true), 400)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Raid action failed')
    }
  }

  async function clearHistory () {
    setConfirmClear(false)
    setBusy(true)
    setError('')
    try {
      await postJson('/api/raid/history', { action: 'clear' })
      setSelectedSegId(null)
      await loadHistory(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear raid history')
      setBusy(false)
    }
  }

  const bottleneckPhase = createMemo(() => {
    const list = data()?.phaseStats || []
    if (!list.length) return null
    return [...list].sort((a, b) => b.totalMs - a.totalMs)[0]
  })

  const timelineSegments = createMemo(() => {
    const d = data()
    if (!d || !d.segments.length) return []
    const span = Math.max(1, d.to - d.from)
    return d.segments.map((seg) => {
      const leftPct = Math.max(0, Math.min(100, ((seg.startT - d.from) / span) * 100))
      const widthPct = Math.max(0.25, Math.min(100 - leftPct, ((seg.endT - seg.startT) / span) * 100))
      return { seg, leftPct, widthPct }
    })
  })

  const axisTicks = createMemo(() => {
    const d = data()
    if (!d) return []
    const count = 6
    const span = d.to - d.from
    return Array.from({ length: count }, (_, i) => {
      const pct = (i / (count - 1)) * 100
      const t = d.from + (i / (count - 1)) * span
      return { pct, label: formatClock(t) }
    })
  })

  const activeSegment = createMemo<RaidTimelineSegment | null>(() => {
    const hov = hoveredSeg()
    if (hov) return hov
    const id = selectedSegId()
    if (id == null) return null
    return (data()?.segments || []).find((s) => s.id === id) || null
  })

  function focusAnomaly (an: RaidPhaseAnomaly) {
    setSelectedSegId(an.id)
    const d = data()
    if (!d || an.startT < d.from || an.endT > d.to) {
      zoomToWindow(an.startT, an.endT, an.id)
    }
  }

  function focusCycle (cyc: RaidCycleRecord) {
    const endT = cyc.endT ?? Date.now()
    zoomToWindow(cyc.startT, endT)
  }

  return (
    <div class="raids-screen">
      {/* Top Control & Period Bar */}
      <md-filled-card class="card raids-header-card">
        <Show when={busy()}>
          <md-linear-progress indeterminate class="map-replay-progress" />
        </Show>

        <div class="raids-top-row">
          <div class="raids-live-status">
            <span class={state()?.raid?.running ? 'map-replay-dot live' : 'map-replay-dot'} />
            <div class="raids-live-titles">
              <h2 class="card-title">Raid Farm Timeline &amp; Analysis</h2>
              <p class="raids-live-sub">
                {state()?.raid?.resuming
                  ? 'Auto-resuming after reconnect (waiting for chunks)...'
                  : state()?.raid?.running
                    ? `Running · Phase: ${state()!.raid!.phase} · Total completed: ${state()!.raid!.raidsCompleted}`
                    : state()?.status === 'online'
                      ? 'Raid farm idle — stand next to twisting vines to start'
                      : 'Bot offline — viewing saved SQLite raid history'}
              </p>
            </div>
          </div>

          <div class="raids-top-actions">
            <button
              type="button"
              class={state()?.raid?.running ? 'map-icon-chip danger' : 'map-icon-chip primary'}
              disabled={state()?.status !== 'online'}
              onClick={() => void toggleRaidFarm()}
            >
              <md-icon>{state()?.raid?.running ? 'stop_circle' : 'shield'}</md-icon>
              <span>{state()?.raid?.running ? 'Stop Raid Farm' : 'Start Raid Farm'}</span>
            </button>
            <button
              type="button"
              class="map-icon-btn"
              title="Refresh raid history"
              aria-label="Refresh raid history"
              onClick={() => void loadHistory(false)}
            >
              <md-icon>refresh</md-icon>
            </button>
            <Show
              when={!confirmClear()}
              fallback={
                <div class="raids-clear-confirm">
                  <span>Clear raid history?</span>
                  <button type="button" class="map-icon-chip" onClick={() => setConfirmClear(false)}>Cancel</button>
                  <button type="button" class="map-icon-chip danger" onClick={() => void clearHistory()}>Delete</button>
                </div>
              }
            >
              <button
                type="button"
                class="map-icon-btn"
                title="Clear recorded raid history"
                aria-label="Clear recorded raid history"
                onClick={() => setConfirmClear(true)}
              >
                <md-icon>delete_outline</md-icon>
              </button>
            </Show>
          </div>
        </div>

        {/* Period Presets + Viewing Pill + Total DB */}
        <div class="raids-period-bar">
          <div class="raids-presets-wrap">
            <button
              type="button"
              class="map-icon-btn"
              title="Step to earlier period"
              aria-label="Earlier period"
              onClick={() => shiftWindow(-1)}
            >
              <md-icon>chevron_left</md-icon>
            </button>
            <div class="map-seg-group">
              <For each={PERIOD_PRESETS}>{(p) => (
                <button
                  type="button"
                  class={customRange() == null && presetMins() === p.mins ? 'map-seg-btn on' : 'map-seg-btn'}
                  onClick={() => selectPreset(p.mins)}
                >
                  {p.label}
                </button>
              )}</For>
            </div>
            <button
              type="button"
              class="map-icon-btn"
              disabled={customRange() == null}
              title="Step to later period"
              aria-label="Later period"
              onClick={() => shiftWindow(1)}
            >
              <md-icon>chevron_right</md-icon>
            </button>
            <Show when={customRange() != null}>
              <button
                type="button"
                class="map-icon-chip primary"
                onClick={() => selectPreset(30)}
              >
                <md-icon>sensors</md-icon>
                <span>Live 30m</span>
              </button>
            </Show>
          </div>

          <div class="raids-range-meta">
            <button
              type="button"
              class="raids-viewing-btn"
              title="Pick exact From and To date/time"
              onClick={() => setPickerOpen(!pickerOpen())}
            >
              <span class="map-viewing-pill-lbl">{customRange() ? 'Custom' : 'Viewing'}</span>
              <span class="map-viewing-pill-val">
                {data() ? formatFullRange(data()!.from, data()!.to) : 'Loading...'}
              </span>
              <md-icon>date_range</md-icon>
            </button>

            <Show when={data()?.bounds?.oldestT && data()?.bounds?.newestT}>
              <span class="raids-total-db">
                Total DB: {formatFullRange(data()!.bounds.oldestT!, data()!.bounds.newestT!)}
                {' · '}{data()!.bounds.totalRaids} raids
              </span>
            </Show>
          </div>
        </div>

        <Show when={pickerOpen()}>
          <div class="raids-picker-popover">
            <DateTimeRangePicker
              fromMs={data()?.from || (Date.now() - 30 * 60_000)}
              toMs={data()?.to || Date.now()}
              minMs={data()?.bounds?.oldestT}
              maxMs={data()?.bounds?.newestT}
              busy={busy()}
              onApply={applyCustomRange}
              onCancel={() => setPickerOpen(false)}
            />
          </div>
        </Show>

        <Show when={actionMsg()}>
          <p class="raids-notice">{actionMsg()}</p>
        </Show>
        <Show when={error()}>
          <p class="error">{error()}</p>
        </Show>
      </md-filled-card>

      {/* 4-Card KPI Summary Strip */}
      <div class="raids-kpi-row">
        <md-filled-card class="card raids-kpi-tile">
          <span class="raids-kpi-label">Raids Completed</span>
          <strong class="raids-kpi-num primary">
            {data()?.summary.raidsCompleted ?? 0}
          </strong>
          <span class="raids-kpi-sub">
            {data()?.summary.raidsPerHour ? `${data()!.summary.raidsPerHour} raids / hr` : '0 raids / hr'}
            {' · '}{data()?.summary.dutyPct ?? 0}% active
          </span>
        </md-filled-card>

        <md-filled-card class="card raids-kpi-tile">
          <span class="raids-kpi-label">Avg Raid Cycle</span>
          <strong class="raids-kpi-num">
            {data()?.summary.avgCycleMs ? formatDuration(data()!.summary.avgCycleMs) : '—'}
          </strong>
          <span class="raids-kpi-sub">
            {data()?.summary.minCycleMs
              ? `Median ${formatDuration(data()!.summary.medianCycleMs)} · ${formatDuration(data()!.summary.minCycleMs)}–${formatDuration(data()!.summary.maxCycleMs)}`
              : 'Complete 1 full cycle for stats'}
          </span>
        </md-filled-card>

        <md-filled-card class="card raids-kpi-tile">
          <span class="raids-kpi-label">Longest Phase Share</span>
          <strong class="raids-kpi-num">
            {bottleneckPhase() ? bottleneckPhase()!.label : '—'}
          </strong>
          <span class="raids-kpi-sub">
            {bottleneckPhase()
              ? `${bottleneckPhase()!.sharePct}% of active time · avg ${formatDuration(bottleneckPhase()!.avgMs)}`
              : 'No phase activity in window'}
          </span>
        </md-filled-card>

        <md-filled-card class={(data()?.summary.anomalyCount || 0) > 0 ? 'card raids-kpi-tile warn-tone' : 'card raids-kpi-tile'}>
          <span class="raids-kpi-label">Slow Phases / Retries</span>
          <strong class={(data()?.summary.anomalyCount || 0) > 0 ? 'raids-kpi-num warn' : 'raids-kpi-num primary'}>
            {data()?.summary.anomalyCount ?? 0}
          </strong>
          <span class="raids-kpi-sub">
            {(data()?.summary.anomalyCount || 0) > 0
              ? 'Phases significantly slower than usual'
              : 'All phases within normal duration'}
          </span>
        </md-filled-card>
      </div>

      {/* Full-Width Phase Timeline Ribbon */}
      <md-filled-card class="card raids-timeline-card">
        <div class="raids-timeline-head">
          <div>
            <h3 class="card-title">Phase Timeline</h3>
            <p class="raids-card-sub">
              Click any phase segment to inspect exact timing, or filter by phase below
            </p>
          </div>
          <Show when={(data()?.phaseStats?.length || 0) > 0}>
            <div class="raids-legend">
              <For each={data()!.phaseStats}>{(ps) => {
                const isSpot = () => spotlightPhase() === ps.phase
                return (
                  <button
                    type="button"
                    class={isSpot() ? 'raids-legend-chip on' : 'raids-legend-chip'}
                    onClick={() => setSpotlightPhase(isSpot() ? null : ps.phase)}
                  >
                    <span class="raids-phase-dot" style={{ background: phaseColor(ps.phase) }} />
                    <span>{ps.label}</span>
                  </button>
                )
              }}</For>
            </div>
          </Show>
        </div>

        <Show
          when={timelineSegments().length > 0}
          fallback={
            <div class="map-replay-empty">
              <md-icon>timeline</md-icon>
              <p>No raid phases recorded in this time window.</p>
            </div>
          }
        >
          <div class="raids-ribbon-wrap">
            <div class="raids-ribbon-track">
              <For each={timelineSegments()}>{(item) => {
                const dimmed = () => spotlightPhase() != null && spotlightPhase() !== item.seg.phase
                const selected = () => selectedSegId() === item.seg.id
                return (
                  <button
                    type="button"
                    class={`raids-ribbon-seg${dimmed() ? ' dimmed' : ''}${selected() ? ' selected' : ''}${item.seg.isAnomaly ? ' anomaly' : ''}`}
                    style={{
                      left: `${item.leftPct}%`,
                      width: `${item.widthPct}%`,
                      background: phaseColor(item.seg.phase)
                    }}
                    aria-label={`${item.seg.label} (${formatDuration(item.seg.durationMs)})`}
                    onMouseEnter={() => setHoveredSeg(item.seg)}
                    onMouseLeave={() => setHoveredSeg(null)}
                    onClick={() => setSelectedSegId(selected() ? null : item.seg.id)}
                  />
                )
              }}</For>
            </div>
            <div class="raids-axis">
              <For each={axisTicks()}>{(tick) => (
                <span class="raids-axis-tick" style={{ left: `${tick.pct}%` }}>
                  {tick.label}
                </span>
              )}</For>
            </div>
          </div>

          <Show when={activeSegment()}>
            {(seg) => (
              <div class={seg().isAnomaly ? 'raids-seg-inspector warn-tone' : 'raids-seg-inspector'}>
                <div class="raids-seg-main">
                  <span class="raids-phase-dot" style={{ background: phaseColor(seg().phase) }} />
                  <strong>{seg().label}</strong>
                  <Show when={seg().raidNum != null}>
                    <span class="map-batch-pill">Raid #{seg().raidNum}</span>
                  </Show>
                  <span class="raids-seg-dur">{formatDuration(seg().durationMs)}</span>
                  <Show when={seg().isAnomaly}>
                    <span class="map-life-pill hog">
                      {seg().usualMs > 0 ? `${(seg().durationMs / seg().usualMs).toFixed(1)}× usual (${formatDuration(seg().usualMs)})` : 'Slow / Retry'}
                    </span>
                  </Show>
                  <Show when={seg().isCurrent}>
                    <span class="map-replay-banner-pill">LIVE</span>
                  </Show>
                </div>
                <div class="raids-seg-meta">
                  <span>
                    {formatClock(seg().rawStartT)} → {seg().isCurrent ? 'now' : formatClock(seg().rawEndT)}
                    {seg().detail ? ` · ${seg().detail}` : ''}
                  </span>
                  <button
                    type="button"
                    class="map-icon-chip"
                    onClick={() => zoomToWindow(seg().rawStartT, seg().rawEndT, seg().id)}
                  >
                    <md-icon>zoom_in</md-icon>
                    <span>Zoom Here</span>
                  </button>
                </div>
              </div>
            )}
          </Show>
        </Show>
      </md-filled-card>

      {/* Bottom 2-Column Analysis Grid */}
      <div class="raids-analysis-grid">
        {/* Left: Per-Phase Duration Breakdown */}
        <md-filled-card class="card raids-phase-card">
          <div class="raids-card-head">
            <h3 class="card-title">Phase Duration Breakdown</h3>
            <span class="raids-card-meta">Average, range &amp; time share</span>
          </div>
          <Show
            when={(data()?.phaseStats?.length || 0) > 0}
            fallback={
              <div class="map-replay-empty">
                <md-icon>hourglass_empty</md-icon>
                <p>No phase statistics in this period yet.</p>
              </div>
            }
          >
            <div class="raids-phase-table">
              <For each={data()!.phaseStats}>{(ps) => (
                <button
                  type="button"
                  class={spotlightPhase() === ps.phase ? 'raids-phase-row active' : 'raids-phase-row'}
                  onClick={() => setSpotlightPhase(spotlightPhase() === ps.phase ? null : ps.phase)}
                >
                  <div class="raids-phase-row-top">
                    <span class="raids-phase-name">
                      <span class="raids-phase-dot" style={{ background: phaseColor(ps.phase) }} />
                      <strong>{ps.label}</strong>
                      <span class="raids-phase-count">×{ps.count}</span>
                    </span>
                    <span class="raids-phase-metrics">
                      <Show when={ps.anomalyCount > 0}>
                        <span class="map-life-pill hog">{ps.anomalyCount} slow</span>
                      </Show>
                      <strong>avg {formatDuration(ps.avgMs)}</strong>
                      <span class="raids-phase-share">{ps.sharePct}%</span>
                    </span>
                  </div>
                  <div class="raids-phase-bar-track">
                    <div
                      class="raids-phase-bar-fill"
                      style={{
                        width: `${Math.max(3, Math.min(100, ps.sharePct))}%`,
                        background: phaseColor(ps.phase)
                      }}
                    />
                  </div>
                  <div class="raids-phase-row-sub">
                    <span>Median {formatDuration(ps.medianMs)} · P90 {formatDuration(ps.p90Ms)}</span>
                    <span>Range {formatDuration(ps.minMs)} – {formatDuration(ps.maxMs)}</span>
                  </div>
                </button>
              )}</For>
            </div>
          </Show>
        </md-filled-card>

        {/* Right: Slow Phases / Anomalies & Per-Raid Cycles */}
        <md-filled-card class="card raids-right-card">
          <div class="raids-card-head">
            <div class="map-seg-group">
              <button
                type="button"
                class={rightTab() === 'anomalies' ? 'map-seg-btn on' : 'map-seg-btn'}
                onClick={() => setRightTab('anomalies')}
              >
                Slow Phases ({data()?.anomalies.length ?? 0})
              </button>
              <button
                type="button"
                class={rightTab() === 'cycles' ? 'map-seg-btn on' : 'map-seg-btn'}
                onClick={() => setRightTab('cycles')}
              >
                Raid Cycles ({data()?.cycles.length ?? 0})
              </button>
            </div>
          </div>

          <Show when={rightTab() === 'anomalies'}>
            <Show
              when={(data()?.anomalies.length || 0) > 0}
              fallback={
                <div class="map-replay-empty">
                  <md-icon>verified</md-icon>
                  <p>No unusually slow phases or retries in this period.</p>
                </div>
              }
            >
              <div class="raids-scroll-list">
                <For each={data()!.anomalies}>{(an) => (
                  <button
                    type="button"
                    class={selectedSegId() === an.id ? 'raids-item-card warn-tone selected' : 'raids-item-card warn-tone'}
                    onClick={() => focusAnomaly(an)}
                  >
                    <div class="raids-item-top">
                      <span class="raids-phase-dot" style={{ background: phaseColor(an.phase) }} />
                      <strong>{an.label}</strong>
                      <Show when={an.raidNum != null}>
                        <span class="map-batch-pill">#{an.raidNum}</span>
                      </Show>
                      <span class="map-life-pill hog">{an.ratio}× usual</span>
                      <span class="raids-item-clock">{formatClock(an.startT)}</span>
                    </div>
                    <div class="raids-item-sub">
                      <span>
                        Took <strong>{formatDuration(an.durationMs)}</strong> vs usual {formatDuration(an.usualMs)}
                        {an.detail ? ` · ${an.detail}` : ''}
                      </span>
                    </div>
                  </button>
                )}</For>
              </div>
            </Show>
          </Show>

          <Show when={rightTab() === 'cycles'}>
            <Show
              when={(data()?.cycles.length || 0) > 0}
              fallback={
                <div class="map-replay-empty">
                  <md-icon>history</md-icon>
                  <p>No raid cycles recorded in this period.</p>
                </div>
              }
            >
              <div class="raids-scroll-list">
                <For each={data()!.cycles}>{(cyc) => {
                  const totalPhaseMs = () => Math.max(1, cyc.phases.reduce((s, p) => s + p.durationMs, 0))
                  return (
                    <button
                      type="button"
                      class="raids-item-card"
                      onClick={() => focusCycle(cyc)}
                    >
                      <div class="raids-item-top">
                        <strong>{cyc.raidNum != null ? `Raid #${cyc.raidNum}` : `Cycle #${cyc.id}`}</strong>
                        <span class={cyc.status === 'victory' ? 'raids-status-pill victory' : 'raids-status-pill'}>
                          {cyc.status}
                        </span>
                        <span class="raids-seg-dur">{formatDuration(cyc.durationMs)}</span>
                        <span class="raids-item-clock">{formatClock(cyc.startT)}</span>
                      </div>
                      <Show when={cyc.phases.length > 0}>
                        <div class="raids-cycle-stack" aria-hidden="true">
                          <For each={cyc.phases}>{(ph) => (
                            <span
                              style={{
                                width: `${Math.max(2, (ph.durationMs / totalPhaseMs()) * 100)}%`,
                                background: phaseColor(ph.phase)
                              }}
                              title={`${ph.label}: ${formatDuration(ph.durationMs)}`}
                            />
                          )}</For>
                        </div>
                      </Show>
                    </button>
                  )
                }}</For>
              </div>
            </Show>
          </Show>
        </md-filled-card>
      </div>
    </div>
  )
}
