import * as THREE from 'three'
import { buildEntityMesh, entityPalette, entityTracerY } from './map3d-entities'
import type { MeshData, SectionCubeLite, WorkerReply } from './map3d-worker'
import { activeBot, token } from './store'
import type { DashState, EntityCategory, Player, Pose, WorldEntity } from './types'

export type SectionSize = 16 | 32 | 48 | 64 | 96 | 128
export type EntityFilters = Record<EntityCategory, boolean>
export type TracerCategory = 'player' | EntityCategory
export type TracerFilters = Record<TracerCategory, boolean>

export interface HoverInfo3D {
  x: number
  y: number
  z: number
  label: string
  kind: 'block' | 'entity'
  face?: number
  entity?: WorldEntity
  boxCenter?: [number, number, number]
  boxSize?: [number, number, number]
}

export interface SpawnAnchor {
  x: number
  y: number
  z: number
}

export interface ReplayTrail3D {
  color: number
  spawn: [number, number, number]
  points: Array<[number, number, number]>
}

export interface HotspotPin3D {
  x: number
  y: number
  z: number
  count: number
  maxCount: number
  label: string
}

export interface ReplayOverlay3D {
  sig: string
  entities: WorldEntity[]
  trails?: ReplayTrail3D[]
  anchor?: { x: number; y: number; z: number; dim?: string } | null
  deathPins?: Array<{ x: number; y: number; z: number; label: string }>
}

const EYE_HEIGHT = 1.62
const BODY_HEIGHT = 1.8
const BODY_WIDTH = 0.6
const ATLAS_TILES = 16
const TILE_PX = 16
const ATLAS_W = ATLAS_TILES * TILE_PX

export const SPAWN_MIN_RADIUS = 24

export function despawnRadiusForSim (chunkRadius: number | null | undefined): number {
  return chunkRadius != null && chunkRadius >= 6 ? 128 : 44
}

function createSphereCageGeometry (
  latAnglesDeg: number[] = [-60, -30, 0, 30, 60],
  meridians = 6,
  segs = 48
): THREE.BufferGeometry {
  const verts: number[] = []
  for (const deg of latAnglesDeg) {
    const phi = (deg * Math.PI) / 180
    const r = Math.cos(phi)
    const y = Math.sin(phi)
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2
      const a1 = ((i + 1) / segs) * Math.PI * 2
      verts.push(
        Math.cos(a0) * r, y, Math.sin(a0) * r,
        Math.cos(a1) * r, y, Math.sin(a1) * r
      )
    }
  }
  for (let m = 0; m < meridians; m++) {
    const theta = (m / meridians) * Math.PI
    const cosT = Math.cos(theta)
    const sinT = Math.sin(theta)
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2
      const a1 = ((i + 1) / segs) * Math.PI * 2
      const c0 = Math.cos(a0)
      const s0 = Math.sin(a0)
      const c1 = Math.cos(a1)
      const s1 = Math.sin(a1)
      verts.push(
        c0 * cosT, s0, c0 * sinT,
        c1 * cosT, s1, c1 * sinT
      )
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  return geo
}

const LAYER_EMPTY = 0
const LAYER_GLASS = 2
const LAYER_WATER = 3

function cssColor (name: string, fallback: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function hash2 (x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function createProceduralAtlas (): THREE.DataTexture {
  const data = new Uint8Array(ATLAS_W * TILE_PX * 4)

  const setPx = (tile: number, x: number, y: number, shade: number, alpha = 255) => {
    const idx = (y * ATLAS_W + tile * TILE_PX + x) * 4
    const v = Math.max(0, Math.min(255, Math.round(shade * 255)))
    data[idx] = v
    data[idx + 1] = v
    data[idx + 2] = v
    data[idx + 3] = alpha
  }

  for (let tile = 0; tile < ATLAS_TILES; tile++) {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = hash2(x, y, tile + 1)
        const edge = x === 0 || y === 0 || x === 15 || y === 15
        let shade = 0.92 + n * 0.08
        let alpha = 255

        switch (tile) {
          case 0: // stone
            shade = 0.84 + n * 0.16
            if ((x + y * 3) % 11 === 0) shade *= 0.88
            break
          case 1: { // bricks
            const mortar = y === 0 || y === 8 || (y < 8 ? x === 0 : x === 8)
            shade = mortar ? 0.68 : 0.88 + n * 0.12
            break
          }
          case 2: { // prismarine
            const crack = (x + y) % 7 === 0 || (x - y + 16) % 9 === 0
            shade = crack ? 0.74 + n * 0.08 : 0.86 + n * 0.14
            break
          }
          case 3: { // planks
            const seam = y % 4 === 0 || ((y >> 2) % 2 === 0 ? x === 0 : x === 8)
            shade = seam ? 0.68 : 0.86 + hash2(x >> 1, y, 31) * 0.14
            break
          }
          case 4: // log
            shade = (x % 3 === 0 ? 0.76 : 0.9) + n * 0.1
            break
          case 5: // glass
            if (edge) {
              shade = 1
              alpha = 235
            } else if ((x + y === 13 || x + y === 14 || x + y === 6) && x >= 3 && x <= 12) {
              shade = 1
              alpha = 165
            } else {
              shade = 0.92
              alpha = 52
            }
            break
          case 6: { // water
            const wave = ((x + y * 2) % 6 === 0)
            shade = wave ? 1 : 0.84 + n * 0.12
            alpha = wave ? 220 : 175
            break
          }
          case 7: { // leaves
            const gap = n < 0.24
            shade = gap ? 0.7 : 0.82 + n * 0.18
            alpha = gap ? 110 : 225
            break
          }
          case 8: // dirt_sand
            shade = 0.84 + n * 0.16
            break
          case 9: // grass_block
            shade = edge ? 0.84 : 0.86 + n * 0.14
            break
          case 10: { // ore
            const gem = (x >= 4 && x <= 6 && y >= 5 && y <= 7) || (x >= 10 && x <= 12 && y >= 9 && y <= 11)
            shade = gem ? 1 : 0.74 + n * 0.12
            break
          }
          case 11: // metal
            if (x === 0 || y === 15) shade = 1
            else if (x === 15 || y === 0) shade = 0.74
            else shade = 0.88 + n * 0.08
            break
          case 12: { // lamp
            const core = x >= 3 && x <= 12 && y >= 3 && y <= 12
            shade = edge ? 0.68 : core ? 0.95 + n * 0.05 : 0.82
            break
          }
          case 13: // wool
            shade = ((x + y) % 2 === 0 ? 0.92 : 0.97) + n * 0.03
            break
          case 14: { // obsidian
            const vein = (x * 3 + y * 5) % 13 === 0
            shade = vein ? 1 : 0.76 + n * 0.16
            break
          }
          case 15: { // container
            const latch = x >= 7 && x <= 8 && y >= 9 && y <= 11
            shade = latch ? 1 : edge ? 0.66 : 0.86 + n * 0.1
            break
          }
        }
        setPx(tile, x, y, shade, alpha)
      }
    }
  }

  const tex = new THREE.DataTexture(data, ATLAS_W, TILE_PX, THREE.RGBAFormat)
  tex.magFilter = THREE.NearestFilter
  tex.minFilter = THREE.NearestFilter
  tex.generateMipmaps = false
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

function cellIndex (size: number, x: number, y: number, z: number) {
  return y * size * size + z * size + x
}

function geometryFromData (data: MeshData | null): THREE.BufferGeometry | null {
  if (!data || !data.positions.length) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2))
  geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3))
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1))
  geometry.computeBoundingSphere()
  return geometry
}

function lookDirection (yawDeg: number, pitchDeg: number) {
  const yawRad = (yawDeg * Math.PI) / 180
  const pitchRad = (Math.max(-89, Math.min(89, pitchDeg)) * Math.PI) / 180
  const cosP = Math.cos(pitchRad)
  return {
    x: -Math.sin(yawRad) * cosP,
    y: -Math.sin(pitchRad),
    z: Math.cos(yawRad) * cosP
  }
}

function raycastVoxel (
  cube: SectionCubeLite,
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  maxDist: number,
  showGlass: boolean,
  showWater: boolean
): { x: number; y: number; z: number; name: string } | null {
  const step = 0.2
  for (let d = 0.25; d <= maxDist; d += step) {
    const bx = Math.floor(ox + dx * d)
    const by = Math.floor(oy + dy * d)
    const bz = Math.floor(oz + dz * d)
    const lx = bx - cube.ox
    const ly = by - cube.oy
    const lz = bz - cube.oz
    if (lx < 0 || ly < 0 || lz < 0 || lx >= cube.size || ly >= cube.size || lz >= cube.size) continue
    const idx = cellIndex(cube.size, lx, ly, lz)
    const layer = cube.meta[idx] & 0x07
    if (layer === LAYER_EMPTY) continue
    if (layer === LAYER_GLASS && !showGlass) continue
    if (layer === LAYER_WATER && !showWater) continue
    const nId = cube.nameIdx[idx]
    const name = nId > 0 ? (cube.names[nId - 1] || 'block') : 'block'
    return { x: bx, y: by, z: bz, name }
  }
  return null
}

export class WorldMap3D {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private orthoCamera: THREE.OrthographicCamera
  private orthoMode = false
  private atlas: THREE.DataTexture
  private worker: Worker
  private opaqueMesh: THREE.Mesh | null = null
  private glassMesh: THREE.Mesh | null = null
  private waterMesh: THREE.Mesh | null = null
  private markers = new THREE.Group()
  private entityGroup = new THREE.Group()
  private pathGroup = new THREE.Group()
  private spawnAreaGroup = new THREE.Group()
  private spawnInnerSphere: THREE.Group
  private spawnOuterSphere: THREE.Group
  private hitMeshes: THREE.Object3D[] = []
  private labelCache = new Map<string, { tex: THREE.CanvasTexture; mat: THREE.SpriteMaterial; sx: number; sy: number }>()
  private unitBox = new THREE.BoxGeometry(1, 1, 1)
  private sphereGeo = new THREE.SphereGeometry(0.14, 10, 10)
  private unitSphereGeo = new THREE.SphereGeometry(1, 32, 20)
  private unitCageGeo = createSphereCageGeometry()
  private spawnMaterials: THREE.Material[] = []
  private spawnShellMats: THREE.MeshBasicMaterial[] = []
  private spawnCageMats: THREE.LineBasicMaterial[] = []
  private spawnAreaOpacity = 0.3
  private spawnAnchor: SpawnAnchor | null = null
  private spawnPinGroup = new THREE.Group()
  private spawnPinLabel: THREE.Sprite | null = null
  private spawnPinLabelText = ''
  private spawnPinGeos: THREE.BufferGeometry[] = []
  private replayOverlay: ReplayOverlay3D | null = null
  private hotspotPins: HotspotPin3D[] = []
  private hotspotSig = ''
  private matCache = new Map<string, THREE.Material>()
  private hitProxyMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false })
  private hoverOutline: THREE.LineSegments
  private hoverFill: THREE.Mesh
  private selectedOutline: THREE.LineSegments
  private selectedFill: THREE.Mesh
  private selectedEntityId: string | null = null
  private entityBounds = new Map<string, { center: [number, number, number]; size: [number, number, number] }>()
  private gazeOutline: THREE.LineSegments
  private mineOutline: THREE.LineSegments
  private gazeLine: THREE.Line
  private tracerMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.78, depthTest: false })
  private raycaster = new THREE.Raycaster()
  private cube: SectionCubeLite | null = null
  private frameId = 0
  private dirty = true
  private cullFaces = true
  private showGlass = true
  private showWater = true
  private showEntities = true
  private showSpawnArea = false
  private entityFilters: EntityFilters = { hostile: true, aquatic: true, passive: true, item: true, other: true }
  private tracerFilters: TracerFilters = { player: false, hostile: false, aquatic: false, passive: false, item: false, other: false }
  private povMode = false
  private povYaw = 0
  private povPitch = 0
  private povLocalUntil = 0
  private povLastSend = 0
  private pointerLocked = false
  private povLookCb: ((yaw: number, pitch: number) => void) | null = null
  private povActionCb: ((button: number) => void) | null = null
  private pointerLockCb: ((locked: boolean) => void) | null = null
  private sectionSize: SectionSize = 32
  private sectionPlaceKey = ''
  private sectionRev = -1
  private placeTimer = 0
  private revTimer = 0
  private sectionRequest = 0
  private activeFullRequest = 0
  private activePreviewRequest = 0
  private hasFullSection = false
  private pendingRequests = new Map<number, { isPreview: boolean; rebuildOnly: boolean }>()
  private sectionRetryAt = 0
  private pendingX = 0
  private pendingY = 0
  private pendingZ = 0
  private yaw = Math.PI / 4
  private pitch = 0.55
  private distance = 28
  private panOffset = new THREE.Vector3(0, 0, 0)
  private target = new THREE.Vector3(0, 64, 0)
  private pointers = new Map<number, { x: number; y: number; startX: number; startY: number; button: number; shift: boolean }>()
  private multiGesture: { dist: number; scale: number; midX: number; midY: number } | null = null
  private hoverCb: ((info: HoverInfo3D | null) => void) | null = null
  private clickCb: ((info: HoverInfo3D) => void) | null = null
  private loadingCb: ((loading: boolean) => void) | null = null
  private isLoading = false
  private currentHover: HoverInfo3D | null = null
  private markerSig = ''

  constructor (
    private canvas: HTMLCanvasElement,
    private stage: HTMLElement,
    private live: () => DashState | null,
    private active: () => boolean
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance'
    })
    this.renderer.setClearColor(new THREE.Color(cssColor('--md-sys-color-surface-container-low', '#181d19')))
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 900)
    this.orthoCamera = new THREE.OrthographicCamera(-15, 15, 15, -15, 0.1, 1400)
    this.atlas = createProceduralAtlas()

    this.worker = new Worker(new URL('./map3d-worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      this.handleWorkerReply(event.data)
    }

    const sun = new THREE.DirectionalLight(0xffffff, 0.9)
    sun.position.set(0.45, 1, 0.25)
    this.scene.add(sun)
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.65))
    this.scene.add(this.markers)
    this.scene.add(this.entityGroup)
    this.scene.add(this.pathGroup)

    const buildSpawnSphere = (
      shellColor: number,
      shellOpacity: number,
      cageColor: number,
      cageOpacity: number,
      radius: number
    ) => {
      const shellMat = new THREE.MeshBasicMaterial({
        color: shellColor,
        transparent: true,
        opacity: shellOpacity,
        depthWrite: false,
        side: THREE.DoubleSide
      })
      const cageMat = new THREE.LineBasicMaterial({
        color: cageColor,
        transparent: true,
        opacity: cageOpacity,
        depthWrite: false
      })
      this.spawnMaterials.push(shellMat, cageMat)
      this.spawnShellMats.push(shellMat)
      this.spawnCageMats.push(cageMat)
      const shell = new THREE.Mesh(this.unitSphereGeo, shellMat)
      shell.renderOrder = 3
      const cage = new THREE.LineSegments(this.unitCageGeo, cageMat)
      cage.renderOrder = 3
      const group = new THREE.Group()
      group.add(shell, cage)
      group.scale.setScalar(radius)
      return group
    }

    this.spawnInnerSphere = buildSpawnSphere(0x4caf50, 0.08, 0x66bb6a, 0.48, SPAWN_MIN_RADIUS)
    this.spawnOuterSphere = buildSpawnSphere(0xef5350, 0.07, 0xef5350, 0.48, 44)
    this.applySpawnAreaOpacity()
    this.spawnAreaGroup.add(this.spawnInnerSphere, this.spawnOuterSphere)
    this.spawnAreaGroup.visible = false
    this.scene.add(this.spawnAreaGroup)

    const edges = new THREE.EdgesGeometry(this.unitBox)

    const pinStandMat = new THREE.LineBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.95, depthTest: false })
    const pinFloorMat = new THREE.LineBasicMaterial({ color: 0x80deea, transparent: true, opacity: 0.65, depthTest: false })
    const pinCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.85, depthTest: false })
    const pinAxisMat = new THREE.LineBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.65, depthTest: false })
    const pinAxisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-1.8, 0.5, 0), new THREE.Vector3(1.8, 0.5, 0),
      new THREE.Vector3(0, -1.3, 0), new THREE.Vector3(0, 2.3, 0),
      new THREE.Vector3(0, 0.5, -1.8), new THREE.Vector3(0, 0.5, 1.8)
    ])
    this.spawnPinGeos.push(pinAxisGeo)
    this.spawnMaterials.push(pinStandMat, pinFloorMat, pinCoreMat, pinAxisMat)

    const pinStand = new THREE.LineSegments(edges, pinStandMat)
    pinStand.position.set(0, 0.5, 0)
    pinStand.scale.setScalar(1.04)
    pinStand.renderOrder = 4

    const pinFloor = new THREE.LineSegments(edges, pinFloorMat)
    pinFloor.position.set(0, -0.5, 0)
    pinFloor.scale.setScalar(1.02)
    pinFloor.renderOrder = 4

    const pinCore = new THREE.Mesh(this.unitBox, pinCoreMat)
    pinCore.position.set(0, 0.5, 0)
    pinCore.scale.setScalar(0.34)
    pinCore.renderOrder = 4

    const pinAxes = new THREE.LineSegments(pinAxisGeo, pinAxisMat)
    pinAxes.renderOrder = 4

    this.spawnPinGroup.add(pinStand, pinFloor, pinCore, pinAxes)
    this.spawnPinGroup.visible = false
    this.spawnAreaGroup.add(this.spawnPinGroup)

    this.hoverOutline = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: true }))
    this.hoverOutline.visible = false
    this.hoverOutline.renderOrder = 4
    this.scene.add(this.hoverOutline)

    this.hoverFill = new THREE.Mesh(
      this.unitBox,
      new THREE.MeshBasicMaterial({ color: 0x64ffda, transparent: true, opacity: 0.16, depthWrite: false })
    )
    this.hoverFill.visible = false
    this.hoverFill.renderOrder = 4
    this.scene.add(this.hoverFill)

    this.selectedOutline = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xffd54f, depthTest: false }))
    this.selectedOutline.visible = false
    this.selectedOutline.renderOrder = 5
    this.scene.add(this.selectedOutline)

    this.selectedFill = new THREE.Mesh(
      this.unitBox,
      new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.14, depthWrite: false })
    )
    this.selectedFill.visible = false
    this.selectedFill.renderOrder = 4
    this.scene.add(this.selectedFill)

    this.gazeOutline = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xffe082, transparent: true, opacity: 0.75 }))
    this.gazeOutline.visible = false
    this.scene.add(this.gazeOutline)

    this.mineOutline = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xff6e6e, transparent: true, opacity: 0.9 }))
    this.mineOutline.visible = false
    this.scene.add(this.mineOutline)

    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)])
    this.gazeLine = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xa4f4c1, transparent: true, opacity: 0.6 }))
    this.gazeLine.visible = false
    this.scene.add(this.gazeLine)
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
    this.stage.addEventListener('contextmenu', this.onContextMenu)
    this.stage.addEventListener('wheel', this.onWheel, { passive: false })
    document.addEventListener('pointerlockchange', this.onPointerLockChangeEvent)
    document.addEventListener('mousemove', this.onLockedMouseMove)
  }

  stop () {
    cancelAnimationFrame(this.frameId)
    clearTimeout(this.placeTimer)
    clearTimeout(this.revTimer)
    this.exitPointerLock()
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeEvent)
    document.removeEventListener('mousemove', this.onLockedMouseMove)
    this.worker.terminate()
    this.stage.removeEventListener('pointerdown', this.onDown)
    this.stage.removeEventListener('pointermove', this.onMove)
    this.stage.removeEventListener('pointerup', this.onUp)
    this.stage.removeEventListener('pointercancel', this.onUp)
    this.stage.removeEventListener('pointerleave', this.onLeave)
    this.stage.removeEventListener('contextmenu', this.onContextMenu)
    this.stage.removeEventListener('wheel', this.onWheel)
    this.disposeTerrain()
    this.clearMarkers()
    for (const entry of this.labelCache.values()) {
      entry.tex.dispose()
      entry.mat.dispose()
    }
    this.labelCache.clear()
    for (const mat of this.matCache.values()) mat.dispose()
    this.matCache.clear()
    this.hoverOutline.geometry.dispose()
    ;(this.hoverOutline.material as THREE.Material).dispose()
    ;(this.hoverFill.material as THREE.Material).dispose()
    ;(this.selectedOutline.material as THREE.Material).dispose()
    ;(this.selectedFill.material as THREE.Material).dispose()
    this.hitProxyMat.dispose()
    ;(this.gazeOutline.material as THREE.Material).dispose()
    ;(this.mineOutline.material as THREE.Material).dispose()
    this.gazeLine.geometry.dispose()
    ;(this.gazeLine.material as THREE.Material).dispose()
    this.tracerMat.dispose()
    this.unitBox.dispose()
    this.sphereGeo.dispose()
    this.unitSphereGeo.dispose()
    this.unitCageGeo.dispose()
    for (const geo of this.spawnPinGeos) geo.dispose()
    this.spawnPinGeos.length = 0
    for (const mat of this.spawnMaterials) mat.dispose()
    this.spawnMaterials.length = 0
    this.spawnShellMats.length = 0
    this.spawnCageMats.length = 0
    this.atlas.dispose()
    this.renderer.dispose()
  }

  resize = () => {
    const rect = this.stage.getBoundingClientRect()
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.max(1, Math.floor(rect.width * ratio))
    const height = Math.max(1, Math.floor(rect.height * ratio))
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.renderer.setPixelRatio(1)
      this.renderer.setSize(width, height, false)
      this.camera.aspect = width / height
      this.camera.updateProjectionMatrix()
      this.updateOrthoFrustum()
    }
    this.dirty = true
  }

  onHoverChange (cb: (info: HoverInfo3D | null) => void) {
    this.hoverCb = cb
  }

  onBlockClick (cb: (info: HoverInfo3D) => void) {
    this.clickCb = cb
  }

  onLoadingChange (cb: (loading: boolean) => void) {
    this.loadingCb = cb
  }

  onPovLook (cb: (yaw: number, pitch: number) => void) {
    this.povLookCb = cb
  }

  onPovAction (cb: (button: number) => void) {
    this.povActionCb = cb
  }

  onPointerLockChange (cb: (locked: boolean) => void) {
    this.pointerLockCb = cb
  }

  requestPointerLock () {
    if (!this.povMode) return
    try {
      this.canvas.requestPointerLock?.()
    } catch { /* ignore */ }
  }

  exitPointerLock () {
    if (document.pointerLockElement === this.canvas) {
      try { document.exitPointerLock?.() } catch { /* ignore */ }
    }
  }

  zoomIn () { this.setDistance(this.distance / 1.25) }
  zoomOut () { this.setDistance(this.distance * 1.25) }

  recenter () {
    this.yaw = Math.PI / 4
    this.pitch = 0.55
    this.distance = 28
    this.panOffset.set(0, 0, 0)
    this.povMode = false
    this.markerSig = ''
    this.syncTarget()
    if (this.orthoMode) this.updateOrthoFrustum()
    this.dirty = true
  }

  markDirty () { this.dirty = true }

  setCullFaces (enabled: boolean) {
    if (this.cullFaces === enabled) return
    this.cullFaces = enabled
    if (this.cube) {
      const id = ++this.sectionRequest
      this.activeFullRequest = id
      this.pendingRequests.set(id, { isPreview: false, rebuildOnly: true })
      this.setLoading(true)
      this.worker.postMessage({ id, rebuildOnly: true, cutaway: this.cullFaces })
    }
    this.dirty = true
  }

  setShowGlass (enabled: boolean) {
    this.showGlass = enabled
    if (this.glassMesh) this.glassMesh.visible = enabled
    this.dirty = true
  }

  setShowWater (enabled: boolean) {
    this.showWater = enabled
    if (this.waterMesh) this.waterMesh.visible = enabled
    this.dirty = true
  }

  setShowEntities (enabled: boolean) {
    if (this.showEntities === enabled) return
    this.showEntities = enabled
    this.entityGroup.visible = enabled
    this.markerSig = ''
    this.dirty = true
  }

  setShowSpawnArea (enabled: boolean) {
    if (this.showSpawnArea === enabled) return
    this.showSpawnArea = enabled
    this.dirty = true
  }

  setSpawnAreaOpacity (value: number) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0.3))
    if (this.spawnAreaOpacity === clamped) return
    this.spawnAreaOpacity = clamped
    this.applySpawnAreaOpacity()
    this.dirty = true
  }

  setSpawnAnchor (anchor: SpawnAnchor | null) {
    const next = anchor
      ? { x: Math.round(anchor.x), y: Math.round(anchor.y), z: Math.round(anchor.z) }
      : null
    if (
      this.spawnAnchor?.x === next?.x &&
      this.spawnAnchor?.y === next?.y &&
      this.spawnAnchor?.z === next?.z
    ) return
    this.spawnAnchor = next
    this.dirty = true
  }

  setReplayOverlay (overlay: ReplayOverlay3D | null) {
    if (this.replayOverlay === overlay) return
    if (this.replayOverlay?.sig === overlay?.sig && Boolean(this.replayOverlay) === Boolean(overlay)) return
    const prevAnchor = this.replayOverlay?.anchor || null
    const nextAnchor = overlay?.anchor || null
    const anchorChanged = Boolean(
      (prevAnchor == null) !== (nextAnchor == null) ||
      (prevAnchor && nextAnchor && (
        prevAnchor.dim !== nextAnchor.dim ||
        Math.hypot(prevAnchor.x - nextAnchor.x, prevAnchor.y - nextAnchor.y, prevAnchor.z - nextAnchor.z) > 16
      ))
    )
    this.replayOverlay = overlay
    this.markerSig = ''
    if (anchorChanged) {
      this.panOffset.set(0, 0, 0)
      this.syncTarget()
      this.scheduleSection(this.live())
    }
    this.dirty = true
  }

  setHotspotOverlay (pins: HotspotPin3D[]) {
    const sig = pins.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}:${p.count}`).join('|')
    if (sig === this.hotspotSig) return
    this.hotspotSig = sig
    this.hotspotPins = pins
    this.markerSig = ''
    this.dirty = true
  }

  setSelectedEntityId (id: string | null) {
    if (this.selectedEntityId === id) return
    this.selectedEntityId = id
    this.updateSelectedHighlight()
    this.dirty = true
  }

  private updateSelectedHighlight () {
    const id = this.selectedEntityId
    const b = id ? this.entityBounds.get(id) : undefined
    if (b && this.showEntities) {
      const [cx, cy, cz] = b.center
      const [sx, sy, sz] = b.size
      this.selectedOutline.position.set(cx, cy, cz)
      this.selectedOutline.scale.set(sx + 0.14, sy + 0.14, sz + 0.14)
      this.selectedOutline.visible = true
      this.selectedFill.position.set(cx, cy, cz)
      this.selectedFill.scale.set(sx + 0.12, sy + 0.12, sz + 0.12)
      this.selectedFill.visible = true
    } else {
      this.selectedOutline.visible = false
      this.selectedFill.visible = false
    }
  }

  focusPoint (x: number, y: number, z: number) {
    const base = this.replayOverlay?.anchor || this.live()?.self
    this.povMode = false
    if (base) {
      this.panOffset.set(x - base.x, y - base.y, z - base.z)
    } else {
      this.target.set(x, y, z)
    }
    this.syncTarget()
    this.dirty = true
  }

  inspectBlock (x: number, y: number, z: number): string | null {
    if (!this.cube) return null
    const lx = Math.floor(x) - this.cube.ox
    const ly = Math.floor(y) - this.cube.oy
    const lz = Math.floor(z) - this.cube.oz
    if (lx < 0 || ly < 0 || lz < 0 || lx >= this.cube.size || ly >= this.cube.size || lz >= this.cube.size) {
      return null
    }
    const idx = cellIndex(this.cube.size, lx, ly, lz)
    if ((this.cube.meta[idx] & 0x07) === LAYER_EMPTY) return 'air'
    const nId = this.cube.nameIdx[idx]
    return nId > 0 ? (this.cube.names[nId - 1] || 'block') : 'block'
  }

  private applySpawnAreaOpacity () {
    const v = this.spawnAreaOpacity
    const shellOp = v * 0.4
    const cageOp = v === 0 ? 0 : Math.min(1, 0.15 + v * 0.85)
    for (const mat of this.spawnShellMats) {
      mat.opacity = shellOp
      mat.visible = v > 0
    }
    for (const mat of this.spawnCageMats) {
      mat.opacity = cageOp
      mat.visible = v > 0
    }
  }

  setEntityFilters (filters: EntityFilters) {
    this.entityFilters = { ...filters }
    this.markerSig = ''
    this.dirty = true
  }

  setTracerFilters (filters: TracerFilters) {
    this.tracerFilters = { ...filters }
    this.markerSig = ''
    this.dirty = true
  }

  setPovMode (enabled: boolean) {
    if (this.povMode === enabled) return
    this.povMode = enabled
    if (enabled) {
      const self = this.live()?.self
      if (self) {
        this.povYaw = self.yaw
        this.povPitch = self.pitch
      }
      this.povLocalUntil = 0
    } else {
      this.exitPointerLock()
    }
    this.markerSig = ''
    this.dirty = true
  }

  setOrthoMode (enabled: boolean) {
    if (this.orthoMode === enabled) return
    this.orthoMode = enabled
    if (enabled) this.updateOrthoFrustum()
    else this.pitch = Math.min(1.42, Math.max(-0.55, this.pitch))
    this.dirty = true
  }

  setSectionSize (size: SectionSize) {
    if (this.sectionSize === size) return
    this.sectionSize = size
    this.hasFullSection = false
    this.sectionPlaceKey = ''
    this.dirty = true
  }

  private setLoading (next: boolean) {
    if (this.isLoading === next) return
    this.isLoading = next
    this.loadingCb?.(next)
  }

  private basicMat (color: number | string, opacity = 1): THREE.MeshBasicMaterial {
    const c = new THREE.Color(color).getHex()
    const key = `b:${c}:${opacity}`
    let mat = this.matCache.get(key) as THREE.MeshBasicMaterial | undefined
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color: c, transparent: opacity < 1, opacity })
      this.matCache.set(key, mat)
    }
    return mat
  }

  private lambertMat (color: number | string): THREE.MeshLambertMaterial {
    const c = new THREE.Color(color).getHex()
    const key = `l:${c}`
    let mat = this.matCache.get(key) as THREE.MeshLambertMaterial | undefined
    if (!mat) {
      mat = new THREE.MeshLambertMaterial({ color: c })
      this.matCache.set(key, mat)
    }
    return mat
  }

  private activeCamera (): THREE.Camera {
    return this.orthoMode && !this.povMode ? this.orthoCamera : this.camera
  }

  private updateOrthoFrustum () {
    const aspect = this.camera.aspect || 1
    const halfH = this.distance * Math.tan((55 * Math.PI) / 360)
    const halfW = halfH * aspect
    this.orthoCamera.left = -halfW
    this.orthoCamera.right = halfW
    this.orthoCamera.top = halfH
    this.orthoCamera.bottom = -halfH
    this.orthoCamera.updateProjectionMatrix()
  }

  private setDistance (next: number) {
    this.distance = Math.min(300, Math.max(4, next))
    if (this.orthoMode) this.updateOrthoFrustum()
    this.dirty = true
  }

  private syncTarget () {
    const base = this.replayOverlay?.anchor || this.live()?.self
    if (!base) return
    this.target.set(base.x + this.panOffset.x, base.y + this.panOffset.y, base.z + this.panOffset.z)
  }

  private updateCamera () {
    const self = this.live()?.self
    if (this.povMode && self) {
      const useLocal = Date.now() < this.povLocalUntil
      const yaw = useLocal ? this.povYaw : self.yaw
      const pitch = useLocal ? this.povPitch : self.pitch
      if (!useLocal) {
        this.povYaw = self.yaw
        this.povPitch = self.pitch
      }
      const dir = lookDirection(yaw, pitch)
      this.camera.position.set(self.x, self.y, self.z)
      this.camera.lookAt(self.x + dir.x, self.y + dir.y, self.z + dir.z)
      return
    }
    this.syncTarget()
    const cosP = Math.cos(this.pitch)
    const sinP = Math.sin(this.pitch)
    const cosY = Math.cos(this.yaw)
    const sinY = Math.sin(this.yaw)
    const dirX = cosP * sinY
    const dirY = sinP
    const dirZ = cosP * cosY
    this.camera.position.set(
      this.target.x + this.distance * dirX,
      this.target.y + this.distance * dirY,
      this.target.z + this.distance * dirZ
    )
    this.camera.lookAt(this.target)
    if (this.orthoMode) {
      this.orthoCamera.position.set(
        this.target.x + 450 * dirX,
        this.target.y + 450 * dirY,
        this.target.z + 450 * dirZ
      )
      this.orthoCamera.lookAt(this.target)
      this.updateOrthoFrustum()
    }
  }

  private onPointerLockChangeEvent = () => {
    this.pointerLocked = document.pointerLockElement === this.canvas
    this.pointerLockCb?.(this.pointerLocked)
    this.dirty = true
  }

  private applyPovDelta (dx: number, dy: number) {
    if (!this.povMode) return
    const sens = 0.16
    this.povYaw = ((this.povYaw + dx * sens) % 360 + 540) % 360 - 180
    this.povPitch = Math.max(-89, Math.min(89, this.povPitch + dy * sens))
    this.povLocalUntil = Date.now() + 900
    this.dirty = true
    const now = Date.now()
    if (now - this.povLastSend >= 80) {
      this.povLastSend = now
      this.povLookCb?.(this.povYaw, this.povPitch)
    }
  }

  private onLockedMouseMove = (event: MouseEvent) => {
    if (!this.pointerLocked || !this.povMode || !this.active()) return
    this.applyPovDelta(event.movementX || 0, event.movementY || 0)
  }

  private onContextMenu = (event: MouseEvent) => {
    if (this.active()) event.preventDefault()
  }

  private onDown = (event: PointerEvent) => {
    if (!this.active()) return
    if ((event.target as Element).closest?.('.map-tools, .map-chat, .map-left-panels, .map-replay-dock, .map-replay-banner, button, input, form')) return
    if (this.povMode && this.pointerLocked) {
      this.povActionCb?.(event.button)
      return
    }
    if (this.povMode && event.pointerType === 'mouse' && event.button === 0) {
      this.requestPointerLock()
      return
    }
    this.stage.setPointerCapture(event.pointerId)
    this.pointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      button: event.button,
      shift: event.shiftKey
    })
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      this.multiGesture = {
        dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        scale: this.distance,
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2
      }
    }
  }

  private panByPixels (dx: number, dy: number) {
    const scale = this.distance * 0.0022
    const rightX = Math.cos(this.yaw)
    const rightZ = -Math.sin(this.yaw)
    const fwdX = -Math.sin(this.yaw)
    const fwdZ = -Math.cos(this.yaw)
    this.panOffset.x -= rightX * dx * scale - fwdX * dy * scale
    this.panOffset.z -= rightZ * dx * scale - fwdZ * dy * scale
  }

  private onMove = (event: PointerEvent) => {
    if (!this.active()) return
    const previous = this.pointers.get(event.pointerId)
    if (!previous) {
      this.updateHover(event.clientX, event.clientY)
      return
    }
    const next = { ...previous, x: event.clientX, y: event.clientY }
    this.pointers.set(event.pointerId, next)
    if (this.pointers.size === 1) {
      const dx = next.x - previous.x
      const dy = next.y - previous.y
      if (previous.button === 2 || previous.shift) {
        this.panByPixels(dx, dy)
      } else if (this.povMode) {
        this.applyPovDelta(dx, dy)
      } else {
        this.yaw -= dx * 0.008
        const minPitch = this.orthoMode ? -1.48 : -0.55
        const maxPitch = this.orthoMode ? 1.55 : 1.42
        this.pitch = Math.min(maxPitch, Math.max(minPitch, this.pitch + dy * 0.008))
      }
      this.dirty = true
      return
    }
    if (this.pointers.size === 2 && this.multiGesture) {
      const [a, b] = [...this.pointers.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
      const midX = (a.x + b.x) / 2
      const midY = (a.y + b.y) / 2
      this.panByPixels(midX - this.multiGesture.midX, midY - this.multiGesture.midY)
      this.multiGesture.midX = midX
      this.multiGesture.midY = midY
      this.setDistance(this.multiGesture.scale * (this.multiGesture.dist / dist))
    }
  }

  private onUp = (event: PointerEvent) => {
    const info = this.pointers.get(event.pointerId)
    this.pointers.delete(event.pointerId)
    if (this.pointers.size < 2) this.multiGesture = null
    if (info && info.button === 0 && Math.hypot(event.clientX - info.startX, event.clientY - info.startY) < 6) {
      const hit = this.updateHover(event.clientX, event.clientY)
      if (hit) this.clickCb?.(hit)
    }
  }

  private onLeave = () => {
    this.setHover(null)
  }

  private onWheel = (event: WheelEvent) => {
    if (!this.active()) return
    if ((event.target as Element).closest?.('.map-chat, .map-left-panels, .map-replay-dock, .map-replay-banner, input')) return
    event.preventDefault()
    if (!this.povMode) {
      this.setDistance(this.distance * (event.deltaY > 0 ? 1.1 : 1 / 1.1))
    }
  }

  private setHover (info: HoverInfo3D | null) {
    const outlineMat = this.hoverOutline.material as THREE.LineBasicMaterial
    if (info) {
      if (info.kind === 'entity' && info.boxCenter && info.boxSize) {
        const [cx, cy, cz] = info.boxCenter
        const [sx, sy, sz] = info.boxSize
        this.hoverOutline.position.set(cx, cy, cz)
        this.hoverOutline.scale.set(sx + 0.1, sy + 0.1, sz + 0.1)
        outlineMat.color.setHex(0x64ffda)
        this.hoverOutline.visible = true
        this.hoverFill.position.set(cx, cy, cz)
        this.hoverFill.scale.set(sx + 0.08, sy + 0.08, sz + 0.08)
        this.hoverFill.visible = true
        this.stage.style.cursor = 'pointer'
      } else {
        this.hoverOutline.position.set(info.x + 0.5, info.y + 0.5, info.z + 0.5)
        this.hoverOutline.scale.setScalar(info.kind === 'entity' ? 0.75 : 1.008)
        outlineMat.color.setHex(0xffffff)
        this.hoverOutline.visible = true
        this.hoverFill.visible = false
        this.stage.style.cursor = ''
      }
    } else {
      this.hoverOutline.visible = false
      this.hoverFill.visible = false
      this.stage.style.cursor = ''
    }
    const prev = this.currentHover
    if (
      prev?.x === info?.x &&
      prev?.y === info?.y &&
      prev?.z === info?.z &&
      prev?.label === info?.label &&
      prev?.kind === info?.kind &&
      prev?.entity?.id === info?.entity?.id
    ) {
      return
    }
    this.currentHover = info
    this.hoverCb?.(info)
  }

  private updateHover (clientX: number, clientY: number): HoverInfo3D | null {
    if (!this.active()) return null
    const rect = this.stage.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    )
    this.raycaster.setFromCamera(ndc, this.activeCamera())
    const targets: THREE.Object3D[] = []
    if (this.showEntities && this.hitMeshes.length) targets.push(...this.hitMeshes)
    if (this.opaqueMesh) targets.push(this.opaqueMesh)
    if (this.glassMesh && this.showGlass) targets.push(this.glassMesh)
    if (this.waterMesh && this.showWater) targets.push(this.waterMesh)
    if (!targets.length) {
      this.setHover(null)
      return null
    }
    const hits = this.raycaster.intersectObjects(targets, false)
    if (!hits.length) {
      this.setHover(null)
      return null
    }
    for (const hit of hits) {
      const entityData = hit.object.userData?.entityHover as HoverInfo3D | undefined
      if (entityData) {
        this.setHover(entityData)
        return entityData
      }
      if (!this.cube || !hit.face) continue
      const p = hit.point
      const n = hit.face.normal
      const bx = Math.floor(p.x - n.x * 0.02)
      const by = Math.floor(p.y - n.y * 0.02)
      const bz = Math.floor(p.z - n.z * 0.02)
      const lx = bx - this.cube.ox
      const ly = by - this.cube.oy
      const lz = bz - this.cube.oz
      if (lx < 0 || ly < 0 || lz < 0 || lx >= this.cube.size || ly >= this.cube.size || lz >= this.cube.size) continue
      const idx = cellIndex(this.cube.size, lx, ly, lz)
      const layer = this.cube.meta[idx] & 0x07
      if (layer === LAYER_EMPTY) continue
      const nId = this.cube.nameIdx[idx]
      const label = nId > 0 ? (this.cube.names[nId - 1] || 'block') : 'block'
      let face = 1
      if (n.y < -0.5) face = 0
      else if (n.y > 0.5) face = 1
      else if (n.z < -0.5) face = 2
      else if (n.z > 0.5) face = 3
      else if (n.x < -0.5) face = 4
      else if (n.x > 0.5) face = 5
      const info: HoverInfo3D = { x: bx, y: by, z: bz, label, kind: 'block', face }
      this.setHover(info)
      return info
    }
    this.setHover(null)
    return null
  }

  private draw () {
    if (!this.active()) return
    const state = this.live()
    this.scheduleSection(state)
    this.updateCamera()
    if (this.dirty) {
      this.updateMarkers(state)
      this.updateGaze(state?.self || null)
      this.updateSpawnArea(state)
      this.dirty = false
    }
    this.renderer.render(this.scene, this.activeCamera())
  }

  private disposeMesh (mesh: THREE.Mesh | null) {
    if (!mesh) return
    this.scene.remove(mesh)
    mesh.geometry.dispose()
    ;(mesh.material as THREE.Material).dispose()
  }

  private disposeTerrain () {
    this.disposeMesh(this.opaqueMesh)
    this.disposeMesh(this.glassMesh)
    this.disposeMesh(this.waterMesh)
    this.opaqueMesh = null
    this.glassMesh = null
    this.waterMesh = null
  }

  private handleWorkerReply (reply: WorkerReply) {
    const reqMeta = this.pendingRequests.get(reply.id)
    this.pendingRequests.delete(reply.id)
    if (!reqMeta) return

    const valid = reqMeta.isPreview
      ? (!this.hasFullSection && reply.id === this.activePreviewRequest)
      : (reply.id === this.activeFullRequest)
    if (!valid) return
    if (!reqMeta.isPreview) this.setLoading(false)
    if (!reply.ok) {
      this.sectionRetryAt = Date.now() + 2000
      return
    }

    if (reply.cube) this.cube = reply.cube
    if (!reqMeta.isPreview) this.hasFullSection = true

    this.disposeTerrain()

    const opaqueGeo = geometryFromData(reply.opaque)
    if (opaqueGeo) {
      this.opaqueMesh = new THREE.Mesh(
        opaqueGeo,
        new THREE.MeshLambertMaterial({
          map: this.atlas,
          vertexColors: true,
          side: this.cullFaces ? THREE.FrontSide : THREE.DoubleSide
        })
      )
      this.scene.add(this.opaqueMesh)
    }

    const glassGeo = geometryFromData(reply.glass)
    if (glassGeo) {
      this.glassMesh = new THREE.Mesh(
        glassGeo,
        new THREE.MeshLambertMaterial({
          map: this.atlas,
          vertexColors: true,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          side: THREE.DoubleSide
        })
      )
      this.glassMesh.renderOrder = 2
      this.glassMesh.visible = this.showGlass
      this.scene.add(this.glassMesh)
    }

    const waterGeo = geometryFromData(reply.water)
    if (waterGeo) {
      this.waterMesh = new THREE.Mesh(
        waterGeo,
        new THREE.MeshLambertMaterial({
          map: this.atlas,
          vertexColors: true,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          side: THREE.DoubleSide
        })
      )
      this.waterMesh.renderOrder = 1
      this.waterMesh.visible = this.showWater
      this.scene.add(this.waterMesh)
    }

    this.dirty = true
  }

  private scheduleSection (state: DashState | null) {
    const replayAnchor = this.replayOverlay?.anchor || null
    const onlineSelf = state && state.status !== 'offline' ? state.self : null
    const origin = replayAnchor || onlineSelf
    if (!origin) return
    if (Date.now() < this.sectionRetryAt) return
    const size = this.sectionSize
    const bx = Math.floor(origin.x)
    const by = Math.trunc(origin.y)
    const bz = Math.floor(origin.z)
    const half = Math.floor(size / 2)
    const ox = bx - half
    const oy = by - half
    const oz = bz - half
    const dim = replayAnchor ? (replayAnchor.dim || state?.dimension || '') : (state?.dimension || '')
    const placeKey = [dim, ox, oy, oz, size].join(':')
    const rev = state?.terrainRev || 0
    this.pendingX = bx
    this.pendingY = by
    this.pendingZ = bz

    if (placeKey !== this.sectionPlaceKey) {
      this.sectionPlaceKey = placeKey
      this.sectionRev = rev
      clearTimeout(this.placeTimer)
      clearTimeout(this.revTimer)
      this.revTimer = 0
      if (!this.cube && size > 16) {
        this.placeTimer = 0
        void this.requestSection(bx, by, bz, 16, true, dim)
        void this.requestSection(bx, by, bz, size, false, dim)
        return
      }
      this.placeTimer = window.setTimeout(() => {
        this.placeTimer = 0
        void this.requestSection(this.pendingX, this.pendingY, this.pendingZ, size, false, dim)
      }, 80)
      return
    }

    if (rev !== this.sectionRev && !this.revTimer && !this.placeTimer) {
      this.revTimer = window.setTimeout(() => {
        this.revTimer = 0
        this.sectionRev = this.live()?.terrainRev || rev
        void this.requestSection(this.pendingX, this.pendingY, this.pendingZ, size, false, dim)
      }, 1000)
    }
  }

  private async requestSection (x: number, y: number, z: number, size: SectionSize, isPreview: boolean, dim?: string) {
    const id = ++this.sectionRequest
    if (isPreview) this.activePreviewRequest = id
    else {
      this.activeFullRequest = id
      this.setLoading(true)
    }

    const params = new URLSearchParams({
      x: String(x),
      y: String(y),
      z: String(z),
      size: String(size)
    })
    if (dim) params.set('dim', dim)
    const value = token()
    if (value) params.set('token', value)
    const bot = activeBot()
    if (bot && bot !== 'main') params.set('bot', bot)
    const res = await fetch('/api/section?' + params).catch(() => null)
    const stale = isPreview
      ? (this.hasFullSection || id !== this.activePreviewRequest)
      : (id !== this.activeFullRequest)
    if (stale) return
    if (!res || !res.ok) {
      if (!isPreview) this.setLoading(false)
      this.sectionRetryAt = Date.now() + 2000
      return
    }
    const type = res.headers.get('content-type') || ''
    if (!type.includes('octet-stream')) {
      if (!isPreview) this.setLoading(false)
      this.sectionRetryAt = Date.now() + 2000
      return
    }
    const buf = await res.arrayBuffer()
    const stillStale = isPreview
      ? (this.hasFullSection || id !== this.activePreviewRequest)
      : (id !== this.activeFullRequest)
    if (stillStale) return

    this.pendingRequests.set(id, { isPreview, rebuildOnly: false })
    this.worker.postMessage({ id, buf, rebuildOnly: false, cutaway: this.cullFaces }, [buf])
  }

  private clearMarkers () {
    this.markers.clear()
    this.entityGroup.clear()
    for (const child of this.pathGroup.children) {
      if (child instanceof THREE.Line || child instanceof THREE.LineSegments) child.geometry.dispose()
    }
    this.pathGroup.clear()
    this.hitMeshes.length = 0
    this.entityBounds.clear()
  }

  private addWorldLabel (x: number, y: number, z: number, text: string, color = '#ffffff'): THREE.Sprite | null {
    const sprite = this.addLabelSprite(this.pathGroup, text, y, color)
    if (sprite) sprite.position.set(x, y, z)
    return sprite
  }

  private addLabelSprite (parent: THREE.Object3D, text: string, y: number, color = '#ffffff'): THREE.Sprite | null {
    const key = `${color}:${text}`
    let entry = this.labelCache.get(key)
    if (!entry) {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.font = 'bold 24px Roboto, system-ui, sans-serif'
      const padX = 14
      const width = Math.min(360, Math.max(64, Math.ceil(ctx.measureText(text).width) + padX * 2))
      const height = 38
      canvas.width = width
      canvas.height = height
      ctx.fillStyle = 'rgba(16, 21, 16, 0.72)'
      ctx.beginPath()
      ctx.roundRect(0, 0, width, height, 10)
      ctx.fill()
      ctx.font = 'bold 22px Roboto, system-ui, sans-serif'
      ctx.fillStyle = color
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, width / 2, height / 2 + 1, width - 16)

      const tex = new THREE.CanvasTexture(canvas)
      tex.minFilter = THREE.LinearFilter
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
      if (this.labelCache.size >= 400) {
        const oldestKey = this.labelCache.keys().next().value
        if (oldestKey !== undefined) {
          const old = this.labelCache.get(oldestKey)
          old?.tex.dispose()
          old?.mat.dispose()
          this.labelCache.delete(oldestKey)
        }
      }
      entry = { tex, mat, sx: width / 100, sy: height / 100 }
      this.labelCache.set(key, entry)
    }

    const sprite = new THREE.Sprite(entry.mat)
    sprite.position.set(0, y, 0)
    sprite.scale.set(entry.sx, entry.sy, 1)
    sprite.renderOrder = 5
    parent.add(sprite)
    return sprite
  }

  private buildPlayerModel (pose: Player | Pose, color: string, scale: number, label?: string) {
    const group = new THREE.Group()
    const eyeY = pose.y
    const feetY = eyeY - EYE_HEIGHT * scale
    group.position.set(pose.x, feetY, pose.z)
    const yawRad = ((pose.yaw || 0) * Math.PI) / 180
    group.rotation.y = -yawRad

    const bodyMat = this.lambertMat(color)
    const limbMat = this.lambertMat(new THREE.Color(color).multiplyScalar(0.75).getHex())
    const visorMat = this.basicMat(0xffffff)

    const addPart = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, parent: THREE.Object3D = group) => {
      const m = new THREE.Mesh(this.unitBox, mat)
      m.scale.set(w * scale, h * scale, d * scale)
      m.position.set(x * scale, y * scale, z * scale)
      parent.add(m)
      return m
    }

    addPart(0.24, 0.7, 0.24, -0.13, 0.35, 0, limbMat)
    addPart(0.24, 0.7, 0.24, 0.13, 0.35, 0, limbMat)
    addPart(BODY_WIDTH * 0.85, 0.72, 0.28, 0, 1.06, 0, bodyMat)
    addPart(0.2, 0.68, 0.22, -0.36, 1.04, 0, limbMat)
    addPart(0.2, 0.68, 0.22, 0.36, 1.04, 0, limbMat)

    const headPivot = new THREE.Group()
    headPivot.position.set(0, 1.44 * scale, 0)
    headPivot.rotation.x = ((pose.pitch || 0) * Math.PI) / 180
    addPart(0.48, 0.48, 0.48, 0, 0.22, 0, bodyMat, headPivot)
    addPart(0.36, 0.1, 0.04, 0, 0.24, 0.24, visorMat, headPivot)
    group.add(headPivot)

    if (label) {
      this.addLabelSprite(group, label, (BODY_HEIGHT + 0.45) * scale, '#f4fff6')
    }
    return group
  }

  private buildEntityModel (ent: WorldEntity, showLabel: boolean) {
    const hoverInfo: HoverInfo3D = {
      x: Math.floor(ent.x),
      y: Math.floor(ent.y),
      z: Math.floor(ent.z),
      label: ent.nametag ? `${ent.name} (${ent.nametag})` : ent.name,
      kind: 'entity',
      entity: ent
    }

    const { group, labelY } = buildEntityMesh(ent, {
      unitBox: this.unitBox,
      lambertMat: (c) => this.lambertMat(c),
      basicMat: (c, o) => this.basicMat(c, o)
    })

    group.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(group)
    const center = new THREE.Vector3()
    const size = new THREE.Vector3()
    if (!box.isEmpty()) {
      box.getCenter(center)
      box.getSize(size)
    } else {
      center.set(ent.x, ent.y + 0.8, ent.z)
      size.set(0.7, 1.6, 0.7)
    }
    const sx = Math.max(0.48, size.x)
    const sy = Math.max(0.48, size.y)
    const sz = Math.max(0.48, size.z)
    hoverInfo.boxCenter = [center.x, center.y, center.z]
    hoverInfo.boxSize = [sx, sy, sz]
    this.entityBounds.set(ent.id, { center: [center.x, center.y, center.z], size: [sx, sy, sz] })

    // Full-body invisible raycast hit box (covers head, limbs, wings, and gaps cleanly)
    const hitProxy = new THREE.Mesh(this.unitBox, this.hitProxyMat)
    hitProxy.position.set(center.x - ent.x, center.y - ent.y, center.z - ent.z)
    hitProxy.scale.set(sx + 0.14, sy + 0.14, sz + 0.14)
    hitProxy.userData.entityHover = hoverInfo
    group.add(hitProxy)
    this.hitMeshes.push(hitProxy)

    if (showLabel) {
      this.addLabelSprite(group, ent.nametag || ent.name, labelY, '#e4eae3')
    }
    return group
  }

  private updateSpawnArea (state: DashState | null) {
    if (!this.showSpawnArea) {
      this.spawnAreaGroup.visible = false
      return
    }
    if (this.spawnAnchor) {
      const { x, y, z } = this.spawnAnchor
      this.spawnAreaGroup.visible = true
      this.spawnAreaGroup.position.set(x + 0.5, y, z + 0.5)
      this.spawnPinGroup.visible = true
      const text = `AFK ${x}, ${y}, ${z}`
      if (text !== this.spawnPinLabelText) {
        if (this.spawnPinLabel) this.spawnPinGroup.remove(this.spawnPinLabel)
        this.spawnPinLabel = this.addLabelSprite(this.spawnPinGroup, text, 2.15, '#ffd54f')
        this.spawnPinLabelText = text
      }
    } else if (state?.self) {
      this.spawnAreaGroup.visible = true
      this.spawnAreaGroup.position.set(state.self.x, state.self.y - EYE_HEIGHT, state.self.z)
      this.spawnPinGroup.visible = false
    } else {
      this.spawnAreaGroup.visible = false
      return
    }
    this.spawnOuterSphere.scale.setScalar(despawnRadiusForSim(state?.chunkRadius))
  }

  private updateGaze (self: Pose | null) {
    if (!self || this.povMode) {
      this.gazeLine.visible = false
      this.gazeOutline.visible = false
      return
    }
    const dir = lookDirection(self.yaw, self.pitch)
    const hit = this.cube
      ? raycastVoxel(this.cube, self.x, self.y, self.z, dir.x, dir.y, dir.z, 6, this.showGlass, this.showWater)
      : null
    const endDist = hit ? Math.hypot(hit.x + 0.5 - self.x, hit.y + 0.5 - self.y, hit.z + 0.5 - self.z) : 3.2
    const pts = this.gazeLine.geometry.getAttribute('position') as THREE.BufferAttribute
    pts.setXYZ(0, self.x, self.y, self.z)
    pts.setXYZ(1, self.x + dir.x * endDist, self.y + dir.y * endDist, self.z + dir.z * endDist)
    pts.needsUpdate = true
    this.gazeLine.visible = true

    if (hit) {
      this.gazeOutline.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5)
      this.gazeOutline.scale.setScalar(1.005)
      this.gazeOutline.visible = true
    } else {
      this.gazeOutline.visible = false
    }
  }

  private updateMarkers (state: DashState | null) {
    const anyEntTracer =
      this.tracerFilters.hostile ||
      this.tracerFilters.aquatic ||
      this.tracerFilters.passive ||
      this.tracerFilters.item ||
      this.tracerFilters.other
    const tracerSig = Object.entries(this.tracerFilters)
      .filter(([, enabled]) => enabled)
      .map(([k]) => k)
      .join(',')
    const playersSig = (state?.players || [])
      .filter((p) => !p.self && p.hasPosition)
      .map((p) => `${p.id}:${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)},${(p.yaw || 0).toFixed(0)}`)
      .join('|')
    const activeEntities = this.replayOverlay ? this.replayOverlay.entities : (state?.entities || [])
    const replaySig = this.replayOverlay ? this.replayOverlay.sig : 'live'
    const entitiesSig = (this.showEntities || anyEntTracer)
      ? activeEntities
          .filter((e) => (this.showEntities && this.entityFilters[e.category]) || this.tracerFilters[e.category])
          .map((e) => `${e.id}:${e.x.toFixed(1)},${e.y.toFixed(1)},${e.z.toFixed(1)},${Math.round((e.yaw || 0) / 15)},${e.bbWidth ?? ''}:${e.variant ?? ''}:${e.scale ?? ''}`)
          .join('|')
      : 'off'
    const selfSig = state?.self
      ? `${state.self.x.toFixed(2)},${state.self.y.toFixed(2)},${state.self.z.toFixed(2)},${state.self.yaw.toFixed(1)},${state.self.pitch.toFixed(1)},${this.povMode ? 1 : 0}`
      : 'none'
    const pathSig = (state?.botAction?.path || []).map((p) => `${p.x},${p.y},${p.z}`).join(';')
    const home = state?.settings?.home
    const homeSig = home ? `${home.x},${home.y},${home.z}` : 'none'
    const flushPt = state?.settings?.flushPoint
    const flushSig = flushPt ? `${flushPt.x},${flushPt.y},${flushPt.z}` : 'none'
    const mine = state?.botAction?.mining
    const mineSig = mine ? `${mine.x},${mine.y},${mine.z}` : 'none'
    const nextSig = `${replaySig}#${selfSig}#${playersSig}#${entitiesSig}#${pathSig}#${homeSig}#${flushSig}#${mineSig}#${tracerSig}`
    if (nextSig === this.markerSig) return
    this.markerSig = nextSig

    this.clearMarkers()
    if (!state) return

    if (mine) {
      this.mineOutline.position.set(mine.x + 0.5, mine.y + 0.5, mine.z + 0.5)
      this.mineOutline.scale.setScalar(1.012)
      this.mineOutline.visible = true
    } else {
      this.mineOutline.visible = false
    }

    const primary = cssColor('--md-sys-color-primary', '#89d7a6')
    for (const player of state.players || []) {
      if (player.self || !player.hasPosition) continue
      const model = this.buildPlayerModel(player, player.color || '#89d7a6', player.hidden ? 0.7 : 1, player.name)
      this.markers.add(model)
    }

    if (state.self && !this.povMode) {
      const selfModel = this.buildPlayerModel(state.self, primary, 1)
      this.markers.add(selfModel)
    }

    if (this.showEntities && activeEntities.length) {
      let labeled = 0
      for (const ent of activeEntities) {
        if (!this.entityFilters[ent.category]) continue
        const showLabel = labeled < 18 && (ent.distance == null || ent.distance <= 24)
        if (showLabel) labeled++
        this.entityGroup.add(this.buildEntityModel(ent, showLabel))
      }
    }
    this.updateSelectedHighlight()

    if (this.replayOverlay?.trails?.length) {
      const segPos: number[] = []
      const segCol: number[] = []
      for (const trail of this.replayOverlay.trails) {
        const c = new THREE.Color(trail.color)
        const [sx, sy, sz] = trail.spawn
        // Exact float spawn-origin pin (small bright diamond + vertical stem)
        const pin = new THREE.Mesh(this.unitBox, this.basicMat(trail.color, 0.92))
        pin.scale.set(0.22, 0.22, 0.22)
        pin.position.set(sx, sy + 0.14, sz)
        pin.rotation.set(Math.PI / 4, Math.PI / 4, 0)
        pin.renderOrder = 4
        this.pathGroup.add(pin)

        segPos.push(sx, sy, sz, sx, sy + 1.4, sz)
        segCol.push(c.r, c.g, c.b, c.r, c.g, c.b)

        const pts = trail.points
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1]
          const b = pts[i]
          segPos.push(a[0], a[1] + 0.12, a[2], b[0], b[1] + 0.12, b[2])
          segCol.push(c.r, c.g, c.b, c.r, c.g, c.b)
        }
      }
      if (segPos.length > 0) {
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.Float32BufferAttribute(segPos, 3))
        geo.setAttribute('color', new THREE.Float32BufferAttribute(segCol, 3))
        const lines = new THREE.LineSegments(geo, this.tracerMat)
        lines.renderOrder = 4
        this.pathGroup.add(lines)
      }
    }

    if (this.replayOverlay?.entities?.length) {
      const botEnt = this.replayOverlay.entities.find((e) => e.type === 'minecraft:player' || e.nametag === 'Bot')
      if (botEnt) {
        const beamMat = new THREE.MeshBasicMaterial({
          color: 0x64ffda,
          transparent: true,
          opacity: 0.48,
          depthTest: false
        })
        const beam = new THREE.Mesh(this.unitBox, beamMat)
        beam.scale.set(0.22, 8.0, 0.22)
        beam.position.set(botEnt.x, botEnt.y + 4.0, botEnt.z)
        beam.renderOrder = 6
        this.pathGroup.add(beam)
        const beaconTop = new THREE.Mesh(this.unitBox, this.basicMat(0x64ffda, 0.95))
        beaconTop.scale.set(0.42, 0.42, 0.42)
        beaconTop.position.set(botEnt.x, botEnt.y + 2.35, botEnt.z)
        beaconTop.rotation.set(Math.PI / 4, Math.PI / 4, 0)
        beaconTop.renderOrder = 7
        this.pathGroup.add(beaconTop)
        this.addWorldLabel(botEnt.x, botEnt.y + 3.05, botEnt.z, 'Bot', '#64ffda')
      }
    }

    if (this.replayOverlay?.deathPins?.length) {
      for (const dp of this.replayOverlay.deathPins) {
        const beam = new THREE.Mesh(this.unitBox, this.basicMat(0xff5252, 0.52))
        beam.scale.set(0.28, 6.0, 0.28)
        beam.position.set(dp.x, dp.y + 2.2, dp.z)
        beam.renderOrder = 5
        this.pathGroup.add(beam)
        const mark = new THREE.Mesh(this.unitBox, this.basicMat(0xff1744, 0.95))
        mark.scale.set(0.45, 0.45, 0.45)
        mark.position.set(dp.x, dp.y, dp.z)
        mark.rotation.set(Math.PI / 4, Math.PI / 4, 0)
        mark.renderOrder = 6
        this.pathGroup.add(mark)
        this.addWorldLabel(dp.x, dp.y + 5.6, dp.z, dp.label, '#ff8a80')
      }
    }

    if (this.hotspotPins.length > 0) {
      const topLabels = 8
      for (let i = 0; i < this.hotspotPins.length; i++) {
        const hp = this.hotspotPins[i]
        const ratio = Math.max(0, Math.min(1, hp.count / Math.max(1, hp.maxCount)))
        // Cool cyan (low) -> warm amber (mid) -> blazing crimson (HSA peak)
        const hex = ratio > 0.66 ? 0xff1744 : ratio > 0.25 ? 0xffab00 : 0x00e5ff
        const tile = new THREE.Mesh(this.unitBox, this.basicMat(hex, 0.38 + ratio * 0.42))
        const h = 0.16 + ratio * 1.6
        tile.scale.set(0.92, h, 0.92)
        tile.position.set(hp.x, hp.y + h / 2, hp.z)
        tile.renderOrder = 4
        this.pathGroup.add(tile)
        if (i < topLabels) {
          this.addWorldLabel(hp.x, hp.y + h + 0.55, hp.z, hp.label, ratio > 0.66 ? '#ff8a80' : ratio > 0.25 ? '#ffd54f' : '#80deea')
        }
      }
    }

    const path = state.botAction?.path || []
    if (path.length && state.self) {
      const pts: THREE.Vector3[] = [new THREE.Vector3(state.self.x, state.self.y - 1.4, state.self.z)]
      const nodeMat = this.basicMat(0x4fc3f7)
      for (const wp of path) {
        const pt = new THREE.Vector3(wp.x + 0.5, wp.y + 0.2, wp.z + 0.5)
        pts.push(pt)
        const dot = new THREE.Mesh(this.sphereGeo, nodeMat)
        dot.position.copy(pt)
        dot.scale.setScalar(0.55)
        this.pathGroup.add(dot)
      }
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts)
      const lineMat = this.basicMat(0xa4f4c1)
      this.pathGroup.add(new THREE.Line(lineGeo, lineMat))
    }

    if (home && home.dimension === (state.dimension || 'overworld')) {
      const beam = new THREE.Mesh(this.unitBox, this.basicMat(0xffd54f, 0.45))
      beam.scale.set(0.18, 4.5, 0.18)
      beam.position.set(home.x + 0.5, home.y + 2.25, home.z + 0.5)
      this.pathGroup.add(beam)
      this.addWorldLabel(home.x + 0.5, home.y + 4.95, home.z + 0.5, 'Home', '#ffd54f')
    }

    if (flushPt && flushPt.dimension === (state.dimension || 'overworld')) {
      const beam = new THREE.Mesh(this.unitBox, this.basicMat(0x4dd0e1, 0.45))
      beam.scale.set(0.18, 4.5, 0.18)
      beam.position.set(flushPt.x + 0.5, flushPt.y + 2.25, flushPt.z + 0.5)
      this.pathGroup.add(beam)
      this.addWorldLabel(flushPt.x + 0.5, flushPt.y + 4.95, flushPt.z + 0.5, 'Flush', '#80deea')
    }

    if (state.self && (this.tracerFilters.player || anyEntTracer)) {
      const ox = state.self.x
      const oy = state.self.y - 0.35
      const oz = state.self.z
      const tPos: number[] = []
      const tCol: number[] = []
      const pushSeg = (tx: number, ty: number, tz: number, hexOrCss: number | string) => {
        const c = new THREE.Color(hexOrCss)
        tPos.push(ox, oy, oz, tx, ty, tz)
        tCol.push(c.r, c.g, c.b, c.r, c.g, c.b)
      }
      if (this.tracerFilters.player) {
        for (const player of state.players || []) {
          if (player.self || !player.hasPosition) continue
          pushSeg(player.x, player.y - 0.5, player.z, player.color || '#89d7a6')
        }
      }
      if (anyEntTracer) {
        for (const ent of activeEntities) {
          if (!this.tracerFilters[ent.category]) continue
          pushSeg(ent.x, ent.y + entityTracerY(ent), ent.z, entityPalette(ent))
        }
      }
      if (tPos.length > 0) {
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3))
        geo.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3))
        const tracers = new THREE.LineSegments(geo, this.tracerMat)
        tracers.renderOrder = 4
        this.pathGroup.add(tracers)
      }
    }
  }
}
