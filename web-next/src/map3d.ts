import * as THREE from 'three'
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
}

export interface SpawnAnchor {
  x: number
  y: number
  z: number
}

const EYE_HEIGHT = 1.62
const BODY_HEIGHT = 1.8
const BODY_WIDTH = 0.6
const BODY_DEPTH = 0.6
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

function cubeEntitySize (ent: WorldEntity): number {
  const mult = ent.scale != null && ent.scale > 0 ? ent.scale : 1
  let raw = 1.04
  if (ent.bbWidth != null && ent.bbWidth > 0) {
    raw = ent.bbWidth * mult
  } else if (ent.variant != null && ent.variant > 0) {
    raw = ent.variant * 0.52 * mult
  } else if (ent.scale != null && ent.scale > 0) {
    raw = 1.04 * ent.scale
  }
  return Math.max(0.3, Math.min(8, raw))
}

function entityPalette (ent: WorldEntity): number {
  const t = ent.type.replace(/^minecraft:/, '').toLowerCase()
  if (t.includes('magma_cube') || t.includes('magma')) return 0xff6d00
  if (t.includes('slime')) return 0x7cb342
  if (t.includes('ghast')) return 0xeceff1
  if (t.includes('guardian')) return 0x4db6ac
  if (t.includes('drowned')) return 0x4dd0e1
  if (t.includes('zombie')) return 0x66bb6a
  if (t.includes('skeleton') || t.includes('stray')) return 0xe0e0e0
  if (t.includes('creeper')) return 0x43a047
  if (t.includes('spider')) return 0x4e342e
  if (t.includes('enderman')) return 0xab47bc
  if (t.includes('witch')) return 0x8e24aa
  if (t.includes('villager')) return 0xd4a373
  if (t.includes('cod') || t.includes('salmon') || t.includes('squid') || t.includes('dolphin')) return 0x64b5f6
  if (ent.category === 'item') return 0xffd54f
  if (ent.category === 'hostile') return 0xef5350
  if (ent.category === 'aquatic') return 0x4fc3f7
  if (ent.category === 'passive') return 0xaed581
  return 0xb0bec5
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
  private matCache = new Map<string, THREE.Material>()
  private hoverOutline: THREE.LineSegments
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
    this.scene.add(this.hoverOutline)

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
  }

  stop () {
    cancelAnimationFrame(this.frameId)
    clearTimeout(this.placeTimer)
    clearTimeout(this.revTimer)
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

  focusPoint (x: number, y: number, z: number) {
    const self = this.live()?.self
    this.povMode = false
    if (self) {
      this.panOffset.set(x - self.x, y - self.y, z - self.z)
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
    const self = this.live()?.self
    if (!self) return
    this.target.set(self.x + this.panOffset.x, self.y + this.panOffset.y, self.z + this.panOffset.z)
  }

  private updateCamera () {
    const self = this.live()?.self
    if (this.povMode && self) {
      const dir = lookDirection(self.yaw, self.pitch)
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

  private onContextMenu = (event: MouseEvent) => {
    if (this.active()) event.preventDefault()
  }

  private onDown = (event: PointerEvent) => {
    if (!this.active()) return
    if ((event.target as Element).closest?.('.map-tools, .map-chat, .map-left-panels, button, input, form')) return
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
      } else if (!this.povMode) {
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
    if ((event.target as Element).closest?.('.map-chat, .map-left-panels, input')) return
    event.preventDefault()
    if (!this.povMode) {
      this.setDistance(this.distance * (event.deltaY > 0 ? 1.1 : 1 / 1.1))
    }
  }

  private setHover (info: HoverInfo3D | null) {
    if (info) {
      this.hoverOutline.position.set(info.x + 0.5, info.y + 0.5, info.z + 0.5)
      this.hoverOutline.scale.setScalar(info.kind === 'entity' ? 0.75 : 1.008)
      this.hoverOutline.visible = true
    } else {
      this.hoverOutline.visible = false
    }
    const prev = this.currentHover
    if (prev?.x === info?.x && prev?.y === info?.y && prev?.z === info?.z && prev?.label === info?.label && prev?.kind === info?.kind) {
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
    if (!state || state.status === 'offline' || !state.self) return
    if (Date.now() < this.sectionRetryAt) return
    const self = state.self
    const size = this.sectionSize
    const bx = Math.floor(self.x)
    const by = Math.trunc(self.y)
    const bz = Math.floor(self.z)
    const half = Math.floor(size / 2)
    const ox = bx - half
    const oy = by - half
    const oz = bz - half
    const placeKey = [state.dimension || '', ox, oy, oz, size].join(':')
    const rev = state.terrainRev || 0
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
        void this.requestSection(bx, by, bz, 16, true)
        void this.requestSection(bx, by, bz, size, false)
        return
      }
      this.placeTimer = window.setTimeout(() => {
        this.placeTimer = 0
        void this.requestSection(this.pendingX, this.pendingY, this.pendingZ, size, false)
      }, 80)
      return
    }

    if (rev !== this.sectionRev && !this.revTimer && !this.placeTimer) {
      this.revTimer = window.setTimeout(() => {
        this.revTimer = 0
        this.sectionRev = this.live()?.terrainRev || rev
        void this.requestSection(this.pendingX, this.pendingY, this.pendingZ, size, false)
      }, 1000)
    }
  }

  private async requestSection (x: number, y: number, z: number, size: SectionSize, isPreview: boolean) {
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
    const group = new THREE.Group()
    group.position.set(ent.x, ent.y, ent.z)
    const color = entityPalette(ent)
    const bodyMat = this.lambertMat(color)
    const accentMat = this.lambertMat(new THREE.Color(color).multiplyScalar(0.72).getHex())
    const hoverInfo: HoverInfo3D = {
      x: Math.floor(ent.x),
      y: Math.floor(ent.y),
      z: Math.floor(ent.z),
      label: ent.nametag ? `${ent.name} (${ent.nametag})` : ent.name,
      kind: 'entity'
    }

    const addPart = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(this.unitBox, mat)
      m.scale.set(w, h, d)
      m.position.set(x, y, z)
      group.add(m)
      return m
    }

    let hit: THREE.Mesh
    let labelY = 2.1
    const t = ent.type.replace(/^minecraft:/, '').toLowerCase()

    if (ent.category === 'item') {
      group.rotation.y = ((Date.now() * 0.002) + ent.x) % (Math.PI * 2)
      hit = addPart(0.3, 0.3, 0.3, 0, 0.22, 0, bodyMat)
      labelY = 0.75
    } else if (t.includes('magma_cube') || t.includes('magma')) {
      const s = cubeEntitySize(ent)
      group.rotation.y = -((ent.yaw || 0) * Math.PI) / 180
      hit = addPart(s, s, s, 0, s * 0.5, 0, this.lambertMat(0x3a1815))
      const glowMat = this.basicMat(0xff6d00)
      addPart(s * 1.03, s * 0.08, s * 1.03, 0, s * 0.27, 0, glowMat)
      addPart(s * 1.03, s * 0.08, s * 1.03, 0, s * 0.65, 0, glowMat)
      const eyeOuterMat = this.basicMat(0xffd600)
      const eyeInnerMat = this.basicMat(0xff3d00)
      addPart(s * 0.22, s * 0.145, s * 0.04, -s * 0.22, s * 0.58, s * 0.505, eyeOuterMat)
      addPart(s * 0.22, s * 0.145, s * 0.04, s * 0.22, s * 0.58, s * 0.505, eyeOuterMat)
      addPart(s * 0.09, s * 0.09, s * 0.05, -s * 0.22, s * 0.58, s * 0.512, eyeInnerMat)
      addPart(s * 0.09, s * 0.09, s * 0.05, s * 0.22, s * 0.58, s * 0.512, eyeInnerMat)
      labelY = s + 0.38
    } else if (t.includes('slime')) {
      const s = cubeEntitySize(ent)
      group.rotation.y = -((ent.yaw || 0) * Math.PI) / 180
      hit = addPart(s, s, s, 0, s * 0.5, 0, this.basicMat(0x8bc34a, 0.55))
      addPart(s * 0.72, s * 0.72, s * 0.72, 0, s * 0.5, 0, this.lambertMat(0x558b2f))
      const faceMat = this.basicMat(0x213615)
      addPart(s * 0.16, s * 0.16, s * 0.04, -s * 0.2, s * 0.6, s * 0.37, faceMat)
      addPart(s * 0.16, s * 0.16, s * 0.04, s * 0.2, s * 0.6, s * 0.37, faceMat)
      addPart(s * 0.1, s * 0.1, s * 0.04, s * 0.1, s * 0.34, s * 0.37, faceMat)
      labelY = s + 0.38
    } else if (t.includes('ghast')) {
      group.rotation.y = -((ent.yaw || 0) * Math.PI) / 180
      hit = addPart(4.0, 4.0, 4.0, 0, 2.0, 0, this.lambertMat(0xf0f0f0))
      const faceMat = this.basicMat(0x2a2a2e)
      const tearMat = this.basicMat(0x9aa4ad)
      addPart(0.75, 0.28, 0.06, -0.95, 2.35, 2.02, faceMat)
      addPart(0.75, 0.28, 0.06, 0.95, 2.35, 2.02, faceMat)
      addPart(0.24, 0.72, 0.05, -0.95, 1.85, 2.015, tearMat)
      addPart(0.24, 0.72, 0.05, 0.95, 1.85, 2.015, tearMat)
      addPart(0.85, 0.45, 0.06, 0, 1.25, 2.02, faceMat)
      const tentacleMat = this.lambertMat(0xd2d6da)
      const offsets = [-1.25, 0, 1.25]
      const lengths = [1.5, 1.9, 1.4, 2.0, 1.6, 1.8, 1.4, 2.1, 1.5]
      for (let iz = 0; iz < 3; iz++) {
        for (let ix = 0; ix < 3; ix++) {
          const len = lengths[iz * 3 + ix]
          addPart(0.36, len, 0.36, offsets[ix], -len / 2, offsets[iz], tentacleMat)
        }
      }
      labelY = 4.55
    } else if (t.includes('guardian')) {
      group.rotation.y = -((ent.yaw || 0) * Math.PI) / 180
      hit = addPart(0.85, 0.85, 0.85, 0, 0.55, 0, bodyMat)
      addPart(0.28, 0.28, 0.45, 0, 0.55, -0.55, accentMat)
      addPart(0.32, 0.32, 0.08, 0, 0.55, 0.43, this.basicMat(0xff8a65))
      labelY = 1.35
    } else if (ent.category === 'aquatic') {
      group.rotation.y = -((ent.yaw || 0) * Math.PI) / 180
      hit = addPart(0.35, 0.35, 0.65, 0, 0.3, 0, bodyMat)
      addPart(0.1, 0.28, 0.25, 0, 0.3, -0.4, accentMat)
      labelY = 0.85
    } else if (t.includes('spider')) {
      group.rotation.y = -((ent.yaw || 0) * Math.PI) / 180
      hit = addPart(0.9, 0.42, 1.0, 0, 0.35, 0, bodyMat)
      addPart(1.3, 0.14, 0.14, 0, 0.22, 0.2, accentMat)
      addPart(1.3, 0.14, 0.14, 0, 0.22, -0.2, accentMat)
      labelY = 0.95
    } else {
      group.rotation.y = -((ent.yaw || 0) * Math.PI) / 180
      hit = addPart(0.55, 1.3, BODY_DEPTH * 0.5, 0, 0.65, 0, bodyMat)
      addPart(0.45, 0.45, 0.45, 0, 1.55, 0, accentMat)
      addPart(0.28, 0.09, 0.04, 0, 1.58, 0.23, this.basicMat(0xffe082))
      labelY = 2.15
    }

    hit.userData.entityHover = hoverInfo
    this.hitMeshes.push(hit)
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
    const entitiesSig = (this.showEntities || anyEntTracer)
      ? (state?.entities || [])
          .filter((e) => (this.showEntities && this.entityFilters[e.category]) || this.tracerFilters[e.category])
          .map((e) => `${e.id}:${e.x.toFixed(1)},${e.y.toFixed(1)},${e.z.toFixed(1)},${e.bbWidth ?? ''}:${e.variant ?? ''}:${e.scale ?? ''}`)
          .join('|')
      : 'off'
    const selfSig = state?.self
      ? `${state.self.x.toFixed(2)},${state.self.y.toFixed(2)},${state.self.z.toFixed(2)},${state.self.yaw.toFixed(1)},${state.self.pitch.toFixed(1)},${this.povMode ? 1 : 0}`
      : 'none'
    const pathSig = (state?.botAction?.path || []).map((p) => `${p.x},${p.y},${p.z}`).join(';')
    const home = state?.settings?.home
    const homeSig = home ? `${home.x},${home.y},${home.z}` : 'none'
    const mine = state?.botAction?.mining
    const mineSig = mine ? `${mine.x},${mine.y},${mine.z}` : 'none'
    const nextSig = `${selfSig}#${playersSig}#${entitiesSig}#${pathSig}#${homeSig}#${mineSig}#${tracerSig}`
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

    if (this.showEntities && state.entities?.length) {
      let labeled = 0
      for (const ent of state.entities) {
        if (!this.entityFilters[ent.category]) continue
        const showLabel = labeled < 18 && (ent.distance == null || ent.distance <= 24)
        if (showLabel) labeled++
        this.entityGroup.add(this.buildEntityModel(ent, showLabel))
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
      this.addLabelSprite(beam, 'Home', 0.6, '#ffd54f')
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
        for (const ent of state.entities || []) {
          if (!this.tracerFilters[ent.category]) continue
          const entType = ent.type.toLowerCase()
          const yOff = entType.includes('ghast')
            ? 2.0
            : (entType.includes('magma') || entType.includes('slime'))
                ? cubeEntitySize(ent) * 0.5
                : ent.category === 'item'
                  ? 0.25
                  : 0.7
          pushSeg(ent.x, ent.y + yOff, ent.z, entityPalette(ent))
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
