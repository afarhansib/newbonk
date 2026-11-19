import * as THREE from 'three'

export interface SkinModelPayload {
  key: string
  width: number
  height: number
  armSize: string
  resourcePatch: string
  geometry: string | null
}

export interface BedrockFaceUv {
  uv: [number, number]
  uv_size?: [number, number]
}

export interface BedrockPerFaceUv {
  north?: BedrockFaceUv
  south?: BedrockFaceUv
  east?: BedrockFaceUv
  west?: BedrockFaceUv
  up?: BedrockFaceUv
  down?: BedrockFaceUv
}

export interface BedrockCube {
  origin: [number, number, number]
  size: [number, number, number]
  uv?: [number, number] | BedrockPerFaceUv
  inflate?: number
  mirror?: boolean
  pivot?: [number, number, number]
  rotation?: [number, number, number]
}

export interface BedrockPolyMesh {
  normalized_uvs?: boolean
  positions?: Array<[number, number, number]>
  normals?: Array<[number, number, number]>
  uvs?: Array<[number, number]>
  polys?: Array<Array<[number, number, number]>> | 'tri_list' | 'quad_list'
}

export interface BedrockBone {
  name: string
  parent?: string
  pivot?: [number, number, number]
  rotation?: [number, number, number]
  mirror?: boolean
  neverRender?: boolean
  cubes?: BedrockCube[]
  poly_mesh?: BedrockPolyMesh
}

export interface ParsedBedrockGeometry {
  identifier: string
  textureWidth: number
  textureHeight: number
  bones: BedrockBone[]
  isCustom: boolean
}

const STANDARD_GEO_IDS = new Set([
  'geometry.humanoid.custom',
  'geometry.humanoid.customSlim',
  'geometry.humanoid.customslim'
])

const STANDARD_BONES = new Set([
  'root', 'waist', 'body', 'head', 'hat', 'jacket',
  'rightarm', 'leftarm', 'rightsleeve', 'leftsleeve',
  'rightleg', 'leftleg', 'rightpants', 'leftpants',
  'rightitem', 'leftitem', 'cape'
])

const DEG2RAD = Math.PI / 180

function extractDefaultGeoId (resourcePatch: string): string | null {
  if (!resourcePatch) return null
  try {
    const parsed = JSON.parse(resourcePatch) as { geometry?: { default?: string } }
    if (typeof parsed?.geometry?.default === 'string' && parsed.geometry.default.trim()) {
      return parsed.geometry.default.trim()
    }
  } catch { /* ignore malformed patch */ }
  return null
}

function buildStandardHumanoid (slim: boolean, legacy64x32: boolean): ParsedBedrockGeometry {
  const armW = slim ? 3 : 4
  const bones: BedrockBone[] = [
    { name: 'root', pivot: [0, 0, 0] },
    { name: 'waist', parent: 'root', pivot: [0, 12, 0] },
    {
      name: 'body',
      parent: 'waist',
      pivot: [0, 24, 0],
      cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] }]
    },
    {
      name: 'head',
      parent: 'body',
      pivot: [0, 24, 0],
      cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }]
    },
    {
      name: 'hat',
      parent: 'head',
      pivot: [0, 24, 0],
      cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [32, 0], inflate: 0.5 }]
    },
    {
      name: 'rightArm',
      parent: 'body',
      pivot: [-5, 22, 0],
      cubes: [{ origin: [-4 - armW, 12, -2], size: [armW, 12, 4], uv: [40, 16] }]
    },
    {
      name: 'leftArm',
      parent: 'body',
      pivot: [5, 22, 0],
      cubes: [
        legacy64x32
          ? { origin: [4, 12, -2], size: [armW, 12, 4], uv: [40, 16], mirror: true }
          : { origin: [4, 12, -2], size: [armW, 12, 4], uv: [32, 48] }
      ]
    },
    {
      name: 'rightLeg',
      parent: 'root',
      pivot: [-1.9, 12, 0],
      cubes: [{ origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 16] }]
    },
    {
      name: 'leftLeg',
      parent: 'root',
      pivot: [1.9, 12, 0],
      cubes: [
        legacy64x32
          ? { origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [0, 16], mirror: true }
          : { origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [16, 48] }
      ]
    }
  ]

  if (!legacy64x32) {
    bones.push(
      {
        name: 'jacket',
        parent: 'body',
        pivot: [0, 24, 0],
        cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 32], inflate: 0.25 }]
      },
      {
        name: 'rightSleeve',
        parent: 'rightArm',
        pivot: [-5, 22, 0],
        cubes: [{ origin: [-4 - armW, 12, -2], size: [armW, 12, 4], uv: [40, 32], inflate: 0.25 }]
      },
      {
        name: 'leftSleeve',
        parent: 'leftArm',
        pivot: [5, 22, 0],
        cubes: [{ origin: [4, 12, -2], size: [armW, 12, 4], uv: [48, 48], inflate: 0.25 }]
      },
      {
        name: 'rightPants',
        parent: 'rightLeg',
        pivot: [-1.9, 12, 0],
        cubes: [{ origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 32], inflate: 0.25 }]
      },
      {
        name: 'leftPants',
        parent: 'leftLeg',
        pivot: [1.9, 12, 0],
        cubes: [{ origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [0, 48], inflate: 0.25 }]
      }
    )
  }

  return {
    identifier: slim ? 'geometry.humanoid.customSlim' : 'geometry.humanoid.custom',
    textureWidth: 64,
    textureHeight: legacy64x32 ? 32 : 64,
    bones,
    isCustom: false
  }
}

function detectCustomGeometry (id: string, bones: BedrockBone[]): boolean {
  if (id && !STANDARD_GEO_IDS.has(id) && !STANDARD_GEO_IDS.has(id.toLowerCase())) {
    return true
  }
  let cubeCount = 0
  for (const bone of bones) {
    if (bone.neverRender) continue
    if (bone.name && !STANDARD_BONES.has(bone.name.toLowerCase())) return true
    if (bone.cubes) cubeCount += bone.cubes.length
    if (bone.poly_mesh && Array.isArray(bone.poly_mesh.polys) && bone.poly_mesh.polys.length > 6) {
      return true
    }
  }
  return cubeCount > 14
}

export function parseBedrockGeometry (
  model: Pick<SkinModelPayload, 'geometry' | 'resourcePatch' | 'armSize' | 'width' | 'height'>
): ParsedBedrockGeometry {
  const defaultId = extractDefaultGeoId(model.resourcePatch)
  const slim = model.armSize === 'slim' || Boolean(defaultId && defaultId.toLowerCase().includes('slim'))
  const legacy64x32 = model.width > 0 && model.height > 0 && model.height * 2 === model.width

  if (!model.geometry) {
    return buildStandardHumanoid(slim, legacy64x32)
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(model.geometry) as Record<string, unknown>
  } catch {
    return buildStandardHumanoid(slim, legacy64x32)
  }

  const candidates: Array<{
    identifier: string
    textureWidth: number
    textureHeight: number
    bones: BedrockBone[]
  }> = []

  // Format 1.12.0+ ("minecraft:geometry": [...])
  if (Array.isArray(parsed['minecraft:geometry'])) {
    for (const entry of parsed['minecraft:geometry'] as Array<Record<string, unknown>>) {
      if (!entry || typeof entry !== 'object') continue
      const desc = (entry.description || {}) as Record<string, unknown>
      const id = typeof desc.identifier === 'string' ? desc.identifier : ''
      const tw = Number(desc.texture_width) || model.width || 64
      const th = Number(desc.texture_height) || model.height || 64
      const bones = Array.isArray(entry.bones) ? (entry.bones as BedrockBone[]) : []
      candidates.push({ identifier: id, textureWidth: tw, textureHeight: th, bones })
    }
  } else {
    // Format 1.8.0 / 1.10.0 ({ "format_version": "1.8.0", "geometry.foo": { ... } })
    for (const [key, val] of Object.entries(parsed)) {
      if (key === 'format_version' || !val || typeof val !== 'object' || Array.isArray(val)) continue
      const obj = val as Record<string, unknown>
      const tw = Number(obj.texturewidth ?? obj.texture_width) || model.width || 64
      const th = Number(obj.textureheight ?? obj.texture_height) || model.height || 64
      const bones = Array.isArray(obj.bones) ? (obj.bones as BedrockBone[]) : []
      // Strip optional ":geometry.parent" inheritance suffix for matching
      const baseId = key.split(':')[0]
      candidates.push({ identifier: baseId, textureWidth: tw, textureHeight: th, bones })
    }
  }

  if (!candidates.length) {
    return buildStandardHumanoid(slim, legacy64x32)
  }

  let chosen = defaultId
    ? candidates.find((c) => c.identifier === defaultId) ||
      candidates.find((c) => c.identifier.toLowerCase() === defaultId.toLowerCase())
    : undefined
  if (!chosen) {
    chosen = candidates.find((c) => c.identifier !== 'geometry.cape') || candidates[0]
  }

  const hasRenderable = chosen.bones.some(
    (b) => !b.neverRender && ((b.cubes && b.cubes.length > 0) || Boolean(b.poly_mesh))
  )
  if (!hasRenderable) {
    return buildStandardHumanoid(slim, legacy64x32)
  }

  return {
    identifier: chosen.identifier,
    textureWidth: chosen.textureWidth,
    textureHeight: chosen.textureHeight,
    bones: chosen.bones,
    isCustom: detectCustomGeometry(chosen.identifier, chosen.bones)
  }
}

type FaceName = 'north' | 'south' | 'east' | 'west' | 'up' | 'down'

interface QuadSpec {
  // Four corners in local cube space (already in Three.js X-mirrored space):
  // [topLeft, topRight, bottomLeft, bottomRight] when looking directly at the face from outside
  corners: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number]
  ]
  normal: [number, number, number]
  // [u0, v0, u1, v1] in top-down texture pixels
  uvRect: [number, number, number, number]
}

function buildCubeGeometry (
  cube: BedrockCube,
  texW: number,
  texH: number,
  boneMirror: boolean
): THREE.BufferGeometry | null {
  const [ox, oy, oz] = cube.origin || [0, 0, 0]
  const [sw, sh, sd] = cube.size || [0, 0, 0]
  const inflate = cube.inflate ?? 0
  const mirror = cube.mirror ?? boneMirror

  // Convert Bedrock cube bounds [ox..ox+sw, oy..oy+sh, oz..oz+sd] to Three.js X-mirrored space:
  // threeX = -bedrockX -> [-(ox + sw), -ox]
  const x0 = -(ox + sw) - inflate
  const x1 = -ox + inflate
  const y0 = oy - inflate
  const y1 = oy + sh + inflate
  const z0 = oz - inflate
  const z1 = oz + sd + inflate

  const quads: QuadSpec[] = []

  const addFace = (face: FaceName, u0: number, v0: number, u1: number, v1: number) => {
    // Skip zero-area faces (e.g., flat 8x10x0 cape/hair planes skip their 0-thickness sides)
    if ((face === 'north' || face === 'south') && (x1 === x0 || y1 === y0)) return
    if ((face === 'east' || face === 'west') && (z1 === z0 || y1 === y0)) return
    if ((face === 'up' || face === 'down') && (x1 === x0 || z1 === z0)) return

    if (face === 'north') {
      // -Z face (front): viewed from -Z, viewer's left is +X (x1), viewer's right is -X (x0)
      quads.push({
        corners: [
          [x1, y1, z0],
          [x0, y1, z0],
          [x1, y0, z0],
          [x0, y0, z0]
        ],
        normal: [0, 0, -1],
        uvRect: [u0, v0, u1, v1]
      })
    } else if (face === 'south') {
      // +Z face (back): viewed from +Z, viewer's left is -X (x0), viewer's right is +X (x1)
      quads.push({
        corners: [
          [x0, y1, z1],
          [x1, y1, z1],
          [x0, y0, z1],
          [x1, y0, z1]
        ],
        normal: [0, 0, 1],
        uvRect: [u0, v0, u1, v1]
      })
    } else if (face === 'east') {
      // Bedrock -X (character's right) -> Three.js +X (x1): viewed from +X, viewer's left is +Z (z1), viewer's right is -Z (z0)
      quads.push({
        corners: [
          [x1, y1, z1],
          [x1, y1, z0],
          [x1, y0, z1],
          [x1, y0, z0]
        ],
        normal: [1, 0, 0],
        uvRect: [u0, v0, u1, v1]
      })
    } else if (face === 'west') {
      // Bedrock +X (character's left) -> Three.js -X (x0): viewed from -X, viewer's left is -Z (z0), viewer's right is +Z (z1)
      quads.push({
        corners: [
          [x0, y1, z0],
          [x0, y1, z1],
          [x0, y0, z0],
          [x0, y0, z1]
        ],
        normal: [-1, 0, 0],
        uvRect: [u0, v0, u1, v1]
      })
    } else if (face === 'up') {
      // +Y face (top): viewed from +Y looking down, top edge is +Z (back) or -Z (front)?
      // Standard Minecraft skin top of head: top of UV is back (+Z), bottom of UV is front (-Z), left of UV is +X (x1)
      quads.push({
        corners: [
          [x1, y1, z1],
          [x0, y1, z1],
          [x1, y1, z0],
          [x0, y1, z0]
        ],
        normal: [0, 1, 0],
        uvRect: [u0, v0, u1, v1]
      })
    } else if (face === 'down') {
      // -Y face (bottom): viewed from -Y looking up, top of UV is front (-Z), bottom of UV is back (+Z), left is +X (x1)
      quads.push({
        corners: [
          [x1, y0, z0],
          [x0, y0, z0],
          [x1, y0, z1],
          [x0, y0, z1]
        ],
        normal: [0, -1, 0],
        uvRect: [u0, v0, u1, v1]
      })
    }
  }

  if (Array.isArray(cube.uv)) {
    const [u, v] = cube.uv
    const w = sw
    const h = sh
    const d = sd

    const addBoxFace = (face: FaceName, fx: number, fy: number, fw: number, fh: number, flipV = false) => {
      let u0 = fx
      let u1 = fx + fw
      let v0 = fy
      let v1 = fy + fh
      if (mirror) {
        const tmp = u0
        u0 = u1
        u1 = tmp
      }
      if (flipV) {
        const tmp = v0
        v0 = v1
        v1 = tmp
      }
      addFace(face, u0, v0, u1, v1)
    }

    addBoxFace('north', u + d, v + d, w, h)
    addBoxFace('south', u + d + w + d, v + d, w, h)
    // When mirrored, east and west swap texture regions
    if (mirror) {
      addBoxFace('west', u, v + d, d, h)
      addBoxFace('east', u + d + w, v + d, d, h)
    } else {
      addBoxFace('east', u, v + d, d, h)
      addBoxFace('west', u + d + w, v + d, d, h)
    }
    addBoxFace('up', u + d, v, w, d)
    addBoxFace('down', u + d + w, v, w, d, true)
  } else if (cube.uv && typeof cube.uv === 'object') {
    const uvMap = cube.uv
    const defaults: Record<FaceName, [number, number]> = {
      north: [sw, sh],
      south: [sw, sh],
      east: [sd, sh],
      west: [sd, sh],
      up: [sw, sd],
      down: [sw, sd]
    }
    const faces: FaceName[] = ['north', 'south', 'east', 'west', 'up', 'down']
    for (const face of faces) {
      const entry = uvMap[face]
      if (!entry || !Array.isArray(entry.uv)) continue
      const [fu, fv] = entry.uv
      const [fw, fh] = entry.uv_size || defaults[face]
      addFace(face, fu, fv, fu + fw, fv + fh)
    }
  } else {
    // Fallback UV [0, 0]
    addFace('north', 0, 0, sw, sh)
    addFace('south', 0, 0, sw, sh)
    addFace('east', 0, 0, sd, sh)
    addFace('west', 0, 0, sd, sh)
    addFace('up', 0, 0, sw, sd)
    addFace('down', 0, 0, sw, sd)
  }

  if (!quads.length) return null

  const positions = new Float32Array(quads.length * 6 * 3)
  const normals = new Float32Array(quads.length * 6 * 3)
  const uvs = new Float32Array(quads.length * 6 * 2)

  let pi = 0
  let ni = 0
  let ui = 0

  for (const q of quads) {
    const [tl, tr, bl, br] = q.corners
    const [nx, ny, nz] = q.normal
    const [u0px, v0px, u1px, v1px] = q.uvRect

    const u0 = u0px / texW
    const u1 = u1px / texW
    // Three.js CanvasTexture / Texture has flipY = true, so v=1 is top of image
    const v0 = 1 - v0px / texH
    const v1 = 1 - v1px / texH

    // Two CCW triangles: (tl, bl, br) and (tl, br, tr)
    const verts: Array<[[number, number, number], [number, number]]> = [
      [tl, [u0, v0]],
      [bl, [u0, v1]],
      [br, [u1, v1]],
      [tl, [u0, v0]],
      [br, [u1, v1]],
      [tr, [u1, v0]]
    ]

    for (const [pos, uv] of verts) {
      positions[pi++] = pos[0]
      positions[pi++] = pos[1]
      positions[pi++] = pos[2]
      normals[ni++] = nx
      normals[ni++] = ny
      normals[ni++] = nz
      uvs[ui++] = uv[0]
      uvs[ui++] = uv[1]
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  return geo
}

function buildPolyMeshGeometry (
  pm: BedrockPolyMesh,
  texW: number,
  texH: number
): THREE.BufferGeometry | null {
  const posList = pm.positions
  const normList = pm.normals
  const uvList = pm.uvs
  if (!Array.isArray(posList) || !posList.length) return null

  const normalized = pm.normalized_uvs !== false
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []

  const pushVert = (pIdx: number, nIdx: number, uIdx: number) => {
    const p = posList[pIdx] || [0, 0, 0]
    const n = normList?.[nIdx] || [0, 1, 0]
    const u = uvList?.[uIdx] || [0, 0]
    // Mirror X to match Bedrock -> Three.js coordinate conversion
    positions.push(-p[0], p[1], p[2])
    normals.push(-n[0], n[1], n[2])
    if (normalized) {
      uvs.push(u[0], u[1])
    } else {
      uvs.push(u[0] / texW, 1 - u[1] / texH)
    }
  }

  if (Array.isArray(pm.polys)) {
    for (const poly of pm.polys) {
      if (!Array.isArray(poly) || poly.length < 3) continue
      const v0 = poly[0]
      const v1 = poly[1]
      const v2 = poly[2]
      // Reverse winding (v0, v2, v1) because we mirrored X
      pushVert(v0[0], v0[1], v0[2])
      pushVert(v2[0], v2[1], v2[2])
      pushVert(v1[0], v1[1], v1[2])

      if (poly.length >= 4) {
        const v3 = poly[3]
        // Bedrock encodes triangles inside 4-vertex arrays by duplicating the last vertex
        if (v3[0] !== v2[0] && v3[0] !== v0[0]) {
          pushVert(v0[0], v0[1], v0[2])
          pushVert(v3[0], v3[1], v3[2])
          pushVert(v2[0], v2[1], v2[2])
        }
      }
    }
  } else if (pm.polys === 'tri_list') {
    for (let i = 0; i + 2 < posList.length; i += 3) {
      pushVert(i, i, i)
      pushVert(i + 2, i + 2, i + 2)
      pushVert(i + 1, i + 1, i + 1)
    }
  } else if (pm.polys === 'quad_list') {
    for (let i = 0; i + 3 < posList.length; i += 4) {
      pushVert(i, i, i)
      pushVert(i + 2, i + 2, i + 2)
      pushVert(i + 1, i + 1, i + 1)
      pushVert(i, i, i)
      pushVert(i + 3, i + 3, i + 3)
      pushVert(i + 2, i + 2, i + 2)
    }
  }

  if (!positions.length) return null

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geo
}

function applyBedrockRotation (obj: THREE.Object3D, rot?: [number, number, number]) {
  if (!rot) return
  const [rx, ry, rz] = rot
  if (!rx && !ry && !rz) return
  obj.rotation.order = 'ZYX'
  obj.rotation.set(-rx * DEG2RAD, -ry * DEG2RAD, rz * DEG2RAD)
}

export interface BuiltSkinModel {
  root: THREE.Group
  parsed: ParsedBedrockGeometry
  dispose: () => void
}

export function buildSkinModel (
  model: SkinModelPayload,
  textureImage: HTMLImageElement
): BuiltSkinModel {
  const parsed = parseBedrockGeometry(model)
  const tex = new THREE.Texture(textureImage)
  tex.magFilter = THREE.NearestFilter
  tex.minFilter = THREE.NearestFilter
  tex.generateMipmaps = false
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true

  const material = new THREE.MeshStandardMaterial({
    map: tex,
    alphaTest: 0.1,
    transparent: true,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0.0
  })

  const root = new THREE.Group()
  const geometries: THREE.BufferGeometry[] = []

  // Create bone groups keyed by name
  const boneMap = new Map<string, { bone: BedrockBone; group: THREE.Group; pivot: [number, number, number] }>()

  for (const bone of parsed.bones) {
    const group = new THREE.Group()
    group.name = bone.name || ''
    const pivot: [number, number, number] = bone.pivot
      ? [-bone.pivot[0], bone.pivot[1], bone.pivot[2]]
      : [0, 0, 0]
    boneMap.set(bone.name, { bone, group, pivot })
  }

  // Link parent-child hierarchy with relative pivot positions
  for (const bone of parsed.bones) {
    const entry = boneMap.get(bone.name)!
    const parentEntry = bone.parent ? boneMap.get(bone.parent) : undefined
    if (parentEntry && parentEntry !== entry) {
      entry.group.position.set(
        entry.pivot[0] - parentEntry.pivot[0],
        entry.pivot[1] - parentEntry.pivot[1],
        entry.pivot[2] - parentEntry.pivot[2]
      )
      parentEntry.group.add(entry.group)
    } else {
      entry.group.position.set(entry.pivot[0], entry.pivot[1], entry.pivot[2])
      root.add(entry.group)
    }
    applyBedrockRotation(entry.group, bone.rotation)
  }

  const texW = parsed.textureWidth || textureImage.naturalWidth || 64
  const texH = parsed.textureHeight || textureImage.naturalHeight || 64

  // Populate cubes & poly_mesh for each bone
  for (const bone of parsed.bones) {
    if (bone.neverRender) continue
    const entry = boneMap.get(bone.name)!
    const [bpx, bpy, bpz] = entry.pivot
    const boneMirror = Boolean(bone.mirror)

    if (Array.isArray(bone.cubes)) {
      for (const cube of bone.cubes) {
        const geo = buildCubeGeometry(cube, texW, texH, boneMirror)
        if (!geo) continue
        geometries.push(geo)

        const mesh = new THREE.Mesh(geo, material)
        if (cube.rotation && (cube.rotation[0] || cube.rotation[1] || cube.rotation[2])) {
          const cPivot: [number, number, number] = cube.pivot
            ? [-cube.pivot[0], cube.pivot[1], cube.pivot[2]]
            : [bpx, bpy, bpz]
          const pivotGroup = new THREE.Group()
          pivotGroup.position.set(cPivot[0] - bpx, cPivot[1] - bpy, cPivot[2] - bpz)
          applyBedrockRotation(pivotGroup, cube.rotation)
          mesh.position.set(-cPivot[0], -cPivot[1], -cPivot[2])
          pivotGroup.add(mesh)
          entry.group.add(pivotGroup)
        } else {
          mesh.position.set(-bpx, -bpy, -bpz)
          entry.group.add(mesh)
        }
      }
    }

    if (bone.poly_mesh) {
      const geo = buildPolyMeshGeometry(bone.poly_mesh, texW, texH)
      if (geo) {
        geometries.push(geo)
        const mesh = new THREE.Mesh(geo, material)
        mesh.position.set(-bpx, -bpy, -bpz)
        entry.group.add(mesh)
      }
    }
  }

  return {
    root,
    parsed,
    dispose: () => {
      for (const g of geometries) g.dispose()
      material.dispose()
      tex.dispose()
    }
  }
}

function addStandardLighting (scene: THREE.Scene) {
  const ambient = new THREE.AmbientLight(0xffffff, 1.35)
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8b96a8, 0.7)
  // Front-top-left key light (character faces -Z)
  const key = new THREE.DirectionalLight(0xffffff, 0.95)
  key.position.set(18, 36, -34)
  // Subtle back-right rim light
  const rim = new THREE.DirectionalLight(0xdce8ff, 0.35)
  rim.position.set(-22, 20, 28)
  scene.add(ambient, hemi, key, rim)
}

function computeAutoFrame (root: THREE.Object3D, fovDeg: number, aspect: number) {
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  if (box.isEmpty()) {
    return {
      center: new THREE.Vector3(0, 16, 0),
      distance: 62
    }
  }
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const vFov = fovDeg * DEG2RAD
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect)

  // Account for diagonal projection from 3/4 view
  const horizExtent = Math.hypot(size.x, size.z) * 0.85
  const distV = (size.y * 0.5) / Math.tan(vFov / 2)
  const distH = (horizExtent * 0.5) / Math.tan(hFov / 2)
  const distance = Math.max(distV, distH, 12) * 1.24 + Math.max(size.x, size.z) * 0.25

  return { center, distance }
}

// ============================================================================
// Shared Single WebGLRenderer Thumbnail Queue
// ============================================================================

export interface ThumbnailResult {
  dataUrl: string
  isCustom: boolean
  geometryId: string
  width: number
  height: number
}

const THUMB_W = 220
const THUMB_H = 260
const THUMB_FOV = 32

let sharedRenderer: THREE.WebGLRenderer | null = null
let sharedScene: THREE.Scene | null = null
let sharedCamera: THREE.PerspectiveCamera | null = null

function getSharedRenderer () {
  if (!sharedRenderer) {
    sharedRenderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: false,
      preserveDrawingBuffer: true
    })
    sharedRenderer.setPixelRatio(1)
    sharedRenderer.setSize(THUMB_W, THUMB_H, false)
    sharedRenderer.outputColorSpace = THREE.SRGBColorSpace
    sharedRenderer.setClearColor(0x000000, 0)

    sharedScene = new THREE.Scene()
    addStandardLighting(sharedScene)
    sharedCamera = new THREE.PerspectiveCamera(THUMB_FOV, THUMB_W / THUMB_H, 0.1, 1000)
  }
  return {
    renderer: sharedRenderer,
    scene: sharedScene!,
    camera: sharedCamera!
  }
}

const thumbnailCache = new Map<string, ThumbnailResult>()

interface QueueItem {
  key: string
  load: () => Promise<{ model: SkinModelPayload; image: HTMLImageElement }>
  resolve: (res: ThumbnailResult) => void
  reject: (err: unknown) => void
}

const pendingMap = new Map<string, Promise<ThumbnailResult>>()
const renderQueue: QueueItem[] = []
let processing = false

async function processQueue () {
  if (processing) return
  processing = true
  try {
    while (renderQueue.length > 0) {
      const item = renderQueue.shift()!
      try {
        const { model, image } = await item.load()
        const { renderer, scene, camera } = getSharedRenderer()
        const built = buildSkinModel(model, image)
        scene.add(built.root)

        const { center, distance } = computeAutoFrame(built.root, THUMB_FOV, THUMB_W / THUMB_H)
        // Flattering 3/4 front angle: character faces -Z, slightly rotated to show depth
        const az = -26 * DEG2RAD
        const el = 11 * DEG2RAD
        camera.position.set(
          center.x + Math.sin(az) * Math.cos(el) * distance,
          center.y + Math.sin(el) * distance,
          center.z - Math.cos(az) * Math.cos(el) * distance
        )
        camera.lookAt(center)
        camera.updateProjectionMatrix()

        renderer.render(scene, camera)
        const dataUrl = renderer.domElement.toDataURL('image/png')

        scene.remove(built.root)
        built.dispose()

        const result: ThumbnailResult = {
          dataUrl,
          isCustom: built.parsed.isCustom,
          geometryId: built.parsed.identifier,
          width: model.width || image.naturalWidth,
          height: model.height || image.naturalHeight
        }
        thumbnailCache.set(item.key, result)
        item.resolve(result)
      } catch (err) {
        pendingMap.delete(item.key)
        item.reject(err)
      }
      // Yield a frame between renders so the UI stays responsive
      await new Promise<void>((r) => requestAnimationFrame(() => r()))
    }
  } finally {
    processing = false
  }
}

export function getCachedThumbnail (skinKey: string): ThumbnailResult | undefined {
  return thumbnailCache.get(skinKey)
}

export function enqueueSkinThumbnail (
  skinKey: string,
  load: () => Promise<{ model: SkinModelPayload; image: HTMLImageElement }>
): Promise<ThumbnailResult> {
  const cached = thumbnailCache.get(skinKey)
  if (cached) return Promise.resolve(cached)

  const existing = pendingMap.get(skinKey)
  if (existing) return existing

  const promise = new Promise<ThumbnailResult>((resolve, reject) => {
    renderQueue.push({ key: skinKey, load, resolve, reject })
    void processQueue()
  })
  pendingMap.set(skinKey, promise)
  return promise
}

// ============================================================================
// Interactive 3D Orbit Viewer (for Modal Preview)
// ============================================================================

export interface OrbitViewerHandle {
  reset: () => void
  dispose: () => void
}

export function mountOrbitViewer (
  canvas: HTMLCanvasElement,
  model: SkinModelPayload,
  textureImage: HTMLImageElement
): OrbitViewerHandle {
  const width = canvas.clientWidth || 340
  const height = canvas.clientHeight || 380
  const fov = 32

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(width, height, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.setClearColor(0x000000, 0)

  const scene = new THREE.Scene()
  addStandardLighting(scene)

  const camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 1000)
  const built = buildSkinModel(model, textureImage)
  scene.add(built.root)

  const frame = computeAutoFrame(built.root, fov, width / height)
  const target = frame.center.clone()
  let distance = frame.distance
  let azimuth = -24 * DEG2RAD
  let elevation = 10 * DEG2RAD
  let dragging = false
  let lastX = 0
  let lastY = 0
  let userInteracted = false
  let disposed = false
  let rafId = 0

  const updateCamera = () => {
    camera.position.set(
      target.x + Math.sin(azimuth) * Math.cos(elevation) * distance,
      target.y + Math.sin(elevation) * distance,
      target.z - Math.cos(azimuth) * Math.cos(elevation) * distance
    )
    camera.lookAt(target)
  }

  const onPointerDown = (e: PointerEvent) => {
    dragging = true
    userInteracted = true
    lastX = e.clientX
    lastY = e.clientY
    canvas.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return
    const dx = e.clientX - lastX
    const dy = e.clientY - lastY
    lastX = e.clientX
    lastY = e.clientY
    azimuth -= dx * 0.012
    elevation = Math.max(-75 * DEG2RAD, Math.min(75 * DEG2RAD, elevation + dy * 0.012))
  }

  const onPointerUp = (e: PointerEvent) => {
    dragging = false
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId)
    }
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    userInteracted = true
    const factor = e.deltaY > 0 ? 1.08 : 0.92
    distance = Math.max(frame.distance * 0.45, Math.min(frame.distance * 2.5, distance * factor))
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })

  const onResize = () => {
    if (disposed) return
    const w = canvas.clientWidth || 340
    const h = canvas.clientHeight || 380
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null
  ro?.observe(canvas)

  let lastTime = performance.now()
  const animate = (now: number) => {
    if (disposed) return
    const dt = Math.min(0.05, (now - lastTime) / 1000)
    lastTime = now
    if (!dragging && !userInteracted) {
      azimuth += dt * 0.55
    }
    updateCamera()
    renderer.render(scene, camera)
    rafId = requestAnimationFrame(animate)
  }
  updateCamera()
  rafId = requestAnimationFrame(animate)

  return {
    reset: () => {
      azimuth = -24 * DEG2RAD
      elevation = 10 * DEG2RAD
      distance = frame.distance
      userInteracted = false
    },
    dispose: () => {
      disposed = true
      cancelAnimationFrame(rafId)
      ro?.disconnect()
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      scene.remove(built.root)
      built.dispose()
      renderer.dispose()
    }
  }
}
