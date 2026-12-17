import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, untrack } from 'solid-js'
import { useNavigate, useSearchParams } from '@solidjs/router'
import { api } from '../api'
import ChatRow from '../components/ChatRow'
import DateTimeRangePicker from '../components/DateTimeRangePicker'
import NavIcon, { type IconName } from '../components/NavIcon'
import { chatTail } from '../chat-feed'
import { submitFormOnEnter } from '../form-enter'
import {
  defaultStructureFilters,
  STRUCTURE_FILTERS,
  type AreaSelection,
  type HoverCoords,
  type SelectUnit,
  type StructureDim,
  WorldMap
} from '../map'
import {
  despawnRadiusForSim,
  type EntityFilters,
  type HotspotPin3D,
  type HoverInfo3D,
  type ReplayOverlay3D,
  type ReplayTrail3D,
  type SectionSize,
  SPAWN_MIN_RADIUS,
  type SpawnAnchor,
  type TracerCategory,
  type TracerFilters,
  WorldMap3D
} from '../map3d'
import { entityPalette } from '../map3d-entities'
import { pixelChat } from '../prefs'
import { postJson, state, token } from '../store'
import type { EntityCategory, ReplayAnalyzePayload, ReplayEntityMeta, ReplayRangePayload, ReplayStatus, WorldEntity } from '../types'

const SIM_KEY = 'newbonk-map-sim'
const CHAT_KEY = 'newbonk-map-chat'
const SELECT_KEY = 'newbonk-map-select'
const UNIT_KEY = 'newbonk-map-select-unit'
const LABELS_KEY = 'newbonk-map-labels'
const STRUCTURES_KEY = 'newbonk-map-structures'
const STRUCTURE_FILTERS_KEY = 'newbonk-map-structure-filters'
const MODE_KEY = 'newbonk-map-mode'
const CULL_KEY = 'newbonk-map-3d-cull'
const ENTITIES_KEY = 'newbonk-map-3d-entities'
const ENTITY_FILTERS_KEY = 'newbonk-map-3d-entity-filters'
const GLASS_KEY = 'newbonk-map-3d-glass'
const WATER_KEY = 'newbonk-map-3d-water'
const SIZE3D_KEY = 'newbonk-map-3d-size'
const PANEL3D_KEY = 'newbonk-map-3d-panel'
const HANDS_KEY = 'newbonk-map-hands'
const TRACERS_KEY = 'newbonk-map-3d-tracers'
const SPAWN_AREA_KEY = 'newbonk-map-3d-spawn-area'
const SPAWN_OPACITY_KEY = 'newbonk-map-3d-spawn-opacity'
const SPAWN_ANCHOR_KEY = 'newbonk-map-3d-spawn-anchor'
const ORTHO_KEY = 'newbonk-map-3d-ortho'
const ENTITY_COUNTER_KEY = 'newbonk-map-entity-counter'
const ENTITY_RANGE_KEY = 'newbonk-map-entity-range'
const REPLAY_PANEL_KEY = 'newbonk-map-3d-replay'
const RAID_PANEL_KEY = 'newbonk-map-raid'

const RAID_PHASES: Array<{ keys: readonly string[]; label: string }> = [
  { keys: ['drink_potion', 'wait_omen'], label: 'Drink Omen' },
  { keys: ['go_down'], label: 'Descend' },
  { keys: ['wait_raid_bar'], label: 'Trigger Raid' },
  { keys: ['go_up'], label: 'Climb Up' },
  { keys: ['wait_victory'], label: 'Wait Victory' },
  { keys: ['wait_victory_clear', 'wait_bar_clear'], label: 'Bar Clear' }
]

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

function formatClock (ms: number): string {
  const d = new Date(ms)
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

function formatBytes (bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatAge (ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  if (m < 60) return `${m}m ${String(s).padStart(2, '0')}s`
  const h = Math.floor(m / 60)
  const rm = m % 60
  return `${h}h ${String(rm).padStart(2, '0')}m`
}

type CounterRange = 0 | 24 | 44 | 64
const COUNTER_RANGES: Array<{ value: CounterRange; label: string }> = [
  { value: 0, label: 'All' },
  { value: 24, label: '≤24b' },
  { value: 44, label: '≤44b' },
  { value: 64, label: '≤64b' }
]

function loadCounterRange (): CounterRange {
  const raw = Number(sessionStorage.getItem(ENTITY_RANGE_KEY))
  if (raw === 24 || raw === 44 || raw === 64) return raw
  return 0
}

type ClickAction = 'inspect' | 'aim' | 'goto' | 'mine' | 'bed'

const CLICK_ACTIONS: Array<{ key: ClickAction; label: string }> = [
  { key: 'inspect', label: 'Inspect' },
  { key: 'aim', label: 'Aim' },
  { key: 'goto', label: 'Walk To' },
  { key: 'mine', label: 'Mine' },
  { key: 'bed', label: 'Bed' }
]

const ENTITY_FILTER_DEFS: Array<{ key: EntityCategory; label: string; color: string }> = [
  { key: 'hostile', label: 'Hostile', color: '#ef5350' },
  { key: 'aquatic', label: 'Aquatic', color: '#4fc3f7' },
  { key: 'passive', label: 'Passive', color: '#aed581' },
  { key: 'item', label: 'Items', color: '#ffd54f' },
  { key: 'other', label: 'Other', color: '#b0bec5' }
]

const TRACER_FILTER_DEFS: Array<{ key: TracerCategory; label: string; color: string }> = [
  { key: 'player', label: 'Players', color: '#89d7a6' },
  { key: 'hostile', label: 'Hostile', color: '#ef5350' },
  { key: 'aquatic', label: 'Aquatic', color: '#4fc3f7' },
  { key: 'passive', label: 'Passive', color: '#aed581' },
  { key: 'item', label: 'Items', color: '#ffd54f' },
  { key: 'other', label: 'Other', color: '#b0bec5' }
]

const SECTION_SIZES: SectionSize[] = [16, 32, 48, 64, 96, 128]

function defaultEntityFilters (): EntityFilters {
  return { hostile: true, aquatic: true, passive: true, item: true, other: true }
}

function defaultTracerFilters (): TracerFilters {
  return { player: false, hostile: false, aquatic: false, passive: false, item: false, other: false }
}

function loadTracerFilters (): TracerFilters {
  const base = defaultTracerFilters()
  try {
    const raw = sessionStorage.getItem(TRACERS_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Record<string, unknown>
    for (const key of Object.keys(base) as TracerCategory[]) {
      if (typeof parsed[key] === 'boolean') base[key] = parsed[key]
    }
  } catch {
    /* keep defaults */
  }
  return base
}

function loadEntityFilters (): EntityFilters {
  const base = defaultEntityFilters()
  try {
    const raw = sessionStorage.getItem(ENTITY_FILTERS_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Record<string, unknown>
    for (const key of Object.keys(base) as EntityCategory[]) {
      if (typeof parsed[key] === 'boolean') base[key] = parsed[key]
    }
  } catch {
    /* keep defaults */
  }
  return base
}

function loadSectionSize (): SectionSize {
  const raw = Number(sessionStorage.getItem(SIZE3D_KEY))
  if (raw === 16 || raw === 32 || raw === 48 || raw === 64 || raw === 96 || raw === 128) return raw
  return 32
}

function loadSpawnOpacity (): number {
  const raw = Number(sessionStorage.getItem(SPAWN_OPACITY_KEY))
  if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw
  return 0.3
}

function loadSpawnAnchor (): SpawnAnchor | null {
  try {
    const raw = sessionStorage.getItem(SPAWN_ANCHOR_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SpawnAnchor>
    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y) && Number.isFinite(parsed.z)) {
      return { x: Math.round(parsed.x!), y: Math.round(parsed.y!), z: Math.round(parsed.z!) }
    }
  } catch {
    /* ignore */
  }
  return null
}

type MapMode = '2d' | '3d'

function loadUnit (): SelectUnit {
  return sessionStorage.getItem(UNIT_KEY) === 'chunk' ? 'chunk' : 'block'
}

function loadMode (): MapMode {
  return sessionStorage.getItem(MODE_KEY) === '3d' ? '3d' : '2d'
}

function loadStructureFilters (): Record<string, boolean> {
  const base = defaultStructureFilters()
  try {
    const raw = sessionStorage.getItem(STRUCTURE_FILTERS_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Record<string, unknown>
    for (const key of Object.keys(base)) {
      if (typeof parsed[key] === 'boolean') base[key] = parsed[key]
    }
  } catch {
    /* keep defaults */
  }
  return base
}

function currentDim (): StructureDim {
  const dim = state()?.dimension
  if (dim === 'nether' || dim === 'end') return dim
  return 'overworld'
}

export default function MapScreen (props: { active: boolean }) {
  let stage: HTMLDivElement | undefined
  let canvas2d: HTMLCanvasElement | undefined
  let canvas3d: HTMLCanvasElement | undefined
  let map: WorldMap | undefined
  let map3d: WorldMap3D | undefined
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [mode, setMode] = createSignal<MapMode>(loadMode())
  const [showSim, setShowSim] = createSignal(sessionStorage.getItem(SIM_KEY) === '1')
  const [showChat, setShowChat] = createSignal(sessionStorage.getItem(CHAT_KEY) === '1')
  const [showLabels, setShowLabels] = createSignal(sessionStorage.getItem(LABELS_KEY) === '1')
  const [showStructures, setShowStructures] = createSignal(sessionStorage.getItem(STRUCTURES_KEY) === '1')
  const [structureFilters, setStructureFilters] = createSignal(loadStructureFilters())
  const [selectOn, setSelectOn] = createSignal(sessionStorage.getItem(SELECT_KEY) === '1')
  const [cullFaces, setCullFaces] = createSignal(sessionStorage.getItem(CULL_KEY) !== '0')
  const [showGlass, setShowGlass] = createSignal(sessionStorage.getItem(GLASS_KEY) !== '0')
  const [showWater, setShowWater] = createSignal(sessionStorage.getItem(WATER_KEY) !== '0')
  const [showEntities, setShowEntities] = createSignal(sessionStorage.getItem(ENTITIES_KEY) !== '0')
  const [showSpawnArea, setShowSpawnArea] = createSignal(sessionStorage.getItem(SPAWN_AREA_KEY) === '1')
  const [spawnOpacity, setSpawnOpacity] = createSignal(loadSpawnOpacity())
  const [spawnAnchor, setSpawnAnchor] = createSignal<SpawnAnchor | null>(loadSpawnAnchor())
  const [pickSpawnMode, setPickSpawnMode] = createSignal(false)
  const [nudgeStep, setNudgeStep] = createSignal<1 | 4 | 16>(1)
  const [copiedAnchor, setCopiedAnchor] = createSignal(false)
  const [entityFilters, setEntityFilters] = createSignal(loadEntityFilters())
  const [tracerFilters, setTracerFilters] = createSignal<TracerFilters>(loadTracerFilters())
  const [povMode, setPovMode] = createSignal(false)
  const [povLocked, setPovLocked] = createSignal(false)
  const [orthoMode, setOrthoMode] = createSignal(sessionStorage.getItem(ORTHO_KEY) === '1')
  const [sectionSize, setSectionSize] = createSignal<SectionSize>(loadSectionSize())
  const [show3dPanel, setShow3dPanel] = createSignal(sessionStorage.getItem(PANEL3D_KEY) === '1')
  const [showEntityCounter, setShowEntityCounter] = createSignal(sessionStorage.getItem(ENTITY_COUNTER_KEY) === '1')
  const [showReplayPanel, setShowReplayPanel] = createSignal(sessionStorage.getItem(REPLAY_PANEL_KEY) === '1')
  const [replayStatus, setReplayStatus] = createSignal<ReplayStatus | null>(null)
  const [replaySpawns, setReplaySpawns] = createSignal<ReplayEntityMeta[]>([])
  const [replaySpawnsTotal, setReplaySpawnsTotal] = createSignal(0)
  const [replaySpawnsHasMore, setReplaySpawnsHasMore] = createSignal(false)
  const [replaySpawnsBusy, setReplaySpawnsBusy] = createSignal(false)
  const [replayByMob, setReplayByMob] = createSignal<Array<{ name: string; type: string; category: string; count: number }>>([])
  const [replayHistogram, setReplayHistogram] = createSignal<number[]>([])
  const [replayOverview, setReplayOverview] = createSignal<{
    oldestT: number | null
    newestT: number | null
    bins: Array<{ t0: number; t1: number; spawns: number; deaths: number; hasFrames: boolean }>
  } | null>(null)
  const [replayDockHover, setReplayDockHover] = createSignal<{ pct: number; t: number; count: number } | null>(null)
  const [replaySpawnFilter, setReplaySpawnFilter] = createSignal<'hostile' | ''>('hostile')
  const [replaySpawnSearch, setReplaySpawnSearch] = createSignal('')
  const [replaySpawnOrder, setReplaySpawnOrder] = createSignal<'desc' | 'asc'>('desc')
  const [replayNearPlayhead, setReplayNearPlayhead] = createSignal(false)
  const [replaySettingsOpen, setReplaySettingsOpen] = createSignal(false)
  const [replayJumpOpen, setReplayJumpOpen] = createSignal(false)
  const [replayCollapsed, setReplayCollapsed] = createSignal(false)
  const [confirmClearReplay, setConfirmClearReplay] = createSignal(false)
  const [selectedSpawnEid, setSelectedSpawnEid] = createSignal<number | null>(null)
  const [replaySpawnsView, setReplaySpawnsView] = createSignal<'minutes' | 'flat'>('minutes')
  const [replayTimeline, setReplayTimeline] = createSignal<{
    from: number
    to: number
    bucketMs: number
    total: number
    stallBuckets: number
    buckets: Array<{
      t0: number
      t1: number
      count: number
      maxAgeMs: number
      deaths: number
      mobs: Array<{ name: string; count: number }>
    }>
  } | null>(null)
  const [expandedBucketT0, setExpandedBucketT0] = createSignal<number | null>(null)
  const [expandedBucketSpawns, setExpandedBucketSpawns] = createSignal<ReplayEntityMeta[]>([])
  const [expandedBucketBusy, setExpandedBucketBusy] = createSignal(false)
  const [analyzeUseWindow, setAnalyzeUseWindow] = createSignal(false)
  const [showHotspotHeatmap, setShowHotspotHeatmap] = createSignal(false)
  let spawnSearchTimer: number | null = null
  const [replayData, setReplayData] = createSignal<ReplayRangePayload | null>(null)
  const [replayFrameIdx, setReplayFrameIdx] = createSignal(0)
  const [replayFrameAlpha, setReplayFrameAlpha] = createSignal(0)
  const [replayPlaying, setReplayPlaying] = createSignal(false)
  const [replaySpeed, setReplaySpeed] = createSignal<0.5 | 1 | 2 | 4>(1)
  const [replayTrails, setReplayTrails] = createSignal(true)
  const [replayBusy, setReplayBusy] = createSignal(false)
  const [replayError, setReplayError] = createSignal('')
  const [replayTab, setReplayTab] = createSignal<'insights' | 'spawns' | 'hogs' | 'hotspots'>('insights')
  const [copiedReplayKey, setCopiedReplayKey] = createSignal<string | null>(null)
  const [analyzeHours, setAnalyzeHours] = createSignal<1 | 6 | 24 | 168>(6)
  const [analyzeMinAge, setAnalyzeMinAge] = createSignal<30 | 120 | 600>(30)
  const [analyzeData, setAnalyzeData] = createSignal<ReplayAnalyzePayload | null>(null)
  const [inspectedEntity, setInspectedEntity] = createSignal<WorldEntity | null>(null)
  const [copiedInspect, setCopiedInspect] = createSignal(false)
  const [clockNow, setClockNow] = createSignal(Date.now())
  const [counterRange, setCounterRange] = createSignal<CounterRange>(loadCounterRange())
  const [showHands, setShowHands] = createSignal(sessionStorage.getItem(HANDS_KEY) === '1')
  const [showRaidPanel, setShowRaidPanel] = createSignal(sessionStorage.getItem(RAID_PANEL_KEY) === '1')
  const [clickAction, setClickAction] = createSignal<ClickAction>('inspect')
  const [handStatus, setHandStatus] = createSignal('')
  const [handError, setHandError] = createSignal('')
  const [hover3d, setHover3d] = createSignal<HoverInfo3D | null>(null)
  const [loading3d, setLoading3d] = createSignal(false)
  const [toolTip, setToolTip] = createSignal<{ text: string; top: number } | null>(null)
  const [unit, setUnit] = createSignal<SelectUnit>(loadUnit())
  const [selection, setSelection] = createSignal<AreaSelection | null>(null)
  const [hover, setHover] = createSignal<HoverCoords | null>(null)
  const [text, setText] = createSignal('')
  const [error, setError] = createSignal('')
  let moveHoldTimer: number | undefined

  function showTip (event: Event, label: string) {
    if (!stage) return
    const el = event.currentTarget as HTMLElement
    const sRect = stage.getBoundingClientRect()
    const bRect = el.getBoundingClientRect()
    setToolTip({ text: label, top: bRect.top - sRect.top + bRect.height / 2 })
  }

  function hideTip () {
    setToolTip(null)
  }

  function ToolBtn (p: {
    icon: IconName
    label: string
    active?: boolean
    onClick: () => void
  }) {
    return (
      <md-filled-tonal-icon-button
        class={p.active ? 'map-tool-on' : undefined}
        aria-label={p.label}
        aria-pressed={p.active !== undefined ? (p.active ? 'true' : 'false') : undefined}
        onPointerEnter={(e: PointerEvent) => { if (e.pointerType !== 'touch') showTip(e, p.label) }}
        onPointerLeave={hideTip}
        onFocus={(e: FocusEvent) => showTip(e, p.label)}
        onBlur={hideTip}
        onClick={() => { hideTip(); p.onClick() }}
      >
        <NavIcon name={p.icon} filled={p.active} />
      </md-filled-tonal-icon-button>
    )
  }

  async function postAction (body: Record<string, unknown>) {
    setHandError('')
    try {
      const res = await postJson<{ ok: boolean; result?: { message?: string } }>('/api/action', body)
      if (res?.result?.message) setHandStatus(res.result.message)
    } catch (err) {
      setHandError(err instanceof Error ? err.message : 'Action failed')
    }
  }

  function startHoldMove (strafe: number, forward: number) {
    stopHoldMove(false)
    void postAction({ action: 'move', strafe, forward, ms: 400 })
    moveHoldTimer = window.setInterval(() => {
      void postAction({ action: 'move', strafe, forward, ms: 400 })
    }, 240)
  }

  function stopHoldMove (sendStop = true) {
    if (moveHoldTimer !== undefined) {
      clearInterval(moveHoldTimer)
      moveHoldTimer = undefined
      if (sendStop) void postAction({ action: 'stop' })
    }
  }

  function handle3dClick (info: HoverInfo3D) {
    if (pickSpawnMode()) {
      updateSpawnAnchor({
        x: info.x,
        y: info.kind === 'block' ? info.y + 1 : info.y,
        z: info.z
      })
      if (!showSpawnArea()) toggleSpawnArea()
      return
    }
    const act = clickAction()
    if (act === 'inspect') {
      if (info.kind === 'entity' && info.entity) {
        setInspectedEntity(info.entity)
      }
      return
    }
    if (act === 'aim') {
      void postAction({
        action: 'look_at',
        x: info.x + 0.5,
        y: info.y + (info.kind === 'entity' ? 1 : 0.5),
        z: info.z + 0.5
      })
      return
    }
    if (act === 'goto') {
      void postAction({
        action: 'goto',
        x: info.x,
        y: info.y + (info.kind === 'block' ? 1 : 0),
        z: info.z,
        label: info.label
      })
      return
    }
    if (act === 'mine' && info.kind === 'block') {
      void postAction({
        action: 'mine',
        x: info.x,
        y: info.y,
        z: info.z,
        face: info.face ?? 1,
        enabled: true
      })
      return
    }
    if (act === 'bed') {
      void postAction({ action: 'tap_bed', x: info.x, y: info.y, z: info.z })
    }
  }

  onMount(() => {
    if (!stage || !canvas2d || !canvas3d) return
    map = new WorldMap(canvas2d, stage, () => state(), () => props.active && mode() === '2d', () => showSim(), () => showLabels())
    map.onSelectionChange(setSelection)
    map.onHoverChange(setHover)
    map.onPointClick((pt) => {
      if (clickAction() !== 'goto') return
      const feetY = Math.round((state()?.self?.y ?? 64) - 1.62)
      void postAction({ action: 'goto', x: pt.x, y: feetY, z: pt.z })
    })
    map.setSelectUnit(unit())
    map.setSelectMode(selectOn() && mode() === '2d')
    map.setShowStructures(showStructures())
    map.setStructureFilters(structureFilters())
    map.setShowGlass(showGlass())
    map.start()
    map3d = new WorldMap3D(canvas3d, stage, () => state(), () => props.active && mode() === '3d')
    map3d.onHoverChange(setHover3d)
    map3d.onLoadingChange(setLoading3d)
    map3d.onBlockClick(handle3dClick)
    map3d.onPointerLockChange(setPovLocked)
    map3d.onPovLook((yaw, pitch) => {
      void postJson('/api/action', { action: 'look', yaw, pitch }).catch(() => {})
    })
    map3d.onPovAction((button) => {
      if (button === 2) void postAction({ action: 'throw_trident' })
      else if (button === 0) void postAction({ action: 'swing' })
    })
    map3d.setCullFaces(cullFaces())
    map3d.setShowGlass(showGlass())
    map3d.setShowWater(showWater())
    map3d.setShowEntities(showEntities())
    map3d.setShowSpawnArea(showSpawnArea())
    map3d.setSpawnAreaOpacity(spawnOpacity())
    map3d.setSpawnAnchor(spawnAnchor())
    map3d.setEntityFilters(entityFilters())
    map3d.setTracerFilters(tracerFilters())
    map3d.setPovMode(povMode())
    map3d.setOrthoMode(orthoMode())
    map3d.setSectionSize(sectionSize())
    map3d.start()
    const observer = new ResizeObserver(() => {
      map?.resize()
      map3d?.resize()
    })
    observer.observe(stage)
    onCleanup(() => {
      stopHoldMove(false)
      observer.disconnect()
      map?.stop()
      map3d?.stop()
    })
  })

  createEffect(() => {
    state()
    showSim()
    showLabels()
    mode()
    if (props.active) {
      map?.resize()
      map3d?.resize()
    }
    if (map) map.dirty = true
    map3d?.markDirty()
  })

  createEffect(() => {
    map?.setSelectMode(selectOn() && mode() === '2d')
  })

  createEffect(() => {
    map?.setSelectUnit(unit())
  })

  createEffect(() => {
    map?.setShowStructures(showStructures())
  })

  createEffect(() => {
    map?.setStructureFilters(structureFilters())
  })

  createEffect(() => {
    map3d?.setCullFaces(cullFaces())
  })

  createEffect(() => {
    const show = showGlass()
    map?.setShowGlass(show)
    map3d?.setShowGlass(show)
  })

  createEffect(() => {
    map3d?.setShowWater(showWater())
  })

  createEffect(() => {
    map3d?.setShowEntities(showEntities())
  })

  createEffect(() => {
    map3d?.setShowSpawnArea(showSpawnArea())
  })

  createEffect(() => {
    map3d?.setSpawnAreaOpacity(spawnOpacity())
  })

  createEffect(() => {
    map3d?.setSpawnAnchor(spawnAnchor())
  })

  createEffect(() => {
    if (!showSpawnArea() || mode() !== '3d') setPickSpawnMode(false)
  })

  createEffect(() => {
    map3d?.setEntityFilters(entityFilters())
  })

  createEffect(() => {
    map3d?.setTracerFilters(tracerFilters())
  })

  createEffect(() => {
    map3d?.setPovMode(povMode())
  })

  createEffect(() => {
    if (!povLocked() || !povMode() || mode() !== '3d') return
    const held = new Set<string>()
    let moveTick: number | undefined

    const sendMove = () => {
      const forward = (held.has('KeyW') ? 1 : 0) - (held.has('KeyS') ? 1 : 0)
      const strafe = (held.has('KeyA') ? 1 : 0) - (held.has('KeyD') ? 1 : 0)
      if (forward || strafe) {
        void postJson('/api/action', { action: 'move', strafe, forward, ms: 320 }).catch(() => {})
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD') {
        e.preventDefault()
        if (!held.has(e.code)) {
          held.add(e.code)
          sendMove()
          if (moveTick === undefined) moveTick = window.setInterval(sendMove, 200)
        }
      } else if (e.code === 'Space') {
        e.preventDefault()
        void postAction({ action: 'jump' })
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        e.preventDefault()
        void postAction({ action: 'sneak' })
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (held.delete(e.code) && held.size === 0) {
        if (moveTick !== undefined) {
          clearInterval(moveTick)
          moveTick = undefined
        }
        void postJson('/api/action', { action: 'stop' }).catch(() => {})
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      if (moveTick !== undefined) clearInterval(moveTick)
    })
  })

  createEffect(() => {
    map3d?.setOrthoMode(orthoMode())
  })

  createEffect(() => {
    map3d?.setSectionSize(sectionSize())
  })

  createEffect(() => {
    if (!inspectedEntity()) return
    const id = window.setInterval(() => setClockNow(Date.now()), 1000)
    onCleanup(() => clearInterval(id))
  })

  function lerpAngleDeg (a: number, b: number, t: number) {
    let diff = ((b - a + 540) % 360) - 180
    if (diff < -180) diff += 360
    return a + diff * t
  }

  const currentReplayEntities = createMemo<WorldEntity[]>(() => {
    const data = replayData()
    if (!data || mode() !== '3d' || !data.frames.length) return []
    const idx = Math.max(0, Math.min(data.frames.length - 1, replayFrameIdx()))
    const frame = data.frames[idx]
    if (!frame) return []
    const nextFrame = idx + 1 < data.frames.length ? data.frames[idx + 1] : null
    const alpha = nextFrame ? Math.max(0, Math.min(1, replayFrameAlpha())) : 0
    const nextByEid = alpha > 0.001 && nextFrame
      ? new Map<number, [number, number, number, number]>(nextFrame.e.map(([eid, nx, ny, nz, nyaw]) => [eid, [nx, ny, nz, nyaw]]))
      : null
    const self = state()?.self
    const out: WorldEntity[] = []
    for (const [eid, x0, y0, z0, yaw0] of frame.e) {
      const meta = data.entities[String(eid)]
      if (!meta) continue
      let x = x0
      let y = y0
      let z = z0
      let yaw = yaw0
      const nxt = nextByEid?.get(eid)
      if (nxt) {
        const jump = Math.hypot(nxt[0] - x0, nxt[1] - y0, nxt[2] - z0)
        if (jump < 12) {
          x = x0 + (nxt[0] - x0) * alpha
          y = y0 + (nxt[1] - y0) * alpha
          z = z0 + (nxt[2] - z0) * alpha
          yaw = lerpAngleDeg(yaw0, nxt[3], alpha)
        }
      }
      const isBot = (meta.category as string) === 'player' || meta.id === '__bot__'
      out.push({
        id: `r:${eid}`,
        type: meta.type,
        name: meta.name,
        category: isBot ? 'other' : meta.category,
        x,
        y,
        z,
        yaw,
        pitch: 0,
        distance: self ? Math.hypot(x - self.x, y - self.y, z - self.z) : null,
        nametag: meta.nametag || (isBot ? 'Bot' : undefined),
        scale: meta.scale,
        bbWidth: meta.bbWidth,
        variant: meta.variant,
        spawnedAt: { x: meta.spawnX, y: meta.spawnY, z: meta.spawnZ, t: meta.spawnT }
      })
    }
    return out
  })

  const liveInspected = createMemo(() => {
    const picked = inspectedEntity()
    if (!picked) return null
    if (picked.id.startsWith('r:')) {
      const inFrame = currentReplayEntities().find((e) => e.id === picked.id)
      if (inFrame) return inFrame
    } else {
      const live = (state()?.entities || []).find((e) => e.id === picked.id)
      if (live) return live
    }
    return picked
  })

  createEffect(() => {
    if (mode() !== '3d') {
      map3d?.setSelectedEntityId(null)
      return
    }
    const ent = liveInspected()
    if (ent) {
      map3d?.setSelectedEntityId(ent.id)
      return
    }
    const selEid = replayData() ? selectedSpawnEid() : null
    map3d?.setSelectedEntityId(selEid != null ? `r:${selEid}` : null)
  })

  createEffect(() => {
    if (!showReplayPanel() || mode() !== '3d') return
    void refreshReplayMeta()
  })

  createEffect(() => {
    if (!replayPlaying()) {
      setReplayFrameAlpha(0)
      return
    }
    const data = replayData()
    if (!data || !data.frames.length) {
      setReplayPlaying(false)
      return
    }
    let cancelled = false
    let rafId = 0
    let lastNow = performance.now()
    let curIdx = Math.min(untrack(() => replayFrameIdx()), data.frames.length - 1)
    let playMs = data.frames[curIdx]?.t ?? data.from

    const step = (now: number) => {
      if (cancelled || !untrack(() => replayPlaying())) return
      const dt = Math.min(100, Math.max(0, now - lastNow))
      lastNow = now
      playMs += dt * untrack(() => replaySpeed())
      const frames = data.frames
      while (curIdx + 1 < frames.length && frames[curIdx + 1].t <= playMs) {
        curIdx += 1
      }
      if (curIdx >= frames.length - 1) {
        setReplayFrameIdx(frames.length - 1)
        setReplayFrameAlpha(0)
        setReplayPlaying(false)
        return
      }
      const f0 = frames[curIdx].t
      const f1 = frames[curIdx + 1].t
      const span = Math.max(1, f1 - f0)
      const alpha = Math.max(0, Math.min(1, (playMs - f0) / span))
      if (curIdx !== untrack(() => replayFrameIdx())) setReplayFrameIdx(curIdx)
      setReplayFrameAlpha(alpha)
      if (!cancelled) rafId = window.requestAnimationFrame(step)
    }

    rafId = window.requestAnimationFrame(step)
    onCleanup(() => {
      cancelled = true
      window.cancelAnimationFrame(rafId)
    })
  })

  createEffect(() => {
    const data = replayData()
    if (!data || mode() !== '3d') {
      map3d?.setReplayOverlay(null)
      return
    }
    const idx = Math.max(0, Math.min(data.frames.length - 1, replayFrameIdx()))
    const frame = data.frames[idx]
    if (!frame) {
      map3d?.setReplayOverlay(null)
      return
    }
    const filters = entityFilters()
    const entities = currentReplayEntities()
    const activeEids = new Set<number>(frame.e.map(([eid]) => eid))

    let trails: ReplayTrail3D[] | undefined
    if (replayTrails()) {
      const trailMap = new Map<number, Array<[number, number, number]>>()
      for (const eid of activeEids) {
        const meta = data.entities[String(eid)]
        const isBot = meta && ((meta.category as string) === 'player' || meta.id === '__bot__')
        if (!meta || (!isBot && !filters[meta.category])) continue
        trailMap.set(eid, [[meta.spawnX, meta.spawnY, meta.spawnZ]])
      }
      const startF = Math.max(0, idx - 240)
      for (let fi = startF; fi <= idx; fi++) {
        for (const [eid, x, y, z] of data.frames[fi].e) {
          const pts = trailMap.get(eid)
          if (!pts) continue
          const prev = pts[pts.length - 1]
          if (Math.hypot(x - prev[0], y - prev[1], z - prev[2]) >= 0.15) {
            pts.push([x, y, z])
          }
        }
      }
      trails = []
      for (const [eid, pts] of trailMap.entries()) {
        const meta = data.entities[String(eid)]
        if (!meta) continue
        const isBot = (meta.category as string) === 'player' || meta.id === '__bot__'
        const color = isBot
          ? 0x64ffda
          : entityPalette({
              id: String(eid),
              type: meta.type,
              name: meta.name,
              category: meta.category,
              x: meta.spawnX,
              y: meta.spawnY,
              z: meta.spawnZ,
              yaw: 0,
              pitch: 0,
              distance: null
            })
        trails.push({
          color,
          spawn: [meta.spawnX, meta.spawnY, meta.spawnZ],
          points: pts
        })
      }
    }

    const deathPins = (state()?.combat || [])
      .filter((e) => e.kind === 'death' && e.t >= data.from && e.t <= data.to && e.x != null && e.y != null && e.z != null)
      .slice(0, 6)
      .map((e) => ({
        x: e.x!,
        y: e.y!,
        z: e.z!,
        label: `☠ ${e.nearestMob || e.cause || 'DIED'} (${formatClock(e.t)})`
      }))

    const alphaKey = Math.round(replayFrameAlpha() * 20)
    const overlay: ReplayOverlay3D = {
      sig: `${data.from}:${data.to}:${idx}:${alphaKey}:${replayTrails() ? 1 : 0}:${deathPins.length}:${JSON.stringify(filters)}`,
      entities,
      trails,
      anchor: data.anchor || null,
      deathPins
    }
    map3d?.setReplayOverlay(overlay)
  })

  createEffect(() => {
    if (!showHotspotHeatmap() || mode() !== '3d') {
      map3d?.setHotspotOverlay([])
      return
    }
    const list = analyzeData()?.hotspots || []
    if (!list.length) {
      map3d?.setHotspotOverlay([])
      return
    }
    const maxCount = list.reduce((m, h) => Math.max(m, h.count), 1)
    const pins: HotspotPin3D[] = list.map((h) => ({
      x: h.bx + 0.5,
      y: h.by,
      z: h.bz + 0.5,
      count: h.count,
      maxCount,
      label: `×${h.count} ${h.mobs.split(',')[0] || ''}`.trim()
    }))
    map3d?.setHotspotOverlay(pins)
  })

  type SpawnsResponse = {
    spawns: ReplayEntityMeta[]
    total?: number
    hasMore?: boolean
    byMob?: Array<{ name: string; type: string; category: string; count: number }>
    histogram?: number[]
  }

  function resolveSpawnBounds (override?: { from?: number; to?: number }) {
    if (override?.from && override?.to) {
      return { from: Math.round(override.from), to: Math.round(override.to) }
    }
    const cur = replayData()
    if (cur) {
      if (replayNearPlayhead() && cur.frames.length) {
        const ft = cur.frames[Math.min(replayFrameIdx(), cur.frames.length - 1)]?.t || cur.from
        return { from: Math.round(ft - 60_000), to: Math.round(ft + 60_000) }
      }
      return { from: Math.round(cur.from), to: Math.round(cur.to) }
    }
    return { from: 0, to: 0 }
  }

  function buildSpawnsUrl (opts: { from?: number; to?: number; offset?: number; limit?: number } = {}) {
    const { from, to } = resolveSpawnBounds(opts)
    const params = new URLSearchParams()
    params.set('limit', String(opts.limit || 200))
    if (opts.offset) params.set('offset', String(opts.offset))
    if (from > 0) params.set('from', String(from))
    if (to > 0) params.set('to', String(to))
    const cat = replaySpawnFilter()
    if (cat) params.set('category', cat)
    const q = replaySpawnSearch().trim()
    if (q) params.set('search', q)
    params.set('order', replaySpawnOrder())
    return `/api/replay/spawns?${params.toString()}`
  }

  function buildTimelineUrl (opts: { from?: number; to?: number } = {}) {
    const { from, to } = resolveSpawnBounds(opts)
    const params = new URLSearchParams()
    if (from > 0) params.set('from', String(from))
    if (to > 0) params.set('to', String(to))
    const cat = replaySpawnFilter()
    if (cat) params.set('category', cat)
    const q = replaySpawnSearch().trim()
    if (q) params.set('search', q)
    return `/api/replay/timeline?${params.toString()}`
  }

  function buildAnalyzeUrl () {
    const cat = replaySpawnFilter()
    const cur = replayData()
    if (analyzeUseWindow() && cur) {
      return `/api/replay/analyze?from=${Math.round(cur.from)}&to=${Math.round(cur.to)}&minAgeSec=${analyzeMinAge()}&category=${cat}`
    }
    return `/api/replay/analyze?hours=${analyzeHours()}&minAgeSec=${analyzeMinAge()}&category=${cat}`
  }

  async function toggleTimelineBucket (t0: number, t1: number) {
    if (expandedBucketT0() === t0) {
      setExpandedBucketT0(null)
      setExpandedBucketSpawns([])
      return
    }
    setExpandedBucketT0(t0)
    setExpandedBucketSpawns([])
    setExpandedBucketBusy(true)
    const cur = replayData()
    if (cur && cur.frames.length && t0 >= cur.from && t0 <= cur.to) {
      setReplayPlaying(false)
      seekReplayToTime(t0)
    }
    try {
      const res = await api<SpawnsResponse>(token(), buildSpawnsUrl({ from: t0, to: t1, limit: 500 }))
      setExpandedBucketSpawns(res.spawns || [])
    } catch {
      setExpandedBucketSpawns([])
    } finally {
      setExpandedBucketBusy(false)
    }
  }

  async function fetchReplaySpawns (opts: { append?: boolean; from?: number; to?: number } = {}) {
    setReplaySpawnsBusy(true)
    try {
      const offset = opts.append ? replaySpawns().length : 0
      const [res, tl] = await Promise.all([
        api<SpawnsResponse>(token(), buildSpawnsUrl({
          from: opts.from,
          to: opts.to,
          offset,
          limit: 200
        })),
        opts.append
          ? Promise.resolve(null)
          : api<{
              from: number
              to: number
              bucketMs: number
              total: number
              stallBuckets: number
              buckets: Array<{ t0: number; t1: number; count: number; maxAgeMs: number; deaths: number; mobs: Array<{ name: string; count: number }> }>
              byMob?: Array<{ name: string; type: string; category: string; count: number }>
            }>(token(), buildTimelineUrl({ from: opts.from, to: opts.to }))
      ])
      const rows = res.spawns || []
      const nextList = opts.append ? [...replaySpawns(), ...rows] : rows
      setReplaySpawns(nextList)
      const total = res.total ?? nextList.length
      setReplaySpawnsTotal(total)
      setReplaySpawnsHasMore(res.hasMore ?? (nextList.length < total))
      if (Array.isArray(res.byMob)) setReplayByMob(res.byMob)
      if (!opts.append && Array.isArray(res.histogram)) setReplayHistogram(res.histogram)
      if (tl) {
        setReplayTimeline(tl)
        setExpandedBucketT0(null)
        setExpandedBucketSpawns([])
      }
      if (analyzeUseWindow() && tl) {
        const cat = replaySpawnFilter()
        api<ReplayAnalyzePayload>(token(), `/api/replay/analyze?from=${Math.round(tl.from)}&to=${Math.round(tl.to)}&minAgeSec=${analyzeMinAge()}&category=${cat}`)
          .then((an) => setAnalyzeData(an))
          .catch(() => {})
      }
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Could not load spawns')
    } finally {
      setReplaySpawnsBusy(false)
    }
  }

  async function refreshReplayMeta () {
    setReplayError('')
    try {
      const [st, sp, an, ov, tl] = await Promise.all([
        api<ReplayStatus>(token(), '/api/replay/status'),
        api<SpawnsResponse>(token(), buildSpawnsUrl({ limit: 200 })),
        api<ReplayAnalyzePayload>(token(), buildAnalyzeUrl()),
        api<{ oldestT: number | null; newestT: number | null; bins: Array<{ t0: number; t1: number; spawns: number; deaths: number; hasFrames: boolean }> }>(token(), '/api/replay/overview?bins=48'),
        api<{
          from: number
          to: number
          bucketMs: number
          total: number
          stallBuckets: number
          buckets: Array<{ t0: number; t1: number; count: number; maxAgeMs: number; deaths: number; mobs: Array<{ name: string; count: number }> }>
        }>(token(), buildTimelineUrl())
      ])
      setReplayStatus(st)
      const rows = sp.spawns || []
      setReplaySpawns(rows)
      const total = sp.total ?? rows.length
      setReplaySpawnsTotal(total)
      setReplaySpawnsHasMore(sp.hasMore ?? (rows.length < total))
      if (Array.isArray(sp.byMob)) setReplayByMob(sp.byMob)
      if (Array.isArray(sp.histogram)) setReplayHistogram(sp.histogram)
      setAnalyzeData(an)
      if (ov && Array.isArray(ov.bins)) setReplayOverview(ov)
      if (tl) {
        setReplayTimeline(tl)
        setExpandedBucketT0(null)
        setExpandedBucketSpawns([])
      }
      if (analyzeUseWindow() && tl) {
        const cat = replaySpawnFilter()
        api<ReplayAnalyzePayload>(token(), `/api/replay/analyze?from=${Math.round(tl.from)}&to=${Math.round(tl.to)}&minAgeSec=${analyzeMinAge()}&category=${cat}`)
          .then((an) => setAnalyzeData(an))
          .catch(() => {})
      }
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Could not load replay info')
    }
  }

  async function jumpToTimestamp (t: number, x: number, y: number, z: number) {
    if (mode() === '3d') {
      setPovMode(false)
      map3d?.focusPoint(x, y + 0.5, z)
    }
    if (!showReplayPanel()) {
      setShowReplayPanel(true)
      sessionStorage.setItem(REPLAY_PANEL_KEY, '1')
    }
    const cur = replayData()
    if (cur && cur.frames.length && t >= cur.from && t <= cur.to) {
      setReplayPlaying(false)
      seekReplayToTime(t)
      return
    }
    await loadReplayRange(t - 15_000, t + 45_000, t, true)
    if (mode() === '3d') {
      setPovMode(false)
      map3d?.focusPoint(x, y + 0.5, z)
    }
  }

  async function sendReplayAction (action: 'start' | 'stop' | 'clear') {
    setReplayBusy(true)
    setReplayError('')
    try {
      const res = await postJson<{ ok: boolean; status: ReplayStatus }>('/api/replay', { action })
      if (res?.status) setReplayStatus(res.status)
      if (action === 'clear') {
        setReplayData(null)
        setReplayPlaying(false)
        setReplayFrameIdx(0)
        setReplaySpawns([])
      } else {
        void refreshReplayMeta()
      }
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Replay action failed')
    } finally {
      setReplayBusy(false)
    }
  }

  async function setReplayRetention (hours: number) {
    setReplayBusy(true)
    setReplayError('')
    try {
      const res = await postJson<{ ok: boolean; status: ReplayStatus }>('/api/replay', {
        action: 'config',
        retentionHours: hours
      })
      if (res?.status) setReplayStatus(res.status)
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Could not update retention')
    } finally {
      setReplayBusy(false)
    }
  }

  async function loadReplayRange (from: number, to: number, seekTargetT?: number, autoPlay = false) {
    setReplayBusy(true)
    setReplayError('')
    setReplayPlaying(false)
    try {
      const f = Math.round(from)
      const t = Math.round(to)
      const [payload, sp, tl] = await Promise.all([
        api<ReplayRangePayload>(token(), `/api/replay?from=${f}&to=${t}`),
        api<SpawnsResponse>(token(), buildSpawnsUrl({ from: f, to: t, limit: 200 })),
        api<{
          from: number
          to: number
          bucketMs: number
          total: number
          stallBuckets: number
          buckets: Array<{ t0: number; t1: number; count: number; maxAgeMs: number; deaths: number; mobs: Array<{ name: string; count: number }> }>
        }>(token(), buildTimelineUrl({ from: f, to: t }))
      ])
      setReplayData(payload)
      const rows = sp.spawns || []
      setReplaySpawns(rows)
      const total = sp.total ?? rows.length
      setReplaySpawnsTotal(total)
      setReplaySpawnsHasMore(sp.hasMore ?? (rows.length < total))
      if (Array.isArray(sp.byMob)) setReplayByMob(sp.byMob)
      if (Array.isArray(sp.histogram)) setReplayHistogram(sp.histogram)
      if (tl) {
        setReplayTimeline(tl)
        setExpandedBucketT0(null)
        setExpandedBucketSpawns([])
      }
      if (analyzeUseWindow() && tl) {
        const cat = replaySpawnFilter()
        api<ReplayAnalyzePayload>(token(), `/api/replay/analyze?from=${Math.round(tl.from)}&to=${Math.round(tl.to)}&minAgeSec=${analyzeMinAge()}&category=${cat}`)
          .then((an) => setAnalyzeData(an))
          .catch(() => {})
      }
      let targetIdx = 0
      if (seekTargetT != null && payload.frames.length) {
        let bestIdx = 0
        let bestDiff = Infinity
        for (let i = 0; i < payload.frames.length; i++) {
          const diff = Math.abs(payload.frames[i].t - seekTargetT)
          if (diff < bestDiff) { bestDiff = diff; bestIdx = i }
        }
        targetIdx = bestIdx
      }
      setReplayFrameIdx(targetIdx)
      if (!payload.frames.length) {
        setReplayError(`No recorded frames between ${formatClock(f)} and ${formatClock(t)}.`)
      } else if (autoPlay) {
        setReplayPlaying(true)
      }
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Could not load replay')
    } finally {
      setReplayBusy(false)
    }
  }

  async function jumpToCombatMoment (ts: number) {
    if (!Number.isFinite(ts) || ts <= 0) return
    if (mode() !== '3d') setMode('3d')
    setShowReplayPanel(true)
    sessionStorage.setItem(REPLAY_PANEL_KEY, '1')
    try {
      if (!replayStatus()) {
        const st = await api<ReplayStatus>(token(), '/api/replay/status')
        setReplayStatus(st)
      }
    } catch { /* ignore */ }
    await loadReplayRange(ts - 2 * 60 * 1000, ts + 60 * 1000, ts - 5000, true)
    const match = (state()?.combat || []).find((e) => Math.abs(e.t - ts) <= 1000 && e.x != null && e.y != null && e.z != null)
    if (match && match.x != null && match.y != null && match.z != null) {
      setPovMode(false)
      map3d?.focusPoint(match.x, match.y, match.z)
    }
  }

  createEffect(() => {
    const raw = Array.isArray(searchParams.replayAt) ? searchParams.replayAt[0] : searchParams.replayAt
    if (!raw) return
    const ts = Number(raw)
    setSearchParams({ replayAt: undefined }, { replace: true })
    if (Number.isFinite(ts) && ts > 0) {
      void jumpToCombatMoment(ts)
    }
  })

  const replayDeaths = createMemo(() => {
    return (state()?.combat || []).filter((e) => e.kind === 'death')
  })

  const replayWindowMarkers = createMemo(() => {
    const data = replayData()
    if (!data || !data.frames.length) return []
    const span = Math.max(1, data.to - data.from)
    return (state()?.combat || [])
      .filter((e) => (e.kind === 'death' || e.kind === 'hurt') && e.t >= data.from && e.t <= data.to)
      .slice(0, 40)
      .map((e) => ({
        ...e,
        pct: Math.max(0, Math.min(100, ((e.t - data.from) / span) * 100))
      }))
  })

  function seekReplayToTime (targetT: number) {
    const data = replayData()
    if (!data || !data.frames.length) return
    let bestIdx = 0
    let bestDiff = Infinity
    for (let i = 0; i < data.frames.length; i++) {
      const diff = Math.abs(data.frames[i].t - targetT)
      if (diff < bestDiff) { bestDiff = diff; bestIdx = i }
    }
    setReplayFrameIdx(bestIdx)
    if (replayNearPlayhead()) void fetchReplaySpawns()
  }

  function focusReplayBot () {
    const bot = currentReplayEntities().find((e) => e.type === 'minecraft:player' || e.nametag === 'Bot')
    if (bot) {
      setPovMode(false)
      map3d?.focusPoint(bot.x, bot.y + 1.0, bot.z)
      return
    }
    const anchor = replayData()?.anchor
    const dim = anchor?.dim || state()?.dimension || 'overworld'
    const home = state()?.settings?.home
    if (home && home.dimension === dim) {
      setPovMode(false)
      map3d?.focusPoint(home.x + 0.5, home.y + 1.0, home.z + 0.5)
      return
    }
    const liveSelf = state()?.self
    if (liveSelf && (state()?.dimension || 'overworld') === dim) {
      setPovMode(false)
      map3d?.focusPoint(liveSelf.x, liveSelf.y, liveSelf.z)
      return
    }
    if (anchor) {
      setPovMode(false)
      map3d?.focusPoint(anchor.x, anchor.y, anchor.z)
    }
  }

  function stepReplaySec (deltaSec: number) {
    const data = replayData()
    if (!data || !data.frames.length) return
    const curT = data.frames[Math.min(replayFrameIdx(), data.frames.length - 1)]?.t || data.from
    setReplayPlaying(false)
    seekReplayToTime(curT + deltaSec * 1000)
  }

  function scheduleSpawnSearch (val: string) {
    setReplaySpawnSearch(val)
    if (spawnSearchTimer != null) window.clearTimeout(spawnSearchTimer)
    spawnSearchTimer = window.setTimeout(() => {
      spawnSearchTimer = null
      void fetchReplaySpawns()
    }, 220)
  }

  function toggleMobChip (name: string) {
    const cur = replaySpawnSearch().trim().toLowerCase()
    const next = cur === name.toLowerCase() ? '' : name
    setReplaySpawnSearch(next)
    void fetchReplaySpawns()
  }

  function copyReplayCoords (key: string, x: number, y: number, z: number, e: MouseEvent) {
    e.stopPropagation()
    const txt = `${Math.floor(x)} ${Math.floor(y)} ${Math.floor(z)}`
    void navigator.clipboard?.writeText(txt).then(() => {
      setCopiedReplayKey(key)
      window.setTimeout(() => {
        if (copiedReplayKey() === key) setCopiedReplayKey(null)
      }, 1400)
    }).catch(() => {})
  }

  const incidentCount = createMemo(() => {
    const deaths = replayDeaths().length
    const stalls = analyzeData()?.stalls?.length || 0
    return deaths + stalls
  })

  function replayRatePerHour (count: number) {
    const data = replayData()
    if (!data) return null
    const hrs = (data.to - data.from) / 3_600_000
    if (hrs < 0.01) return null
    return Math.round(count / hrs)
  }

  function groupSpawnBatch (raw: ReplayEntityMeta[]) {
    const endFallback = replayData()?.to || Date.now()
    const out: Array<{
      key: string
      rep: ReplayEntityMeta
      count: number
      maxLifeMs: number
      anyAlive: boolean
    }> = []
    const indexByKey = new Map<string, number>()
    for (const sp of raw) {
      const sec = Math.floor(sp.spawnT / 1000)
      const bx = Math.round(sp.spawnX)
      const by = Math.round(sp.spawnY)
      const bz = Math.round(sp.spawnZ)
      const key = `${sp.name}|${sec}|${bx},${by},${bz}`
      const lifeMs = (sp.endT != null ? sp.endT : endFallback) - sp.spawnT
      const existingIdx = indexByKey.get(key)
      if (existingIdx != null) {
        const g = out[existingIdx]
        g.count += 1
        if (lifeMs > g.maxLifeMs) g.maxLifeMs = lifeMs
        if (sp.endT == null) g.anyAlive = true
      } else {
        indexByKey.set(key, out.length)
        out.push({
          key,
          rep: sp,
          count: 1,
          maxLifeMs: Math.max(0, lifeMs),
          anyAlive: sp.endT == null
        })
      }
    }
    return out
  }

  const groupedSpawns = createMemo(() => groupSpawnBatch(replaySpawns()))
  const groupedExpandedSpawns = createMemo(() => groupSpawnBatch(expandedBucketSpawns()))

  const orderedTimelineBuckets = createMemo(() => {
    const tl = replayTimeline()
    if (!tl || !tl.buckets.length) return []
    return replaySpawnOrder() === 'desc' ? [...tl.buckets].reverse() : tl.buckets
  })

  const timelineBucketMax = createMemo(() => {
    const list = replayTimeline()?.buckets || []
    let m = 1
    for (const b of list) if (b.count > m) m = b.count
    return m
  })

  const replayPlayheadPct = createMemo(() => {
    const data = replayData()
    if (!data || !data.frames.length) return 0
    const span = Math.max(1, data.to - data.from)
    const idx = Math.min(replayFrameIdx(), data.frames.length - 1)
    const t0 = data.frames[idx]?.t ?? data.from
    const t1 = idx + 1 < data.frames.length ? data.frames[idx + 1].t : t0
    const t = t0 + (t1 - t0) * replayFrameAlpha()
    return Math.max(0, Math.min(100, ((t - data.from) / span) * 100))
  })

  const replayHistogramMax = createMemo(() => {
    const bins = replayHistogram()
    let m = 1
    for (const v of bins) if (v > m) m = v
    return m
  })

  const replayOverviewMax = createMemo(() => {
    const bins = replayOverview()?.bins || []
    let m = 1
    for (const b of bins) if (b.spawns > m) m = b.spawns
    return m
  })

  const currentPlayheadT = createMemo(() => {
    const d = replayData()
    if (!d || !d.frames.length) return null
    return d.frames[Math.min(replayFrameIdx(), d.frames.length - 1)]?.t ?? d.from
  })

  function handleTimelinePointer (e: PointerEvent | MouseEvent, commit: boolean) {
    const data = replayData()
    if (!data || !data.frames.length) return
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
    const t = data.from + pct * (data.to - data.from)
    const bins = replayHistogram()
    const binIdx = bins.length ? Math.min(bins.length - 1, Math.floor(pct * bins.length)) : -1
    setReplayDockHover({ pct: pct * 100, t, count: binIdx >= 0 ? bins[binIdx] : 0 })
    if (commit) {
      setReplayPlaying(false)
      seekReplayToTime(t)
    }
  }

  onMount(() => {
    const onReplayKey = (e: KeyboardEvent) => {
      const data = replayData()
      if (mode() !== '3d' || !data || !data.frames.length || povMode()) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.code === 'Space') {
        e.preventDefault()
        if (!replayPlaying() && replayFrameIdx() >= data.frames.length - 1) setReplayFrameIdx(0)
        setReplayPlaying(!replayPlaying())
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        stepReplaySec(e.shiftKey ? -30 : -5)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        stepReplaySec(e.shiftKey ? 30 : 5)
      }
    }
    window.addEventListener('keydown', onReplayKey)
    onCleanup(() => window.removeEventListener('keydown', onReplayKey))
  })

  async function loadReplayWindow (minutes: number) {
    setReplayBusy(true)
    setReplayError('')
    setReplayPlaying(false)
    try {
      const st = await api<ReplayStatus>(token(), '/api/replay/status')
      setReplayStatus(st)
      const to = st.newestT || Date.now()
      const from = to - minutes * 60 * 1000
      await loadReplayRange(from, to)
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Could not load replay')
      setReplayBusy(false)
    }
  }

  async function shiftReplayWindow (dir: -1 | 1) {
    const cur = replayData()
    const st = replayStatus()
    const span = cur ? Math.max(2 * 60 * 1000, cur.to - cur.from) : 30 * 60 * 1000
    const baseTo = cur ? cur.to : (st?.newestT || Date.now())
    const baseFrom = cur ? cur.from : (baseTo - span)
    let nextFrom = baseFrom + dir * span
    let nextTo = baseTo + dir * span
    if (st?.newestT && nextTo > st.newestT) {
      nextTo = st.newestT
      nextFrom = nextTo - span
    }
    if (st?.oldestT && nextFrom < st.oldestT) {
      nextFrom = st.oldestT
      nextTo = Math.min(st.newestT || nextFrom + span, nextFrom + span)
    }
    await loadReplayRange(nextFrom, nextTo)
  }

  async function applyCustomReplayRange (fromMs: number, toMs: number) {
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return
    setReplayJumpOpen(false)
    await loadReplayRange(fromMs, toMs)
  }

  async function jumpToSpawn (sp: ReplayEntityMeta) {
    setSelectedSpawnEid(sp.eid)
    map3d?.setSelectedEntityId(`r:${sp.eid}`)
    if (mode() === '3d') {
      setPovMode(false)
      map3d?.focusPoint(sp.spawnX, sp.spawnY + 0.5, sp.spawnZ)
    }
    const cur = replayData()
    if (cur && cur.frames.length && sp.spawnT >= cur.from && sp.spawnT <= cur.to) {
      setReplayPlaying(false)
      seekReplayToTime(sp.spawnT)
      return
    }
    await loadReplayRange(sp.spawnT - 15_000, sp.spawnT + 45_000, sp.spawnT, false)
  }

  function exitReplay () {
    setReplayPlaying(false)
    setReplayData(null)
    setReplayFrameIdx(0)
  }

  function toggleSpawnArea () {
    const next = !showSpawnArea()
    setShowSpawnArea(next)
    sessionStorage.setItem(SPAWN_AREA_KEY, next ? '1' : '0')
  }

  function setProjection (ortho: boolean) {
    setOrthoMode(ortho)
    sessionStorage.setItem(ORTHO_KEY, ortho ? '1' : '0')
    if (ortho && povMode()) setPovMode(false)
  }

  function updateSpawnOpacity (next: number) {
    const clamped = Math.max(0, Math.min(1, next))
    setSpawnOpacity(clamped)
    sessionStorage.setItem(SPAWN_OPACITY_KEY, String(clamped))
  }

  function botStandBlock (): SpawnAnchor | null {
    const self = state()?.self
    if (!self) return null
    return {
      x: Math.floor(self.x),
      y: Math.floor(self.y - 1.62),
      z: Math.floor(self.z)
    }
  }

  function activeSpawnCenter (): SpawnAnchor | null {
    return spawnAnchor() ?? botStandBlock()
  }

  function updateSpawnAnchor (next: SpawnAnchor | null) {
    if (!next) {
      setSpawnAnchor(null)
      sessionStorage.removeItem(SPAWN_ANCHOR_KEY)
      return
    }
    const clean = { x: Math.round(next.x), y: Math.round(next.y), z: Math.round(next.z) }
    setSpawnAnchor(clean)
    sessionStorage.setItem(SPAWN_ANCHOR_KEY, JSON.stringify(clean))
  }

  function pinSpawnAtBot () {
    updateSpawnAnchor(botStandBlock() ?? { x: 0, y: 64, z: 0 })
  }

  function nudgeSpawn (dx: number, dy: number, dz: number) {
    const base = activeSpawnCenter() ?? { x: 0, y: 64, z: 0 }
    updateSpawnAnchor({ x: base.x + dx, y: base.y + dy, z: base.z + dz })
  }

  function setSpawnAxis (axis: 'x' | 'y' | 'z', rawValue: string) {
    const trimmed = rawValue.trim()
    if (!trimmed || trimmed === '-') return
    const n = Math.round(Number(trimmed))
    if (!Number.isFinite(n)) return
    const base = activeSpawnCenter() ?? { x: 0, y: 64, z: 0 }
    updateSpawnAnchor({ ...base, [axis]: n })
  }

  function focusSpawnCenter () {
    const c = activeSpawnCenter()
    if (!c) return
    setPovMode(false)
    map3d?.focusPoint(c.x + 0.5, c.y + 1.62, c.z + 0.5)
  }

  function copySpawnCoords () {
    const c = activeSpawnCenter()
    if (!c) return
    void navigator.clipboard?.writeText(`${c.x} ${c.y} ${c.z}`)
    setCopiedAnchor(true)
    window.setTimeout(() => setCopiedAnchor(false), 1500)
  }

  function spawnCenterInfo () {
    state()?.terrainRev
    loading3d()
    const center = activeSpawnCenter()
    if (!center) return null
    const feetBlock = map3d?.inspectBlock(center.x, center.y, center.z) ?? null
    const floorBlock = map3d?.inspectBlock(center.x, center.y - 1, center.z) ?? null
    const bot = botStandBlock()
    const pinned = spawnAnchor() != null
    const dx = pinned && bot ? center.x - bot.x : 0
    const dy = pinned && bot ? center.y - bot.y : 0
    const dz = pinned && bot ? center.z - bot.z : 0
    const dist = pinned && bot ? Math.hypot(dx, dy, dz) : null
    return { center, pinned, feetBlock, floorBlock, dx, dy, dz, dist }
  }

  function toggleEntityFilter (key: EntityCategory) {
    const next = { ...entityFilters(), [key]: !entityFilters()[key] }
    setEntityFilters(next)
    sessionStorage.setItem(ENTITY_FILTERS_KEY, JSON.stringify(next))
  }

  function pickCounterRange (next: CounterRange) {
    setCounterRange(next)
    sessionStorage.setItem(ENTITY_RANGE_KEY, String(next))
  }

  const entityStats = createMemo(() => {
    const list = state()?.entities || []
    const maxDist = counterRange()
    const anchor = showSpawnArea() ? spawnAnchor() : null
    const filters = entityFilters()

    const byCategory: Record<EntityCategory, number> = {
      hostile: 0,
      aquatic: 0,
      passive: 0,
      item: 0,
      other: 0
    }
    const groups = new Map<string, {
      type: string
      name: string
      category: EntityCategory
      color: string
      count: number
      nearest: WorldEntity
      nearestDist: number | null
    }>()

    let rangeTotal = 0
    let visibleTotal = 0

    for (const ent of list) {
      const dist = anchor
        ? Math.hypot(ent.x - (anchor.x + 0.5), ent.y - anchor.y, ent.z - (anchor.z + 0.5))
        : ent.distance
      if (maxDist > 0 && dist != null && dist > maxDist) continue
      rangeTotal++
      byCategory[ent.category] = (byCategory[ent.category] || 0) + 1
      if (!filters[ent.category]) continue
      visibleTotal++
      const key = ent.type.toLowerCase()
      const existing = groups.get(key)
      if (existing) {
        existing.count++
        if (dist != null && (existing.nearestDist == null || dist < existing.nearestDist)) {
          existing.nearest = ent
          existing.nearestDist = dist
        }
      } else {
        groups.set(key, {
          type: ent.type,
          name: ent.name,
          category: ent.category,
          color: '#' + entityPalette(ent).toString(16).padStart(6, '0'),
          count: 1,
          nearest: ent,
          nearestDist: dist
        })
      }
    }

    const rows = [...groups.values()].sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name))
    return {
      totalAll: list.length,
      rangeTotal,
      visibleTotal,
      byCategory,
      rows,
      anchored: anchor != null
    }
  })

  function focusEntity (ent: WorldEntity) {
    if (mode() === '3d') {
      setPovMode(false)
      map3d?.focusPoint(ent.x, ent.y + 0.8, ent.z)
    }
  }

  function toggleTracerFilter (key: TracerCategory) {
    const next = { ...tracerFilters(), [key]: !tracerFilters()[key] }
    setTracerFilters(next)
    sessionStorage.setItem(TRACERS_KEY, JSON.stringify(next))
  }

  function setAllTracers (enabled: boolean) {
    const next = defaultTracerFilters()
    for (const key of Object.keys(next) as TracerCategory[]) next[key] = enabled
    setTracerFilters(next)
    sessionStorage.setItem(TRACERS_KEY, JSON.stringify(next))
  }

  function pickSectionSize (size: SectionSize) {
    setSectionSize(size)
    sessionStorage.setItem(SIZE3D_KEY, String(size))
  }

  function persistStructureFilters (next: Record<string, boolean>) {
    setStructureFilters(next)
    sessionStorage.setItem(STRUCTURE_FILTERS_KEY, JSON.stringify(next))
  }

  function toggleStructureFilter (key: string) {
    const next = { ...structureFilters(), [key]: !structureFilters()[key] }
    persistStructureFilters(next)
  }

  function setDimFilters (enabled: boolean) {
    const dim = currentDim()
    const next = { ...structureFilters() }
    for (const filter of STRUCTURE_FILTERS) {
      if (filter.dim === dim) next[filter.key] = enabled
    }
    persistStructureFilters(next)
  }

  const dimFilters = () => STRUCTURE_FILTERS.filter((filter) => filter.dim === currentDim())

  async function send (event: Event) {
    event.preventDefault()
    const value = text().trim()
    if (!value) return
    setError('')
    try {
      await postJson('/api/chat', { text: value })
      setText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The bot could not send that')
    }
  }

  const chip = () => {
    if (mode() === '3d') {
      const hovered = hover3d()
      if (hovered) {
        const ageTxt = hovered.kind === 'entity' && hovered.entity?.spawnedAt
          ? ` · age ${formatAge(Date.now() - hovered.entity.spawnedAt.t)}`
          : ''
        return `${hovered.x}, ${hovered.y}, ${hovered.z} · ${hovered.label}${ageTxt}`
      }
      const self = state()?.self
      if (self) return self.x.toFixed(1) + ', ' + self.y.toFixed(1) + ', ' + self.z.toFixed(1) + (loading3d() ? ' · loading…' : '')
      return state()?.status === 'online' ? 'Waiting for spawn' : 'Bot is offline'
    }
    const cursor = hover()
    if (cursor) return cursor.x + ', ' + cursor.z
    const self = state()?.self
    if (self) return self.x.toFixed(1) + ', ' + self.z.toFixed(1)
    return state()?.status === 'online' ? 'Waiting for spawn' : 'Bot is offline'
  }

  function toggleSelect () {
    const next = !selectOn()
    setSelectOn(next)
    sessionStorage.setItem(SELECT_KEY, next ? '1' : '0')
    if (!next) setSelection(null)
  }

  function setSelectUnit (next: SelectUnit) {
    setUnit(next)
    sessionStorage.setItem(UNIT_KEY, next)
  }

  function toggleMode () {
    const next: MapMode = mode() === '2d' ? '3d' : '2d'
    setMode(next)
    sessionStorage.setItem(MODE_KEY, next)
    if (next === '3d') {
      map?.setSelectMode(false)
    } else {
      setHover3d(null)
      map?.setSelectMode(selectOn())
      if (map) map.dirty = true
    }
    queueMicrotask(() => {
      map?.resize()
      map3d?.resize()
      map3d?.markDirty()
    })
  }

  function zoomIn () {
    if (mode() === '3d') map3d?.zoomIn()
    else map?.zoomIn()
  }

  function zoomOut () {
    if (mode() === '3d') map3d?.zoomOut()
    else map?.zoomOut()
  }

  function recenter () {
    if (mode() === '3d') {
      setPovMode(false)
      map3d?.recenter()
    } else {
      map?.recenter()
    }
  }

  return (
    <section class="screen map-screen active">
      <div class="map-stage" ref={stage}>
        <canvas
          ref={canvas2d}
          class="map-canvas-2d"
          style={{ display: mode() === '2d' ? 'block' : 'none' }}
        />
        <canvas
          ref={canvas3d}
          class="map-canvas-3d"
          style={{ display: mode() === '3d' ? 'block' : 'none' }}
        />
        <div class="map-tools" onScroll={hideTip}>
          <ToolBtn
            icon="view-3d"
            label={mode() === '3d' ? 'Switch to 2D map' : 'Switch to 3D sections'}
            active={mode() === '3d'}
            onClick={toggleMode}
          />
          <ToolBtn icon="zoom-in" label="Zoom in" onClick={zoomIn} />
          <ToolBtn icon="zoom-out" label="Zoom out" onClick={zoomOut} />
          <ToolBtn icon="recenter" label="Recenter on the bot" onClick={recenter} />
          <ToolBtn
            icon="glass"
            label={showGlass() ? 'Hide glass blocks' : 'Show glass blocks'}
            active={showGlass()}
            onClick={() => {
              const next = !showGlass()
              setShowGlass(next)
              sessionStorage.setItem(GLASS_KEY, next ? '1' : '0')
            }}
          />
          <ToolBtn
            icon="gamepad"
            label={showHands() ? 'Hide bot controls' : 'Show bot controls'}
            active={showHands()}
            onClick={() => {
              const next = !showHands()
              setShowHands(next)
              sessionStorage.setItem(HANDS_KEY, next ? '1' : '0')
            }}
          />
          <ToolBtn
            icon="raid"
            label={showRaidPanel() ? 'Hide raid farm menu' : 'Raid farm menu'}
            active={showRaidPanel() || Boolean(state()?.raid?.running)}
            onClick={() => {
              const next = !showRaidPanel()
              setShowRaidPanel(next)
              sessionStorage.setItem(RAID_PANEL_KEY, next ? '1' : '0')
            }}
          />
          <ToolBtn
            icon="entity-counter"
            label={showEntityCounter() ? 'Hide entity counter' : 'Show entity counter'}
            active={showEntityCounter()}
            onClick={() => {
              const next = !showEntityCounter()
              setShowEntityCounter(next)
              sessionStorage.setItem(ENTITY_COUNTER_KEY, next ? '1' : '0')
            }}
          />
          <Show when={mode() === '3d'}>
            <ToolBtn
              icon="pov"
              label={povMode() ? 'Exit first-person bot view' : 'First-person bot view'}
              active={povMode()}
              onClick={() => setPovMode(!povMode())}
            />
            <ToolBtn
              icon="ortho"
              label={orthoMode() ? 'Switch to perspective camera' : 'Switch to orthographic camera'}
              active={orthoMode() && !povMode()}
              onClick={() => setProjection(!orthoMode())}
            />
            <ToolBtn
              icon="cull"
              label={cullFaces() ? 'Disable cutaway culling' : 'Enable cutaway culling'}
              active={cullFaces()}
              onClick={() => {
                const next = !cullFaces()
                setCullFaces(next)
                sessionStorage.setItem(CULL_KEY, next ? '1' : '0')
              }}
            />
            <ToolBtn
              icon="water"
              label={showWater() ? 'Hide water' : 'Show water'}
              active={showWater()}
              onClick={() => {
                const next = !showWater()
                setShowWater(next)
                sessionStorage.setItem(WATER_KEY, next ? '1' : '0')
              }}
            />
            <ToolBtn
              icon="entities"
              label={showEntities() ? 'Hide entities' : 'Show entities'}
              active={showEntities()}
              onClick={() => {
                const next = !showEntities()
                setShowEntities(next)
                sessionStorage.setItem(ENTITIES_KEY, next ? '1' : '0')
              }}
            />
            <ToolBtn
              icon="spawn-area"
              label={showSpawnArea() ? 'Hide player spawn area' : 'Show player spawn area'}
              active={showSpawnArea()}
              onClick={toggleSpawnArea}
            />
            <ToolBtn
              icon="replay"
              label={showReplayPanel() ? 'Hide entity replay' : 'Entity spawn replay (4 Hz)'}
              active={showReplayPanel() || Boolean(replayData())}
              onClick={() => {
                const next = !showReplayPanel()
                setShowReplayPanel(next)
                sessionStorage.setItem(REPLAY_PANEL_KEY, next ? '1' : '0')
              }}
            />
            <ToolBtn
              icon="layers"
              label={show3dPanel() ? 'Hide 3D options' : 'Show 3D options'}
              active={show3dPanel()}
              onClick={() => {
                const next = !show3dPanel()
                setShow3dPanel(next)
                sessionStorage.setItem(PANEL3D_KEY, next ? '1' : '0')
              }}
            />
          </Show>
          <Show when={mode() === '2d'}>
            <ToolBtn
              icon="sim"
              label={showSim() ? 'Hide simulation distance' : 'Show simulation distance'}
              active={showSim()}
              onClick={() => {
                const next = !showSim()
                setShowSim(next)
                sessionStorage.setItem(SIM_KEY, next ? '1' : '0')
              }}
            />
          </Show>
          <ToolBtn
            icon="map-chat"
            label={showChat() ? 'Hide chat on the map' : 'Show chat on the map'}
            active={showChat()}
            onClick={() => {
              const next = !showChat()
              setShowChat(next)
              sessionStorage.setItem(CHAT_KEY, next ? '1' : '0')
            }}
          />
          <Show when={mode() === '2d'}>
            <ToolBtn
              icon="select"
              label={selectOn() ? 'Turn off area select' : 'Select an area'}
              active={selectOn()}
              onClick={toggleSelect}
            />
            <ToolBtn
              icon="labels"
              label={showLabels() ? 'Hide grid labels' : 'Show grid labels'}
              active={showLabels()}
              onClick={() => {
                const next = !showLabels()
                setShowLabels(next)
                sessionStorage.setItem(LABELS_KEY, next ? '1' : '0')
              }}
            />
            <ToolBtn
              icon="structures"
              label={showStructures() ? 'Hide structures' : 'Show structures'}
              active={showStructures()}
              onClick={() => {
                const next = !showStructures()
                setShowStructures(next)
                sessionStorage.setItem(STRUCTURES_KEY, next ? '1' : '0')
              }}
            />
          </Show>
        </div>
        <Show when={toolTip()}>
          {(tip) => (
            <div class="map-tool-tooltip" role="tooltip" style={{ top: `${tip().top}px` }}>
              {tip().text}
            </div>
          )}
        </Show>
        <Show when={showHands() || showRaidPanel() || showEntityCounter() || (mode() === '3d' && (show3dPanel() || showSpawnArea() || showReplayPanel() || Boolean(liveInspected()))) || (mode() === '2d' && (selectOn() || showStructures()))}>
          <div class="map-left-panels" onPointerDown={(event) => event.stopPropagation()}>
            <Show when={showHands()}>
              <div class="map-controls">
                <p class="map-area-label">Click / Tap Mode</p>
                <div class="map-area-modes">
                  <For each={CLICK_ACTIONS}>
                    {(item) => (
                      <button
                        type="button"
                        class={clickAction() === item.key ? 'map-area-mode on' : 'map-area-mode'}
                        aria-pressed={clickAction() === item.key ? 'true' : 'false'}
                        onClick={() => setClickAction(item.key)}
                      >
                        {item.label}
                      </button>
                    )}
                  </For>
                </div>
                <p class="map-area-label">Hands &amp; Path</p>
                <div class="map-area-modes">
                  <button
                    type="button"
                    class={state()?.botAction?.follow ? 'map-area-mode on' : 'map-area-mode'}
                    onClick={() => postAction({ action: 'follow' })}
                  >
                    Follow
                  </button>
                  <button
                    type="button"
                    class={state()?.botAction?.mining ? 'map-area-mode on' : 'map-area-mode'}
                    onClick={() => postAction({ action: 'mine' })}
                  >
                    {state()?.botAction?.mining ? 'Stop Mine' : 'Mine'}
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={!state()?.settings?.home}
                    onClick={() => postAction({ action: 'go_home' })}
                  >
                    Go Home
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    onClick={() => postAction({ action: 'save_home' })}
                  >
                    Set Home
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    onClick={() => postAction({ action: 'save_flush' })}
                  >
                    Set Flush
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={!state()?.settings?.home || !state()?.settings?.flushPoint}
                    onClick={() => postAction({ action: 'flush_now' })}
                  >
                    Flush Now
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    onClick={() => postAction({ action: 'tap_bed' })}
                  >
                    Bed
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    onClick={() => postAction({ action: 'eat' })}
                  >
                    Eat
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    onClick={() => postAction({ action: 'equip_armor' })}
                  >
                    Armor
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    onClick={() => postAction({ action: 'throw_trident' })}
                  >
                    Throw Trident
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    onClick={() => postAction({ action: 'stop' })}
                  >
                    Stop
                  </button>
                </div>
                <div class="map-dpad-row">
                  <div class="map-dpad">
                    <span />
                    <button
                      type="button"
                      class="map-dpad-btn"
                      onPointerDown={() => startHoldMove(0, 1)}
                      onPointerUp={() => stopHoldMove(true)}
                      onPointerCancel={() => stopHoldMove(true)}
                      onPointerLeave={() => stopHoldMove(true)}
                    >
                      W
                    </button>
                    <span />
                    <button
                      type="button"
                      class="map-dpad-btn"
                      onPointerDown={() => startHoldMove(1, 0)}
                      onPointerUp={() => stopHoldMove(true)}
                      onPointerCancel={() => stopHoldMove(true)}
                      onPointerLeave={() => stopHoldMove(true)}
                    >
                      A
                    </button>
                    <button
                      type="button"
                      class="map-dpad-btn"
                      onPointerDown={() => startHoldMove(0, -1)}
                      onPointerUp={() => stopHoldMove(true)}
                      onPointerCancel={() => stopHoldMove(true)}
                      onPointerLeave={() => stopHoldMove(true)}
                    >
                      S
                    </button>
                    <button
                      type="button"
                      class="map-dpad-btn"
                      onPointerDown={() => startHoldMove(-1, 0)}
                      onPointerUp={() => stopHoldMove(true)}
                      onPointerCancel={() => stopHoldMove(true)}
                      onPointerLeave={() => stopHoldMove(true)}
                    >
                      D
                    </button>
                  </div>
                  <div class="map-body-actions">
                    <button type="button" class="map-area-mode" onClick={() => postAction({ action: 'jump' })}>Jump</button>
                    <button
                      type="button"
                      class={state()?.botAction?.sneaking ? 'map-area-mode on' : 'map-area-mode'}
                      onClick={() => postAction({ action: 'sneak' })}
                    >
                      Sneak
                    </button>
                    <button type="button" class="map-area-mode" onClick={() => postAction({ action: 'swing' })}>Swing</button>
                  </div>
                </div>
                <Show when={state()?.botAction?.path?.length}>
                  <p class="map-area-hint">{`${state()!.botAction!.pathLabel || 'Walking'} (${state()!.botAction!.path.length} steps)`}</p>
                </Show>
                <Show when={handStatus()}><p class="map-area-hint">{handStatus()}</p></Show>
                <Show when={handError()}><p class="error">{handError()}</p></Show>
              </div>
            </Show>
            <Show when={showRaidPanel()}>
              <div class="map-raid-panel">
                <div class="map-replay-header">
                  <div class="map-replay-title-group">
                    <span class={state()?.raid?.running ? 'map-replay-dot live' : 'map-replay-dot'} />
                    <div class="map-replay-title-col">
                      <p class="map-area-label">Raid Farm</p>
                      <span class="map-replay-subtitle">
                        {state()?.raid?.resuming
                          ? 'Auto-resuming (waiting for chunks)...'
                          : state()?.raid?.running
                            ? `Phase: ${state()!.raid!.phase} · Auto-resume ON`
                            : 'Stand on ledge next to vines'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    class="map-icon-btn"
                    aria-label="Close raid farm menu"
                    onClick={() => { setShowRaidPanel(false); sessionStorage.setItem(RAID_PANEL_KEY, '0') }}
                  >
                    <md-icon>close</md-icon>
                  </button>
                </div>

                <button
                  type="button"
                  class={state()?.raid?.running ? 'map-raid-cta running' : 'map-raid-cta'}
                  disabled={state()?.status !== 'online'}
                  onClick={() => postAction({ action: 'raid' })}
                >
                  <md-icon>{state()?.raid?.running ? 'stop_circle' : 'shield'}</md-icon>
                  <span>{state()?.raid?.running ? 'Stop Raid Farm' : 'Start Raid Farm'}</span>
                </button>

                <div class="map-raid-grid">
                  <div class="map-kpi-card">
                    <span class="map-kpi-lbl">Raids Done</span>
                    <strong class="map-kpi-val ok">{state()?.raid?.raidsCompleted ?? 0}</strong>
                  </div>
                  <div class="map-kpi-card">
                    <span class="map-kpi-lbl">Omen</span>
                    <strong class="map-kpi-val">
                      {state()?.raid?.hasRaidOmen
                        ? 'Raid Omen'
                        : state()?.raid?.hasBadOmen
                          ? 'Bad Omen'
                          : 'None'}
                    </strong>
                  </div>
                  <div class="map-kpi-card">
                    <span class="map-kpi-lbl">Boss Bar</span>
                    <strong class="map-kpi-val map-raid-trunc" title={state()?.raid?.activeRaidTitle || 'None'}>
                      {state()?.raid?.raidBarVisible ? (state()?.raid?.activeRaidTitle || 'Active') : 'None'}
                    </strong>
                  </div>
                  <div class="map-kpi-card">
                    <span class="map-kpi-lbl">Vines</span>
                    <strong class="map-kpi-val">
                      {state()?.raid?.vineCol
                        ? `Y ${state()!.raid!.vineCol!.bottomY}→${state()!.raid!.vineCol!.topY}`
                        : 'Auto (≤4b)'}
                    </strong>
                  </div>
                </div>

                <div class="map-raid-steps">
                  <For each={RAID_PHASES}>{(step) => {
                    const isActive = () => Boolean(state()?.raid?.running && step.keys.includes(state()?.raid?.phase || ''))
                    return (
                      <span class={isActive() ? 'map-raid-step active' : 'map-raid-step'}>
                        {step.label}
                      </span>
                    )
                  }}</For>
                </div>

                <div class="map-raid-helpers">
                  <button
                    type="button"
                    class="map-icon-chip primary"
                    onClick={() => navigate('/raids')}
                  >
                    <md-icon>analytics</md-icon>
                    <span>Timeline &amp; Analysis</span>
                  </button>
                  <button
                    type="button"
                    class="map-icon-chip"
                    disabled={state()?.status !== 'online'}
                    onClick={() => postAction({ action: 'equip_armor' })}
                  >
                    <md-icon>checkroom</md-icon>
                    <span>Equip Armor</span>
                  </button>
                  <button
                    type="button"
                    class="map-icon-chip"
                    disabled={state()?.status !== 'online'}
                    onClick={() => postAction({ action: 'throw_trident' })}
                  >
                    <md-icon>call_made</md-icon>
                    <span>Throw Trident</span>
                  </button>
                </div>

                <Show when={handStatus()}>
                  <p class="map-area-hint">{handStatus()}</p>
                </Show>
                <Show when={handError()}>
                  <p class="error">{handError()}</p>
                </Show>
              </div>
            </Show>
            <Show when={showEntityCounter()}>
              <div class="map-entity-counter">
                <div class="map-counter-head">
                  <p class="map-area-label">
                    Entity Counter{entityStats().anchored ? ' (AFK)' : ''}
                  </p>
                  <span class="map-counter-total">
                    {entityStats().visibleTotal === entityStats().rangeTotal
                      ? entityStats().rangeTotal
                      : `${entityStats().visibleTotal} / ${entityStats().rangeTotal}`}
                  </span>
                </div>
                <div class="map-area-modes">
                  <For each={COUNTER_RANGES}>
                    {(r) => (
                      <button
                        type="button"
                        class={counterRange() === r.value ? 'map-area-mode on' : 'map-area-mode'}
                        aria-pressed={counterRange() === r.value ? 'true' : 'false'}
                        onClick={() => pickCounterRange(r.value)}
                      >
                        {r.label}
                      </button>
                    )}
                  </For>
                </div>
                <div class="map-structure-filters">
                  <For each={ENTITY_FILTER_DEFS}>
                    {(filter) => (
                      <button
                        type="button"
                        class={entityFilters()[filter.key] ? 'map-structure-chip on' : 'map-structure-chip'}
                        aria-pressed={entityFilters()[filter.key] ? 'true' : 'false'}
                        onClick={() => toggleEntityFilter(filter.key)}
                      >
                        <span class="map-structure-swatch" style={{ background: filter.color }} />
                        {filter.label}
                        <span class="map-chip-count">{entityStats().byCategory[filter.key]}</span>
                      </button>
                    )}
                  </For>
                </div>
                <Show
                  when={entityStats().rows.length > 0}
                  fallback={<p class="map-area-hint">No matching entities in range.</p>}
                >
                  <ul class="map-counter-list">
                    <For each={entityStats().rows}>
                      {(row) => (
                        <li>
                          <button
                            type="button"
                            class="map-counter-row"
                            title={mode() === '3d' ? `Focus nearest ${row.name}` : row.name}
                            onClick={() => focusEntity(row.nearest)}
                          >
                            <span class="map-structure-swatch" style={{ background: row.color }} />
                            <span class="map-counter-name">{row.name}</span>
                            <Show when={row.nearestDist != null}>
                              <span class="map-counter-dist">{Math.round(row.nearestDist!)}b</span>
                            </Show>
                            <span class="map-counter-qty">×{row.count}</span>
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            </Show>
            <Show when={mode() === '3d' && liveInspected()}>
              {(ent) => {
                const sp = () => ent().spawnedAt
                const moved = () => {
                  const s = sp()
                  if (!s) return null
                  return Math.hypot(ent().x - s.x, ent().y - s.y, ent().z - s.z)
                }
                const age = () => {
                  const s = sp()
                  if (!s) return null
                  return formatAge(clockNow() - s.t)
                }
                return (
                  <div class="map-inspect-card">
                    <div class="map-counter-head">
                      <p class="map-area-label">
                        {ent().nametag ? `${ent().name} (${ent().nametag})` : ent().name}
                      </p>
                      <button
                        type="button"
                        class="map-area-mode"
                        aria-label="Close inspector"
                        onClick={() => setInspectedEntity(null)}
                      >
                        ×
                      </button>
                    </div>
                    <dl class="map-area-stats">
                      <div>
                        <dt>Category</dt>
                        <dd>{ent().category}</dd>
                      </div>
                      <div>
                        <dt>Age</dt>
                        <dd>{age() || '—'}</dd>
                      </div>
                      <Show when={sp()}>
                        {(s) => (
                          <>
                            <div class="map-area-span">
                              <dt>Spawned At ({formatClock(s().t)})</dt>
                              <dd class="map-spawn-coords">
                                {s().x.toFixed(2)}, {s().y.toFixed(2)}, {s().z.toFixed(2)}
                              </dd>
                            </div>
                          </>
                        )}
                      </Show>
                      <div class="map-area-span">
                        <dt>Current Pos{moved() != null ? ` (moved ${moved()!.toFixed(1)}b)` : ''}</dt>
                        <dd class="map-spawn-coords">
                          {ent().x.toFixed(2)}, {ent().y.toFixed(2)}, {ent().z.toFixed(2)}
                        </dd>
                      </div>
                    </dl>
                    <Show when={sp()}>
                      {(s) => (
                        <div class="map-area-modes">
                          <button
                            type="button"
                            class="map-area-mode"
                            onClick={() => {
                              setPovMode(false)
                              map3d?.focusPoint(s().x, s().y + 0.5, s().z)
                            }}
                          >
                            Focus Spawn
                          </button>
                          <button
                            type="button"
                            class="map-area-mode"
                            onClick={() => {
                              void navigator.clipboard?.writeText(`${s().x.toFixed(2)} ${s().y.toFixed(2)} ${s().z.toFixed(2)}`)
                              setCopiedInspect(true)
                              window.setTimeout(() => setCopiedInspect(false), 1400)
                            }}
                          >
                            {copiedInspect() ? 'Copied!' : 'Copy Spawn'}
                          </button>
                          <button
                            type="button"
                            class="map-area-mode on"
                            onClick={() => void jumpToTimestamp(s().t, s().x, s().y, s().z)}
                          >
                            Replay Birth
                          </button>
                        </div>
                      )}
                    </Show>
                  </div>
                )
              }}
            </Show>
            <Show when={mode() === '3d' && showReplayPanel()}>
              <div class={replayCollapsed() ? 'map-replay-panel collapsed' : 'map-replay-panel'}>
                <Show when={replayBusy() || replaySpawnsBusy()}>
                  <md-linear-progress indeterminate class="map-replay-progress" />
                </Show>

                {/* Production Header */}
                <div class="map-replay-header">
                  <div class="map-replay-title-group">
                    <span class={(replayStatus()?.recording || state()?.replay?.recording) ? 'map-replay-dot live' : 'map-replay-dot'} />
                    <div class="map-replay-title-col">
                      <p class="map-area-label">Entity Replay</p>
                      <Show when={replayStatus()}>
                        {(st) => (
                          <span class="map-replay-subtitle">
                            {st().entityCount.toLocaleString()} spawns · {formatBytes(st().dbBytes)}
                          </span>
                        )}
                      </Show>
                    </div>
                  </div>
                  <div class="map-replay-head-actions">
                    <button
                      type="button"
                      class={(replayStatus()?.recording || state()?.replay?.recording) ? 'map-icon-chip rec' : 'map-icon-chip'}
                      disabled={replayBusy()}
                      title={(replayStatus()?.recording || state()?.replay?.recording) ? 'Stop 4Hz recording' : 'Start 4Hz recording'}
                      onClick={() => sendReplayAction((replayStatus()?.recording || state()?.replay?.recording) ? 'stop' : 'start')}
                    >
                      <md-icon>{(replayStatus()?.recording || state()?.replay?.recording) ? 'stop_circle' : 'fiber_manual_record'}</md-icon>
                      <span>{(replayStatus()?.recording || state()?.replay?.recording) ? 'Rec' : 'Idle'}</span>
                    </button>
                    <button
                      type="button"
                      class={replayJumpOpen() ? 'map-icon-btn on' : 'map-icon-btn'}
                      aria-label="Jump to date and time"
                      title="Jump to date and time"
                      onClick={() => { setReplayCollapsed(false); setReplayJumpOpen(!replayJumpOpen()); setReplaySettingsOpen(false) }}
                    >
                      <md-icon>schedule</md-icon>
                    </button>
                    <button
                      type="button"
                      class={replaySettingsOpen() ? 'map-icon-btn on' : 'map-icon-btn'}
                      aria-label="Storage settings"
                      title="Storage & retention settings"
                      onClick={() => { setReplayCollapsed(false); setReplaySettingsOpen(!replaySettingsOpen()); setReplayJumpOpen(false); setConfirmClearReplay(false) }}
                    >
                      <md-icon>settings</md-icon>
                    </button>
                    <button
                      type="button"
                      class="map-icon-btn"
                      aria-label={replayCollapsed() ? 'Expand replay panel' : 'Collapse replay panel'}
                      title={replayCollapsed() ? 'Expand' : 'Collapse'}
                      onClick={() => setReplayCollapsed(!replayCollapsed())}
                    >
                      <md-icon>{replayCollapsed() ? 'expand_more' : 'expand_less'}</md-icon>
                    </button>
                    <button
                      type="button"
                      class="map-icon-btn"
                      aria-label="Close replay panel"
                      title="Close"
                      onClick={() => { setShowReplayPanel(false); sessionStorage.setItem(REPLAY_PANEL_KEY, '0') }}
                    >
                      <md-icon>close</md-icon>
                    </button>
                  </div>
                </div>
                <Show when={!replayCollapsed()}>
                <div class="map-replay-body">

                {/* Collapsible Storage & Retention Drawer */}
                <Show when={replaySettingsOpen()}>
                  <div class="map-replay-drawer">
                    <div class="map-replay-drawer-row">
                      <span class="map-replay-drawer-lbl">Retention</span>
                      <div class="map-seg-group">
                        <For each={[
                          { h: 24, label: '1d' },
                          { h: 168, label: '7d' },
                          { h: 720, label: '30d' }
                        ]}>
                          {(opt) => (
                            <button
                              type="button"
                              class={replayStatus()?.retentionHours === opt.h ? 'map-seg-btn on' : 'map-seg-btn'}
                              disabled={replayBusy()}
                              onClick={() => void setReplayRetention(opt.h)}
                            >
                              {opt.label}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                    <Show
                      when={!confirmClearReplay()}
                      fallback={
                        <div class="map-replay-confirm">
                          <span>Delete all recorded frames &amp; spawns?</span>
                          <div class="map-replay-confirm-actions">
                            <button
                              type="button"
                              class="map-area-mode"
                              onClick={() => setConfirmClearReplay(false)}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              class="map-area-mode map-danger-btn"
                              disabled={replayBusy()}
                              onClick={() => {
                                setConfirmClearReplay(false)
                                void sendReplayAction('clear')
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      }
                    >
                      <div class="map-replay-drawer-row">
                        <button
                          type="button"
                          class="map-icon-chip"
                          disabled={replayBusy()}
                          onClick={() => void refreshReplayMeta()}
                        >
                          <md-icon>refresh</md-icon>
                          <span>Refresh</span>
                        </button>
                        <button
                          type="button"
                          class="map-icon-chip danger"
                          disabled={replayBusy()}
                          onClick={() => setConfirmClearReplay(true)}
                        >
                          <md-icon>delete_outline</md-icon>
                          <span>Clear DB</span>
                        </button>
                      </div>
                    </Show>
                  </div>
                </Show>

                {/* Collapsible Custom Material 3 Dual Date-Time Range Picker */}
                <Show when={replayJumpOpen()}>
                  <div class="map-replay-drawer">
                    <DateTimeRangePicker
                      fromMs={replayData()?.from || replayTimeline()?.from || (Date.now() - 30 * 60_000)}
                      toMs={replayData()?.to || replayTimeline()?.to || Date.now()}
                      minMs={replayOverview()?.oldestT || replayStatus()?.oldestT}
                      maxMs={replayOverview()?.newestT || replayStatus()?.newestT}
                      busy={replayBusy()}
                      onApply={(f, t) => void applyCustomReplayRange(f, t)}
                      onCancel={() => setReplayJumpOpen(false)}
                    />
                  </div>
                </Show>

                {/* Active Viewing Range Pill (Click to open From/To Picker) */}
                <button
                  type="button"
                  class="map-viewing-pill"
                  title="Click to pick exact From and To date/time"
                  onClick={() => { setReplayJumpOpen(!replayJumpOpen()); setReplaySettingsOpen(false) }}
                >
                  <span class="map-viewing-pill-lbl">{replayData() ? 'Viewing' : 'Window'}</span>
                  <span class="map-viewing-pill-val">
                    {replayData()
                      ? formatFullRange(replayData()!.from, replayData()!.to)
                      : replayTimeline()
                        ? formatFullRange(replayTimeline()!.from, replayTimeline()!.to)
                        : 'Last 30m'}
                  </span>
                  <md-icon>date_range</md-icon>
                </button>

                {/* Full-History Macro Timeline Bar */}
                <Show when={(replayOverview()?.bins?.length || 0) > 0 && replayOverview()!.oldestT && replayOverview()!.newestT && (replayOverview()!.newestT! - replayOverview()!.oldestT! > 5 * 60_000)}>
                  <div class="map-macro-wrap">
                    <div class="map-macro-head">
                      <span>Total DB</span>
                      <span>
                        {formatFullRange(replayOverview()!.oldestT!, replayOverview()!.newestT!)}
                      </span>
                    </div>
                    <div class="map-macro-bars">
                      <For each={replayOverview()!.bins}>{(b) => {
                        const inWin = () => {
                          const d = replayData()
                          return Boolean(d && b.t1 >= d.from && b.t0 <= d.to)
                        }
                        const hPct = () => b.spawns > 0
                          ? Math.max(18, Math.round((b.spawns / replayOverviewMax()) * 100))
                          : (b.hasFrames ? 12 : 4)
                        return (
                          <button
                            type="button"
                            class={`map-macro-bar${inWin() ? ' active' : ''}${b.deaths > 0 ? ' has-death' : ''}${!b.hasFrames ? ' gap' : ''}`}
                            style={{ height: `${hPct()}%` }}
                            title={`${formatClock(b.t0)}–${formatClock(b.t1)} · ${b.spawns} spawns${b.deaths ? ` · ${b.deaths} death(s)` : ''}`}
                            onClick={() => {
                              const mid = Math.round((b.t0 + b.t1) / 2)
                              void loadReplayRange(mid - 15 * 60_000, mid + 15 * 60_000, mid, false)
                            }}
                          />
                        )
                      }}</For>
                    </div>
                  </div>
                </Show>

                {/* Clean Window Selector */}
                <div class="map-replay-window-bar">
                  <button
                    type="button"
                    class="map-icon-btn"
                    disabled={replayBusy()}
                    aria-label="Earlier window"
                    title="Step backward to earlier window"
                    onClick={() => void shiftReplayWindow(-1)}
                  >
                    <md-icon>chevron_left</md-icon>
                  </button>
                  <div class="map-seg-group map-seg-grow">
                    <For each={[2, 5, 15, 30] as const}>
                      {(mins) => (
                        <button
                          type="button"
                          class={replayData() && Math.abs((replayData()!.to - replayData()!.from) - mins * 60_000) < 10_000 ? 'map-seg-btn on' : 'map-seg-btn'}
                          disabled={replayBusy()}
                          onClick={() => void loadReplayWindow(mins)}
                        >
                          {mins}m
                        </button>
                      )}
                    </For>
                  </div>
                  <button
                    type="button"
                    class="map-icon-btn"
                    disabled={replayBusy() || !replayData()}
                    aria-label="Later window"
                    title="Step forward to later window"
                    onClick={() => void shiftReplayWindow(1)}
                  >
                    <md-icon>chevron_right</md-icon>
                  </button>
                </div>

                {/* Primary Segmented Tabs */}
                <div class="map-seg-group map-seg-tabs">
                  <button
                    type="button"
                    class={replayTab() === 'insights' ? 'map-seg-btn on' : 'map-seg-btn'}
                    onClick={() => { setReplayTab('insights'); void refreshReplayMeta() }}
                  >
                    Insights
                    <Show when={incidentCount() > 0}>
                      <span class="map-tab-badge">{incidentCount()}</span>
                    </Show>
                  </button>
                  <button
                    type="button"
                    class={replayTab() === 'spawns' ? 'map-seg-btn on' : 'map-seg-btn'}
                    onClick={() => setReplayTab('spawns')}
                  >
                    Spawns
                  </button>
                  <button
                    type="button"
                    class={replayTab() === 'hogs' ? 'map-seg-btn on' : 'map-seg-btn'}
                    onClick={() => { setReplayTab('hogs'); void refreshReplayMeta() }}
                  >
                    Hogs
                  </button>
                  <button
                    type="button"
                    class={replayTab() === 'hotspots' ? 'map-seg-btn on' : 'map-seg-btn'}
                    onClick={() => { setReplayTab('hotspots'); void refreshReplayMeta() }}
                  >
                    Hotspots
                  </button>
                </div>

                {/* Scope & Category Filter Bar */}
                <Show when={replayTab() === 'insights' || replayTab() === 'hogs' || replayTab() === 'hotspots'}>
                  <div class="map-replay-subbar">
                    <div class="map-seg-group">
                      <Show when={replayData()}>
                        <button
                          type="button"
                          class={analyzeUseWindow() ? 'map-seg-btn on' : 'map-seg-btn'}
                          title="Analyze only the currently loaded replay window"
                          onClick={() => { setAnalyzeUseWindow(true); void refreshReplayMeta() }}
                        >
                          Win
                        </button>
                      </Show>
                      <For each={[
                        { h: 1 as const, label: '1h' },
                        { h: 6 as const, label: '6h' },
                        { h: 24 as const, label: '24h' },
                        { h: 168 as const, label: '7d' }
                      ]}>
                        {(w) => (
                          <button
                            type="button"
                            class={!analyzeUseWindow() && analyzeHours() === w.h ? 'map-seg-btn on' : 'map-seg-btn'}
                            onClick={() => { setAnalyzeUseWindow(false); setAnalyzeHours(w.h); void refreshReplayMeta() }}
                          >
                            {w.label}
                          </button>
                        )}
                      </For>
                    </div>
                    <Show when={replayTab() === 'hotspots'}>
                      <button
                        type="button"
                        class={showHotspotHeatmap() ? 'map-icon-chip primary' : 'map-icon-chip'}
                        title="Render 3D glowing spawn heatmap in the world"
                        onClick={() => setShowHotspotHeatmap(!showHotspotHeatmap())}
                      >
                        <md-icon>local_fire_department</md-icon>
                        <span>3D</span>
                      </button>
                    </Show>
                    <Show when={replayTab() === 'hogs'}>
                      <div class="map-seg-group">
                        <For each={[
                          { s: 30 as const, label: '30s' },
                          { s: 120 as const, label: '2m' },
                          { s: 600 as const, label: '10m' }
                        ]}>
                          {(m) => (
                            <button
                              type="button"
                              class={analyzeMinAge() === m.s ? 'map-seg-btn on' : 'map-seg-btn'}
                              onClick={() => { setAnalyzeMinAge(m.s); void refreshReplayMeta() }}
                            >
                              ≥{m.label}
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>

                <Show when={replayError()}>
                  <p class="error">{replayError()}</p>
                </Show>

                {/* SPAWNS TAB */}
                <Show when={replayTab() === 'spawns'}>
                  {/* Clickable Mob Breakdown Tally Chips */}
                  <Show when={replayByMob().length > 0}>
                    <div class="map-mob-chips">
                      <For each={replayByMob()}>{(m) => {
                        const active = () => replaySpawnSearch().trim().toLowerCase() === m.name.toLowerCase()
                        const rate = () => replayRatePerHour(m.count)
                        return (
                          <button
                            type="button"
                            class={active() ? 'map-mob-chip on' : 'map-mob-chip'}
                            title={rate() ? `${m.name}: ${m.count} spawns (~${rate()}/h) — click to filter` : `${m.name}: ${m.count} spawns — click to filter`}
                            onClick={() => toggleMobChip(m.name)}
                          >
                            <span
                              class="map-structure-swatch"
                              style={{
                                background: '#' + entityPalette({
                                  id: m.name,
                                  type: m.type,
                                  name: m.name,
                                  category: m.category as EntityCategory,
                                  x: 0,
                                  y: 0,
                                  z: 0,
                                  yaw: 0,
                                  pitch: 0,
                                  distance: null
                                }).toString(16).padStart(6, '0')
                              }}
                            />
                            <span>{m.name}</span>
                            <span class="map-mob-chip-n">
                              {m.count}{rate() ? ` · ${rate()}/h` : ''}
                            </span>
                          </button>
                        )
                      }}</For>
                    </div>
                  </Show>

                  {/* Compact Search + View Controls */}
                  <div class="map-replay-search-row">
                    <div class="map-search-field">
                      <md-icon class="map-search-icon">search</md-icon>
                      <input
                        type="text"
                        class="map-search-input"
                        placeholder="Filter mob..."
                        aria-label="Filter spawns by mob name"
                        value={replaySpawnSearch()}
                        onInput={(e) => scheduleSpawnSearch(e.currentTarget.value)}
                      />
                      <Show when={replaySpawnSearch()}>
                        <button
                          type="button"
                          class="map-search-clear"
                          aria-label="Clear search"
                          onClick={() => { setReplaySpawnSearch(''); void fetchReplaySpawns() }}
                        >
                          <md-icon>close</md-icon>
                        </button>
                      </Show>
                    </div>
                    <button
                      type="button"
                      class={replaySpawnFilter() === 'hostile' ? 'map-icon-btn on' : 'map-icon-btn'}
                      title={replaySpawnFilter() === 'hostile' ? 'Showing hostiles only (click for all)' : 'Showing all mobs (click for hostiles only)'}
                      onClick={() => { setReplaySpawnFilter(replaySpawnFilter() === 'hostile' ? '' : 'hostile'); void refreshReplayMeta() }}
                    >
                      <md-icon>{replaySpawnFilter() === 'hostile' ? 'pest_control' : 'groups'}</md-icon>
                    </button>
                    <button
                      type="button"
                      class={replaySpawnsView() === 'minutes' ? 'map-icon-btn on' : 'map-icon-btn'}
                      title={replaySpawnsView() === 'minutes' ? 'Grouped by minute (click for flat list)' : 'Flat list (click to group by minute)'}
                      onClick={() => setReplaySpawnsView(replaySpawnsView() === 'minutes' ? 'flat' : 'minutes')}
                    >
                      <md-icon>{replaySpawnsView() === 'minutes' ? 'view_agenda' : 'view_list'}</md-icon>
                    </button>
                    <button
                      type="button"
                      class="map-icon-btn"
                      disabled={replaySpawnsBusy()}
                      title={replaySpawnOrder() === 'desc' ? 'Newest first (click for oldest first)' : 'Oldest first (click for newest first)'}
                      onClick={() => {
                        setReplaySpawnOrder(replaySpawnOrder() === 'desc' ? 'asc' : 'desc')
                        void fetchReplaySpawns()
                      }}
                    >
                      <md-icon>{replaySpawnOrder() === 'desc' ? 'arrow_downward' : 'arrow_upward'}</md-icon>
                    </button>
                    <Show when={replayData() && replayData()!.frames.length > 0}>
                      <button
                        type="button"
                        class={replayNearPlayhead() ? 'map-icon-btn on' : 'map-icon-btn'}
                        disabled={replaySpawnsBusy()}
                        title="Sync spawns to ±1m around current playhead"
                        onClick={() => {
                          setReplayNearPlayhead(!replayNearPlayhead())
                          void fetchReplaySpawns()
                        }}
                      >
                        <md-icon>my_location</md-icon>
                      </button>
                    </Show>
                  </div>

                  {/* Complete Minute-by-Minute Accordion (100% of window, zero truncation) */}
                  <Show when={replaySpawnsView() === 'minutes'}>
                    <Show when={replayTimeline()}>
                      {(tl) => (
                        <div class="map-replay-coverage">
                          <span>
                            {tl().total.toLocaleString()} spawns
                            {replayRatePerHour(tl().total) ? ` · ${replayRatePerHour(tl().total)!.toLocaleString()}/h` : ''}
                          </span>
                          <span>
                            {tl().buckets.length} min{tl().stallBuckets > 0 ? ` · ${tl().stallBuckets} stall` : ''}
                          </span>
                        </div>
                      )}
                    </Show>
                    <Show
                      when={orderedTimelineBuckets().length > 0}
                      fallback={
                        <div class="map-replay-empty">
                          <md-icon>history</md-icon>
                          <p>{replaySpawnsBusy() ? 'Loading timeline...' : 'Load a window to inspect spawns.'}</p>
                          <Show when={!replayData() && !replayBusy()}>
                            <button
                              type="button"
                              class="map-icon-chip primary"
                              onClick={() => void loadReplayWindow(15)}
                            >
                              <md-icon>play_arrow</md-icon>
                              <span>Load Last 15m</span>
                            </button>
                          </Show>
                        </div>
                      }
                    >
                      <ul class="map-counter-list map-minute-list">
                        <For each={orderedTimelineBuckets()}>{(bk) => {
                          const isOpen = () => expandedBucketT0() === bk.t0
                          const isNow = () => {
                            const pt = currentPlayheadT()
                            return pt != null && pt >= bk.t0 && pt <= bk.t1
                          }
                          const barPct = () => bk.count > 0 ? Math.max(8, Math.round((bk.count / timelineBucketMax()) * 100)) : 0
                          return (
                            <li class="map-minute-item">
                              <button
                                type="button"
                                class={`map-minute-row${isOpen() ? ' open' : ''}${isNow() ? ' in-frame' : ''}${bk.count === 0 ? ' stall' : ''}`}
                                onClick={() => void toggleTimelineBucket(bk.t0, bk.t1)}
                              >
                                <span class="map-minute-clock">{formatClock(bk.t0).slice(-8, -3)}</span>
                                <span class="map-minute-bar-wrap">
                                  <span class="map-minute-bar" style={{ width: `${barPct()}%` }} />
                                </span>
                                <span class="map-minute-mobs">
                                  {bk.count === 0
                                    ? '0 spawns (stall)'
                                    : bk.mobs.map((m) => `${m.count} ${m.name}`).join(' · ')}
                                </span>
                                <Show when={bk.deaths > 0}>
                                  <md-icon class="map-death-icon" title={`${bk.deaths} death(s)`}>warning</md-icon>
                                </Show>
                                <span class={bk.count === 0 ? 'map-life-pill hog' : 'map-counter-qty'}>
                                  {bk.count}
                                </span>
                              </button>
                              <Show when={isOpen()}>
                                <div class="map-minute-detail">
                                  <Show
                                    when={!expandedBucketBusy()}
                                    fallback={<p class="map-replay-scroll-hint">Loading minute spawns...</p>}
                                  >
                                    <Show
                                      when={groupedExpandedSpawns().length > 0}
                                      fallback={<p class="map-replay-scroll-hint">No spawns in this minute.</p>}
                                    >
                                      <ul class="map-minute-spawns">
                                        <For each={groupedExpandedSpawns()}>{(g) => {
                                          const sp = g.rep
                                          const isHog = () => g.maxLifeMs >= 120_000
                                          return (
                                            <li>
                                              <button
                                                type="button"
                                                class={selectedSpawnEid() === sp.eid ? 'map-entity-row selected' : 'map-entity-row'}
                                                onClick={() => void jumpToSpawn(sp)}
                                              >
                                                <div class="map-entity-row-top">
                                                  <span
                                                    class="map-structure-swatch"
                                                    style={{
                                                      background: '#' + entityPalette({
                                                        id: sp.id,
                                                        type: sp.type,
                                                        name: sp.name,
                                                        category: sp.category,
                                                        x: sp.spawnX,
                                                        y: sp.spawnY,
                                                        z: sp.spawnZ,
                                                        yaw: 0,
                                                        pitch: 0,
                                                        distance: null
                                                      }).toString(16).padStart(6, '0')
                                                    }}
                                                  />
                                                  <span class="map-entity-row-title">{sp.name}</span>
                                                  <Show when={g.count > 1}>
                                                    <span class="map-batch-pill">×{g.count}</span>
                                                  </Show>
                                                  <span class="map-entity-row-time">{formatClock(sp.spawnT).slice(-8)}</span>
                                                </div>
                                                <div class="map-entity-row-sub">
                                                  <span class="map-spawn-coords">
                                                    {sp.spawnX.toFixed(2)}, {sp.spawnY.toFixed(1)}, {sp.spawnZ.toFixed(2)}
                                                  </span>
                                                  <span class={isHog() ? 'map-life-pill hog' : 'map-life-pill'}>
                                                    {formatAge(g.maxLifeMs)}{g.anyAlive ? ' live' : ''}
                                                  </span>
                                                </div>
                                              </button>
                                            </li>
                                          )
                                        }}</For>
                                      </ul>
                                    </Show>
                                  </Show>
                                </div>
                              </Show>
                            </li>
                          )
                        }}</For>
                      </ul>
                    </Show>
                  </Show>

                  {/* Flat Spawns View (optional) */}
                  <Show when={replaySpawnsView() === 'flat'}>
                    <Show when={replaySpawnsTotal() > 0 || replaySpawns().length > 0}>
                      <div class="map-replay-coverage">
                        <span>
                          {replaySpawns().length < replaySpawnsTotal()
                            ? `${replaySpawns().length} / ${replaySpawnsTotal().toLocaleString()}`
                            : `${replaySpawnsTotal().toLocaleString()} spawns`}
                        </span>
                        <Show when={replaySpawns().length > 0}>
                          <span>
                            {formatClock(Math.min(replaySpawns()[0].spawnT, replaySpawns()[replaySpawns().length - 1].spawnT))}
                            {' – '}
                            {formatClock(Math.max(replaySpawns()[0].spawnT, replaySpawns()[replaySpawns().length - 1].spawnT))}
                          </span>
                        </Show>
                      </div>
                    </Show>
                    <Show
                      when={groupedSpawns().length > 0}
                      fallback={<p class="map-area-hint">{replaySpawnsBusy() ? 'Loading spawns...' : 'No matching spawns in this window.'}</p>}
                    >
                      <ul
                        class="map-counter-list"
                        onScroll={(e) => {
                          const el = e.currentTarget
                          if (replaySpawnsHasMore() && !replaySpawnsBusy() && el.scrollTop + el.clientHeight >= el.scrollHeight - 48) {
                            void fetchReplaySpawns({ append: true })
                          }
                        }}
                      >
                        <For each={groupedSpawns()}>
                          {(g) => {
                            const sp = g.rep
                            const isHog = () => g.maxLifeMs >= 120_000
                            const isAliveNow = () => {
                              const pt = currentPlayheadT()
                              if (pt == null) return false
                              const end = g.anyAlive ? Infinity : sp.spawnT + g.maxLifeMs
                              return sp.spawnT <= pt && end >= pt
                            }
                            return (
                              <li>
                                <button
                                  type="button"
                                  class={`map-entity-row${selectedSpawnEid() === sp.eid ? ' selected' : ''}${isAliveNow() ? ' in-frame' : ''}`}
                                  onClick={() => void jumpToSpawn(sp)}
                                >
                                  <div class="map-entity-row-top">
                                    <span
                                      class="map-structure-swatch"
                                      style={{
                                        background: '#' + entityPalette({
                                          id: sp.id,
                                          type: sp.type,
                                          name: sp.name,
                                          category: sp.category,
                                          x: sp.spawnX,
                                          y: sp.spawnY,
                                          z: sp.spawnZ,
                                          yaw: 0,
                                          pitch: 0,
                                          distance: null
                                        }).toString(16).padStart(6, '0')
                                      }}
                                    />
                                    <span class="map-entity-row-title">{sp.name}</span>
                                    <Show when={g.count > 1}>
                                      <span class="map-batch-pill">×{g.count}</span>
                                    </Show>
                                    <span class="map-entity-row-time">{formatClock(sp.spawnT)}</span>
                                  </div>
                                  <div class="map-entity-row-sub">
                                    <span class="map-spawn-coords">
                                      {sp.spawnX.toFixed(2)}, {sp.spawnY.toFixed(1)}, {sp.spawnZ.toFixed(2)}
                                    </span>
                                    <span class={isHog() ? 'map-life-pill hog' : 'map-life-pill'}>
                                      {formatAge(g.maxLifeMs)}{g.anyAlive ? ' live' : ''}
                                    </span>
                                  </div>
                                </button>
                              </li>
                            )
                          }}
                        </For>
                      </ul>
                      <Show when={replaySpawnsHasMore()}>
                        <p class="map-replay-scroll-hint">
                          {replaySpawnsBusy()
                            ? 'Loading more spawns...'
                            : `Scroll for more · ${Math.max(0, replaySpawnsTotal() - replaySpawns().length).toLocaleString()} left`}
                        </p>
                      </Show>
                    </Show>
                  </Show>
                </Show>

                {/* INSIGHTS (AUTO-DIAGNOSIS) TAB */}
                <Show when={replayTab() === 'insights'}>
                  <Show
                    when={analyzeData()?.health || replayDeaths().length > 0}
                    fallback={
                      <div class="map-replay-empty">
                        <md-icon>analytics</md-icon>
                        <p>No diagnostic data yet.</p>
                        <button
                          type="button"
                          class="map-icon-chip primary"
                          onClick={() => void refreshReplayMeta()}
                        >
                          <md-icon>refresh</md-icon>
                          <span>Analyze</span>
                        </button>
                      </div>
                    }
                  >
                    {/* Farm Health KPI Strip */}
                    <Show when={analyzeData()?.health}>
                      {(h) => (
                        <>
                          <div class="map-kpi-grid">
                            <div class="map-kpi-card">
                              <span class="map-kpi-lbl">Uptime</span>
                              <strong class={h().uptimePct < 75 ? 'map-kpi-val warn' : 'map-kpi-val ok'}>
                                {h().uptimePct}%
                              </strong>
                            </div>
                            <div class="map-kpi-card">
                              <span class="map-kpi-lbl">Active Rate</span>
                              <strong class="map-kpi-val">
                                {h().activeRatePerHr.toLocaleString()}/h
                              </strong>
                            </div>
                            <div class="map-kpi-card">
                              <span class="map-kpi-lbl">Stalled</span>
                              <strong class={h().stallMinutes > 0 ? 'map-kpi-val warn' : 'map-kpi-val'}>
                                {h().stallMinutes}m
                              </strong>
                            </div>
                          </div>

                          {/* Mob Share & Rate Bars */}
                          <Show when={h().byMob.length > 0}>
                            <div class="map-rate-list">
                              <For each={h().byMob.slice(0, 6)}>{(m) => (
                                <button
                                  type="button"
                                  class="map-rate-row"
                                  title={`Filter spawns to ${m.name}`}
                                  onClick={() => {
                                    setReplaySpawnSearch(m.name)
                                    setReplayTab('spawns')
                                    void fetchReplaySpawns()
                                  }}
                                >
                                  <div class="map-rate-row-head">
                                    <span class="map-rate-name">
                                      <span
                                        class="map-structure-swatch"
                                        style={{
                                          background: '#' + entityPalette({
                                            id: m.name,
                                            type: m.type,
                                            name: m.name,
                                            category: m.category,
                                            x: 0,
                                            y: 0,
                                            z: 0,
                                            yaw: 0,
                                            pitch: 0,
                                            distance: null
                                          }).toString(16).padStart(6, '0')
                                        }}
                                      />
                                      {m.name}
                                    </span>
                                    <span class="map-rate-nums">
                                      {m.perHr.toLocaleString()}/h · {m.pct}%
                                    </span>
                                  </div>
                                  <div class="map-rate-track">
                                    <div class="map-rate-fill" style={{ width: `${Math.max(4, Math.min(100, m.pct))}%` }} />
                                  </div>
                                </button>
                              )}</For>
                            </div>
                          </Show>
                        </>
                      )}
                    </Show>

                    {/* Auto-Detected Incidents (Deaths + Stalls with Culprits) */}
                    <div class="map-incidents-head">
                      <span>Incidents</span>
                      <span>
                        {replayDeaths().length} death{replayDeaths().length === 1 ? '' : 's'} · {(analyzeData()?.stalls?.length || 0)} stall{(analyzeData()?.stalls?.length || 0) === 1 ? '' : 's'}
                      </span>
                    </div>
                    <Show
                      when={replayDeaths().length > 0 || (analyzeData()?.stalls?.length || 0) > 0}
                      fallback={
                        <div class="map-replay-empty compact">
                          <md-icon>verified_user</md-icon>
                          <p>Farm running clean — no stalls or deaths detected.</p>
                        </div>
                      }
                    >
                      <ul class="map-counter-list">
                        <For each={replayDeaths()}>{(d) => (
                          <li>
                            <button
                              type="button"
                              class="map-entity-row map-death-row"
                              disabled={replayBusy()}
                              onClick={() => void jumpToCombatMoment(d.t)}
                            >
                              <div class="map-entity-row-top">
                                <md-icon class="map-death-icon">warning</md-icon>
                                <span class="map-entity-row-title">
                                  Died · {d.nearestMob ? `${d.nearestMob}${d.nearestDist != null ? ` (${d.nearestDist.toFixed(1)}b)` : ''}` : (d.cause || 'unknown')}
                                </span>
                                <span class="map-entity-row-time">{formatClock(d.t)}</span>
                              </div>
                              <div class="map-entity-row-sub">
                                <span class="map-spawn-coords">
                                  {d.x != null && d.y != null && d.z != null
                                    ? `${d.dim || ''} · ${d.x.toFixed(1)}, ${d.y.toFixed(1)}, ${d.z.toFixed(1)}`
                                    : (d.summary || 'Watch replay')}
                                </span>
                                <span class="map-life-pill">Watch</span>
                              </div>
                            </button>
                          </li>
                        )}</For>
                        <For each={analyzeData()?.stalls || []}>{(st) => (
                          <li class="map-stall-card">
                            <button
                              type="button"
                              class="map-entity-row map-stall-row"
                              onClick={() => {
                                const c = st.culprits[0]
                                if (c) {
                                  void jumpToTimestamp(c.spawnT, c.spawnX, c.spawnY, c.spawnZ)
                                } else {
                                  void loadReplayRange(st.startT - 60_000, st.endT + 60_000, st.startT, true)
                                }
                              }}
                            >
                              <div class="map-entity-row-top">
                                <md-icon class="map-stall-icon">hourglass_disabled</md-icon>
                                <span class="map-entity-row-title">
                                  Farm Stall ({formatAge(st.durationMs)})
                                </span>
                                <span class="map-entity-row-time">{formatClock(st.startT)}</span>
                              </div>
                              <div class="map-entity-row-sub">
                                <span>
                                  {st.culprits.length > 0
                                    ? `Likely: ${st.culprits.map((c) => `${c.name} (${formatAge(c.ageMs)})`).join(', ')}`
                                    : `${st.spawnsDuring} spawns during stall`}
                                </span>
                                <span class="map-life-pill hog">Inspect</span>
                              </div>
                            </button>
                          </li>
                        )}</For>
                      </ul>
                    </Show>
                  </Show>
                </Show>

                {/* HOGS TAB */}
                <Show when={replayTab() === 'hogs'}>
                  <Show
                    when={(analyzeData()?.capHogs?.length || 0) > 0}
                    fallback={
                      <div class="map-replay-empty">
                        <md-icon>check_circle</md-icon>
                        <p>No long-lived cap-hogs (≥{analyzeMinAge()}s).</p>
                      </div>
                    }
                  >
                    <ul class="map-counter-list">
                      <For each={analyzeData()!.capHogs}>
                        {(hog) => {
                          const copyKey = `hog:${hog.eid}`
                          return (
                            <li>
                              <button
                                type="button"
                                class="map-entity-row"
                                onClick={() => {
                                  setSelectedSpawnEid(hog.eid)
                                  map3d?.setSelectedEntityId(`r:${hog.eid}`)
                                  void jumpToTimestamp(hog.spawnT, hog.spawnX, hog.spawnY, hog.spawnZ)
                                }}
                              >
                                <div class="map-entity-row-top">
                                  <span
                                    class="map-structure-swatch"
                                    style={{
                                      background: '#' + entityPalette({
                                        id: hog.id,
                                        type: hog.type,
                                        name: hog.name,
                                        category: hog.category,
                                        x: hog.spawnX,
                                        y: hog.spawnY,
                                        z: hog.spawnZ,
                                        yaw: 0,
                                        pitch: 0,
                                        distance: null
                                      }).toString(16).padStart(6, '0')
                                    }}
                                  />
                                  <span class="map-entity-row-title">
                                    {hog.name}{hog.alive ? ' (live)' : ''}
                                  </span>
                                  <span class="map-life-pill hog">{formatAge(hog.ageMs)}</span>
                                </div>
                                <div class="map-entity-row-sub">
                                  <span class="map-spawn-coords">
                                    {hog.spawnX.toFixed(2)}, {hog.spawnY.toFixed(1)}, {hog.spawnZ.toFixed(2)}
                                  </span>
                                  <span
                                    role="button"
                                    tabIndex={0}
                                    class="map-copy-mini"
                                    title="Copy block coordinates"
                                    onClick={(e) => copyReplayCoords(copyKey, hog.spawnX, hog.spawnY, hog.spawnZ, e)}
                                  >
                                    <md-icon>{copiedReplayKey() === copyKey ? 'check' : 'content_copy'}</md-icon>
                                  </span>
                                </div>
                              </button>
                            </li>
                          )
                        }}
                      </For>
                    </ul>
                  </Show>
                </Show>

                {/* HOTSPOTS TAB */}
                <Show when={replayTab() === 'hotspots'}>
                  <Show
                    when={(analyzeData()?.hotspots?.length || 0) > 0}
                    fallback={
                      <div class="map-replay-empty">
                        <md-icon>location_off</md-icon>
                        <p>No spawn hotspots recorded yet.</p>
                      </div>
                    }
                  >
                    <ul class="map-counter-list">
                      <For each={analyzeData()!.hotspots}>
                        {(hs) => {
                          const copyKey = `hs:${hs.bx},${hs.by},${hs.bz}`
                          return (
                            <li>
                              <button
                                type="button"
                                class="map-entity-row"
                                onClick={() => void jumpToTimestamp(hs.lastSpawnT, hs.x, hs.y, hs.z)}
                              >
                                <div class="map-entity-row-top">
                                  <span class="map-entity-row-title map-spawn-coords">
                                    {hs.bx}, {hs.by}, {hs.bz}
                                  </span>
                                  <span class="map-batch-pill">×{hs.count}</span>
                                  <span class="map-entity-row-time">max {formatAge(hs.maxAgeMs)}</span>
                                </div>
                                <div class="map-entity-row-sub">
                                  <span class="map-hotspot-mobs">{hs.mobs}</span>
                                  <span
                                    role="button"
                                    tabIndex={0}
                                    class="map-copy-mini"
                                    title="Copy block coordinates"
                                    onClick={(e) => copyReplayCoords(copyKey, hs.bx, hs.by, hs.bz, e)}
                                  >
                                    <md-icon>{copiedReplayKey() === copyKey ? 'check' : 'content_copy'}</md-icon>
                                  </span>
                                </div>
                              </button>
                            </li>
                          )
                        }}
                      </For>
                    </ul>
                  </Show>
                </Show>
                </div>
                </Show>
              </div>
            </Show>
            <Show when={mode() === '3d' && show3dPanel()}>
              <div class="map-structures">
                <p class="map-area-label">3D Volume</p>
                <div class="map-area-modes">
                  <For each={SECTION_SIZES}>
                    {(size) => (
                      <button
                        type="button"
                        class={sectionSize() === size ? 'map-area-mode on' : 'map-area-mode'}
                        aria-pressed={sectionSize() === size ? 'true' : 'false'}
                        onClick={() => pickSectionSize(size)}
                      >
                        {size}³
                      </button>
                    )}
                  </For>
                </div>
                <p class="map-area-label">Camera</p>
                <div class="map-area-modes">
                  <button
                    type="button"
                    class={!orthoMode() ? 'map-area-mode on' : 'map-area-mode'}
                    aria-pressed={!orthoMode() ? 'true' : 'false'}
                    onClick={() => setProjection(false)}
                  >
                    Perspective
                  </button>
                  <button
                    type="button"
                    class={orthoMode() ? 'map-area-mode on' : 'map-area-mode'}
                    aria-pressed={orthoMode() ? 'true' : 'false'}
                    onClick={() => setProjection(true)}
                  >
                    Orthographic
                  </button>
                </div>
                <p class="map-area-label">Entities ({state()?.entities?.length || 0} nearby)</p>
                <div class="map-structure-filters">
                  <For each={ENTITY_FILTER_DEFS}>
                    {(filter) => (
                      <button
                        type="button"
                        class={entityFilters()[filter.key] && showEntities() ? 'map-structure-chip on' : 'map-structure-chip'}
                        aria-pressed={entityFilters()[filter.key] ? 'true' : 'false'}
                        onClick={() => toggleEntityFilter(filter.key)}
                      >
                        <span class="map-structure-swatch" style={{ background: filter.color }} />
                        {filter.label}
                        <span class="map-chip-count">{entityStats().byCategory[filter.key]}</span>
                      </button>
                    )}
                  </For>
                </div>
                <p class="map-area-label">Tracers</p>
                <div class="map-area-modes">
                  <button type="button" class="map-area-mode" onClick={() => setAllTracers(true)}>All</button>
                  <button type="button" class="map-area-mode" onClick={() => setAllTracers(false)}>None</button>
                </div>
                <div class="map-structure-filters">
                  <For each={TRACER_FILTER_DEFS}>
                    {(filter) => (
                      <button
                        type="button"
                        class={tracerFilters()[filter.key] ? 'map-structure-chip on' : 'map-structure-chip'}
                        aria-pressed={tracerFilters()[filter.key] ? 'true' : 'false'}
                        onClick={() => toggleTracerFilter(filter.key)}
                      >
                        <span class="map-structure-swatch" style={{ background: filter.color }} />
                        {filter.label}
                      </button>
                    )}
                  </For>
                </div>
                <p class="map-area-label">Player Spawn Area</p>
                <div class="map-area-modes">
                  <button
                    type="button"
                    class={showSpawnArea() ? 'map-area-mode on' : 'map-area-mode'}
                    aria-pressed={showSpawnArea() ? 'true' : 'false'}
                    onClick={toggleSpawnArea}
                  >
                    {showSpawnArea() ? 'On' : 'Off'}
                  </button>
                </div>
                <p class="map-area-hint">Drag to orbit · Right/Shift-drag to pan · Scroll to zoom</p>
              </div>
            </Show>
            <Show when={mode() === '3d' && showSpawnArea()}>
              <div class="map-spawn-panel">
                <p class="map-area-label">Player Spawn Area</p>
                <div class="map-area-modes">
                  <button
                    type="button"
                    class={!spawnAnchor() ? 'map-area-mode on' : 'map-area-mode'}
                    aria-pressed={!spawnAnchor() ? 'true' : 'false'}
                    onClick={() => { setPickSpawnMode(false); updateSpawnAnchor(null) }}
                  >
                    Follow Bot
                  </button>
                  <button
                    type="button"
                    class={spawnAnchor() ? 'map-area-mode on' : 'map-area-mode'}
                    aria-pressed={spawnAnchor() ? 'true' : 'false'}
                    onClick={pinSpawnAtBot}
                  >
                    Pin Here
                  </button>
                  <button
                    type="button"
                    class={pickSpawnMode() ? 'map-area-mode on' : 'map-area-mode'}
                    aria-pressed={pickSpawnMode() ? 'true' : 'false'}
                    onClick={() => setPickSpawnMode(!pickSpawnMode())}
                  >
                    Pick Block
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={!activeSpawnCenter()}
                    onClick={focusSpawnCenter}
                  >
                    Focus
                  </button>
                </div>
                <Show when={pickSpawnMode()}>
                  <p class="map-area-hint">Click any block on the 3D map to place the sphere center.</p>
                </Show>
                <div class="map-area-modes">
                  <For each={[1, 4, 16] as const}>
                    {(step) => (
                      <button
                        type="button"
                        class={nudgeStep() === step ? 'map-area-mode on' : 'map-area-mode'}
                        aria-pressed={nudgeStep() === step ? 'true' : 'false'}
                        onClick={() => setNudgeStep(step)}
                      >
                        ±{step}
                      </button>
                    )}
                  </For>
                </div>
                <div class="map-coord-grid">
                  <For each={(['x', 'y', 'z'] as const)}>
                    {(axis) => (
                      <div class="map-coord-row">
                        <span class="map-coord-axis">{axis.toUpperCase()}</span>
                        <button
                          type="button"
                          class="map-coord-btn"
                          aria-label={`Decrease ${axis}`}
                          onClick={() => nudgeSpawn(
                            axis === 'x' ? -nudgeStep() : 0,
                            axis === 'y' ? -nudgeStep() : 0,
                            axis === 'z' ? -nudgeStep() : 0
                          )}
                        >
                          −
                        </button>
                        <input
                          type="number"
                          step="1"
                          class="map-coord-input"
                          aria-label={`Spawn center ${axis.toUpperCase()}`}
                          value={activeSpawnCenter()?.[axis] ?? 0}
                          onInput={(e) => setSpawnAxis(axis, e.currentTarget.value)}
                          onChange={(e) => setSpawnAxis(axis, e.currentTarget.value)}
                        />
                        <button
                          type="button"
                          class="map-coord-btn"
                          aria-label={`Increase ${axis}`}
                          onClick={() => nudgeSpawn(
                            axis === 'x' ? nudgeStep() : 0,
                            axis === 'y' ? nudgeStep() : 0,
                            axis === 'z' ? nudgeStep() : 0
                          )}
                        >
                          +
                        </button>
                      </div>
                    )}
                  </For>
                </div>
                <Show when={spawnCenterInfo()}>
                  {(info) => (
                    <>
                      <dl class="map-area-stats">
                        <div>
                          <dt>Mode</dt>
                          <dd>{info().pinned ? 'Pinned' : 'Following bot'}</dd>
                        </div>
                        <div>
                          <dt>Stand (feet)</dt>
                          <dd>
                            {info().center.x}, {info().center.y}, {info().center.z}
                            {info().feetBlock ? ` · ${info().feetBlock}` : ''}
                          </dd>
                        </div>
                        <div class="map-area-span">
                          <dt>Floor (Y−1)</dt>
                          <dd>
                            {info().center.x}, {info().center.y - 1}, {info().center.z}
                            {info().floorBlock ? ` · ${info().floorBlock}` : ''}
                          </dd>
                        </div>
                        <Show when={info().dist != null}>
                          <div class="map-area-span">
                            <dt>From bot</dt>
                            <dd>
                              {info().dist!.toFixed(1)}b (Δ {info().dx >= 0 ? `+${info().dx}` : info().dx},{' '}
                              {info().dy >= 0 ? `+${info().dy}` : info().dy},{' '}
                              {info().dz >= 0 ? `+${info().dz}` : info().dz})
                            </dd>
                          </div>
                        </Show>
                      </dl>
                      <div class="map-area-modes">
                        <button type="button" class="map-area-mode" onClick={copySpawnCoords}>
                          {copiedAnchor() ? 'Copied!' : 'Copy Coords'}
                        </button>
                      </div>
                    </>
                  )}
                </Show>
                <label class="map-slider-row">
                  <span>Opacity</span>
                  <input
                    type="range"
                    class="map-slider"
                    min="0"
                    max="100"
                    step="5"
                    value={Math.round(spawnOpacity() * 100)}
                    onInput={(e) => updateSpawnOpacity(Number(e.currentTarget.value) / 100)}
                  />
                  <span class="map-slider-val">{Math.round(spawnOpacity() * 100)}%</span>
                </label>
                <div class="map-structure-filters">
                  <span class={showSpawnArea() ? 'map-structure-chip on' : 'map-structure-chip'} style={{ cursor: 'default' }}>
                    <span class="map-structure-swatch" style={{ background: '#66bb6a' }} />
                    {SPAWN_MIN_RADIUS}b spawn start
                  </span>
                  <span class={showSpawnArea() ? 'map-structure-chip on' : 'map-structure-chip'} style={{ cursor: 'default' }}>
                    <span class="map-structure-swatch" style={{ background: '#ef5350' }} />
                    {despawnRadiusForSim(state()?.chunkRadius)}b instant despawn
                    {state()?.chunkRadius != null ? ` (Sim ${state()!.chunkRadius})` : ''}
                  </span>
                </div>
              </div>
            </Show>
            <Show when={mode() === '2d' && selectOn()}>
              <div class="map-area">
                <div class="map-area-modes">
                  <button
                    type="button"
                    class={unit() === 'block' ? 'map-area-mode on' : 'map-area-mode'}
                    aria-pressed={unit() === 'block' ? 'true' : 'false'}
                    onClick={() => setSelectUnit('block')}
                  >
                    Block
                  </button>
                  <button
                    type="button"
                    class={unit() === 'chunk' ? 'map-area-mode on' : 'map-area-mode'}
                    aria-pressed={unit() === 'chunk' ? 'true' : 'false'}
                    onClick={() => setSelectUnit('chunk')}
                  >
                    Chunk
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={!selection()}
                    onClick={() => map?.clearSelection()}
                  >
                    Clear
                  </button>
                </div>
                <Show
                  when={selection()}
                  fallback={<p class="map-area-hint">Drag on the map to select {unit()}s. Pan is paused while select is on.</p>}
                >
                  {(current) => (
                    <>
                      <dl class="map-area-stats">
                        <div><dt>Start</dt><dd>{current().start.x}, {current().start.z}</dd></div>
                        <div><dt>End</dt><dd>{current().end.x}, {current().end.z}</dd></div>
                        <div><dt>Min</dt><dd>{current().min.x}, {current().min.z}</dd></div>
                        <div><dt>Max</dt><dd>{current().max.x}, {current().max.z}</dd></div>
                        <div><dt>Size</dt><dd>{current().width} × {current().height}</dd></div>
                        <div><dt>Area</dt><dd>{current().area} {current().unit}{current().area === 1 ? '' : 's'}</dd></div>
                        <div class="map-area-span">
                          <dt>Blocks</dt>
                          <dd>
                            <span>{current().blockMin.x},{current().blockMin.z}</span>
                            <NavIcon name="arrow" />
                            <span>{current().blockMax.x},{current().blockMax.z}</span>
                          </dd>
                        </div>
                      </dl>
                      <p class="map-area-label">Corners</p>
                      <ul class="map-area-list">
                        <For each={current().corners}>
                          {(corner) => <li>{corner.label} {corner.x}, {corner.z}</li>}
                        </For>
                      </ul>
                    </>
                  )}
                </Show>
              </div>
            </Show>
            <Show when={mode() === '2d' && showStructures()}>
              <div class="map-structures">
                <div class="map-area-modes">
                  <button type="button" class="map-area-mode" onClick={() => setDimFilters(true)}>All</button>
                  <button type="button" class="map-area-mode" onClick={() => setDimFilters(false)}>None</button>
                </div>
                <div class="map-structure-filters">
                  <For each={dimFilters()}>
                    {(filter) => (
                      <button
                        type="button"
                        class={structureFilters()[filter.key] ? 'map-structure-chip on' : 'map-structure-chip'}
                        aria-pressed={structureFilters()[filter.key] ? 'true' : 'false'}
                        onClick={() => toggleStructureFilter(filter.key)}
                      >
                        <span class="map-structure-swatch" style={{ background: filter.color }} />
                        {filter.label}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </Show>
        <Show when={showChat()}>
          <div
            class={pixelChat() ? 'map-chat pixel-font' : 'map-chat'}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div class="chat-scroll">
              <Show when={!chatTail().length}><p class="empty">No chat yet.</p></Show>
              <ol class="chat">
                <For each={chatTail()}>{(line) => <ChatRow line={line} />}</For>
              </ol>
            </div>
            <form class="composer" onSubmit={send}>
              <md-outlined-text-field
                label="Message, or /command"
                value={text()}
                onInput={(event) => setText((event.currentTarget as HTMLInputElement).value)}
                onKeyDown={submitFormOnEnter}
              />
              <md-filled-button type="submit">Send</md-filled-button>
            </form>
            {error() && <p class="error">{error()}</p>}
          </div>
        </Show>
        <Show when={mode() === '3d' && povMode()}>
          <div class="map-pov-crosshair" aria-hidden="true" />
          <p class="map-pov-hint">
            {povLocked()
              ? 'FPS Locked · WASD move · Space jump · L-Click swing · R-Click throw trident · Esc unlock'
              : 'POV Mode · Click map to lock cursor (or drag to look around)'}
          </p>
        </Show>
        {/* Live In-Game Boss Bar HUD (Raid, Wither, Dragon, etc.) */}
        <Show when={!replayData() && (state()?.bossBars?.length || 0) > 0}>
          <div class="map-bossbars" aria-live="polite">
            <For each={state()!.bossBars!}>{(bar) => {
              const pct = () => Math.max(0, Math.min(100, Math.round((bar.progress ?? 0) * 1000) / 10))
              const isVictory = () => /victory|win/i.test(bar.title || '')
              const colorKey = () => bossBarColorKey(bar.color)
              const notches = () => bossBarNotches(bar.overlay)
              return (
                <div class={isVictory() ? 'map-bossbar victory' : 'map-bossbar'}>
                  <div class="map-bossbar-title">{bar.title}</div>
                  <div class={`map-bossbar-track color-${colorKey()}`}>
                    <div
                      class="map-bossbar-fill"
                      style={{ width: `${pct()}%` }}
                    />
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

        {/* Top-Center Replay Mode Banner */}
        <Show when={mode() === '3d' && replayData()}>
          {(d) => (
            <div class="map-replay-banner" onPointerDown={(e) => e.stopPropagation()}>
              <span class="map-replay-banner-pill">REPLAY</span>
              <span class="map-replay-banner-text">
                {formatClock(d().from)} – {formatClock(d().to)}
                {d().anchor?.dim ? ` · ${d().anchor!.dim}` : ''}
              </span>
              <button
                type="button"
                class="map-icon-chip primary"
                onClick={exitReplay}
              >
                <md-icon>sensors</md-icon>
                <span>Back to Live</span>
              </button>
            </div>
          )}
        </Show>

        {/* Bottom Floating Cinema Timeline Dock */}
        <Show when={mode() === '3d' && replayData() && replayData()!.frames.length > 0}>
          <div
            class={(show3dPanel() || showEntityCounter() || showReplayPanel() || showStructures()) ? 'map-replay-dock with-left' : 'map-replay-dock'}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div class="map-replay-dock-top">
              <div class="map-replay-dock-controls">
                <button
                  type="button"
                  class="map-icon-btn"
                  disabled={replayBusy()}
                  aria-label="Earlier window"
                  title="Earlier window"
                  onClick={() => void shiftReplayWindow(-1)}
                >
                  <md-icon>skip_previous</md-icon>
                </button>
                <button
                  type="button"
                  class="map-icon-btn"
                  aria-label="Back 10 seconds"
                  title="Back 10s (←)"
                  onClick={() => stepReplaySec(-10)}
                >
                  <md-icon>replay_10</md-icon>
                </button>
                <button
                  type="button"
                  class={replayPlaying() ? 'map-icon-chip primary' : 'map-icon-chip'}
                  title="Play / Pause (Space)"
                  onClick={() => {
                    if (!replayPlaying() && replayFrameIdx() >= replayData()!.frames.length - 1) {
                      setReplayFrameIdx(0)
                    }
                    setReplayPlaying(!replayPlaying())
                  }}
                >
                  <md-icon>{replayPlaying() ? 'pause' : 'play_arrow'}</md-icon>
                  <span>{replayPlaying() ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  class="map-icon-btn"
                  aria-label="Forward 10 seconds"
                  title="Forward 10s (→)"
                  onClick={() => stepReplaySec(10)}
                >
                  <md-icon>forward_10</md-icon>
                </button>
                <button
                  type="button"
                  class="map-icon-btn"
                  disabled={replayBusy()}
                  aria-label="Later window"
                  title="Later window"
                  onClick={() => void shiftReplayWindow(1)}
                >
                  <md-icon>skip_next</md-icon>
                </button>
                <button
                  type="button"
                  class="map-icon-chip"
                  title="Cycle playback speed"
                  onClick={() => {
                    const speeds: Array<0.5 | 1 | 2 | 4> = [0.5, 1, 2, 4]
                    setReplaySpeed(speeds[(speeds.indexOf(replaySpeed()) + 1) % speeds.length])
                  }}
                >
                  <span>{replaySpeed()}×</span>
                </button>
                <button
                  type="button"
                  class={replayTrails() ? 'map-icon-btn on' : 'map-icon-btn'}
                  aria-label="Toggle movement trails"
                  title="Toggle 3D movement trails"
                  onClick={() => setReplayTrails(!replayTrails())}
                >
                  <md-icon>timeline</md-icon>
                </button>
                <button
                  type="button"
                  class="map-icon-btn"
                  aria-label="Focus camera on Bot"
                  title="Focus camera on Bot"
                  onClick={focusReplayBot}
                >
                  <md-icon>person_pin_circle</md-icon>
                </button>
              </div>
              <div class="map-replay-dock-meta">
                <span class="map-replay-clock">
                  {formatClock(replayData()!.frames[replayFrameIdx()]?.t || replayData()!.from)}
                </span>
                <span class="map-replay-dock-sub">
                  {replayData()!.frames[replayFrameIdx()]?.e.length || 0} mobs
                </span>
              </div>
            </div>
            <div
              class="map-replay-sparkline"
              onPointerDown={(e) => {
                ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
                handleTimelinePointer(e, true)
              }}
              onPointerMove={(e) => handleTimelinePointer(e, e.buttons === 1 || e.pressure > 0)}
              onPointerUp={(e) => {
                try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId) } catch { /* ignore */ }
              }}
              onPointerLeave={() => setReplayDockHover(null)}
            >
              <Show when={replayHistogram().length > 0}>
                <div class="map-spark-bars" aria-hidden="true">
                  <For each={replayHistogram()}>{(val) => (
                    <span
                      class={val === 0 ? 'map-spark-bar empty' : 'map-spark-bar'}
                      style={{ height: `${val === 0 ? 8 : Math.max(14, Math.round((val / replayHistogramMax()) * 100))}%` }}
                    />
                  )}</For>
                </div>
              </Show>
              <Show when={replayWindowMarkers().length > 0}>
                <div class="map-spark-markers">
                  <For each={replayWindowMarkers()}>{(m) => (
                    <button
                      type="button"
                      class={`map-scrubber-mark kind-${m.kind}`}
                      style={{ left: `${m.pct}%` }}
                      title={`${m.kind.toUpperCase()} @ ${formatClock(m.t)} — ${m.summary || ''}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        setReplayPlaying(false)
                        seekReplayToTime(m.t - 3000)
                      }}
                    />
                  )}</For>
                </div>
              </Show>
              <div class="map-spark-playhead" style={{ left: `${replayPlayheadPct()}%` }} />
              <Show when={replayDockHover()}>
                {(h) => (
                  <div class="map-spark-tooltip" style={{ left: `${Math.max(8, Math.min(92, h().pct))}%` }}>
                    {formatClock(h().t)}{replayHistogram().length ? ` · ${h().count} spawns` : ''}
                  </div>
                )}
              </Show>
            </div>
          </div>
        </Show>
        <p class="map-chip">{chip()}</p>
      </div>
    </section>
  )
}
