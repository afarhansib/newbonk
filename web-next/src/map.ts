import { drawPixelPin } from './pixel-pin'
import { activeBot, token } from './store'
import type { DashState, Pose } from './types'

function appendAuthParams (params: URLSearchParams) {
  const value = token()
  if (value) params.set('token', value)
  const bot = activeBot()
  if (bot && bot !== 'main') params.set('bot', bot)
}

interface Bounds { left: number; right: number; top: number; bottom: number }
interface BiomeTile {
  x: number
  z: number
  step: number
  sx: number
  sz: number
  seed: string
  dim: string
  canvas: HTMLCanvasElement
}
interface TerrainTile {
  cx: number
  cz: number
  sx: number
  sz: number
  dimension: string
  canvas: HTMLCanvasElement
}

interface StructureHit {
  type: number
  x: number
  z: number
}

interface StructureTile {
  x: number
  z: number
  sx: number
  sz: number
  seed: string
  dim: string
  hits: StructureHit[]
}

export type StructureDim = 'overworld' | 'nether' | 'end'

export interface StructureFilter {
  key: string
  types: number[]
  label: string
  color: string
  dim: StructureDim
}

/** Toggleable structure groups shown on the 2D seed map. */
export const STRUCTURE_FILTERS: StructureFilter[] = [
  { key: 'village', types: [5], label: 'Village', color: '#c4a35a', dim: 'overworld' },
  { key: 'pyramid', types: [1], label: 'Pyramid', color: '#e8c468', dim: 'overworld' },
  { key: 'temple', types: [2], label: 'Temple', color: '#6fbf73', dim: 'overworld' },
  { key: 'hut', types: [3], label: 'Hut', color: '#7cb342', dim: 'overworld' },
  { key: 'igloo', types: [4], label: 'Igloo', color: '#e8f1ff', dim: 'overworld' },
  { key: 'monument', types: [8], label: 'Monument', color: '#26a69a', dim: 'overworld' },
  { key: 'mansion', types: [9], label: 'Mansion', color: '#8e24aa', dim: 'overworld' },
  { key: 'outpost', types: [10], label: 'Outpost', color: '#ef6c00', dim: 'overworld' },
  { key: 'ship', types: [7], label: 'Ship', color: '#8d6e63', dim: 'overworld' },
  { key: 'ruin', types: [6], label: 'Ruin', color: '#5dade2', dim: 'overworld' },
  { key: 'portal', types: [11], label: 'Portal', color: '#ab47bc', dim: 'overworld' },
  { key: 'ancient', types: [13], label: 'Ancient', color: '#5c6bc0', dim: 'overworld' },
  { key: 'trail', types: [27], label: 'Trail', color: '#a1887f', dim: 'overworld' },
  { key: 'trial', types: [28], label: 'Trial', color: '#42a5f5', dim: 'overworld' },
  { key: 'camp', types: [29], label: 'Camp', color: '#d4a373', dim: 'overworld' },
  { key: 'stronghold', types: [18], label: 'Stronghold', color: '#ff7043', dim: 'overworld' },
  { key: 'fortress', types: [22], label: 'Fortress', color: '#e53935', dim: 'nether' },
  { key: 'bastion', types: [23], label: 'Bastion', color: '#6d4c41', dim: 'nether' },
  { key: 'portal_n', types: [12], label: 'Portal', color: '#ab47bc', dim: 'nether' },
  { key: 'end_city', types: [24], label: 'End City', color: '#ce93d8', dim: 'end' }
]

const STRUCTURE_META: Record<number, { key: string; label: string; color: string }> = (() => {
  const meta: Record<number, { key: string; label: string; color: string }> = {}
  for (const filter of STRUCTURE_FILTERS) {
    for (const type of filter.types) {
      meta[type] = { key: filter.key, label: filter.label, color: filter.color }
    }
  }
  return meta
})()

export function defaultStructureFilters (): Record<string, boolean> {
  const enabled: Record<string, boolean> = {}
  for (const filter of STRUCTURE_FILTERS) enabled[filter.key] = true
  return enabled
}

const STRUCT_MAX_EDGE = 48000
const STRUCT_HEADER = 24
const STRUCT_RECORD = 9

export type SelectUnit = 'block' | 'chunk'

export interface HoverCoords {
  x: number
  z: number
  cx: number
  cz: number
}

export interface AreaSelection {
  unit: SelectUnit
  /** Inclusive unit coords where the drag began. */
  start: { x: number; z: number }
  /** Inclusive unit coords where the drag ended. */
  end: { x: number; z: number }
  /** Inclusive min corner in unit coords. */
  min: { x: number; z: number }
  /** Inclusive max corner in unit coords. */
  max: { x: number; z: number }
  width: number
  height: number
  area: number
  /** Inclusive world-block bounds covered by the selection. */
  blockMin: { x: number; z: number }
  blockMax: { x: number; z: number }
  /** Outer corners in world blocks (NW, NE, SW, SE). */
  corners: Array<{ label: string; x: number; z: number }>
}

const TERRAIN_CAP = 24
const CHUNK = 16

function cssColor (name: string, fallback: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function normalizeRect (ax: number, az: number, bx: number, bz: number) {
  return {
    minX: Math.min(ax, bx),
    minZ: Math.min(az, bz),
    maxX: Math.max(ax, bx),
    maxZ: Math.max(az, bz)
  }
}

export function buildAreaSelection (
  unit: SelectUnit,
  startX: number,
  startZ: number,
  endX: number,
  endZ: number
): AreaSelection {
  const rect = normalizeRect(startX, startZ, endX, endZ)
  const width = rect.maxX - rect.minX + 1
  const height = rect.maxZ - rect.minZ + 1
  const blockMin = unit === 'chunk'
    ? { x: rect.minX * CHUNK, z: rect.minZ * CHUNK }
    : { x: rect.minX, z: rect.minZ }
  const blockMax = unit === 'chunk'
    ? { x: rect.maxX * CHUNK + CHUNK - 1, z: rect.maxZ * CHUNK + CHUNK - 1 }
    : { x: rect.maxX, z: rect.maxZ }
  return {
    unit,
    start: { x: startX, z: startZ },
    end: { x: endX, z: endZ },
    min: { x: rect.minX, z: rect.minZ },
    max: { x: rect.maxX, z: rect.maxZ },
    width,
    height,
    area: width * height,
    blockMin,
    blockMax,
    corners: [
      { label: 'NW', x: blockMin.x, z: blockMin.z },
      { label: 'NE', x: blockMax.x, z: blockMin.z },
      { label: 'SW', x: blockMin.x, z: blockMax.z },
      { label: 'SE', x: blockMax.x, z: blockMax.z }
    ]
  }
}

export class WorldMap {
  private pxPerBlock = 4
  private panX = 0
  private panZ = 0
  dirty = true
  private frameId = 0
  private biomeTile: BiomeTile | null = null
  private biomeKey = ''
  private biomeTimer = 0
  private biomeRequest = 0
  private terrainTile: TerrainTile | null = null
  private terrainKey = ''
  private terrainTimer = 0
  private terrainRequest = 0
  private structureTile: StructureTile | null = null
  private structureKey = ''
  private structureTimer = 0
  private structureRequest = 0
  private showStructures = false
  private structureFilters: Record<string, boolean> = defaultStructureFilters()
  private pointers = new Map<number, { x: number; y: number }>()
  private pinch: { dist: number; scale: number } | null = null
  private selectEnabled = false
  private selectUnit: SelectUnit = 'block'
  private dragStart: { x: number; z: number } | null = null
  private dragEnd: { x: number; z: number } | null = null
  private selection: AreaSelection | null = null
  private onSelection: ((selection: AreaSelection | null) => void) | null = null
  private hover: HoverCoords | null = null
  private hoverSticky = false
  private onHover: ((hover: HoverCoords | null) => void) | null = null
  private focusHits: Array<{
    key: string
    x: number
    z: number
    sx: number
    sy: number
    r: number
    label: { x: number; y: number; w: number; h: number }
  }> = []
  private hoveredFocusKey: string | null = null
  private pointerOrigin: { x: number; y: number; id: number } | null = null
  private pointerDragged = false
  private showGlass = true
  private pointClickCb: ((pt: { x: number; z: number }) => void) | null = null

  constructor (
    private canvas: HTMLCanvasElement,
    private stage: HTMLElement,
    private live: () => DashState | null,
    private active: () => boolean,
    private showSim: () => boolean,
    private showLabels: () => boolean = () => false
  ) {}

  setShowStructures (enabled: boolean) {
    if (this.showStructures === enabled) return
    this.showStructures = enabled
    if (!enabled) {
      this.structureTile = null
      this.structureKey = ''
      clearTimeout(this.structureTimer)
    }
    this.dirty = true
  }

  setStructureFilters (filters: Record<string, boolean>) {
    this.structureFilters = { ...defaultStructureFilters(), ...filters }
    this.dirty = true
  }

  setShowGlass (enabled: boolean) {
    if (this.showGlass === enabled) return
    this.showGlass = enabled
    this.terrainKey = ''
    this.dirty = true
  }

  onPointClick (handler: (pt: { x: number; z: number }) => void) {
    this.pointClickCb = handler
  }

  start () {
    this.resize()
    const loop = () => {
      this.draw()
      this.frameId = requestAnimationFrame(loop)
    }
    this.frameId = requestAnimationFrame(loop)
    this.stage.addEventListener('pointerdown', this.onDown)
    this.stage.addEventListener('pointermove', this.onMove)
    this.stage.addEventListener('pointerup', this.onUp)
    this.stage.addEventListener('pointercancel', this.onUp)
    this.stage.addEventListener('pointerleave', this.onLeave)
    this.stage.addEventListener('wheel', this.onWheel, { passive: false })
    document.fonts.load('32px Habbo').then(() => { this.dirty = true })
  }

  stop () {
    cancelAnimationFrame(this.frameId)
    clearTimeout(this.biomeTimer)
    clearTimeout(this.terrainTimer)
    clearTimeout(this.structureTimer)
    this.stage.removeEventListener('pointerdown', this.onDown)
    this.stage.removeEventListener('pointermove', this.onMove)
    this.stage.removeEventListener('pointerup', this.onUp)
    this.stage.removeEventListener('pointercancel', this.onUp)
    this.stage.removeEventListener('pointerleave', this.onLeave)
    this.stage.removeEventListener('wheel', this.onWheel)
  }

  resize = () => {
    const rect = this.stage.getBoundingClientRect()
    const ratio = this.pixelRatio()
    const width = Math.max(1, Math.floor(rect.width * ratio))
    const height = Math.max(1, Math.floor(rect.height * ratio))
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    this.dirty = true
  }

  zoomIn () { this.setZoom(this.pxPerBlock * 1.25) }
  zoomOut () { this.setZoom(this.pxPerBlock / 1.25) }
  recenter () {
    this.panX = 0
    this.panZ = 0
    this.dirty = true
  }

  focusOn (x: number, z: number) {
    const self = this.live()?.self
    const scale = this.blockScale()
    const originX = self ? self.x : 0
    const originZ = self ? self.z : 0
    this.panX = -(x - originX) * scale
    this.panZ = -(z - originZ) * scale
    this.dirty = true
  }

  setSelectMode (enabled: boolean) {
    this.selectEnabled = enabled
    this.dragStart = null
    this.dragEnd = null
    if (!enabled) this.clearSelection()
    this.dirty = true
  }

  setSelectUnit (unit: SelectUnit) {
    if (this.selectUnit === unit) return
    this.selectUnit = unit
    if (this.selection) {
      this.selection = buildAreaSelection(
        unit,
        this.toUnit(this.selection.blockMin.x, this.selection.blockMin.z).x,
        this.toUnit(this.selection.blockMin.x, this.selection.blockMin.z).z,
        this.toUnit(this.selection.blockMax.x, this.selection.blockMax.z).x,
        this.toUnit(this.selection.blockMax.x, this.selection.blockMax.z).z
      )
      this.emitSelection()
    }
    this.dirty = true
  }

  clearSelection () {
    this.selection = null
    this.dragStart = null
    this.dragEnd = null
    this.emitSelection()
    this.dirty = true
  }

  onSelectionChange (handler: (selection: AreaSelection | null) => void) {
    this.onSelection = handler
  }

  onHoverChange (handler: (hover: HoverCoords | null) => void) {
    this.onHover = handler
  }

  private emitSelection () {
    this.onSelection?.(this.selection)
  }

  private setHover (next: HoverCoords | null, sticky = false) {
    const prev = this.hover
    if (!next) {
      if (!prev && !this.hoverSticky) return
      this.hover = null
      this.hoverSticky = false
      this.onHover?.(null)
      return
    }
    if (prev && prev.x === next.x && prev.z === next.z && this.hoverSticky === sticky) return
    this.hover = next
    this.hoverSticky = sticky
    this.onHover?.(next)
  }

  private hoverFromEvent (event: PointerEvent) {
    if ((event.target as Element).closest?.('.map-tools, .map-chat, .map-area, .map-structures, .map-left-panels, button, input, form')) {
      if (event.pointerType !== 'touch') {
        this.setHover(null)
        this.setFocusHover(null)
      }
      return
    }
    const world = this.screenToWorld(event.clientX, event.clientY)
    const x = Math.floor(world.x)
    const z = Math.floor(world.z)
    this.setHover(
      { x, z, cx: Math.floor(x / CHUNK), cz: Math.floor(z / CHUNK) },
      event.pointerType === 'touch'
    )
    if (event.pointerType !== 'touch') this.setFocusHover(this.hitFocus(event)?.key ?? null)
  }

  private setFocusHover (key: string | null) {
    if (this.hoveredFocusKey === key) return
    this.hoveredFocusKey = key
    this.stage.style.cursor = key ? 'pointer' : ''
    this.dirty = true
  }

  private onLeave = () => {
    if (!this.active()) return
    // Touch taps should keep the last coords; mouse leaving clears them.
    this.setFocusHover(null)
    if (this.hoverSticky) return
    this.setHover(null)
  }

  private toUnit (worldX: number, worldZ: number) {
    if (this.selectUnit === 'chunk') {
      return { x: Math.floor(worldX / CHUNK), z: Math.floor(worldZ / CHUNK) }
    }
    return { x: Math.floor(worldX), z: Math.floor(worldZ) }
  }

  private liveSelection (): AreaSelection | null {
    if (this.dragStart && this.dragEnd) {
      return buildAreaSelection(
        this.selectUnit,
        this.dragStart.x,
        this.dragStart.z,
        this.dragEnd.x,
        this.dragEnd.z
      )
    }
    return this.selection
  }

  private pixelRatio () {
    return Math.min(window.devicePixelRatio || 1, 2)
  }

  private blockScale () {
    return this.pxPerBlock * this.pixelRatio()
  }

  private setZoom (next: number) {
    const clamped = Math.min(28, Math.max(0.08, next))
    if (clamped === this.pxPerBlock) return
    const factor = clamped / this.pxPerBlock
    this.panX *= factor
    this.panZ *= factor
    this.pxPerBlock = clamped
    this.dirty = true
  }

  private worldToScreen (x: number, z: number, self: Pose | null) {
    const scale = this.blockScale()
    return {
      sx: this.canvas.width / 2 + this.panX + (x - (self ? self.x : 0)) * scale,
      sy: this.canvas.height / 2 + this.panZ + (z - (self ? self.z : 0)) * scale
    }
  }

  private screenToWorld (clientX: number, clientY: number) {
    const rect = this.stage.getBoundingClientRect()
    const ratio = this.pixelRatio()
    const sx = (clientX - rect.left) * ratio
    const sy = (clientY - rect.top) * ratio
    const self = this.live()?.self || null
    const scale = this.blockScale()
    const originX = self ? self.x : 0
    const originZ = self ? self.z : 0
    return {
      x: originX + (sx - this.canvas.width / 2 - this.panX) / scale,
      z: originZ + (sy - this.canvas.height / 2 - this.panZ) / scale
    }
  }

  private onDown = (event: PointerEvent) => {
    if (!this.active()) return
    if ((event.target as Element).closest?.('.map-tools, .map-chat, .map-area, .map-structures, .map-left-panels, button, input, form')) return
    this.stage.setPointerCapture(event.pointerId)
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (this.pointers.size === 1) {
      this.pointerOrigin = { x: event.clientX, y: event.clientY, id: event.pointerId }
      this.pointerDragged = false
    }
    this.hoverFromEvent(event)
    if (this.selectEnabled && this.pointers.size === 1) {
      const world = this.screenToWorld(event.clientX, event.clientY)
      const unit = this.toUnit(world.x, world.z)
      this.dragStart = unit
      this.dragEnd = unit
      this.dirty = true
    }
    if (this.pointers.size === 2) {
      this.dragStart = null
      this.dragEnd = null
      this.pointerDragged = true
      const [a, b] = [...this.pointers.values()]
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: this.pxPerBlock }
    }
  }

  private onMove = (event: PointerEvent) => {
    if (!this.active()) return
    const previous = this.pointers.get(event.pointerId)
    if (!previous) {
      this.hoverFromEvent(event)
      return
    }
    const next = { x: event.clientX, y: event.clientY }
    this.pointers.set(event.pointerId, next)
    if (
      this.pointerOrigin &&
      this.pointerOrigin.id === event.pointerId &&
      Math.hypot(next.x - this.pointerOrigin.x, next.y - this.pointerOrigin.y) > 10
    ) {
      this.pointerDragged = true
    }
    const ratio = this.pixelRatio()
    if (this.pointers.size === 1) {
      if (this.selectEnabled && this.dragStart) {
        const world = this.screenToWorld(event.clientX, event.clientY)
        this.dragEnd = this.toUnit(world.x, world.z)
        this.onSelection?.(this.liveSelection())
        this.hoverFromEvent(event)
        this.dirty = true
        return
      }
      this.panX += (next.x - previous.x) * ratio
      this.panZ += (next.y - previous.y) * ratio
      this.hoverFromEvent(event)
      this.dirty = true
      return
    }
    if (this.pointers.size === 2 && this.pinch) {
      const [a, b] = [...this.pointers.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
      this.setZoom(this.pinch.scale * (dist / this.pinch.dist))
    }
  }

  private onUp = (event: PointerEvent) => {
    const finishing = this.pointers.has(event.pointerId) && this.pointers.size === 1
    const wasTap = finishing && this.pointerOrigin?.id === event.pointerId && !this.pointerDragged
    if (wasTap && this.tryFocusEdge(event)) {
      this.dragStart = null
      this.dragEnd = null
    } else if (wasTap && !this.selectEnabled) {
      const world = this.screenToWorld(event.clientX, event.clientY)
      this.pointClickCb?.({ x: Math.floor(world.x), z: Math.floor(world.z) })
    } else if (this.selectEnabled && this.dragStart && this.dragEnd && finishing) {
      this.selection = buildAreaSelection(
        this.selectUnit,
        this.dragStart.x,
        this.dragStart.z,
        this.dragEnd.x,
        this.dragEnd.z
      )
      this.emitSelection()
      this.dragStart = null
      this.dragEnd = null
      this.dirty = true
    }
    this.pointers.delete(event.pointerId)
    if (this.pointers.size < 2) this.pinch = null
    if (this.pointerOrigin?.id === event.pointerId) this.pointerOrigin = null
  }

  private tryFocusEdge (event: PointerEvent) {
    const hit = this.hitFocus(event)
    if (!hit) return false
    this.focusOn(hit.x, hit.z)
    return true
  }

  private hitFocus (event: PointerEvent) {
    const point = this.clientToCanvas(event.clientX, event.clientY)
    for (let i = this.focusHits.length - 1; i >= 0; i--) {
      const hit = this.focusHits[i]
      const inPin = Math.hypot(point.x - hit.sx, point.y - hit.sy) <= hit.r
      const label = hit.label
      const inLabel =
        point.x >= label.x &&
        point.x <= label.x + label.w &&
        point.y >= label.y &&
        point.y <= label.y + label.h
      if (inPin || inLabel) return hit
    }
    return null
  }

  private clientToCanvas (clientX: number, clientY: number) {
    const rect = this.stage.getBoundingClientRect()
    const ratio = this.pixelRatio()
    return {
      x: (clientX - rect.left) * ratio,
      y: (clientY - rect.top) * ratio
    }
  }

  private pushFocusHit (
    key: string,
    worldX: number,
    worldZ: number,
    pin: { sx: number; sy: number; radius: number },
    label: { x: number; y: number; w: number; h: number },
    ratio: number
  ) {
    this.focusHits.push({
      key,
      x: worldX,
      z: worldZ,
      sx: pin.sx,
      sy: pin.sy,
      r: pin.radius + 10 * ratio,
      label
    })
  }

  private onWheel = (event: WheelEvent) => {
    if (!this.active()) return
    if ((event.target as Element).closest?.('.map-chat, .map-area, input')) return
    event.preventDefault()
    this.setZoom(this.pxPerBlock * (event.deltaY > 0 ? 1 / 1.1 : 1.1))
  }

  private draw () {
    if (!this.dirty && !this.active()) return
    this.dirty = false
    if (!this.active()) return
    const ctx = this.canvas.getContext('2d')
    if (!ctx) return
    const state = this.live()
    const self = state?.self || null
    const width = this.canvas.width
    const height = this.canvas.height
    const origin = this.worldToScreen(self ? self.x : 0, self ? self.z : 0, self)
    const scale = this.blockScale()
    const bounds = {
      left: (self ? self.x : 0) + (0 - origin.sx) / scale,
      right: (self ? self.x : 0) + (width - origin.sx) / scale,
      top: (self ? self.z : 0) + (0 - origin.sy) / scale,
      bottom: (self ? self.z : 0) + (height - origin.sy) / scale
    }
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = cssColor('--md-sys-color-surface-container-low', '#181d19')
    ctx.fillRect(0, 0, width, height)
    this.drawBiomes(ctx, state, self, scale)
    this.drawTerrain(ctx, state, self, scale)
    this.scheduleBiomes(state, bounds)
    this.scheduleTerrain(state, bounds)
    this.scheduleStructures(state, bounds)
    const ratio = this.pixelRatio()
    ctx.lineWidth = ratio
    ctx.strokeStyle = cssColor('--md-sys-color-outline-variant', '#3e4941')
    ctx.globalAlpha = this.biomeTile ? 0.22 : 0.45
    if (16 * scale >= 4 * ratio) {
      ctx.beginPath()
      for (let x = Math.floor(bounds.left / 16) * 16; x <= bounds.right; x += 16) {
        const sx = this.worldToScreen(x, 0, self).sx
        ctx.moveTo(sx, 0)
        ctx.lineTo(sx, height)
      }
      for (let z = Math.floor(bounds.top / 16) * 16; z <= bounds.bottom; z += 16) {
        const sy = this.worldToScreen(0, z, self).sy
        ctx.moveTo(0, sy)
        ctx.lineTo(width, sy)
      }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    if (this.showSim()) this.drawSim(ctx, self, ratio, bounds)
    this.focusHits = []
    const rulerBand = this.showLabels() ? this.measureRulerBand(ctx, ratio, bounds) : 0
    this.drawSelection(ctx, self, ratio)
    this.drawStructures(ctx, state, self, ratio)
    this.drawBotPathAndHome(ctx, state, self, ratio)
    this.drawPins(ctx, state, self, ratio, width, height, rulerBand)
    if (this.showLabels()) this.drawGridLabels(ctx, self, ratio, bounds, width, height, rulerBand)
    this.drawOffscreenIndicators(ctx, state, self, ratio, width, height, rulerBand)
  }

  private labelStep (scale: number, ratio: number) {
    const minPx = 72 * ratio
    const steps = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192]
    for (const step of steps) {
      if (step * scale >= minPx) return step
    }
    return steps[steps.length - 1]
  }

  private measureRulerBand (ctx: CanvasRenderingContext2D, ratio: number, bounds: Bounds) {
    const scale = this.blockScale()
    const step = this.labelStep(scale, ratio)
    const fontPx = Math.max(18, Math.round(20 * ratio))
    const tick = Math.max(4, Math.round(5 * ratio))
    const pad = Math.max(5, Math.round(5 * ratio))
    ctx.font = `${fontPx}px Habbo, monospace`
    let maxLabelW = ctx.measureText('0').width
    const startZ = Math.floor(bounds.top / step) * step
    for (let z = startZ; z <= bounds.bottom + step; z += step) {
      maxLabelW = Math.max(maxLabelW, ctx.measureText(String(z)).width)
    }
    return Math.max(
      Math.round(fontPx + 12 * ratio),
      Math.round(maxLabelW + pad * 2 + tick)
    )
  }

  private drawGridLabels (
    ctx: CanvasRenderingContext2D,
    self: Pose | null,
    ratio: number,
    bounds: Bounds,
    width: number,
    height: number,
    band: number
  ) {
    const scale = this.blockScale()
    const step = this.labelStep(scale, ratio)
    const fontPx = Math.max(18, Math.round(20 * ratio))
    const tick = Math.max(4, Math.round(5 * ratio))
    const pad = Math.max(5, Math.round(5 * ratio))

    ctx.font = `${fontPx}px Habbo, monospace`
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'

    ctx.fillStyle = 'rgba(8, 12, 10, 0.55)'
    ctx.fillRect(0, 0, width, band)
    ctx.fillRect(0, band, band, height - band)

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)'
    ctx.lineWidth = Math.max(1, ratio)
    ctx.beginPath()
    ctx.moveTo(0, band + 0.5)
    ctx.lineTo(width, band + 0.5)
    ctx.moveTo(band + 0.5, 0)
    ctx.lineTo(band + 0.5, height)
    ctx.stroke()

    ctx.lineWidth = Math.max(3, Math.round(fontPx / 8))

    const startX = Math.floor(bounds.left / step) * step
    for (let x = startX; x <= bounds.right + step; x += step) {
      const sx = this.worldToScreen(x, 0, self).sx
      if (sx < band - 8 || sx > width + 8) continue
      ctx.beginPath()
      ctx.moveTo(Math.round(sx) + 0.5, band)
      ctx.lineTo(Math.round(sx) + 0.5, band - tick)
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()
      const label = String(x)
      const tw = ctx.measureText(label).width
      const tx = Math.round(sx - tw / 2)
      if (tx < band + pad || tx + tw > width - pad) continue
      const ty = Math.round(band / 2)
      ctx.strokeStyle = '#111111'
      ctx.strokeText(label, tx, ty)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(label, tx, ty)
    }

    const startZ = Math.floor(bounds.top / step) * step
    for (let z = startZ; z <= bounds.bottom + step; z += step) {
      const sy = this.worldToScreen(0, z, self).sy
      if (sy < band + fontPx / 2 || sy > height - fontPx / 2) continue
      ctx.beginPath()
      ctx.moveTo(band, Math.round(sy) + 0.5)
      ctx.lineTo(band - tick, Math.round(sy) + 0.5)
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()
      const label = String(z)
      const tw = ctx.measureText(label).width
      const tx = Math.round(band - pad - tw)
      const ty = Math.round(sy)
      ctx.strokeStyle = '#111111'
      ctx.strokeText(label, Math.max(pad, tx), ty)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(label, Math.max(pad, tx), ty)
    }
  }

  private drawSelection (ctx: CanvasRenderingContext2D, self: Pose | null, ratio: number) {
    const selection = this.liveSelection()
    if (!selection) return
    const a = this.worldToScreen(selection.blockMin.x, selection.blockMin.z, self)
    const b = this.worldToScreen(selection.blockMax.x + 1, selection.blockMax.z + 1, self)
    const x = Math.min(a.sx, b.sx)
    const y = Math.min(a.sy, b.sy)
    const w = Math.abs(b.sx - a.sx)
    const h = Math.abs(b.sy - a.sy)
    ctx.fillStyle = 'rgba(164, 244, 193, 0.22)'
    ctx.fillRect(x, y, w, h)
    ctx.lineCap = 'square'
    ctx.strokeStyle = '#111111'
    ctx.lineWidth = Math.max(4, ratio * 3)
    ctx.strokeRect(x + 0.5, y + 0.5, w, h)
    ctx.strokeStyle = '#a4f4c1'
    ctx.lineWidth = Math.max(2, ratio * 1.5)
    ctx.strokeRect(x + 0.5, y + 0.5, w, h)
  }

  private drawSim (ctx: CanvasRenderingContext2D, self: Pose | null, ratio: number, view: Bounds) {
    const state = this.live()
    if (!self || state?.chunkRadius == null) return
    const radius = state.chunkRadius
    const cx = Math.floor(self.x / 16)
    const cz = Math.floor(self.z / 16)
    const inside = (dx: number, dz: number) => Math.abs(dx) + Math.abs(dz) <= radius
    const grid: number[][] = []
    const edge: number[][] = []
    for (let dz = -radius; dz <= radius; dz++) {
      const span = radius - Math.abs(dz)
      for (let dx = -span; dx <= span; dx++) {
        const x0 = (cx + dx) * 16
        const z0 = (cz + dz) * 16
        if (x0 + 16 < view.left || x0 > view.right || z0 + 16 < view.top || z0 > view.bottom) continue
        const x1 = x0 + 16
        const z1 = z0 + 16
        const side = (ndx: number, ndz: number, ax: number, az: number, bx: number, bz: number) => {
          (inside(ndx, ndz) ? grid : edge).push([ax, az, bx, bz])
        }
        side(dx, dz - 1, x0, z0, x1, z0)
        side(dx, dz + 1, x0, z1, x1, z1)
        side(dx - 1, dz, x0, z0, x0, z1)
        side(dx + 1, dz, x1, z0, x1, z1)
      }
    }
    this.strokeLines(ctx, self, grid, Math.max(4, ratio * 3), Math.max(2, ratio * 1.5))
    this.strokeLines(ctx, self, edge, Math.max(7, ratio * 5), Math.max(4, ratio * 3))
  }

  private strokeLines (ctx: CanvasRenderingContext2D, self: Pose | null, segments: number[][], halo: number, core: number) {
    if (!segments.length) return
    ctx.beginPath()
    for (const [ax, az, bx, bz] of segments) {
      const from = this.worldToScreen(ax, az, self)
      const to = this.worldToScreen(bx, bz, self)
      ctx.moveTo(Math.round(from.sx) + 0.5, Math.round(from.sy) + 0.5)
      ctx.lineTo(Math.round(to.sx) + 0.5, Math.round(to.sy) + 0.5)
    }
    ctx.lineCap = 'square'
    ctx.strokeStyle = '#111111'
    ctx.lineWidth = halo
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = core
    ctx.stroke()
  }

  private frameMargins (width: number, height: number, ratio: number, rulerBand = 0, stackPad = 0) {
    const edge = Math.max(28 * ratio, stackPad)
    const tools = 72 * ratio
    const inset = rulerBand > 0 ? rulerBand + 12 * ratio : edge
    const side = Math.max(inset, stackPad)
    return {
      left: side,
      top: side,
      right: Math.max(side + 8, width - tools),
      bottom: Math.max(side + 8, height - edge)
    }
  }

  /** Pin at the anchor, name to the right — rigid row, vertically middle-aligned. */
  private layoutPinLabel (
    ctx: CanvasRenderingContext2D,
    anchor: { sx: number; sy: number },
    label: string,
    fontPx: number,
    ratio: number
  ) {
    const step = 2 * Math.max(1, ratio)
    const pinRadius = (8 * step) / 2
    const gap = Math.max(4, Math.round(fontPx * 0.3))
    return {
      pin: { sx: anchor.sx, sy: anchor.sy },
      pinRadius,
      labelX: Math.round(anchor.sx + pinRadius + gap),
      labelY: Math.round(anchor.sy - fontPx / 2),
      stackPad: Math.max(pinRadius, fontPx / 2) + 8 * ratio
    }
  }

  private clampToFrame (sx: number, sy: number, frame: { left: number; right: number; top: number; bottom: number }, width: number, height: number) {
    const { left, right, top, bottom } = frame
    if (sx >= left && sx <= right && sy >= top && sy <= bottom) return null
    const cx = width / 2
    const cy = height / 2
    const dx = sx - cx
    const dy = sy - cy
    if (dx === 0 && dy === 0) return { sx: cx, sy: top }
    const candidates = [
      dx !== 0 ? (left - cx) / dx : Infinity,
      dx !== 0 ? (right - cx) / dx : Infinity,
      dy !== 0 ? (top - cy) / dy : Infinity,
      dy !== 0 ? (bottom - cy) / dy : Infinity
    ]
    let best = Infinity
    for (const t of candidates) {
      if (!(t > 0) || !Number.isFinite(t)) continue
      const x = cx + dx * t
      const y = cy + dy * t
      if (x >= left - 0.5 && x <= right + 0.5 && y >= top - 0.5 && y <= bottom + 0.5 && t < best) {
        best = t
      }
    }
    if (!Number.isFinite(best)) {
      return {
        sx: Math.min(right, Math.max(left, sx)),
        sy: Math.min(bottom, Math.max(top, sy))
      }
    }
    return { sx: cx + dx * best, sy: cy + dy * best }
  }

  private drawOffscreenIndicators (
    ctx: CanvasRenderingContext2D,
    state: DashState | null,
    self: Pose | null,
    ratio: number,
    width: number,
    height: number,
    rulerBand: number
  ) {
    const fontPx = 28 * Math.max(1, ratio)
    const sample = this.layoutPinLabel(ctx, { sx: 0, sy: 0 }, 'Player', fontPx, ratio)
    const frame = this.frameMargins(width, height, ratio, rulerBand, sample.stackPad)

    const drawEdge = (
      key: string,
      worldX: number,
      worldZ: number,
      color: string,
      hidden: boolean,
      label: string
    ) => {
      const point = this.worldToScreen(worldX, worldZ, self)
      const edge = this.clampToFrame(point.sx, point.sy, frame, width, height)
      if (!edge) return
      const hovered = this.hoveredFocusKey === key
      const layout = this.layoutPinLabel(ctx, edge, label, fontPx, ratio)
      const pin = this.drawPin(ctx, layout.pin, color, hidden, ratio, hovered)
      const plate = this.drawNameplate(ctx, label, layout.labelX, layout.labelY, fontPx, hovered)
      this.pushFocusHit(key, worldX, worldZ, pin, plate, ratio)
    }

    for (const player of state?.players || []) {
      if (player.self || !player.hasPosition) continue
      drawEdge(
        'player:' + player.id,
        player.x,
        player.z,
        player.color || '#89d7a6',
        player.hidden,
        player.hidden ? (player.name || 'Player') + ' hidden' : (player.name || 'Player')
      )
    }

    if (self) {
      drawEdge(
        'self',
        self.x,
        self.z,
        cssColor('--md-sys-color-primary', '#89d7a6'),
        false,
        state?.username || 'You'
      )
    }
  }

  private drawPins (
    ctx: CanvasRenderingContext2D,
    state: DashState | null,
    self: Pose | null,
    ratio: number,
    width: number,
    height: number,
    rulerBand: number
  ) {
    const fontPx = 32 * Math.max(1, ratio)
    this.drawNameplate(ctx, 'N', Math.round(width / 2 - this.textWidth(ctx, 'N', fontPx) / 2), Math.round(10 * ratio), fontPx)
    const sample = this.layoutPinLabel(ctx, { sx: 0, sy: 0 }, 'Player', fontPx, ratio)
    const frame = this.frameMargins(width, height, ratio, rulerBand, sample.stackPad)
    for (const player of state?.players || []) {
      if (player.self || !player.hasPosition) continue
      const point = this.worldToScreen(player.x, player.z, self)
      if (this.clampToFrame(point.sx, point.sy, frame, width, height)) continue
      const key = 'player:' + player.id
      const hovered = this.hoveredFocusKey === key
      const label = player.hidden ? (player.name || 'Player') + ' hidden' : (player.name || 'Player')
      const layout = this.layoutPinLabel(ctx, point, label, fontPx, ratio)
      const pin = this.drawPin(ctx, layout.pin, player.color || '#89d7a6', player.hidden, ratio, hovered)
      const plate = this.drawNameplate(ctx, label, layout.labelX, layout.labelY, fontPx, hovered)
      this.pushFocusHit(key, player.x, player.z, pin, plate, ratio)
    }
    if (!self) return
    const here = this.worldToScreen(self.x, self.z, self)
    if (this.clampToFrame(here.sx, here.sy, frame, width, height)) return
    const yaw = (self.yaw * Math.PI) / 180
    const nose = 16 * ratio
    const hovered = this.hoveredFocusKey === 'self'
    const selfLabel = state?.username || 'You'
    const layout = this.layoutPinLabel(ctx, here, selfLabel, fontPx, ratio)
    const pin = this.drawPin(ctx, layout.pin, cssColor('--md-sys-color-primary', '#89d7a6'), false, ratio, hovered)
    ctx.lineCap = 'round'
    ctx.strokeStyle = '#141414'
    ctx.lineWidth = Math.max(4, ratio * 3)
    ctx.beginPath()
    ctx.moveTo(pin.sx, pin.sy)
    ctx.lineTo(pin.sx + Math.sin(-yaw) * nose, pin.sy + Math.cos(yaw) * nose)
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = Math.max(2, ratio * 1.5)
    ctx.stroke()
    const plate = this.drawNameplate(ctx, selfLabel, layout.labelX, layout.labelY, fontPx, hovered)
    this.pushFocusHit('self', self.x, self.z, pin, plate, ratio)
  }

  private textWidth (ctx: CanvasRenderingContext2D, text: string, px: number) {
    ctx.font = `${px}px Habbo, monospace`
    ctx.textBaseline = 'top'
    return ctx.measureText(text).width
  }

  private drawNameplate (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    px: number,
    hovered = false
  ) {
    const width = this.textWidth(ctx, text, px)
    const pad = Math.max(3, Math.round(px / 6))
    const plate = { x: x - pad, y: y - pad, w: width + pad * 2, h: px + pad * 2 }
    ctx.font = `${px}px Habbo, monospace`
    ctx.textBaseline = 'top'
    ctx.lineJoin = 'round'
    ctx.lineWidth = Math.max(3, Math.round(px / 10))
    ctx.strokeStyle = hovered ? '#ffffff' : '#111111'
    ctx.strokeText(text, x, y)
    ctx.fillStyle = hovered ? cssColor('--md-sys-color-primary', '#a4f4c1') : '#ffffff'
    ctx.fillText(text, x, y)
    return plate
  }

  private drawPin (
    ctx: CanvasRenderingContext2D,
    point: { sx: number; sy: number },
    color: string,
    hidden: boolean,
    ratio: number,
    hovered = false
  ) {
    const step = 2 * Math.max(1, ratio)
    const sx = Math.round(point.sx)
    const sy = Math.round(point.sy)
    const span = 8 * step
    const originX = Math.round(sx - span / 2)
    const originY = Math.round(sy - span / 2)
    if (hovered) {
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = Math.max(2, ratio)
      ctx.strokeRect(originX - step, originY - step, span + step * 2, span + step * 2)
    }
    drawPixelPin(ctx, originX, originY, color, hidden, step)
    return { sx, sy, radius: span / 2 }
  }

  private drawBiomes (ctx: CanvasRenderingContext2D, state: DashState | null, self: Pose | null, blockPx: number) {
    const tile = this.biomeTile
    if (!tile || !state) return
    if (tile.seed !== state.seed || tile.dim !== (state.dimension || 'overworld')) {
      this.biomeTile = null
      return
    }
    const origin = this.worldToScreen(tile.x, tile.z, self)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(tile.canvas, origin.sx, origin.sy, tile.sx * tile.step * blockPx, tile.sz * tile.step * blockPx)
  }

  private drawTerrain (ctx: CanvasRenderingContext2D, state: DashState | null, self: Pose | null, blockPx: number) {
    const tile = this.terrainTile
    if (!tile || !state) return
    if (tile.dimension !== state.dimension) {
      this.terrainTile = null
      return
    }
    const origin = this.worldToScreen(tile.cx * 16, tile.cz * 16, self)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(tile.canvas, origin.sx, origin.sy, tile.sx * 16 * blockPx, tile.sz * 16 * blockPx)
  }

  private drawBotPathAndHome (
    ctx: CanvasRenderingContext2D,
    state: DashState | null,
    self: Pose | null,
    ratio: number
  ) {
    const path = state?.botAction?.path || []
    if (path.length && self) {
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      const start = this.worldToScreen(self.x, self.z, self)
      ctx.moveTo(start.sx, start.sy)
      for (const wp of path) {
        const pt = this.worldToScreen(wp.x + 0.5, wp.z + 0.5, self)
        ctx.lineTo(pt.sx, pt.sy)
      }
      ctx.strokeStyle = '#111111'
      ctx.lineWidth = Math.max(5, ratio * 3.5)
      ctx.stroke()
      ctx.strokeStyle = '#a4f4c1'
      ctx.lineWidth = Math.max(2.5, ratio * 2)
      ctx.stroke()
      ctx.restore()
    }
    const home = state?.settings?.home
    if (home && home.dimension === (state?.dimension || 'overworld')) {
      const pt = this.worldToScreen(home.x + 0.5, home.z + 0.5, self)
      const r = Math.max(6, 7 * ratio)
      ctx.save()
      ctx.fillStyle = '#ffd54f'
      ctx.strokeStyle = '#111111'
      ctx.lineWidth = Math.max(2, ratio * 1.5)
      ctx.beginPath()
      ctx.moveTo(pt.sx, pt.sy - r)
      ctx.lineTo(pt.sx + r, pt.sy)
      ctx.lineTo(pt.sx, pt.sy + r)
      ctx.lineTo(pt.sx - r, pt.sy)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      this.drawNameplate(ctx, 'Home', Math.round(pt.sx + r + 5 * ratio), Math.round(pt.sy - 10 * ratio), Math.max(18, Math.round(22 * ratio)))
      ctx.restore()
    }
  }

  private scheduleBiomes (state: DashState | null, bounds: Bounds) {
    const seed = state?.seed
    const dim = state?.dimension || 'overworld'
    if (!seed || seed === '0') {
      this.biomeTile = null
      return
    }
    const span = Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top, 1)
    let scale = 256
    for (const step of [4, 16, 64, 256]) {
      if (span / step <= 200) {
        scale = step
        break
      }
    }
    const x = Math.floor(bounds.left / scale) * scale
    const z = Math.floor(bounds.top / scale) * scale
    const sx = Math.max(1, Math.min(256, Math.ceil((bounds.right - x) / scale) + 1))
    const sz = Math.max(1, Math.min(256, Math.ceil((bounds.bottom - z) / scale) + 1))
    const key = [activeBot(), seed, dim, x, z, sx, sz, scale].join(':')
    if (key === this.biomeKey) return
    this.biomeKey = key
    clearTimeout(this.biomeTimer)
    this.biomeTimer = window.setTimeout(() => { void this.requestBiomes({ x, z, sx, sz, scale, seed, dim }) }, 200)
  }

  private async requestBiomes (job: { x: number; z: number; sx: number; sz: number; scale: number; seed: string; dim: string }) {
    const id = ++this.biomeRequest
    const params = new URLSearchParams({ x: String(job.x), z: String(job.z), sx: String(job.sx), sz: String(job.sz), scale: String(job.scale) })
    appendAuthParams(params)
    const res = await fetch('/api/biomes?' + params).catch(() => null)
    if (!res || id !== this.biomeRequest || res.status === 204 || !res.ok) return
    const buf = await res.arrayBuffer()
    if (id !== this.biomeRequest || buf.byteLength < 24) return
    const view = new DataView(buf)
    const sx = view.getInt32(12, true)
    const sz = view.getInt32(16, true)
    if (sx < 1 || sz < 1 || 24 + sx * sz * 3 > buf.byteLength) return
    const rgb = new Uint8Array(buf, 24, sx * sz * 3)
    const sheet = document.createElement('canvas')
    sheet.width = sx
    sheet.height = sz
    const ictx = sheet.getContext('2d')!
    const image = ictx.createImageData(sx, sz)
    for (let i = 0, p = 0; i < sx * sz; i++, p += 3) {
      image.data[i * 4] = rgb[p]
      image.data[i * 4 + 1] = rgb[p + 1]
      image.data[i * 4 + 2] = rgb[p + 2]
      image.data[i * 4 + 3] = 255
    }
    ictx.putImageData(image, 0, 0)
    this.biomeTile = {
      x: view.getInt32(0, true),
      z: view.getInt32(4, true),
      step: view.getInt32(8, true),
      sx,
      sz,
      seed: job.seed,
      dim: job.dim,
      canvas: sheet
    }
    this.dirty = true
  }

  private drawStructures (
    ctx: CanvasRenderingContext2D,
    state: DashState | null,
    self: Pose | null,
    ratio: number
  ) {
    if (!this.showStructures) return
    const tile = this.structureTile
    if (!tile || !state) return
    if (tile.seed !== state.seed || tile.dim !== (state.dimension || 'overworld')) {
      this.structureTile = null
      return
    }
    const showLabels = this.pxPerBlock >= 0.4
    const fontPx = Math.max(20, Math.round(24 * ratio))
    const mark = Math.max(8, Math.round(10 * ratio))
    ctx.textBaseline = 'top'
    ctx.lineJoin = 'round'
    for (const hit of tile.hits) {
      const meta = STRUCTURE_META[hit.type]
      if (!meta || this.structureFilters[meta.key] === false) continue
      const point = this.worldToScreen(hit.x + 0.5, hit.z + 0.5, self)
      const sx = Math.round(point.sx)
      const sy = Math.round(point.sy)
      const key = 'struct:' + hit.type + ':' + hit.x + ':' + hit.z
      const hovered = this.hoveredFocusKey === key
      ctx.fillStyle = meta.color
      ctx.beginPath()
      ctx.moveTo(sx, sy - mark)
      ctx.lineTo(sx + mark, sy)
      ctx.lineTo(sx, sy + mark)
      ctx.lineTo(sx - mark, sy)
      ctx.closePath()
      ctx.fill()
      if (hovered) {
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = Math.max(3, ratio * 2)
        ctx.stroke()
      }
      let plate = { x: sx - mark, y: sy - mark, w: mark * 2, h: mark * 2 }
      if (showLabels) {
        const label = meta.label
        const tw = this.textWidth(ctx, label, fontPx)
        const lx = Math.round(sx + mark + 6 * ratio)
        const ly = Math.round(sy - fontPx / 2)
        ctx.font = `${fontPx}px Habbo, monospace`
        ctx.lineWidth = Math.max(3, Math.round(fontPx / 10))
        ctx.strokeStyle = hovered ? '#ffffff' : '#111111'
        ctx.strokeText(label, lx, ly)
        ctx.fillStyle = hovered ? cssColor('--md-sys-color-primary', '#a4f4c1') : '#ffffff'
        ctx.fillText(label, lx, ly)
        plate = { x: lx - 2, y: ly - 2, w: tw + 4, h: fontPx + 4 }
      }
      this.pushFocusHit(key, hit.x, hit.z, { sx, sy, radius: mark }, plate, ratio)
    }
  }

  private scheduleStructures (state: DashState | null, bounds: Bounds) {
    if (!this.showStructures) return
    const seed = state?.seed
    const dim = state?.dimension || 'overworld'
    if (!seed || seed === '0') {
      this.structureTile = null
      return
    }
    const pad = 64
    let x = Math.floor(bounds.left) - pad
    let z = Math.floor(bounds.top) - pad
    let sx = Math.ceil(bounds.right - bounds.left) + pad * 2
    let sz = Math.ceil(bounds.bottom - bounds.top) + pad * 2
    if (sx > STRUCT_MAX_EDGE) {
      x += Math.floor((sx - STRUCT_MAX_EDGE) / 2)
      sx = STRUCT_MAX_EDGE
    }
    if (sz > STRUCT_MAX_EDGE) {
      z += Math.floor((sz - STRUCT_MAX_EDGE) / 2)
      sz = STRUCT_MAX_EDGE
    }
    sx = Math.max(1, sx)
    sz = Math.max(1, sz)
    const key = [activeBot(), seed, dim, x, z, sx, sz].join(':')
    if (key === this.structureKey) return
    this.structureKey = key
    clearTimeout(this.structureTimer)
    this.structureTimer = window.setTimeout(() => {
      void this.requestStructures({ x, z, sx, sz, seed, dim })
    }, 220)
  }

  private async requestStructures (job: {
    x: number
    z: number
    sx: number
    sz: number
    seed: string
    dim: string
  }) {
    const id = ++this.structureRequest
    const params = new URLSearchParams({
      x: String(job.x),
      z: String(job.z),
      sx: String(job.sx),
      sz: String(job.sz)
    })
    appendAuthParams(params)
    const res = await fetch('/api/structures?' + params).catch(() => null)
    if (!res || id !== this.structureRequest || res.status === 204 || !res.ok) return
    const buf = await res.arrayBuffer()
    if (id !== this.structureRequest || buf.byteLength < STRUCT_HEADER) return
    const view = new DataView(buf)
    const count = view.getInt32(20, true)
    if (count < 0 || STRUCT_HEADER + count * STRUCT_RECORD > buf.byteLength) return
    const bytes = new Uint8Array(buf)
    const hits: StructureHit[] = []
    for (let i = 0; i < count; i++) {
      const offset = STRUCT_HEADER + i * STRUCT_RECORD
      hits.push({
        type: bytes[offset],
        x: view.getInt32(offset + 1, true),
        z: view.getInt32(offset + 5, true)
      })
    }
    this.structureTile = {
      x: view.getInt32(0, true),
      z: view.getInt32(4, true),
      sx: view.getInt32(8, true),
      sz: view.getInt32(12, true),
      seed: job.seed,
      dim: job.dim,
      hits
    }
    this.dirty = true
  }

  private scheduleTerrain (state: DashState | null, bounds: Bounds) {
    if (!state || state.status === 'offline') return
    let cx0 = Math.floor(bounds.left / 16)
    let cz0 = Math.floor(bounds.top / 16)
    let cx1 = Math.floor(bounds.right / 16)
    let cz1 = Math.floor(bounds.bottom / 16)
    if (cx1 - cx0 + 1 > TERRAIN_CAP) {
      const mid = Math.floor((cx0 + cx1) / 2)
      cx0 = mid - Math.floor(TERRAIN_CAP / 2)
      cx1 = cx0 + TERRAIN_CAP - 1
    }
    if (cz1 - cz0 + 1 > TERRAIN_CAP) {
      const mid = Math.floor((cz0 + cz1) / 2)
      cz0 = mid - Math.floor(TERRAIN_CAP / 2)
      cz1 = cz0 + TERRAIN_CAP - 1
    }
    const sx = cx1 - cx0 + 1
    const sz = cz1 - cz0 + 1
    const key = [activeBot(), state.terrainRev || 0, state.dimension || '', this.showGlass ? 1 : 0, cx0, cz0, sx, sz].join(':')
    if (key === this.terrainKey) return
    this.terrainKey = key
    clearTimeout(this.terrainTimer)
    this.terrainTimer = window.setTimeout(() => { void this.requestTerrain(cx0, cz0, sx, sz) }, 80)
  }

  private async requestTerrain (cx: number, cz: number, sx: number, sz: number) {
    const id = ++this.terrainRequest
    const params = new URLSearchParams({ cx: String(cx), cz: String(cz), sx: String(sx), sz: String(sz) })
    if (!this.showGlass) params.set('glass', '0')
    appendAuthParams(params)
    const res = await fetch('/api/terrain?' + params).catch(() => null)
    if (!res || id !== this.terrainRequest || !res.ok) return
    const buf = await res.arrayBuffer()
    if (id !== this.terrainRequest || buf.byteLength < 16) return
    const view = new DataView(buf)
    const tileSx = view.getInt32(8, true)
    const tileSz = view.getInt32(12, true)
    if (tileSx < 1 || tileSz < 1) return
    const sheet = document.createElement('canvas')
    sheet.width = tileSx * 16
    sheet.height = tileSz * 16
    const ictx = sheet.getContext('2d')!
    const image = ictx.createImageData(sheet.width, sheet.height)
    const bytes = new Uint8Array(buf)
    let offset = 16
    for (let dz = 0; dz < tileSz; dz++) {
      for (let dx = 0; dx < tileSx; dx++) {
        if (offset >= bytes.length) return
        const present = bytes[offset++]
        if (!present) continue
        if (offset + 256 * 4 > bytes.length) return
        for (let z = 0; z < 16; z++) {
          for (let x = 0; x < 16; x++) {
            const pixel = ((dz * 16 + z) * sheet.width + (dx * 16 + x)) * 4
            image.data[pixel] = bytes[offset]
            image.data[pixel + 1] = bytes[offset + 1]
            image.data[pixel + 2] = bytes[offset + 2]
            image.data[pixel + 3] = bytes[offset + 3]
            offset += 4
          }
        }
      }
    }
    ictx.putImageData(image, 0, 0)
    this.terrainTile = {
      cx: view.getInt32(0, true),
      cz: view.getInt32(4, true),
      sx: tileSx,
      sz: tileSz,
      dimension: this.live()?.dimension || '',
      canvas: sheet
    }
    this.dirty = true
  }
}
