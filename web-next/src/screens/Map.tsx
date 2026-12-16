import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { api } from '../api'
import ChatRow from '../components/ChatRow'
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

function formatClock (ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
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
  const [replaySpawnFilter, setReplaySpawnFilter] = createSignal<'hostile' | ''>('hostile')
  const [replayData, setReplayData] = createSignal<ReplayRangePayload | null>(null)
  const [replayFrameIdx, setReplayFrameIdx] = createSignal(0)
  const [replayPlaying, setReplayPlaying] = createSignal(false)
  const [replaySpeed, setReplaySpeed] = createSignal<0.5 | 1 | 2 | 4>(1)
  const [replayTrails, setReplayTrails] = createSignal(true)
  const [replayBusy, setReplayBusy] = createSignal(false)
  const [replayError, setReplayError] = createSignal('')
  const [replayJumpAt, setReplayJumpAt] = createSignal('')
  const [replayTab, setReplayTab] = createSignal<'spawns' | 'hogs' | 'hotspots'>('spawns')
  const [analyzeHours, setAnalyzeHours] = createSignal<1 | 6 | 24 | 168>(6)
  const [analyzeMinAge, setAnalyzeMinAge] = createSignal<30 | 120 | 600>(30)
  const [analyzeData, setAnalyzeData] = createSignal<ReplayAnalyzePayload | null>(null)
  const [inspectedEntity, setInspectedEntity] = createSignal<WorldEntity | null>(null)
  const [copiedInspect, setCopiedInspect] = createSignal(false)
  const [clockNow, setClockNow] = createSignal(Date.now())
  const [counterRange, setCounterRange] = createSignal<CounterRange>(loadCounterRange())
  const [showHands, setShowHands] = createSignal(sessionStorage.getItem(HANDS_KEY) === '1')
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

  const liveInspected = createMemo(() => {
    const picked = inspectedEntity()
    if (!picked) return null
    if (!picked.id.startsWith('r:')) {
      const live = (state()?.entities || []).find((e) => e.id === picked.id)
      if (live) return live
    }
    return picked
  })

  createEffect(() => {
    const ent = mode() === '3d' ? liveInspected() : null
    map3d?.setSelectedEntityId(ent ? ent.id : null)
  })

  createEffect(() => {
    if (!showReplayPanel() || mode() !== '3d') return
    void refreshReplayMeta()
  })

  createEffect(() => {
    if (!replayPlaying()) return
    const data = replayData()
    if (!data || !data.frames.length) {
      setReplayPlaying(false)
      return
    }
    const stepMs = Math.max(40, Math.round(250 / replaySpeed()))
    const id = window.setInterval(() => {
      setReplayFrameIdx((idx) => {
        if (idx + 1 >= data.frames.length) {
          setReplayPlaying(false)
          return idx
        }
        return idx + 1
      })
    }, stepMs)
    onCleanup(() => clearInterval(id))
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
    const self = state()?.self
    const entities: WorldEntity[] = []
    const activeEids = new Set<number>()
    for (const [eid, x, y, z, yaw] of frame.e) {
      const meta = data.entities[String(eid)]
      if (!meta) continue
      activeEids.add(eid)
      entities.push({
        id: `r:${eid}`,
        type: meta.type,
        name: meta.name,
        category: meta.category,
        x,
        y,
        z,
        yaw,
        pitch: 0,
        distance: self ? Math.hypot(x - self.x, y - self.y, z - self.z) : null,
        nametag: meta.nametag,
        scale: meta.scale,
        bbWidth: meta.bbWidth,
        variant: meta.variant,
        spawnedAt: { x: meta.spawnX, y: meta.spawnY, z: meta.spawnZ, t: meta.spawnT }
      })
    }

    let trails: ReplayTrail3D[] | undefined
    if (replayTrails()) {
      const trailMap = new Map<number, Array<[number, number, number]>>()
      for (const eid of activeEids) {
        const meta = data.entities[String(eid)]
        if (!meta || !filters[meta.category]) continue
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
        const color = entityPalette({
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

    const overlay: ReplayOverlay3D = {
      sig: `${data.from}:${data.to}:${idx}:${replayTrails() ? 1 : 0}:${JSON.stringify(filters)}`,
      entities,
      trails,
      anchor: data.anchor || null
    }
    map3d?.setReplayOverlay(overlay)
  })

  async function refreshReplayMeta () {
    setReplayError('')
    try {
      const cat = replaySpawnFilter()
      const [st, sp, an] = await Promise.all([
        api<ReplayStatus>(token(), '/api/replay/status'),
        api<{ spawns: ReplayEntityMeta[] }>(token(), `/api/replay/spawns?limit=80${cat ? `&category=${cat}` : ''}`),
        api<ReplayAnalyzePayload>(token(), `/api/replay/analyze?hours=${analyzeHours()}&minAgeSec=${analyzeMinAge()}&category=${cat}`)
      ])
      setReplayStatus(st)
      setReplaySpawns(sp.spawns || [])
      setAnalyzeData(an)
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
    setReplayBusy(true)
    setReplayError('')
    setReplayPlaying(false)
    try {
      const from = t - 5000
      const to = t + 55000
      const payload = await api<ReplayRangePayload>(token(), `/api/replay?from=${from}&to=${to}`)
      setReplayData(payload)
      let best = 0
      for (let i = 0; i < payload.frames.length; i++) {
        if (payload.frames[i].t >= t) {
          best = i
          break
        }
      }
      setReplayFrameIdx(best)
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Could not load replay around spawn')
    } finally {
      setReplayBusy(false)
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

  async function loadReplayRange (from: number, to: number) {
    setReplayBusy(true)
    setReplayError('')
    setReplayPlaying(false)
    try {
      const payload = await api<ReplayRangePayload>(token(), `/api/replay?from=${Math.round(from)}&to=${Math.round(to)}`)
      setReplayData(payload)
      setReplayFrameIdx(0)
      if (!payload.frames.length) {
        setReplayError('No recorded frames in that window.')
      }
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Could not load replay')
    } finally {
      setReplayBusy(false)
    }
  }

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
      nextTo = nextFrom + span
    }
    await loadReplayRange(nextFrom, nextTo)
  }

  async function jumpReplayToInput () {
    const raw = replayJumpAt().trim()
    if (!raw) return
    const ts = Date.parse(raw)
    if (!Number.isFinite(ts)) {
      setReplayError('Pick a valid date/time first.')
      return
    }
    await loadReplayRange(ts - 5 * 60 * 1000, ts + 25 * 60 * 1000)
  }

  async function jumpToSpawn (sp: ReplayEntityMeta) {
    if (mode() === '3d') {
      setPovMode(false)
      map3d?.focusPoint(sp.spawnX, sp.spawnY + 0.5, sp.spawnZ)
    }
    setReplayBusy(true)
    setReplayError('')
    setReplayPlaying(false)
    try {
      const from = sp.spawnT - 5000
      const to = sp.spawnT + 55000
      const payload = await api<ReplayRangePayload>(token(), `/api/replay?from=${from}&to=${to}`)
      setReplayData(payload)
      let best = 0
      for (let i = 0; i < payload.frames.length; i++) {
        if (payload.frames[i].t >= sp.spawnT) {
          best = i
          break
        }
      }
      setReplayFrameIdx(best)
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'Could not jump to spawn')
    } finally {
      setReplayBusy(false)
    }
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
        <Show when={showHands() || showEntityCounter() || (mode() === '3d' && (show3dPanel() || showSpawnArea() || showReplayPanel() || Boolean(liveInspected()))) || (mode() === '2d' && (selectOn() || showStructures()))}>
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
                    class={state()?.raid?.running ? 'map-area-mode on' : 'map-area-mode'}
                    onClick={() => postAction({ action: 'raid' })}
                  >
                    {state()?.raid?.running ? `Stop Raid (${state()!.raid!.phase})` : 'Raid Farm'}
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
              <div class="map-replay-panel">
                <div class="map-counter-head">
                  <p class="map-area-label">Entity Replay</p>
                  <span class={(replayStatus()?.recording || state()?.replay?.recording) ? 'map-counter-total map-replay-rec' : 'map-counter-total'}>
                    {replayData()
                      ? 'REPLAY'
                      : (replayStatus()?.recording || state()?.replay?.recording) ? 'REC 4Hz' : 'IDLE'}
                  </span>
                </div>
                <div class="map-area-modes">
                  <button
                    type="button"
                    class={(replayStatus()?.recording || state()?.replay?.recording) ? 'map-area-mode map-replay-rec' : 'map-area-mode on'}
                    disabled={replayBusy()}
                    onClick={() => sendReplayAction((replayStatus()?.recording || state()?.replay?.recording) ? 'stop' : 'start')}
                  >
                    {(replayStatus()?.recording || state()?.replay?.recording) ? 'Stop Rec' : 'Record'}
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={replayBusy()}
                    onClick={() => void refreshReplayMeta()}
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={replayBusy()}
                    onClick={() => sendReplayAction('clear')}
                  >
                    Clear
                  </button>
                  <Show when={replayData()}>
                    <button type="button" class="map-area-mode on" onClick={exitReplay}>
                      Live
                    </button>
                  </Show>
                </div>
                <Show when={replayStatus()}>
                  {(st) => (
                    <p class="map-replay-meta">
                      {st().entityCount} spawns · {formatBytes(st().dbBytes)} · {st().retentionHours >= 24 && st().retentionHours % 24 === 0 ? `${st().retentionHours / 24}d` : `${st().retentionHours}h`} cap
                    </p>
                  )}
                </Show>
                <div class="map-area-modes">
                  <For each={[
                    { h: 24, label: '1d' },
                    { h: 168, label: '7d' },
                    { h: 720, label: '30d' }
                  ]}>
                    {(opt) => (
                      <button
                        type="button"
                        class={replayStatus()?.retentionHours === opt.h ? 'map-area-mode on' : 'map-area-mode'}
                        disabled={replayBusy()}
                        onClick={() => void setReplayRetention(opt.h)}
                      >
                        Keep {opt.label}
                      </button>
                    )}
                  </For>
                </div>
                <div class="map-area-modes">
                  <For each={[2, 5, 15, 30] as const}>
                    {(mins) => (
                      <button
                        type="button"
                        class="map-area-mode"
                        disabled={replayBusy()}
                        onClick={() => void loadReplayWindow(mins)}
                      >
                        Last {mins}m
                      </button>
                    )}
                  </For>
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={replayBusy()}
                    title="Step backward to earlier recorded window"
                    onClick={() => void shiftReplayWindow(-1)}
                  >
                    ← Earlier
                  </button>
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={replayBusy() || !replayData()}
                    title="Step forward to later recorded window"
                    onClick={() => void shiftReplayWindow(1)}
                  >
                    Later →
                  </button>
                </div>
                <div class="map-area-modes">
                  <input
                    type="datetime-local"
                    class="map-coord-input"
                    aria-label="Jump replay to date and time"
                    value={replayJumpAt()}
                    onInput={(e) => setReplayJumpAt(e.currentTarget.value)}
                  />
                  <button
                    type="button"
                    class="map-area-mode"
                    disabled={replayBusy() || !replayJumpAt()}
                    onClick={() => void jumpReplayToInput()}
                  >
                    Go
                  </button>
                </div>
                <Show when={replayData() && replayData()!.frames.length > 0}>
                  <div class="map-replay-scrubber">
                    <div class="map-area-modes">
                      <button
                        type="button"
                        class={replayPlaying() ? 'map-area-mode on' : 'map-area-mode'}
                        onClick={() => {
                          if (!replayPlaying() && replayFrameIdx() >= replayData()!.frames.length - 1) {
                            setReplayFrameIdx(0)
                          }
                          setReplayPlaying(!replayPlaying())
                        }}
                      >
                        {replayPlaying() ? 'Pause' : 'Play'}
                      </button>
                      <For each={[0.5, 1, 2, 4] as const}>
                        {(spd) => (
                          <button
                            type="button"
                            class={replaySpeed() === spd ? 'map-area-mode on' : 'map-area-mode'}
                            onClick={() => setReplaySpeed(spd)}
                          >
                            {spd}×
                          </button>
                        )}
                      </For>
                      <button
                        type="button"
                        class={replayTrails() ? 'map-area-mode on' : 'map-area-mode'}
                        onClick={() => setReplayTrails(!replayTrails())}
                      >
                        Trails
                      </button>
                    </div>
                    <input
                      type="range"
                      class="map-slider"
                      min="0"
                      max={Math.max(0, replayData()!.frames.length - 1)}
                      value={replayFrameIdx()}
                      onInput={(e) => {
                        setReplayPlaying(false)
                        setReplayFrameIdx(Number(e.currentTarget.value))
                      }}
                    />
                    <div class="map-replay-time">
                      <span>{formatClock(replayData()!.frames[replayFrameIdx()]?.t || replayData()!.from)}</span>
                      <span>
                        {replayFrameIdx() + 1}/{replayData()!.frames.length} · {replayData()!.frames[replayFrameIdx()]?.e.length || 0} mobs
                      </span>
                    </div>
                  </div>
                </Show>
                <div class="map-counter-head">
                  <div class="map-area-modes">
                    <button
                      type="button"
                      class={replayTab() === 'spawns' ? 'map-area-mode on' : 'map-area-mode'}
                      onClick={() => setReplayTab('spawns')}
                    >
                      Spawns
                    </button>
                    <button
                      type="button"
                      class={replayTab() === 'hogs' ? 'map-area-mode on' : 'map-area-mode'}
                      onClick={() => { setReplayTab('hogs'); void refreshReplayMeta() }}
                    >
                      Cap-Hogs
                    </button>
                    <button
                      type="button"
                      class={replayTab() === 'hotspots' ? 'map-area-mode on' : 'map-area-mode'}
                      onClick={() => { setReplayTab('hotspots'); void refreshReplayMeta() }}
                    >
                      Hotspots
                    </button>
                  </div>
                  <div class="map-area-modes">
                    <button
                      type="button"
                      class={replaySpawnFilter() === 'hostile' ? 'map-area-mode on' : 'map-area-mode'}
                      onClick={() => { setReplaySpawnFilter('hostile'); void refreshReplayMeta() }}
                    >
                      Hostile
                    </button>
                    <button
                      type="button"
                      class={replaySpawnFilter() === '' ? 'map-area-mode on' : 'map-area-mode'}
                      onClick={() => { setReplaySpawnFilter(''); void refreshReplayMeta() }}
                    >
                      All
                    </button>
                  </div>
                </div>
                <Show when={replayTab() !== 'spawns'}>
                  <div class="map-area-modes">
                    <For each={[
                      { h: 1 as const, label: '1h' },
                      { h: 6 as const, label: '6h' },
                      { h: 24 as const, label: '24h' },
                      { h: 168 as const, label: '7d' }
                    ]}>
                      {(w) => (
                        <button
                          type="button"
                          class={analyzeHours() === w.h ? 'map-area-mode on' : 'map-area-mode'}
                          onClick={() => { setAnalyzeHours(w.h); void refreshReplayMeta() }}
                        >
                          {w.label}
                        </button>
                      )}
                    </For>
                    <Show when={replayTab() === 'hogs'}>
                      <For each={[
                        { s: 30 as const, label: '≥30s' },
                        { s: 120 as const, label: '≥2m' },
                        { s: 600 as const, label: '≥10m' }
                      ]}>
                        {(m) => (
                          <button
                            type="button"
                            class={analyzeMinAge() === m.s ? 'map-area-mode on' : 'map-area-mode'}
                            onClick={() => { setAnalyzeMinAge(m.s); void refreshReplayMeta() }}
                          >
                            {m.label}
                          </button>
                        )}
                      </For>
                    </Show>
                  </div>
                </Show>
                <Show when={replayError()}>
                  <p class="error">{replayError()}</p>
                </Show>
                <Show when={replayTab() === 'spawns'}>
                  <Show
                    when={replaySpawns().length > 0}
                    fallback={<p class="map-area-hint">Press Record to log exact spawn origins at 4 Hz.</p>}
                  >
                    <ul class="map-counter-list">
                      <For each={replaySpawns()}>
                        {(sp) => (
                          <li>
                            <button
                              type="button"
                              class="map-counter-row"
                              title={`Jump to ${sp.name} spawn at ${sp.spawnX.toFixed(2)}, ${sp.spawnY.toFixed(2)}, ${sp.spawnZ.toFixed(2)}`}
                              onClick={() => void jumpToSpawn(sp)}
                            >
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
                              <span class="map-counter-name">
                                {sp.name}
                                <span class="map-spawn-coords">
                                  {' '}{sp.spawnX.toFixed(2)}, {sp.spawnY.toFixed(2)}, {sp.spawnZ.toFixed(2)}
                                </span>
                              </span>
                              <span class="map-counter-dist">{formatClock(sp.spawnT)}</span>
                            </button>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </Show>
                <Show when={replayTab() === 'hogs'}>
                  <Show
                    when={(analyzeData()?.capHogs?.length || 0) > 0}
                    fallback={<p class="map-area-hint">No long-lived mobs found in the last {analyzeHours()}h (≥{analyzeMinAge()}s).</p>}
                  >
                    <ul class="map-counter-list">
                      <For each={analyzeData()!.capHogs}>
                        {(hog) => (
                          <li>
                            <button
                              type="button"
                              class="map-counter-row"
                              title={`${hog.name} lived ${formatAge(hog.ageMs)} (${hog.alive ? 'still alive' : hog.endReason || 'gone'}) @ ${hog.spawnX.toFixed(2)}, ${hog.spawnY.toFixed(2)}, ${hog.spawnZ.toFixed(2)}`}
                              onClick={() => void jumpToTimestamp(hog.spawnT, hog.spawnX, hog.spawnY, hog.spawnZ)}
                            >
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
                              <span class="map-counter-name">
                                {hog.name}{hog.alive ? ' ●' : ''}
                                <span class="map-spawn-coords">
                                  {' '}{hog.spawnX.toFixed(2)}, {hog.spawnY.toFixed(2)}, {hog.spawnZ.toFixed(2)}
                                </span>
                              </span>
                              <span class="map-counter-qty">{formatAge(hog.ageMs)}</span>
                            </button>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </Show>
                <Show when={replayTab() === 'hotspots'}>
                  <Show
                    when={(analyzeData()?.hotspots?.length || 0) > 0}
                    fallback={<p class="map-area-hint">No spawn hotspots in the last {analyzeHours()}h.</p>}
                  >
                    <ul class="map-counter-list">
                      <For each={analyzeData()!.hotspots}>
                        {(hs) => (
                          <li>
                            <button
                              type="button"
                              class="map-counter-row"
                              title={`${hs.mobs} · max age ${formatAge(hs.maxAgeMs)} · exact avg ${hs.x.toFixed(2)}, ${hs.y.toFixed(2)}, ${hs.z.toFixed(2)}`}
                              onClick={() => void jumpToTimestamp(hs.lastSpawnT, hs.x, hs.y, hs.z)}
                            >
                              <span class="map-counter-name">
                                <span class="map-spawn-coords">{hs.bx}, {hs.by}, {hs.bz}</span>
                                {' · '}{hs.mobs}
                              </span>
                              <span class="map-counter-dist">max {formatAge(hs.maxAgeMs)}</span>
                              <span class="map-counter-qty">×{hs.count}</span>
                            </button>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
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
        <p class="map-chip">{chip()}</p>
      </div>
    </section>
  )
}
