import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import { api } from '../api'
import CardTitle from '../components/CardTitle'
import DateTimeRangePicker from '../components/DateTimeRangePicker'
import PlayerEffectsStrip from '../components/PlayerEffectsStrip'
import { activeBot, postJson, resyncNow, resyncing, state, token } from '../store'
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

const PHASE_STEPS: Array<{ keys: readonly string[]; key: string; label: string }> = [
  { keys: ['drink_potion'], key: 'drink_potion', label: 'Drink' },
  { keys: ['wait_omen'], key: 'wait_omen', label: 'Omen' },
  { keys: ['go_down'], key: 'go_down', label: 'Down' },
  { keys: ['wait_raid_bar'], key: 'wait_raid_bar', label: 'Trigger' },
  { keys: ['go_up'], key: 'go_up', label: 'Climb' },
  { keys: ['wait_victory'], key: 'wait_victory', label: 'Victory' },
  { keys: ['wait_victory_clear', 'wait_bar_clear'], key: 'wait_victory_clear', label: 'Clear' }
]

const PHASE_LABELS: Record<string, string> = {
  drink_potion: 'Drink Omen',
  wait_omen: 'Wait Bad Omen',
  go_down: 'Descend Vines',
  wait_raid_bar: 'Trigger Raid Bar',
  go_up: 'Climb to Ledge',
  wait_victory: 'Wait Victory',
  wait_victory_clear: 'Victory Bar Clear',
  resuming: 'Auto-Resuming'
}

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

function phaseLabel (phase: string): string {
  return PHASE_LABELS[phase] || phase
}

function bossBarColorKey (raw: string): string {
  const c = String(raw || '').toLowerCase()
  if (c === '1' || c.includes('blue')) return 'blue'
  if (c === '2' || c.includes('red')) return 'red'
  if (c === '3' || c.includes('green')) return 'green'
  if (c === '4' || c.includes('yellow')) return 'yellow'
  if (c === '5' || c.includes('purple')) return 'purple'
  if (c === '6' || c.includes('white')) return 'white'
  return 'pink'
}

function bossBarNotches (overlay: number): number {
  if (overlay === 1) return 6
  if (overlay === 2) return 10
  if (overlay === 3) return 12
  if (overlay === 4) return 20
  return 0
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

function formatStopwatch (ms: number): string {
  const safe = Math.max(0, ms)
  const totalSec = Math.floor(safe / 1000)
  const tenths = Math.floor((safe % 1000) / 100)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`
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
  const navigate = useNavigate()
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
  const [nowMs, setNowMs] = createSignal(Date.now())
  const [localPhaseStart, setLocalPhaseStart] = createSignal<number | null>(null)

  // Smooth 250ms live ticker + mobile wake/sleep recovery
  createEffect(() => {
    let prevTick = Date.now()
    const id = window.setInterval(() => {
      const t = Date.now()
      const jumped = t - prevTick > 5000
      prevTick = t
      setNowMs(t)
      if (jumped && document.visibilityState === 'visible') {
        void resyncNow({ reopenStream: true }).then(() => {
          if (customRange() == null && token()) void loadHistory(true)
        })
      }
    }, 250)

    const onWake = () => {
      if (document.visibilityState !== 'visible') return
      setNowMs(Date.now())
      void resyncNow({ reopenStream: true }).then(() => {
        if (customRange() == null && token()) void loadHistory(true)
      })
    }
    const onPageShow = () => {
      setNowMs(Date.now())
      void resyncNow({ reopenStream: true }).then(() => {
        if (customRange() == null && token()) void loadHistory(true)
      })
    }

    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('online', onPageShow)

    onCleanup(() => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('online', onPageShow)
    })
  })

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

  createEffect(() => {
    void activeBot()
    if (!token()) return
    void loadHistory(false)
  })

  let lastRaidSig = ''
  createEffect(() => {
    const r = state()?.raid
    const sig = r ? `${r.running ? 1 : 0}:${r.phase}:${r.raidsCompleted}:${r.phaseStartedAt || 0}` : 'none'
    if (sig === lastRaidSig) return
    const hadPrev = lastRaidSig !== ''
    lastRaidSig = sig
    if (r?.running && r.phase !== 'idle') {
      setLocalPhaseStart(r.phaseStartedAt || Date.now())
    } else {
      setLocalPhaseStart(null)
    }
    if (hadPrev && customRange() == null && token()) {
      void loadHistory(true)
    }
  })

  createEffect(() => {
    if (customRange() != null) return
    const running = Boolean(state()?.raid?.running)
    const intervalMs = running ? 6000 : 12000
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
      window.setTimeout(() => void loadHistory(true), 350)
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

  const effectiveWindow = createMemo(() => {
    const custom = customRange()
    if (custom) return custom
    const mins = presetMins() || 30
    const to = nowMs()
    return { from: to - mins * 60_000, to }
  })

  const livePhaseInfo = createMemo(() => {
    const raid = state()?.raid
    if (!raid?.running || !raid.phase || raid.phase === 'idle') return null
    const now = nowMs()
    const startT = raid.phaseStartedAt || localPhaseStart() || now
    const elapsedMs = Math.max(0, now - startT)
    const cycleStart = raid.cycleStartedAt || null
    const cycleElapsedMs = cycleStart ? Math.max(0, now - cycleStart) : null
    const stat = (data()?.phaseStats || []).find((p) => p.phase === raid.phase)
    const usualMs = stat?.usualMs || 0
    const slowMs = stat?.slowThresholdMs || 0
    const isSlowNow = slowMs > 0 && elapsedMs >= slowMs
    const pctOfUsual = usualMs > 0 ? Math.min(100, Math.round((elapsedMs / usualMs) * 100)) : 0
    return {
      phase: raid.phase,
      label: phaseLabel(raid.phase),
      color: phaseColor(raid.phase),
      startT,
      elapsedMs,
      cycleElapsedMs,
      usualMs,
      isSlowNow,
      pctOfUsual
    }
  })

  const liveTelemetry = createMemo(() => {
    const snap = state()
    const inv = snap?.inventory
    let bottles = 0
    let heldName = 'Empty'
    if (inv) {
      const allSlots = [...(inv.hotbar || []), ...(inv.inventory || []), ...(inv.offhand || [])]
      for (const s of allSlots) {
        if (!s.empty && /ominous_bottle|bad_omen/i.test(`${s.rawName || ''} ${s.name || ''}`)) {
          bottles += Number(s.count) || 1
        }
      }
      const held = (inv.hotbar || [])[inv.selectedSlot || 0]
      if (held && !held.empty) heldName = held.name || held.rawName || 'Item'
    }
    return {
      bottles,
      hasInv: Boolean(inv?.synced),
      heldName,
      hp: snap?.health,
      maxHp: snap?.maxHealth || 20,
      hunger: snap?.hunger,
      maxHunger: snap?.maxHunger || 20
    }
  })

  const shaftModel = createMemo(() => {
    const snap = state()
    const self = snap?.self
    const raid = snap?.raid
    const feetY = self ? (self.y - 1.62) : null
    const ledgeY = raid?.startLedge?.y ?? raid?.vineCol?.topY ?? null
    const bottomY = raid?.vineCol?.bottomY ?? null
    const vineTopY = raid?.vineCol?.topY ?? ledgeY

    let minY: number
    let maxY: number
    if (ledgeY != null && bottomY != null) {
      minY = Math.min(bottomY, feetY ?? bottomY) - 2
      maxY = Math.max(ledgeY, vineTopY ?? ledgeY, feetY ?? ledgeY) + 2
    } else if (feetY != null) {
      minY = Math.floor(feetY) - 10
      maxY = Math.ceil(feetY) + 4
    } else {
      minY = 144
      maxY = 158
    }
    const span = Math.max(4, maxY - minY)
    const toPct = (y: number) => Math.max(4, Math.min(96, ((y - minY) / span) * 100))

    let zoneLabel = 'Offline'
    if (feetY != null) {
      if (ledgeY != null && Math.abs(feetY - ledgeY) <= 1.2) zoneLabel = 'At Top Ledge'
      else if (bottomY != null && Math.abs(feetY - bottomY) <= 1.2) zoneLabel = 'At Trigger Platform'
      else if (ledgeY != null && bottomY != null && feetY > bottomY && feetY < ledgeY) zoneLabel = 'On Twisting Vines'
      else zoneLabel = `Y = ${feetY.toFixed(1)}`
    }

    return {
      self,
      dim: snap?.dimension || 'overworld',
      feetY,
      ledgeY,
      bottomY,
      vineTopY,
      botPct: feetY != null ? toPct(feetY) : null,
      ledgePct: ledgeY != null ? toPct(ledgeY) : null,
      bottomPct: bottomY != null ? toPct(bottomY) : null,
      vineTopPct: vineTopY != null ? toPct(vineTopY) : null,
      zoneLabel
    }
  })

  const bottleneckPhase = createMemo(() => {
    const list = data()?.phaseStats || []
    if (!list.length) return null
    return [...list].sort((a, b) => b.totalMs - a.totalMs)[0]
  })

  const timelineSegments = createMemo(() => {
    const win = effectiveWindow()
    const span = Math.max(1, win.to - win.from)
    const isLive = customRange() == null
    const now = nowMs()
    const baseSegs = data()?.segments || []
    const livePhase = livePhaseInfo()

    const merged: RaidTimelineSegment[] = baseSegs.map((s) => {
      if (isLive && s.isCurrent) {
        const endT = Math.min(win.to, now)
        const dur = Math.max(0, now - s.rawStartT)
        return {
          ...s,
          startT: Math.max(win.from, s.rawStartT),
          endT,
          rawEndT: now,
          durationMs: dur,
          isAnomaly: s.isAnomaly || (s.usualMs > 0 && dur >= Math.max(s.usualMs * 1.65, s.usualMs + 4000))
        }
      }
      return {
        ...s,
        startT: Math.max(win.from, s.rawStartT),
        endT: Math.min(win.to, s.rawEndT)
      }
    }).filter((s) => s.endT >= win.from && s.startT <= win.to)

    if (isLive && livePhase) {
      const last = merged[merged.length - 1]
      const alreadyHasLive = last && last.isCurrent && last.phase === livePhase.phase
      if (!alreadyHasLive) {
        if (last && last.isCurrent) {
          last.endT = Math.min(last.endT, livePhase.startT)
          last.isCurrent = false
        }
        merged.push({
          id: -1,
          cycleId: null,
          raidNum: (state()?.raid?.raidsCompleted ?? 0) + 1,
          phase: livePhase.phase,
          label: livePhase.label,
          startT: Math.max(win.from, livePhase.startT),
          endT: Math.min(win.to, now),
          rawStartT: livePhase.startT,
          rawEndT: now,
          durationMs: livePhase.elapsedMs,
          usualMs: livePhase.usualMs,
          isCurrent: true,
          isAnomaly: livePhase.isSlowNow,
          outcome: 'ok',
          detail: 'Live phase'
        })
      }
    }

    return merged.map((seg) => {
      const leftPct = Math.max(0, Math.min(100, ((seg.startT - win.from) / span) * 100))
      const widthPct = Math.max(0.3, Math.min(100 - leftPct, ((seg.endT - seg.startT) / span) * 100))
      return { seg, leftPct, widthPct }
    })
  })

  const axisTicks = createMemo(() => {
    const win = effectiveWindow()
    const count = 6
    const span = win.to - win.from
    return Array.from({ length: count }, (_, i) => {
      const pct = (i / (count - 1)) * 100
      const t = win.from + (i / (count - 1)) * span
      return { pct, label: formatClock(t) }
    })
  })

  const activeSegment = createMemo<RaidTimelineSegment | null>(() => {
    const hov = hoveredSeg()
    if (hov) return hov
    const id = selectedSegId()
    if (id == null) return null
    return timelineSegments().find((item) => item.seg.id === id)?.seg || null
  })

  function focusAnomaly (an: RaidPhaseAnomaly) {
    setSelectedSegId(an.id)
    const win = effectiveWindow()
    if (an.startT < win.from || an.endT > win.to) {
      zoomToWindow(an.startT, an.endT, an.id)
    }
  }

  function focusCycle (cyc: RaidCycleRecord) {
    const endT = cyc.endT ?? Date.now()
    zoomToWindow(cyc.startT, endT)
  }

  return (
    <div class="trades-screen raids-screen">
      {/* Top Action & Period Bar (matches Trades.tsx topbar) */}
      <div class="trades-topbar">
        <div class="raids-presets-wrap">
          <md-icon-button
            aria-label="Earlier period"
            title="Earlier period"
            onClick={() => shiftWindow(-1)}
          >
            <md-icon>chevron_left</md-icon>
          </md-icon-button>
          <div class="seg-group" role="tablist" aria-label="Time window">
            <For each={PERIOD_PRESETS}>{(p) => (
              <button
                type="button"
                role="tab"
                class={customRange() == null && presetMins() === p.mins ? 'seg-btn active' : 'seg-btn'}
                onClick={() => selectPreset(p.mins)}
              >
                {p.label}
              </button>
            )}</For>
          </div>
          <md-icon-button
            aria-label="Later period"
            title="Later period"
            disabled={customRange() == null}
            onClick={() => shiftWindow(1)}
          >
            <md-icon>chevron_right</md-icon>
          </md-icon-button>
          <Show when={customRange() != null}>
            <md-filled-tonal-button onClick={() => selectPreset(30)}>
              <md-icon slot="icon">sensors</md-icon>
              Live 30m
            </md-filled-tonal-button>
          </Show>
        </div>

        <div class="raids-top-actions">
          <button
            type="button"
            class="raids-viewing-btn"
            title="Pick exact From and To date/time"
            onClick={() => setPickerOpen(!pickerOpen())}
          >
            <span class="map-viewing-pill-lbl">{customRange() ? 'Custom' : 'Viewing'}</span>
            <span class="map-viewing-pill-val">
              {formatFullRange(effectiveWindow().from, effectiveWindow().to)}
            </span>
            <md-icon>date_range</md-icon>
          </button>

          <Show
            when={state()?.raid?.running}
            fallback={
              <md-filled-button
                disabled={state()?.status !== 'online'}
                onClick={() => void toggleRaidFarm()}
              >
                <md-icon slot="icon">shield</md-icon>
                Start Raid Farm
              </md-filled-button>
            }
          >
            <md-filled-tonal-button
              disabled={state()?.status !== 'online'}
              onClick={() => void toggleRaidFarm()}
            >
              <md-icon slot="icon">stop_circle</md-icon>
              Stop Raid Farm
            </md-filled-tonal-button>
          </Show>

          <md-icon-button aria-label="Open 3D Map" title="Open 3D Map" onClick={() => navigate('/map')}>
            <md-icon>view_in_ar</md-icon>
          </md-icon-button>
          <md-icon-button aria-label="Refresh" title="Refresh raid history" onClick={() => void loadHistory(false)}>
            <md-icon>refresh</md-icon>
          </md-icon-button>
          <Show
            when={!confirmClear()}
            fallback={
              <div class="raids-clear-confirm">
                <span>Clear history?</span>
                <md-text-button onClick={() => setConfirmClear(false)}>Cancel</md-text-button>
                <md-filled-tonal-button onClick={() => void clearHistory()}>Delete</md-filled-tonal-button>
              </div>
            }
          >
            <md-icon-button aria-label="Clear history" title="Clear recorded raid history" onClick={() => setConfirmClear(true)}>
              <md-icon>delete_outline</md-icon>
            </md-icon-button>
          </Show>
        </div>
      </div>

      <Show when={pickerOpen()}>
        <md-filled-card class="card raids-picker-card">
          <DateTimeRangePicker
            fromMs={effectiveWindow().from}
            toMs={effectiveWindow().to}
            minMs={data()?.bounds?.oldestT}
            maxMs={data()?.bounds?.newestT}
            busy={busy()}
            onApply={applyCustomRange}
            onCancel={() => setPickerOpen(false)}
          />
        </md-filled-card>
      </Show>

      <Show when={actionMsg()}>
        <p class="raids-notice">{actionMsg()}</p>
      </Show>
      <Show when={error()}>
        <p class="error">{error()}</p>
      </Show>

      {/* Main 2-column Material 3 Grid (matches Trades.tsx .trades-grid) */}
      <div class="trades-grid">
        {/* Full-Width Live Monitor Card (Boss Bar + Phase Stopwatch + Effects + Y-Level Shaft) */}
        <md-filled-card class="card trades-wide raids-live-card">
          <Show when={busy() || resyncing()}>
            <md-linear-progress indeterminate class="map-replay-progress" />
          </Show>
          <CardTitle
            title="Live Raid Monitor"
            meta={
              resyncing()
                ? 'Syncing...'
                : state()?.raid?.resuming
                  ? 'Auto-resuming...'
                  : state()?.raid?.running
                    ? `Running · Auto-resume ON · ${state()!.raid!.raidsCompleted} done`
                    : state()?.status === 'online'
                      ? 'Idle'
                      : 'Offline (SQLite history)'
            }
          />

          <div class="raids-monitor-grid">
            <div class="raids-monitor-left">
              {/* Mirrored Minecraft Boss Bar */}
              <div class="raids-bossbar-box">
                <Show
                  when={(state()?.bossBars?.length || 0) > 0}
                  fallback={
                    <div class="raids-bossbar-idle">
                      <div class="raids-bossbar-idle-head">
                        <span>Boss Bar</span>
                        <span>No active raid bar</span>
                      </div>
                      <div class="map-bossbar-track">
                        <div class="map-bossbar-fill" style={{ width: '0%' }} />
                      </div>
                    </div>
                  }
                >
                  <div class="raids-bossbars-stack">
                    <For each={state()!.bossBars!}>{(bar) => {
                      const pct = () => Math.max(0, Math.min(100, Math.round((bar.progress ?? 0) * 1000) / 10))
                      const isVictory = () => /victory|win/i.test(bar.title || '')
                      const colorKey = () => bossBarColorKey(bar.color)
                      const notches = () => bossBarNotches(bar.overlay)
                      return (
                        <div class={isVictory() ? 'map-bossbar victory' : 'map-bossbar'}>
                          <div class="raids-bossbar-row-head">
                            <span class="map-bossbar-title">{bar.title}</span>
                            <span class="raids-bossbar-pct">{Math.round(pct())}%</span>
                          </div>
                          <div class={`map-bossbar-track color-${colorKey()}`}>
                            <div class="map-bossbar-fill" style={{ width: `${pct()}%` }} />
                            <Show when={notches() > 0}>
                              <div
                                class="map-bossbar-notches"
                                style={{ 'grid-template-columns': `repeat(${notches()}, 1fr)` }}
                                aria-hidden="true"
                              >
                                <For each={Array.from({ length: notches() })}>{() => <span />}</For>
                              </div>
                            </Show>
                          </div>
                        </div>
                      )
                    }}</For>
                  </div>
                </Show>
              </div>

              {/* Real-Time Phase Stopwatch & Stepper */}
              <div class={livePhaseInfo()?.isSlowNow ? 'raids-stopwatch-box warn-tone' : 'raids-stopwatch-box'}>
                <Show
                  when={livePhaseInfo()}
                  fallback={
                    <div class="raids-stopwatch-idle">
                      <span class="raids-kpi-label">Current Phase</span>
                      <strong>Idle</strong>
                    </div>
                  }
                >
                  {(lp) => (
                    <>
                      <div class="raids-stopwatch-head">
                        <div class="raids-stopwatch-name">
                          <span class="raids-phase-dot pulse" style={{ background: lp().color }} />
                          <strong>{lp().label}</strong>
                          <Show when={lp().isSlowNow}>
                            <span class="map-life-pill hog">Slower than usual</span>
                          </Show>
                        </div>
                        <div class="raids-stopwatch-clocks">
                          <strong class="raids-live-timer">{formatStopwatch(lp().elapsedMs)}</strong>
                          <Show when={lp().usualMs > 0}>
                            <span class="raids-usual-hint">/ ~{formatDuration(lp().usualMs)}</span>
                          </Show>
                          <Show when={lp().cycleElapsedMs != null}>
                            <span class="map-batch-pill">Cycle {formatDuration(lp().cycleElapsedMs!)}</span>
                          </Show>
                        </div>
                      </div>
                      <Show when={lp().usualMs > 0}>
                        <div class="raids-phase-bar-track">
                          <div
                            class="raids-phase-bar-fill"
                            style={{
                              width: `${Math.max(4, lp().pctOfUsual)}%`,
                              background: lp().isSlowNow ? '#f6b756' : lp().color
                            }}
                          />
                        </div>
                      </Show>
                    </>
                  )}
                </Show>

                <div class="raids-stepper">
                  <For each={PHASE_STEPS}>{(step) => {
                    const isActive = () => Boolean(state()?.raid?.running && step.keys.includes(state()?.raid?.phase || ''))
                    return (
                      <span
                        class={isActive() ? 'raids-step-pill active' : 'raids-step-pill'}
                        style={isActive() ? { background: phaseColor(step.key), color: '#111613' } : undefined}
                      >
                        {step.label}
                      </span>
                    )
                  }}</For>
                </div>
              </div>

              {/* Vitals + ALL Active Player Effects */}
              <div class="raids-vitals-strip">
                <div class={liveTelemetry().hasInv && liveTelemetry().bottles <= 5 ? 'raids-vital-pill warn-tone' : 'raids-vital-pill'}>
                  <md-icon>liquor</md-icon>
                  <span>Bottles:</span>
                  <strong>{liveTelemetry().hasInv ? liveTelemetry().bottles : '—'}</strong>
                </div>
                <div class="raids-vital-pill">
                  <md-icon>handyman</md-icon>
                  <span>Held:</span>
                  <strong>{liveTelemetry().heldName}</strong>
                </div>
                <div class="raids-vital-pill">
                  <md-icon>favorite</md-icon>
                  <strong>
                    {liveTelemetry().hp != null ? `${Math.round(liveTelemetry().hp!)}/${liveTelemetry().maxHp}` : '—'}
                  </strong>
                  <md-icon>restaurant</md-icon>
                  <strong>
                    {liveTelemetry().hunger != null ? `${Math.round(liveTelemetry().hunger!)}/${liveTelemetry().maxHunger}` : '—'}
                  </strong>
                </div>
              </div>

              <div class="raids-effects-section">
                <span class="raids-kpi-label">Active Effects</span>
                <PlayerEffectsStrip effects={state()?.effects} emptyText="No active status effects" />
              </div>
            </div>

            {/* Right: Live Vertical Y-Level Shaft Visualizer */}
            <div class="raids-shaft-card">
              <div class="raids-shaft-head">
                <span class="raids-kpi-label">Position &amp; Y-Level</span>
                <span class="raids-shaft-zone">{shaftModel().zoneLabel}</span>
              </div>
              <div class="raids-shaft-body">
                <div class="raids-shaft-canvas">
                  <Show when={shaftModel().bottomPct != null && shaftModel().vineTopPct != null}>
                    <div
                      class="raids-shaft-vine"
                      style={{
                        bottom: `${shaftModel().bottomPct!}%`,
                        height: `${Math.max(8, shaftModel().vineTopPct! - shaftModel().bottomPct!)}%`
                      }}
                    />
                  </Show>
                  <Show when={shaftModel().ledgePct != null}>
                    <div class="raids-shaft-level ledge" style={{ bottom: `${shaftModel().ledgePct!}%` }}>
                      <span class="raids-shaft-tag">Ledge · Y {shaftModel().ledgeY}</span>
                    </div>
                  </Show>
                  <Show when={shaftModel().bottomPct != null}>
                    <div class="raids-shaft-level trigger" style={{ bottom: `${shaftModel().bottomPct!}%` }}>
                      <span class="raids-shaft-tag">Trigger · Y {shaftModel().bottomY}</span>
                    </div>
                  </Show>
                  <Show when={shaftModel().botPct != null}>
                    <div class="raids-shaft-bot" style={{ bottom: `${shaftModel().botPct!}%` }}>
                      <span class="raids-shaft-bot-dot" />
                      <span class="raids-shaft-bot-lbl">Bot · Y {shaftModel().feetY!.toFixed(1)}</span>
                    </div>
                  </Show>
                </div>
              </div>
              <div class="raids-shaft-coords">
                <Show
                  when={shaftModel().self}
                  fallback={<span>Position unavailable (bot offline)</span>}
                >
                  {(p) => (
                    <span>
                      X {p().x.toFixed(1)} · Y {(p().y - 1.62).toFixed(1)} · Z {p().z.toFixed(1)} · {shaftModel().dim}
                    </span>
                  )}
                </Show>
              </div>
            </div>
          </div>
        </md-filled-card>

        {/* Full-Width Period Summary + Real-Time Phase Timeline */}
        <md-filled-card class="card trades-wide raids-timeline-card">
          <CardTitle
            title="Phase Timeline"
            meta={
              data()?.bounds?.oldestT && data()?.bounds?.newestT
                ? `Total DB: ${formatFullRange(data()!.bounds.oldestT!, data()!.bounds.newestT!)} · ${data()!.bounds.totalRaids} raids`
                : 'No recorded history yet'
            }
          />

          {/* Native 4-metric KPI strip inside card */}
          <div class="raids-kpi-row">
            <div class="raids-kpi-tile">
              <span class="raids-kpi-label">Raids Completed</span>
              <strong class="raids-kpi-num primary">{data()?.summary.raidsCompleted ?? 0}</strong>
              <span class="raids-kpi-sub">
                {data()?.summary.raidsPerHour ? `${data()!.summary.raidsPerHour} / hr` : '0 / hr'} · {data()?.summary.dutyPct ?? 0}% active
              </span>
            </div>
            <div class="raids-kpi-tile">
              <span class="raids-kpi-label">Avg Raid Cycle</span>
              <strong class="raids-kpi-num">
                {data()?.summary.avgCycleMs ? formatDuration(data()!.summary.avgCycleMs) : '—'}
              </strong>
              <span class="raids-kpi-sub">
                {data()?.summary.minCycleMs
                  ? `Med ${formatDuration(data()!.summary.medianCycleMs)} · ${formatDuration(data()!.summary.minCycleMs)}–${formatDuration(data()!.summary.maxCycleMs)}`
                  : 'Complete 1 cycle'}
              </span>
            </div>
            <div class="raids-kpi-tile">
              <span class="raids-kpi-label">Longest Phase Share</span>
              <strong class="raids-kpi-num">{bottleneckPhase() ? bottleneckPhase()!.label : '—'}</strong>
              <span class="raids-kpi-sub">
                {bottleneckPhase()
                  ? `${bottleneckPhase()!.sharePct}% · avg ${formatDuration(bottleneckPhase()!.avgMs)}`
                  : 'No activity'}
              </span>
            </div>
            <div class={(data()?.summary.anomalyCount || 0) > 0 ? 'raids-kpi-tile warn-tone' : 'raids-kpi-tile'}>
              <span class="raids-kpi-label">Slow Phases / Retries</span>
              <strong class={(data()?.summary.anomalyCount || 0) > 0 ? 'raids-kpi-num warn' : 'raids-kpi-num primary'}>
                {data()?.summary.anomalyCount ?? 0}
              </strong>
              <span class="raids-kpi-sub">
                {(data()?.summary.anomalyCount || 0) > 0 ? 'Longer than usual' : 'All normal'}
              </span>
            </div>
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
                      class={`raids-ribbon-seg${dimmed() ? ' dimmed' : ''}${selected() ? ' selected' : ''}${item.seg.isAnomaly ? ' anomaly' : ''}${item.seg.isCurrent ? ' live-seg' : ''}`}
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
                <Show when={customRange() == null}>
                  <div class="raids-ribbon-now" aria-hidden="true" />
                </Show>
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
                    <span class="raids-seg-dur">
                      {seg().isCurrent ? formatStopwatch(seg().durationMs) : formatDuration(seg().durationMs)}
                    </span>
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
                    <md-filled-tonal-button onClick={() => zoomToWindow(seg().rawStartT, seg().rawEndT, seg().id)}>
                      <md-icon slot="icon">zoom_in</md-icon>
                      Zoom Here
                    </md-filled-tonal-button>
                  </div>
                </div>
              )}
            </Show>
          </Show>
        </md-filled-card>

        {/* Left Column: Per-Phase Duration Breakdown */}
        <md-filled-card class="card raids-phase-card">
          <CardTitle title="Phase Duration Breakdown" meta="Average, range & share" />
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

        {/* Right Column: Slow Phases & Per-Raid Cycles */}
        <md-filled-card class="card raids-right-card">
          <div class="card-head">
            <h2 class="card-title">{rightTab() === 'anomalies' ? 'Slow Phases' : 'Raid Cycles'}</h2>
            <div class="seg-group" role="tablist">
              <button
                type="button"
                role="tab"
                class={rightTab() === 'anomalies' ? 'seg-btn active' : 'seg-btn'}
                onClick={() => setRightTab('anomalies')}
              >
                Slow ({data()?.anomalies.length ?? 0})
              </button>
              <button
                type="button"
                role="tab"
                class={rightTab() === 'cycles' ? 'seg-btn active' : 'seg-btn'}
                onClick={() => setRightTab('cycles')}
              >
                Cycles ({data()?.cycles.length ?? 0})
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
