import * as THREE from 'three'
import { token } from './store'
import type { DashState, Pose } from './types'

const SIZE = 16

interface SectionCube {
  ox: number
  oy: number
  oz: number
  size: number
  /** size³ RGBA; A=0 means empty */
  rgba: Uint8Array
}

function cssColor (name: string, fallback: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function parseSection (buf: ArrayBuffer): SectionCube | null {
  if (buf.byteLength < 16) return null
  const view = new DataView(buf)
  const ox = view.getInt32(0, true)
  const oy = view.getInt32(4, true)
  const oz = view.getInt32(8, true)
  const size = view.getInt32(12, true)
  if (size < 1 || size > 32) return null
  const cells = size * size * size
  if (buf.byteLength < 16 + cells * 4) return null
  return { ox, oy, oz, size, rgba: new Uint8Array(buf, 16, cells * 4) }
}

function cellIndex (size: number, x: number, y: number, z: number) {
  return (y * size * size + z * size + x) * 4
}

/** Bedrock eye height above feet — pose Y looks like eye level in this view. */
const EYE_HEIGHT = 1.62
const BODY_HEIGHT = 1.8
const BODY_WIDTH = 0.6
const BODY_DEPTH = 0.6
const WIRE_THICK = 0.07

function pushQuad (
  positions: number[],
  normals: number[],
  colors: number[],
  indices: number[],
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
  shade: number
) {
  const base = positions.length / 3
  const cr = (r / 255) * shade
  const cg = (g / 255) * shade
  const cb = (b / 255) * shade
  // Corners must be CCW when viewed from outside (matches outward normals).
  positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz)
  for (let i = 0; i < 4; i++) {
    normals.push(nx, ny, nz)
    colors.push(cr, cg, cb)
  }
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

function buildVoxelMesh (cube: SectionCube): THREE.Mesh {
  const { ox, oy, oz, size, rgba } = cube
  const positions: number[] = []
  const normals: number[] = []
  const vertexColors: number[] = []
  const indices: number[] = []

  const solid = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= size || y >= size || z >= size) return false
    return rgba[cellIndex(size, x, y, z) + 3] > 0
  }

  // Each face: a,b,c,d CCW from outside so (b-a)×(c-a) matches nx,ny,nz.
  const faces: Array<{
    dx: number; dy: number; dz: number
    nx: number; ny: number; nz: number
    shade: number
    corners: (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => [
      number, number, number, number, number, number, number, number, number, number, number, number
    ]
  }> = [
    {
      dx: 0, dy: 1, dz: 0, nx: 0, ny: 1, nz: 0, shade: 1,
      corners: (x0, y0, z0, x1, _y1, z1) => [
        x0, y0 + 1, z0, x0, y0 + 1, z1, x1, y0 + 1, z1, x1, y0 + 1, z0
      ]
    },
    {
      dx: 0, dy: -1, dz: 0, nx: 0, ny: -1, nz: 0, shade: 0.55,
      corners: (x0, y0, z0, x1, _y1, z1) => [
        x0, y0, z1, x0, y0, z0, x1, y0, z0, x1, y0, z1
      ]
    },
    {
      dx: 0, dy: 0, dz: -1, nx: 0, ny: 0, nz: -1, shade: 0.72,
      corners: (x0, y0, z0, x1, y1, _z1) => [
        x0, y0, z0, x0, y1, z0, x1, y1, z0, x1, y0, z0
      ]
    },
    {
      dx: 0, dy: 0, dz: 1, nx: 0, ny: 0, nz: 1, shade: 0.86,
      corners: (x0, y0, _z0, x1, y1, z1) => [
        x1, y0, z1, x1, y1, z1, x0, y1, z1, x0, y0, z1
      ]
    },
    {
      dx: -1, dy: 0, dz: 0, nx: -1, ny: 0, nz: 0, shade: 0.78,
      corners: (x0, y0, z0, _x1, y1, z1) => [
        x0, y0, z1, x0, y1, z1, x0, y1, z0, x0, y0, z0
      ]
    },
    {
      dx: 1, dy: 0, dz: 0, nx: 1, ny: 0, nz: 0, shade: 0.92,
      corners: (_x0, y0, z0, x1, y1, z1) => [
        x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1
      ]
    }
  ]

  for (let y = 0; y < size; y++) {
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const i = cellIndex(size, x, y, z)
        const a = rgba[i + 3]
        if (!a) continue
        const r = rgba[i]
        const g = rgba[i + 1]
        const b = rgba[i + 2]
        const x0 = ox + x
        const y0 = oy + y
        const z0 = oz + z
        const x1 = x0 + 1
        const y1 = y0 + 1
        const z1 = z0 + 1
        for (const face of faces) {
          if (solid(x + face.dx, y + face.dy, z + face.dz)) continue
          const c = face.corners(x0, y0, z0, x1, y1, z1)
          pushQuad(
            positions, normals, vertexColors, indices,
            c[0], c[1], c[2],
            c[3], c[4], c[5],
            c[6], c[7], c[8],
            c[9], c[10], c[11],
            face.nx, face.ny, face.nz,
            r, g, b, face.shade
          )
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(vertexColors, 3))
  geometry.setIndex(indices)
  geometry.computeBoundingSphere()

  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 1,
    depthWrite: true,
    side: THREE.FrontSide
  })
  return new THREE.Mesh(geometry, material)
}

export class WorldMap3D {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private terrain: THREE.Mesh | null = null
  private markers = new THREE.Group()
  private originGeo = new THREE.SphereGeometry(0.14, 12, 12)
  private wireGeo = new THREE.BoxGeometry(1, 1, 1)
  private cube: SectionCube | null = null
  private frameId = 0
  private dirty = true
  private cullFaces = true
  private sectionPlaceKey = ''
  private sectionRev = -1
  private placeTimer = 0
  private revTimer = 0
  private sectionRequest = 0
  private sectionRetryAt = 0
  private pendingX = 0
  private pendingY = 0
  private pendingZ = 0
  private yaw = Math.PI / 4
  private pitch = 0.55
  private distance = 28
  private target = new THREE.Vector3(0, 64, 0)
  private pointers = new Map<number, { x: number; y: number }>()
  private pinch: { dist: number; scale: number } | null = null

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
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 500)
    const sun = new THREE.DirectionalLight(0xffffff, 1.05)
    sun.position.set(0.45, 1, 0.2)
    this.scene.add(sun)
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.45))
    this.scene.add(this.markers)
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
    this.stage.addEventListener('wheel', this.onWheel, { passive: false })
  }

  stop () {
    cancelAnimationFrame(this.frameId)
    clearTimeout(this.placeTimer)
    clearTimeout(this.revTimer)
    this.stage.removeEventListener('pointerdown', this.onDown)
    this.stage.removeEventListener('pointermove', this.onMove)
    this.stage.removeEventListener('pointerup', this.onUp)
    this.stage.removeEventListener('pointercancel', this.onUp)
    this.stage.removeEventListener('wheel', this.onWheel)
    this.disposeTerrain()
    while (this.markers.children.length) {
      const child = this.markers.children[0]
      this.markers.remove(child)
      if (child instanceof THREE.Mesh) (child.material as THREE.Material).dispose()
    }
    this.originGeo.dispose()
    this.wireGeo.dispose()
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
    }
    this.dirty = true
  }

  zoomIn () { this.setDistance(this.distance / 1.25) }
  zoomOut () { this.setDistance(this.distance * 1.25) }
  recenter () {
    this.yaw = Math.PI / 4
    this.pitch = 0.55
    this.distance = 28
    this.syncTarget()
    this.dirty = true
  }

  markDirty () { this.dirty = true }

  setCullFaces (enabled: boolean) {
    if (this.cullFaces === enabled) return
    this.cullFaces = enabled
    this.applyCullFaces()
    this.dirty = true
  }

  private applyCullFaces () {
    if (!this.terrain) return
    const material = this.terrain.material as THREE.MeshLambertMaterial
    material.side = this.cullFaces ? THREE.FrontSide : THREE.DoubleSide
    material.needsUpdate = true
  }

  private setDistance (next: number) {
    this.distance = Math.min(120, Math.max(6, next))
    this.dirty = true
  }

  private syncTarget () {
    const self = this.live()?.self
    if (!self) return
    // Pose appears to be eye level — orbit around the eyes.
    this.target.set(self.x, self.y, self.z)
  }

  private updateCamera () {
    this.syncTarget()
    const cosP = Math.cos(this.pitch)
    const sinP = Math.sin(this.pitch)
    const cosY = Math.cos(this.yaw)
    const sinY = Math.sin(this.yaw)
    this.camera.position.set(
      this.target.x + this.distance * cosP * sinY,
      this.target.y + this.distance * sinP,
      this.target.z + this.distance * cosP * cosY
    )
    this.camera.lookAt(this.target)
  }

  private onDown = (event: PointerEvent) => {
    if (!this.active()) return
    if ((event.target as Element).closest?.('.map-tools, .map-chat, .map-area, button, input, form')) return
    this.stage.setPointerCapture(event.pointerId)
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: this.distance }
    }
  }

  private onMove = (event: PointerEvent) => {
    if (!this.active()) return
    const previous = this.pointers.get(event.pointerId)
    if (!previous) return
    const next = { x: event.clientX, y: event.clientY }
    this.pointers.set(event.pointerId, next)
    if (this.pointers.size === 1) {
      this.yaw -= (next.x - previous.x) * 0.008
      this.pitch = Math.min(1.35, Math.max(0.08, this.pitch + (next.y - previous.y) * 0.008))
      this.dirty = true
      return
    }
    if (this.pointers.size === 2 && this.pinch) {
      const [a, b] = [...this.pointers.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
      this.setDistance(this.pinch.scale * (this.pinch.dist / dist))
    }
  }

  private onUp = (event: PointerEvent) => {
    this.pointers.delete(event.pointerId)
    if (this.pointers.size < 2) this.pinch = null
  }

  private onWheel = (event: WheelEvent) => {
    if (!this.active()) return
    if ((event.target as Element).closest?.('.map-chat, .map-area, input')) return
    event.preventDefault()
    this.setDistance(this.distance * (event.deltaY > 0 ? 1.1 : 1 / 1.1))
  }

  private draw () {
    if (!this.active()) return
    const state = this.live()
    this.scheduleSection(state)
    this.updateCamera()
    if (this.dirty) {
      this.updateMarkers(state)
      this.dirty = false
    }
    this.renderer.render(this.scene, this.camera)
  }

  private disposeTerrain () {
    if (!this.terrain) return
    this.scene.remove(this.terrain)
    this.terrain.geometry.dispose()
    ;(this.terrain.material as THREE.Material).dispose()
    this.terrain = null
  }

  private scheduleSection (state: DashState | null) {
    if (!state || state.status === 'offline' || !state.self) return
    if (Date.now() < this.sectionRetryAt) return
    const self = state.self
    const bx = Math.floor(self.x)
    const by = Math.trunc(self.y)
    const bz = Math.floor(self.z)
    const half = Math.floor(SIZE / 2)
    // Refetch when the 16³ window moves, not on every block of walk jitter.
    const ox = bx - half
    const oy = by - half
    const oz = bz - half
    const placeKey = [state.dimension || '', ox, oy, oz, SIZE].join(':')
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
      this.placeTimer = window.setTimeout(() => {
        this.placeTimer = 0
        void this.requestSection(this.pendingX, this.pendingY, this.pendingZ)
      }, 80)
      return
    }

    // Same cube, newer terrain: one refresh per second max (don't reset the timer).
    if (rev !== this.sectionRev && !this.revTimer && !this.placeTimer) {
      this.revTimer = window.setTimeout(() => {
        this.revTimer = 0
        this.sectionRev = this.live()?.terrainRev || rev
        void this.requestSection(this.pendingX, this.pendingY, this.pendingZ)
      }, 1000)
    }
  }

  private async requestSection (x: number, y: number, z: number) {
    const id = ++this.sectionRequest
    const params = new URLSearchParams({
      x: String(x),
      y: String(y),
      z: String(z),
      size: String(SIZE)
    })
    const value = token()
    if (value) params.set('token', value)
    const res = await fetch('/api/section?' + params).catch(() => null)
    if (id !== this.sectionRequest) return
    if (!res || !res.ok) {
      this.sectionRetryAt = Date.now() + 2000
      return
    }
    const type = res.headers.get('content-type') || ''
    if (!type.includes('octet-stream')) {
      this.sectionRetryAt = Date.now() + 2000
      return
    }
    const buf = await res.arrayBuffer()
    if (id !== this.sectionRequest) return
    const cube = parseSection(buf)
    if (!cube) {
      this.sectionRetryAt = Date.now() + 2000
      return
    }
    this.disposeTerrain()
    this.cube = cube
    const mesh = buildVoxelMesh(cube)
    if (!mesh.geometry.getAttribute('position') || mesh.geometry.getAttribute('position').count === 0) {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
      this.dirty = true
      return
    }
    this.terrain = mesh
    this.applyCullFaces()
    this.scene.add(mesh)
    this.dirty = true
  }

  private addWireEdge (
    color: THREE.Color,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    thick: number
  ) {
    const dx = bx - ax
    const dy = by - ay
    const dz = bz - az
    const len = Math.hypot(dx, dy, dz) || 0.001
    const mat = new THREE.MeshBasicMaterial({ color, depthTest: true })
    const mesh = new THREE.Mesh(this.wireGeo, mat)
    mesh.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2)
    if (Math.abs(dy) >= Math.abs(dx) && Math.abs(dy) >= Math.abs(dz)) {
      mesh.scale.set(thick, len, thick)
    } else if (Math.abs(dx) >= Math.abs(dz)) {
      mesh.scale.set(len, thick, thick)
    } else {
      mesh.scale.set(thick, thick, len)
    }
    this.markers.add(mesh)
  }

  private updateMarkers (state: DashState | null) {
    while (this.markers.children.length) {
      const child = this.markers.children[0]
      this.markers.remove(child)
      if (child instanceof THREE.Mesh) (child.material as THREE.Material).dispose()
    }
    if (!state) return

    const addMarker = (pose: Pose | { x: number; y: number; z: number }, color: string, scale = 1) => {
      const tint = new THREE.Color(color)
      const eyeX = pose.x
      const eyeY = pose.y
      const eyeZ = pose.z
      const feetY = eyeY - EYE_HEIGHT * scale
      const w = (BODY_WIDTH * scale) / 2
      const d = (BODY_DEPTH * scale) / 2
      const top = feetY + BODY_HEIGHT * scale
      const thick = WIRE_THICK * scale
      const x0 = eyeX - w
      const x1 = eyeX + w
      const z0 = eyeZ - d
      const z1 = eyeZ + d

      // Thick AABB wireframe (pose treated as eye level).
      const corners: Array<[number, number, number]> = [
        [x0, feetY, z0], [x1, feetY, z0], [x1, feetY, z1], [x0, feetY, z1],
        [x0, top, z0], [x1, top, z0], [x1, top, z1], [x0, top, z1]
      ]
      const edges: Array<[number, number]> = [
        [0, 1], [1, 2], [2, 3], [3, 0],
        [4, 5], [5, 6], [6, 7], [7, 4],
        [0, 4], [1, 5], [2, 6], [3, 7]
      ]
      for (const [a, b] of edges) {
        const ca = corners[a]
        const cb = corners[b]
        this.addWireEdge(tint, ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], thick)
      }

      // Exact pose origin (eye) as a bright dot.
      const originMat = new THREE.MeshBasicMaterial({ color: 0xffffff })
      const origin = new THREE.Mesh(this.originGeo, originMat)
      origin.position.set(eyeX, eyeY, eyeZ)
      origin.scale.setScalar(scale)
      this.markers.add(origin)

      const coreMat = new THREE.MeshBasicMaterial({ color: tint })
      const core = new THREE.Mesh(this.originGeo, coreMat)
      core.position.set(eyeX, eyeY, eyeZ)
      core.scale.setScalar(0.55 * scale)
      this.markers.add(core)
    }

    for (const player of state.players || []) {
      if (player.self || !player.hasPosition) continue
      addMarker(player, player.color || '#89d7a6', player.hidden ? 0.7 : 1)
    }
    if (state.self) {
      addMarker(state.self, cssColor('--md-sys-color-primary', '#89d7a6'), 1)
    }
  }
}
