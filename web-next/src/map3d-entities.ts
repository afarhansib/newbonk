import * as THREE from 'three'
import type { WorldEntity } from './types'

export interface EntityRenderCtx {
  unitBox: THREE.BoxGeometry
  lambertMat: (color: number | string) => THREE.MeshLambertMaterial
  basicMat: (color: number | string, opacity?: number) => THREE.MeshBasicMaterial
}

export interface BuiltEntityModel {
  group: THREE.Group
  hit: THREE.Mesh
  labelY: number
}

function normType (ent: WorldEntity): string {
  return ent.type.replace(/^minecraft:/, '').toLowerCase()
}

export function cubeEntitySize (ent: WorldEntity): number {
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

export function entityPalette (ent: WorldEntity): number {
  const t = normType(ent)
  // Hostile
  if (t.includes('magma_cube') || t.includes('magma')) return 0xff6d00
  if (t.includes('slime')) return 0x7cb342
  if (t.includes('ghast')) return 0xeceff1
  if (t.includes('elder_guardian')) return 0xb0bec5
  if (t.includes('guardian')) return 0x4db6ac
  if (t.includes('drowned')) return 0x4dd0e1
  if (t.includes('husk')) return 0xc5b283
  if (t.includes('zombie_pigman') || t.includes('zombified_piglin')) return 0xd48b8b
  if (t.includes('zombie')) return 0x66bb6a
  if (t.includes('wither_skeleton')) return 0x373a40
  if (t.includes('stray')) return 0x90a4ae
  if (t.includes('bogged')) return 0x7a8c69
  if (t.includes('skeleton')) return 0xe0e0e0
  if (t.includes('creeper')) return 0x43a047
  if (t.includes('cave_spider')) return 0x1b4f5c
  if (t.includes('spider')) return 0x4e342e
  if (t.includes('enderman')) return 0xab47bc
  if (t.includes('witch')) return 0x8e24aa
  if (t.includes('blaze')) return 0xffb300
  if (t.includes('phantom')) return 0x455a8c
  if (t.includes('warden')) return 0x0f3b44
  if (t.includes('shulker')) return 0x9568a8
  if (t.includes('ravager')) return 0x5d6269
  if (t.includes('pillager') || t.includes('vindicator') || t.includes('evoker') || t.includes('illusioner')) return 0x6f7a7e
  if (t.includes('piglin')) return 0xd89b72
  if (t.includes('hoglin') || t.includes('zoglin')) return 0x9c6654
  if (t === 'wither') return 0x2a2c30
  if (t.includes('ender_dragon')) return 0x26222c
  if (t.includes('breeze')) return 0x9fa8da
  if (t.includes('vex')) return 0x7a96ab
  if (t.includes('silverfish')) return 0x8d959b
  if (t.includes('endermite')) return 0x5c366b
  if (t.includes('creaking')) return 0x4a433d
  // Passive / neutral
  if (t.includes('wandering_trader')) return 0x3b6ea5
  if (t.includes('villager')) return 0xd4a373
  if (t.includes('iron_golem')) return 0xd7d2c8
  if (t.includes('snow_golem')) return 0xf2f6f8
  if (t.includes('allay')) return 0x64e5ff
  if (t.includes('pig')) return 0xf09da4
  if (t.includes('mooshroom')) return 0xb8322c
  if (t.includes('cow')) return 0x6d4c41
  if (t.includes('sheep')) return 0xedeae2
  if (t.includes('chicken')) return 0xf5f5f5
  if (t.includes('horse') || t.includes('donkey') || t.includes('mule')) return 0x8d5b3a
  if (t.includes('llama')) return 0xd9c2a3
  if (t.includes('camel')) return 0xd9a86c
  if (t.includes('wolf')) return 0xcbc7bf
  if (t.includes('cat') || t.includes('ocelot')) return 0xd4a056
  if (t.includes('fox')) return 0xe07428
  if (t.includes('rabbit')) return 0xc7a787
  if (t.includes('panda')) return 0xf0f0f0
  if (t.includes('polar_bear')) return 0xeef3f6
  if (t.includes('goat')) return 0xe5e1d8
  if (t.includes('bee')) return 0xf5c531
  if (t.includes('bat')) return 0x54453d
  if (t.includes('parrot')) return 0xe53935
  if (t.includes('frog')) return 0xd98a36
  if (t.includes('strider')) return 0xa8485a
  if (t.includes('sniffer')) return 0x9e3b33
  if (t.includes('armadillo')) return 0xb5867d
  // Aquatic
  if (t.includes('glow_squid')) return 0x4dd0b8
  if (t.includes('squid')) return 0x3d5472
  if (t.includes('dolphin')) return 0x9ab3c9
  if (t.includes('turtle')) return 0x5a9e52
  if (t.includes('axolotl')) return 0xf49ec4
  if (t.includes('pufferfish')) return 0xf2c94c
  if (t.includes('salmon')) return 0xc75c54
  if (t.includes('tropical_fish')) return 0xff8a3d
  if (t.includes('cod') || t.includes('tadpole')) return 0x9e8c72
  // Vehicles & objects
  if (t.includes('xp_orb')) return 0xaeea00
  if (t.includes('boat')) return 0x9c6f44
  if (t.includes('minecart')) return 0x78828a
  if (t.includes('armor_stand')) return 0xb59161
  if (t.includes('ender_crystal') || t.includes('end_crystal')) return 0xf06292
  if (t === 'tnt') return 0xd32f2f
  if (t.includes('fireball')) return 0xff7043
  if (ent.category === 'item') return 0xffd54f
  if (ent.category === 'hostile') return 0xef5350
  if (ent.category === 'aquatic') return 0x4fc3f7
  if (ent.category === 'passive') return 0xaed581
  return 0xb0bec5
}

export function entityTracerY (ent: WorldEntity): number {
  const t = normType(ent)
  if (t.includes('ghast')) return 2.0
  if (t.includes('magma') || t.includes('slime')) return cubeEntitySize(ent) * 0.5
  if (t.includes('ender_dragon')) return 2.2
  if (t.includes('warden') || t.includes('enderman') || t.includes('iron_golem') || t.includes('wither')) return 1.5
  if (t.includes('ravager') || t.includes('horse') || t.includes('llama') || t.includes('camel')) return 1.1
  if (t.includes('elder_guardian')) return 1.1
  if (t.includes('spider') || t.includes('pig') || t.includes('sheep') || t.includes('cow') || t.includes('wolf')) return 0.55
  if (t.includes('chicken') || t.includes('cat') || t.includes('fox') || t.includes('rabbit') || t.includes('frog') || t.includes('silverfish') || t.includes('endermite') || t.includes('turtle') || t.includes('axolotl')) return 0.32
  if (ent.category === 'item') return 0.25
  if (ent.category === 'aquatic') return 0.4
  return 0.85
}

export function buildEntityMesh (ent: WorldEntity, ctx: EntityRenderCtx): BuiltEntityModel {
  const group = new THREE.Group()
  group.position.set(ent.x, ent.y, ent.z)
  const modelGroup = new THREE.Group()
  group.add(modelGroup)

  const color = entityPalette(ent)
  const bodyMat = ctx.lambertMat(color)
  const accentMat = ctx.lambertMat(new THREE.Color(color).multiplyScalar(0.74).getHex())
  const darkMat = ctx.basicMat(0x1e2024)
  const whiteMat = ctx.basicMat(0xf5f5f5)

  const addPart = (
    w: number, h: number, d: number,
    x: number, y: number, z: number,
    mat: THREE.Material,
    rot?: [number, number, number]
  ): THREE.Mesh => {
    const m = new THREE.Mesh(ctx.unitBox, mat)
    m.scale.set(w, h, d)
    m.position.set(x, y, z)
    if (rot) m.rotation.set(rot[0], rot[1], rot[2])
    modelGroup.add(m)
    return m
  }

  const faceYaw = () => {
    modelGroup.rotation.y = -((ent.yaw || 0) * Math.PI) / 180
  }

  let hit: THREE.Mesh
  let labelY = 2.1
  let applyEntityScale = true
  const t = normType(ent)

  // --- ITEMS & XP ORBS ---
  if (t === 'xp_orb') {
    applyEntityScale = false
    modelGroup.rotation.y = ((Date.now() * 0.004) + ent.x) % (Math.PI * 2)
    hit = addPart(0.24, 0.24, 0.24, 0, 0.24, 0, ctx.basicMat(0xb2ff59, 0.85))
    addPart(0.14, 0.14, 0.14, 0, 0.24, 0, ctx.basicMat(0xffff8d))
    labelY = 0.65
  } else if (ent.category === 'item') {
    applyEntityScale = false
    modelGroup.rotation.y = ((Date.now() * 0.002) + ent.x) % (Math.PI * 2)
    hit = addPart(0.3, 0.3, 0.3, 0, 0.22, 0, bodyMat)
    labelY = 0.75

  // --- CUBIC / SLIME-LIKE HOSTILES ---
  } else if (t.includes('magma_cube') || t.includes('magma')) {
    applyEntityScale = false
    const s = cubeEntitySize(ent)
    faceYaw()
    hit = addPart(s, s, s, 0, s * 0.5, 0, ctx.lambertMat(0x3a1815))
    const glowMat = ctx.basicMat(0xff6d00)
    addPart(s * 1.03, s * 0.08, s * 1.03, 0, s * 0.27, 0, glowMat)
    addPart(s * 1.03, s * 0.08, s * 1.03, 0, s * 0.65, 0, glowMat)
    const eyeOuterMat = ctx.basicMat(0xffd600)
    const eyeInnerMat = ctx.basicMat(0xff3d00)
    addPart(s * 0.22, s * 0.145, s * 0.04, -s * 0.22, s * 0.58, s * 0.505, eyeOuterMat)
    addPart(s * 0.22, s * 0.145, s * 0.04, s * 0.22, s * 0.58, s * 0.505, eyeOuterMat)
    addPart(s * 0.09, s * 0.09, s * 0.05, -s * 0.22, s * 0.58, s * 0.512, eyeInnerMat)
    addPart(s * 0.09, s * 0.09, s * 0.05, s * 0.22, s * 0.58, s * 0.512, eyeInnerMat)
    labelY = s + 0.38
  } else if (t.includes('slime')) {
    applyEntityScale = false
    const s = cubeEntitySize(ent)
    faceYaw()
    hit = addPart(s, s, s, 0, s * 0.5, 0, ctx.basicMat(0x8bc34a, 0.55))
    addPart(s * 0.72, s * 0.72, s * 0.72, 0, s * 0.5, 0, ctx.lambertMat(0x558b2f))
    const faceMat = ctx.basicMat(0x213615)
    addPart(s * 0.16, s * 0.16, s * 0.04, -s * 0.2, s * 0.6, s * 0.37, faceMat)
    addPart(s * 0.16, s * 0.16, s * 0.04, s * 0.2, s * 0.6, s * 0.37, faceMat)
    addPart(s * 0.1, s * 0.1, s * 0.04, s * 0.1, s * 0.34, s * 0.37, faceMat)
    labelY = s + 0.38
  } else if (t.includes('ghast')) {
    faceYaw()
    hit = addPart(4.0, 4.0, 4.0, 0, 2.0, 0, ctx.lambertMat(0xf0f0f0))
    const faceMat = ctx.basicMat(0x2a2a2e)
    const tearMat = ctx.basicMat(0x9aa4ad)
    addPart(0.75, 0.28, 0.06, -0.95, 2.35, 2.02, faceMat)
    addPart(0.75, 0.28, 0.06, 0.95, 2.35, 2.02, faceMat)
    addPart(0.24, 0.72, 0.05, -0.95, 1.85, 2.015, tearMat)
    addPart(0.24, 0.72, 0.05, 0.95, 1.85, 2.015, tearMat)
    addPart(0.85, 0.45, 0.06, 0, 1.25, 2.02, faceMat)
    const tentacleMat = ctx.lambertMat(0xd2d6da)
    const offsets = [-1.25, 0, 1.25]
    const lengths = [1.5, 1.9, 1.4, 2.0, 1.6, 1.8, 1.4, 2.1, 1.5]
    for (let iz = 0; iz < 3; iz++) {
      for (let ix = 0; ix < 3; ix++) {
        const len = lengths[iz * 3 + ix]
        addPart(0.36, len, 0.36, offsets[ix], -len / 2, offsets[iz], tentacleMat)
      }
    }
    labelY = 4.55

  // --- CREEPER ---
  } else if (t.includes('creeper')) {
    faceYaw()
    const green = ctx.lambertMat(0x4caf50)
    const footMat = ctx.lambertMat(0x388e3c)
    // 4 short stubby feet (2 front, 2 back)
    addPart(0.22, 0.38, 0.22, -0.14, 0.19, 0.18, footMat)
    addPart(0.22, 0.38, 0.22, 0.14, 0.19, 0.18, footMat)
    addPart(0.22, 0.38, 0.22, -0.14, 0.19, -0.18, footMat)
    addPart(0.22, 0.38, 0.22, 0.14, 0.19, -0.18, footMat)
    // Tall armless torso
    hit = addPart(0.46, 0.76, 0.28, 0, 0.76, 0, green)
    // Head + iconic face
    addPart(0.48, 0.48, 0.48, 0, 1.38, 0, green)
    addPart(0.11, 0.11, 0.03, -0.11, 1.46, 0.245, darkMat)
    addPart(0.11, 0.11, 0.03, 0.11, 1.46, 0.245, darkMat)
    addPart(0.12, 0.12, 0.03, 0, 1.34, 0.245, darkMat)
    addPart(0.06, 0.12, 0.03, -0.09, 1.28, 0.245, darkMat)
    addPart(0.06, 0.12, 0.03, 0.09, 1.28, 0.245, darkMat)
    labelY = 1.95

  // --- ENDERMAN ---
  } else if (t.includes('enderman')) {
    faceYaw()
    const black = ctx.lambertMat(0x1a181e)
    const eyeGlow = ctx.basicMat(0xe040fb)
    const eyeLight = ctx.basicMat(0xf3b3ff)
    // Ultra-long thin legs
    addPart(0.12, 1.65, 0.12, -0.13, 0.825, 0, black)
    addPart(0.12, 1.65, 0.12, 0.13, 0.825, 0, black)
    // Compact torso
    hit = addPart(0.46, 0.72, 0.24, 0, 2.01, 0, black)
    // Ultra-long thin arms
    addPart(0.11, 1.55, 0.11, -0.31, 1.62, 0, black)
    addPart(0.11, 1.55, 0.11, 0.31, 1.62, 0, black)
    // Head + glowing purple eyes
    addPart(0.48, 0.48, 0.48, 0, 2.61, 0, black)
    addPart(0.15, 0.06, 0.03, -0.13, 2.61, 0.245, eyeLight)
    addPart(0.15, 0.06, 0.03, 0.13, 2.61, 0.245, eyeLight)
    addPart(0.06, 0.06, 0.04, -0.13, 2.61, 0.25, eyeGlow)
    addPart(0.06, 0.06, 0.04, 0.13, 2.61, 0.25, eyeGlow)
    labelY = 3.15

  // --- SKELETON / STRAY / WITHER SKELETON / BOGGED ---
  } else if (!t.includes('horse') && (t.includes('skeleton') || t.includes('stray') || t.includes('bogged'))) {
    faceYaw()
    const isWither = t.includes('wither')
    const isStray = t.includes('stray')
    const isBogged = t.includes('bogged')
    const s = isWither ? 1.2 : 1.0
    const bone = ctx.lambertMat(isWither ? 0x36393f : isBogged ? 0x899976 : 0xdcdcdc)
    const coat = isStray ? ctx.lambertMat(0x546e7a) : isBogged ? ctx.lambertMat(0x556b45) : bone
    const eye = isStray ? ctx.basicMat(0xb3e5fc) : isBogged ? ctx.basicMat(0x9ccc65) : darkMat
    // Thin skeletal legs
    addPart(0.12 * s, 0.72 * s, 0.12 * s, -0.12 * s, 0.36 * s, 0, bone)
    addPart(0.12 * s, 0.72 * s, 0.12 * s, 0.12 * s, 0.36 * s, 0, bone)
    // Torso
    hit = addPart(0.44 * s, 0.7 * s, 0.22 * s, 0, 1.07 * s, 0, coat)
    // Thin arms raised slightly forward
    addPart(0.11 * s, 0.11 * s, 0.62 * s, -0.3 * s, 1.3 * s, 0.26 * s, bone)
    addPart(0.11 * s, 0.11 * s, 0.62 * s, 0.3 * s, 1.3 * s, 0.26 * s, bone)
    // Skull
    addPart(0.46 * s, 0.46 * s, 0.46 * s, 0, 1.65 * s, 0, bone)
    addPart(0.1 * s, 0.08 * s, 0.03, -0.11 * s, 1.67 * s, 0.235 * s, eye)
    addPart(0.1 * s, 0.08 * s, 0.03, 0.11 * s, 1.67 * s, 0.235 * s, eye)
    addPart(0.24 * s, 0.05 * s, 0.03, 0, 1.54 * s, 0.235 * s, darkMat)
    if (isBogged) {
      addPart(0.14, 0.14, 0.14, 0.14, 1.94, 0.06, ctx.lambertMat(0xc62828))
      addPart(0.1, 0.12, 0.1, -0.14, 1.93, -0.06, ctx.lambertMat(0x8d6e63))
    }
    labelY = 2.2 * s

  // --- ZOMBIE / DROWNED / HUSK / ZOMBIFIED PIGLIN ---
  } else if (!t.includes('horse') && (t.includes('zombie') || t.includes('drowned') || t.includes('husk') || t.includes('zombified_piglin'))) {
    faceYaw()
    const isDrowned = t.includes('drowned')
    const isHusk = t.includes('husk')
    const isPiglin = t.includes('pigman') || t.includes('piglin')
    const isVillager = t.includes('villager')
    const s = isHusk ? 1.06 : 1.0
    const skin = ctx.lambertMat(isDrowned ? 0x4ca89c : isHusk ? 0xb5a474 : isPiglin ? 0xd89397 : 0x5c8f4b)
    const shirt = ctx.lambertMat(isDrowned ? 0x2f5e63 : isHusk ? 0x8c7a52 : isPiglin ? 0x5c4333 : 0x2c8ca8)
    const pants = ctx.lambertMat(isDrowned ? 0x26484d : isHusk ? 0x6e5f3f : 0x3b3578)
    addPart(0.22 * s, 0.72 * s, 0.22 * s, -0.13 * s, 0.36 * s, 0, pants)
    addPart(0.22 * s, 0.72 * s, 0.22 * s, 0.13 * s, 0.36 * s, 0, pants)
    hit = addPart(0.48 * s, 0.72 * s, 0.26 * s, 0, 1.08 * s, 0, shirt)
    // Outstretched forward zombie arms
    addPart(0.2 * s, 0.2 * s, 0.66 * s, -0.34 * s, 1.32 * s, 0.28 * s, skin)
    addPart(0.2 * s, 0.2 * s, 0.66 * s, 0.34 * s, 1.32 * s, 0.28 * s, skin)
    // Head
    const headH = isVillager ? 0.56 * s : 0.48 * s
    addPart(0.48 * s, headH, 0.48 * s, 0, 1.44 * s + headH * 0.5, 0, skin)
    const eyeMat = isDrowned ? ctx.basicMat(0x76ffea) : darkMat
    addPart(0.11 * s, 0.06 * s, 0.03, -0.11 * s, 1.7 * s, 0.245 * s, eyeMat)
    addPart(0.11 * s, 0.06 * s, 0.03, 0.11 * s, 1.7 * s, 0.245 * s, eyeMat)
    if (isVillager) {
      addPart(0.11 * s, 0.2 * s, 0.11 * s, 0, 1.56 * s, 0.27 * s, skin)
    } else if (isPiglin) {
      addPart(0.22, 0.14, 0.08, 0, 1.62, 0.26, ctx.lambertMat(0x7ca653))
    }
    labelY = 2.2 * s

  // --- SPIDER / CAVE SPIDER ---
  } else if (t.includes('spider')) {
    faceYaw()
    const s = t.includes('cave') ? 0.7 : 1.0
    const body = ctx.lambertMat(t.includes('cave') ? 0x163d47 : 0x352c2b)
    const legMat = ctx.lambertMat(t.includes('cave') ? 0x102d35 : 0x241d1c)
    const eyeRed = ctx.basicMat(0xff1744)
    // Head, thorax, abdomen
    addPart(0.48 * s, 0.42 * s, 0.46 * s, 0, 0.34 * s, 0.48 * s, body)
    hit = addPart(0.4 * s, 0.36 * s, 0.38 * s, 0, 0.34 * s, 0.06 * s, body)
    addPart(0.66 * s, 0.48 * s, 0.74 * s, 0, 0.4 * s, -0.46 * s, body)
    // Red eyes
    addPart(0.08 * s, 0.06 * s, 0.03, -0.12 * s, 0.39 * s, 0.72 * s, eyeRed)
    addPart(0.08 * s, 0.06 * s, 0.03, 0.12 * s, 0.39 * s, 0.72 * s, eyeRed)
    addPart(0.05 * s, 0.05 * s, 0.03, -0.05 * s, 0.32 * s, 0.72 * s, eyeRed)
    addPart(0.05 * s, 0.05 * s, 0.03, 0.05 * s, 0.32 * s, 0.72 * s, eyeRed)
    // 8 angled legs (4 per side)
    const zOffsets = [0.24, 0.08, -0.08, -0.24]
    const yAngles = [0.45, 0.15, -0.15, -0.45]
    for (let i = 0; i < 4; i++) {
      addPart(0.85 * s, 0.09 * s, 0.09 * s, -0.52 * s, 0.24 * s, zOffsets[i] * s, legMat, [0, yAngles[i], 0.38])
      addPart(0.85 * s, 0.09 * s, 0.09 * s, 0.52 * s, 0.24 * s, zOffsets[i] * s, legMat, [0, -yAngles[i], -0.38])
    }
    labelY = 0.98 * s

  // --- GUARDIAN / ELDER GUARDIAN ---
  } else if (t.includes('guardian')) {
    faceYaw()
    const isElder = t.includes('elder')
    const s = isElder ? 2.2 : 1.0
    const shell = ctx.lambertMat(isElder ? 0xc5c9cc : 0x4db6ac)
    const spike = ctx.lambertMat(isElder ? 0x6f7c8c : 0xe08e5a)
    hit = addPart(0.85 * s, 0.85 * s, 0.85 * s, 0, 0.55 * s, 0, shell)
    // Cyclops eye
    addPart(0.34 * s, 0.34 * s, 0.06 * s, 0, 0.55 * s, 0.43 * s, whiteMat)
    addPart(0.16 * s, 0.2 * s, 0.08 * s, 0, 0.55 * s, 0.44 * s, ctx.basicMat(isElder ? 0x5c6bc0 : 0xff5722))
    // Segmented tail + fin
    addPart(0.32 * s, 0.32 * s, 0.42 * s, 0, 0.55 * s, -0.6 * s, accentMat)
    addPart(0.2 * s, 0.2 * s, 0.34 * s, 0, 0.55 * s, -0.94 * s, accentMat)
    addPart(0.08 * s, 0.44 * s, 0.3 * s, 0, 0.55 * s, -1.2 * s, spike)
    // Corner spikes
    const sp = 0.44 * s
    addPart(0.1 * s, 0.28 * s, 0.1 * s, -sp, 0.55 * s + sp, 0, spike, [0, 0, 0.7])
    addPart(0.1 * s, 0.28 * s, 0.1 * s, sp, 0.55 * s + sp, 0, spike, [0, 0, -0.7])
    addPart(0.1 * s, 0.28 * s, 0.1 * s, -sp, 0.55 * s - sp, 0, spike, [0, 0, -0.7])
    addPart(0.1 * s, 0.28 * s, 0.1 * s, sp, 0.55 * s - sp, 0, spike, [0, 0, 0.7])
    labelY = 1.35 * s

  // --- BLAZE ---
  } else if (t.includes('blaze')) {
    faceYaw()
    const headMat = ctx.lambertMat(0xffca28)
    const rodMat = ctx.basicMat(0xff9800)
    const smokeMat = ctx.lambertMat(0x423a36)
    hit = addPart(0.24, 0.9, 0.24, 0, 0.85, 0, smokeMat)
    addPart(0.48, 0.48, 0.48, 0, 1.56, 0, headMat)
    addPart(0.36, 0.1, 0.04, 0, 1.58, 0.245, darkMat)
    addPart(0.1, 0.06, 0.05, -0.1, 1.58, 0.25, whiteMat)
    addPart(0.1, 0.06, 0.05, 0.1, 1.58, 0.25, whiteMat)
    // Orbiting blaze rods
    const phase = (Date.now() * 0.002 + ent.x) % (Math.PI * 2)
    for (let i = 0; i < 4; i++) {
      const a = phase + (i * Math.PI) / 2
      addPart(0.1, 0.52, 0.1, Math.cos(a) * 0.44, 1.05 + (i % 2) * 0.16, Math.sin(a) * 0.44, rodMat)
      const b = -phase * 0.7 + (i * Math.PI) / 2 + 0.4
      addPart(0.09, 0.46, 0.09, Math.cos(b) * 0.3, 0.52, Math.sin(b) * 0.3, rodMat)
    }
    labelY = 2.15

  // --- WITCH ---
  } else if (t.includes('witch')) {
    faceYaw()
    const robe = ctx.lambertMat(0x4a235a)
    const skin = ctx.lambertMat(0xd4b292)
    const hatMat = ctx.lambertMat(0x1f2621)
    const bandMat = ctx.lambertMat(0x43a047)
    hit = addPart(0.52, 1.24, 0.36, 0, 0.62, 0, robe)
    // Crossed arms
    addPart(0.6, 0.2, 0.22, 0, 0.98, 0.18, robe)
    // Villager head + nose
    addPart(0.48, 0.56, 0.48, 0, 1.52, 0, skin)
    addPart(0.11, 0.2, 0.11, 0, 1.44, 0.27, skin)
    addPart(0.09, 0.06, 0.03, -0.11, 1.58, 0.245, darkMat)
    addPart(0.09, 0.06, 0.03, 0.11, 1.58, 0.245, darkMat)
    // Pointed witch hat
    addPart(0.72, 0.08, 0.72, 0, 1.82, 0, hatMat)
    addPart(0.46, 0.12, 0.46, 0, 1.92, -0.02, bandMat)
    addPart(0.36, 0.28, 0.36, 0, 2.1, -0.05, hatMat)
    addPart(0.2, 0.22, 0.2, 0, 2.32, -0.1, hatMat, [-0.2, 0, 0])
    labelY = 2.7

  // --- VILLAGER / WANDERING TRADER / ILLAGERS ---
  } else if (
    t.includes('villager') || t.includes('wandering_trader') ||
    t.includes('pillager') || t.includes('vindicator') || t.includes('evoker') || t.includes('illusioner')
  ) {
    faceYaw()
    const isTrader = t.includes('wandering_trader')
    const isIllager = t.includes('pillager') || t.includes('vindicator') || t.includes('evoker') || t.includes('illusioner')
    const skin = ctx.lambertMat(isIllager ? 0x9aa3a6 : 0xd4a373)
    const robe = ctx.lambertMat(
      isTrader ? 0x2b5c94
        : t.includes('evoker') ? 0x26262a
          : t.includes('pillager') ? 0x6b3232
            : t.includes('illusioner') ? 0x2c4b7a
              : isIllager ? 0x3b4d54
                : 0x7a5136
    )
    const trim = ctx.lambertMat(isTrader || t.includes('evoker') ? 0xd4af37 : 0x5c3c27)
    hit = addPart(0.52, 1.24, 0.36, 0, 0.62, 0, robe)
    // Crossed arms
    addPart(0.62, 0.2, 0.24, 0, 0.98, 0.18, trim)
    // Tall head + dangling nose
    addPart(0.48, 0.58, 0.48, 0, 1.53, 0, skin)
    addPart(0.11, 0.22, 0.11, 0, 1.43, 0.27, skin)
    // Eyes / unibrow
    addPart(0.09, 0.06, 0.03, -0.11, 1.59, 0.245, isIllager ? ctx.basicMat(0x80cbc4) : ctx.basicMat(0x2e7d32))
    addPart(0.09, 0.06, 0.03, 0.11, 1.59, 0.245, isIllager ? ctx.basicMat(0x80cbc4) : ctx.basicMat(0x2e7d32))
    addPart(0.36, 0.05, 0.03, 0, 1.65, 0.246, darkMat)
    if (isTrader) {
      addPart(0.54, 0.22, 0.54, 0, 1.78, -0.02, robe)
    }
    labelY = 2.15

  // --- IRON GOLEM ---
  } else if (t.includes('iron_golem')) {
    faceYaw()
    const iron = ctx.lambertMat(0xdad5cc)
    const darkIron = ctx.lambertMat(0xb2aba0)
    const vine = ctx.lambertMat(0x4e7c3e)
    // Thick legs
    addPart(0.32, 0.92, 0.32, -0.24, 0.46, 0, darkIron)
    addPart(0.32, 0.92, 0.32, 0.24, 0.46, 0, darkIron)
    // Narrower waist + massive broad chest
    addPart(0.56, 0.34, 0.36, 0, 1.09, 0, darkIron)
    hit = addPart(1.08, 0.84, 0.62, 0, 1.68, 0, iron)
    addPart(0.28, 0.5, 0.64, 0.22, 1.68, 0, vine)
    // Very long heavy arms
    addPart(0.26, 1.62, 0.32, -0.68, 1.28, 0, iron)
    addPart(0.26, 1.62, 0.32, 0.68, 1.28, 0, iron)
    // Head + nose + red eyes
    addPart(0.5, 0.58, 0.5, 0, 2.38, 0.06, iron)
    addPart(0.12, 0.22, 0.12, 0, 2.28, 0.34, darkIron)
    addPart(0.1, 0.07, 0.03, -0.12, 2.45, 0.315, ctx.basicMat(0xc62828))
    addPart(0.1, 0.07, 0.03, 0.12, 2.45, 0.315, ctx.basicMat(0xc62828))
    labelY = 3.0

  // --- SNOW GOLEM ---
  } else if (t.includes('snow_golem')) {
    faceYaw()
    const snow = ctx.lambertMat(0xf0f6f8)
    const pumpkin = ctx.lambertMat(0xe67e22)
    const stick = ctx.lambertMat(0x6d4c41)
    addPart(0.68, 0.64, 0.68, 0, 0.32, 0, snow)
    hit = addPart(0.56, 0.56, 0.56, 0, 0.92, 0, snow)
    addPart(0.54, 0.54, 0.54, 0, 1.47, 0, pumpkin)
    addPart(0.1, 0.08, 0.03, -0.12, 1.54, 0.275, darkMat)
    addPart(0.1, 0.08, 0.03, 0.12, 1.54, 0.275, darkMat)
    addPart(0.26, 0.08, 0.03, 0, 1.38, 0.275, darkMat)
    addPart(0.52, 0.08, 0.08, -0.5, 0.98, 0, stick, [0, 0, 0.25])
    addPart(0.52, 0.08, 0.08, 0.5, 0.98, 0, stick, [0, 0, -0.25])
    labelY = 2.05

  // --- WARDEN ---
  } else if (t.includes('warden')) {
    faceYaw()
    const deep = ctx.lambertMat(0x102a33)
    const bone = ctx.lambertMat(0xc8c0a8)
    const soul = ctx.basicMat(0x26e6d4)
    addPart(0.32, 0.9, 0.34, -0.26, 0.45, 0, deep)
    addPart(0.32, 0.9, 0.34, 0.26, 0.45, 0, deep)
    hit = addPart(1.06, 1.18, 0.62, 0, 1.49, 0, deep)
    // Glowing soul ribcage
    addPart(0.54, 0.52, 0.05, 0, 1.52, 0.32, soul)
    addPart(0.64, 0.09, 0.07, 0, 1.66, 0.325, bone)
    addPart(0.64, 0.09, 0.07, 0, 1.44, 0.325, bone)
    // Massive arms
    addPart(0.32, 1.56, 0.34, -0.7, 1.25, 0.06, deep)
    addPart(0.32, 1.56, 0.34, 0.7, 1.25, 0.06, deep)
    // Wide flat head + glowing ear tendrils
    addPart(0.82, 0.74, 0.54, 0, 2.45, 0.06, deep)
    addPart(0.38, 0.14, 0.05, 0, 2.34, 0.34, bone)
    addPart(0.36, 0.32, 0.1, -0.56, 2.66, 0.06, soul, [0, 0, 0.25])
    addPart(0.36, 0.32, 0.1, 0.56, 2.66, 0.06, soul, [0, 0, -0.25])
    labelY = 3.18

  // --- PHANTOM ---
  } else if (t.includes('phantom')) {
    faceYaw()
    const body = ctx.lambertMat(0x465b8c)
    const wing = ctx.lambertMat(0x364770)
    const eye = ctx.basicMat(0x76ff03)
    hit = addPart(0.38, 0.2, 0.64, 0, 0.35, 0, body)
    addPart(0.42, 0.22, 0.32, 0, 0.33, 0.44, body)
    addPart(0.08, 0.06, 0.03, -0.11, 0.36, 0.61, eye)
    addPart(0.08, 0.06, 0.03, 0.11, 0.36, 0.61, eye)
    // Outstretched wings
    addPart(0.75, 0.07, 0.46, -0.54, 0.38, 0.04, wing, [0, 0, 0.16])
    addPart(0.75, 0.07, 0.46, 0.54, 0.38, 0.04, wing, [0, 0, -0.16])
    // Tail
    addPart(0.2, 0.12, 0.48, 0, 0.33, -0.52, wing)
    addPart(0.1, 0.08, 0.34, 0, 0.31, -0.88, wing)
    labelY = 0.85

  // --- SHULKER ---
  } else if (t.includes('shulker')) {
    faceYaw()
    const shell = ctx.lambertMat(0x8e5ea2)
    const lid = ctx.lambertMat(0xa574b8)
    const head = ctx.lambertMat(0xe8d9b5)
    hit = addPart(0.98, 0.48, 0.98, 0, 0.24, 0, shell)
    addPart(0.98, 0.46, 0.98, 0, 0.82, 0, lid)
    addPart(0.42, 0.42, 0.42, 0, 0.52, 0, head)
    addPart(0.08, 0.08, 0.03, -0.1, 0.54, 0.22, darkMat)
    addPart(0.08, 0.08, 0.03, 0.1, 0.54, 0.22, darkMat)
    labelY = 1.4

  // --- RAVAGER ---
  } else if (t.includes('ravager')) {
    faceYaw()
    const hide = ctx.lambertMat(0x5a5f66)
    const armor = ctx.lambertMat(0x3a3e45)
    const horn = ctx.lambertMat(0xd6d1c4)
    addPart(0.4, 0.95, 0.4, -0.55, 0.48, 0.58, hide)
    addPart(0.4, 0.95, 0.4, 0.55, 0.48, 0.58, hide)
    addPart(0.4, 0.95, 0.4, -0.55, 0.48, -0.58, hide)
    addPart(0.4, 0.95, 0.4, 0.55, 0.48, -0.58, hide)
    hit = addPart(1.3, 0.98, 1.65, 0, 1.32, 0, hide)
    addPart(1.36, 0.34, 1.2, 0, 1.72, 0.1, armor)
    // Massive bull-villager head + horns
    addPart(0.95, 0.95, 0.9, 0, 1.38, 1.18, hide)
    addPart(0.18, 0.34, 0.18, 0, 1.18, 1.68, armor)
    addPart(0.14, 0.56, 0.14, -0.54, 1.72, 1.32, horn, [0.45, 0, 0.35])
    addPart(0.14, 0.56, 0.14, 0.54, 1.72, 1.32, horn, [0.45, 0, -0.35])
    labelY = 2.4

  // --- WITHER BOSS ---
  } else if (t === 'wither') {
    faceYaw()
    const bone = ctx.lambertMat(0x282a2e)
    const glow = ctx.basicMat(0xc8f4ff)
    hit = addPart(0.28, 1.4, 0.28, 0, 1.45, 0, bone)
    addPart(1.4, 0.22, 0.24, 0, 2.05, 0, bone)
    addPart(0.76, 0.12, 0.28, 0, 1.68, 0, bone)
    addPart(0.76, 0.12, 0.28, 0, 1.42, 0, bone)
    addPart(0.76, 0.12, 0.28, 0, 1.16, 0, bone)
    // 3 skulls
    addPart(0.56, 0.56, 0.56, 0, 2.48, 0.04, bone)
    addPart(0.42, 0.42, 0.42, -0.66, 2.34, 0.04, bone)
    addPart(0.42, 0.42, 0.42, 0.66, 2.34, 0.04, bone)
    addPart(0.12, 0.08, 0.03, -0.12, 2.52, 0.33, glow)
    addPart(0.12, 0.08, 0.03, 0.12, 2.52, 0.33, glow)
    labelY = 3.1

  // --- ENDER DRAGON ---
  } else if (t.includes('ender_dragon')) {
    faceYaw()
    const scale = ctx.lambertMat(0x1f1c24)
    const wing = ctx.lambertMat(0x342f3d)
    const eye = ctx.basicMat(0xe040fb)
    hit = addPart(1.5, 1.2, 3.2, 0, 1.8, 0, scale)
    // Long neck + horned snout
    addPart(0.65, 0.65, 1.8, 0, 2.0, 2.3, scale)
    addPart(0.95, 0.78, 1.2, 0, 2.05, 3.6, scale)
    addPart(0.65, 0.36, 0.85, 0, 1.9, 4.45, scale)
    addPart(0.16, 0.1, 0.04, -0.28, 2.22, 4.22, eye)
    addPart(0.16, 0.1, 0.04, 0.28, 2.22, 4.22, eye)
    // Huge wings
    addPart(3.8, 0.16, 1.9, -2.55, 2.25, 0.2, wing, [0, 0, 0.15])
    addPart(3.8, 0.16, 1.9, 2.55, 2.25, 0.2, wing, [0, 0, -0.15])
    // Long segmented tail
    addPart(0.6, 0.6, 1.8, 0, 1.75, -2.4, scale)
    addPart(0.42, 0.42, 1.8, 0, 1.68, -4.1, scale)
    labelY = 3.5

  // --- PIGLIN / PIGLIN BRUTE ---
  } else if (t.includes('piglin')) {
    faceYaw()
    const isBrute = t.includes('brute')
    const skin = ctx.lambertMat(0xd99b72)
    const tunic = ctx.lambertMat(isBrute ? 0x2b2626 : 0x6e432c)
    const gold = ctx.lambertMat(0xf5c531)
    addPart(0.22, 0.7, 0.22, -0.13, 0.35, 0, tunic)
    addPart(0.22, 0.7, 0.22, 0.13, 0.35, 0, tunic)
    hit = addPart(0.48, 0.72, 0.26, 0, 1.06, 0, tunic)
    addPart(0.5, 0.14, 0.28, 0, 0.84, 0, gold)
    addPart(0.2, 0.68, 0.22, -0.35, 1.04, 0, skin)
    addPart(0.2, 0.68, 0.22, 0.35, 1.04, 0, isBrute ? gold : skin)
    // Piglin head + snout + floppy ears
    addPart(0.54, 0.48, 0.48, 0, 1.66, 0, skin)
    addPart(0.22, 0.16, 0.1, 0, 1.56, 0.28, skin)
    addPart(0.08, 0.28, 0.22, -0.31, 1.64, 0, skin, [0, 0, 0.35])
    addPart(0.08, 0.28, 0.22, 0.31, 1.64, 0, skin, [0, 0, -0.35])
    addPart(0.08, 0.06, 0.03, -0.14, 1.7, 0.245, whiteMat)
    addPart(0.08, 0.06, 0.03, 0.14, 1.7, 0.245, whiteMat)
    labelY = 2.18

  // --- HOGLIN / ZOGLIN ---
  } else if (t.includes('hoglin') || t.includes('zoglin')) {
    faceYaw()
    const isZoglin = t.includes('zoglin')
    const hide = ctx.lambertMat(isZoglin ? 0xa36e72 : 0x9c624e)
    const mane = ctx.lambertMat(isZoglin ? 0x5d824b : 0x4e352d)
    const tusk = ctx.lambertMat(0xf0ead6)
    addPart(0.26, 0.56, 0.26, -0.34, 0.28, 0.42, hide)
    addPart(0.26, 0.56, 0.26, 0.34, 0.28, 0.42, hide)
    addPart(0.26, 0.56, 0.26, -0.34, 0.28, -0.44, hide)
    addPart(0.26, 0.56, 0.26, 0.34, 0.28, -0.44, hide)
    hit = addPart(0.88, 0.72, 1.26, 0, 0.88, 0, hide)
    addPart(0.16, 0.26, 1.1, 0, 1.32, 0.04, mane)
    // Large tilted head + tusks
    addPart(0.82, 0.52, 0.68, 0, 0.92, 0.84, hide, [0.45, 0, 0])
    addPart(0.1, 0.36, 0.1, -0.42, 0.95, 1.05, tusk, [0.2, 0, 0.25])
    addPart(0.1, 0.36, 0.1, 0.42, 0.95, 1.05, tusk, [0.2, 0, -0.25])
    labelY = 1.7

  // --- BREEZE ---
  } else if (t.includes('breeze')) {
    faceYaw()
    const head = ctx.lambertMat(0x9fa8da)
    const wind = ctx.basicMat(0xd1e8ff, 0.65)
    hit = addPart(0.64, 0.34, 0.64, 0, 0.86, 0, wind)
    addPart(0.46, 0.32, 0.46, 0, 0.5, 0, wind)
    addPart(0.28, 0.28, 0.28, 0, 0.22, 0, wind)
    addPart(0.48, 0.48, 0.48, 0, 1.38, 0, head)
    addPart(0.42, 0.1, 0.05, 0, 1.48, 0.25, ctx.lambertMat(0x6974a8))
    addPart(0.1, 0.08, 0.04, -0.11, 1.36, 0.245, ctx.basicMat(0xffd54f))
    addPart(0.1, 0.08, 0.04, 0.11, 1.36, 0.245, ctx.basicMat(0xffd54f))
    labelY = 1.92

  // --- VEX / ALLAY ---
  } else if (t.includes('vex') || t.includes('allay')) {
    faceYaw()
    const isAllay = t.includes('allay')
    const main = isAllay ? ctx.basicMat(0x64e5ff) : ctx.lambertMat(0x7c97ab)
    const wing = ctx.basicMat(isAllay ? 0xb8f4ff : 0xdbe6ed, 0.72)
    hit = addPart(0.28, 0.36, 0.2, 0, 0.44, 0, main)
    addPart(0.32, 0.32, 0.32, 0, 0.78, 0, main)
    addPart(0.06, 0.08, 0.03, -0.07, 0.78, 0.165, isAllay ? whiteMat : darkMat)
    addPart(0.06, 0.08, 0.03, 0.07, 0.78, 0.165, isAllay ? whiteMat : darkMat)
    addPart(0.42, 0.22, 0.04, -0.26, 0.62, -0.14, wing, [0, 0.45, 0.2])
    addPart(0.42, 0.22, 0.04, 0.26, 0.62, -0.14, wing, [0, -0.45, -0.2])
    labelY = 1.25

  // --- SILVERFISH / ENDERMITE ---
  } else if (t.includes('silverfish') || t.includes('endermite')) {
    faceYaw()
    const isMite = t.includes('endermite')
    const seg = ctx.lambertMat(isMite ? 0x5c366b : 0x8d959b)
    const seg2 = ctx.lambertMat(isMite ? 0x3f234a : 0x6f767c)
    addPart(0.24, 0.16, 0.2, 0, 0.08, 0.26, seg2)
    hit = addPart(0.34, 0.22, 0.26, 0, 0.11, 0.04, seg)
    addPart(0.26, 0.18, 0.22, 0, 0.09, -0.18, seg2)
    addPart(0.16, 0.12, 0.2, 0, 0.06, -0.36, seg)
    labelY = 0.55

  // --- CREAKING ---
  } else if (t.includes('creaking')) {
    faceYaw()
    const bark = ctx.lambertMat(0x4a433d)
    const eye = ctx.basicMat(0xff8f00)
    addPart(0.18, 1.15, 0.18, -0.16, 0.58, 0, bark)
    addPart(0.18, 1.15, 0.18, 0.16, 0.58, 0, bark)
    hit = addPart(0.48, 0.88, 0.28, 0, 1.56, 0, bark)
    addPart(0.16, 1.2, 0.16, -0.34, 1.48, 0.04, bark)
    addPart(0.16, 1.32, 0.16, 0.34, 1.42, 0.04, bark)
    addPart(0.42, 0.58, 0.4, 0, 2.26, 0.04, bark)
    addPart(0.08, 0.06, 0.03, -0.1, 2.34, 0.245, eye)
    addPart(0.08, 0.06, 0.03, 0.1, 2.34, 0.245, eye)
    addPart(0.08, 0.06, 0.03, 0, 2.22, 0.245, eye)
    labelY = 2.85

  // --- PIG ---
  } else if (t === 'pig' || t.includes('_pig')) {
    faceYaw()
    const pink = ctx.lambertMat(0xf2a0a8)
    const snout = ctx.lambertMat(0xe07c86)
    addPart(0.2, 0.36, 0.2, -0.18, 0.18, 0.32, pink)
    addPart(0.2, 0.36, 0.2, 0.18, 0.18, 0.32, pink)
    addPart(0.2, 0.36, 0.2, -0.18, 0.18, -0.32, pink)
    addPart(0.2, 0.36, 0.2, 0.18, 0.18, -0.32, pink)
    hit = addPart(0.58, 0.48, 0.92, 0, 0.58, 0, pink)
    addPart(0.46, 0.46, 0.46, 0, 0.72, 0.56, pink)
    addPart(0.24, 0.16, 0.08, 0, 0.64, 0.82, snout)
    addPart(0.07, 0.06, 0.03, -0.14, 0.78, 0.795, darkMat)
    addPart(0.07, 0.06, 0.03, 0.14, 0.78, 0.795, darkMat)
    labelY = 1.25

  // --- COW / MOOSHROOM ---
  } else if (t === 'cow' || t.includes('mooshroom')) {
    faceYaw()
    const isMooshroom = t.includes('mooshroom')
    const coat = ctx.lambertMat(isMooshroom ? 0xb5302a : 0x5e4034)
    const patch = ctx.lambertMat(0xdcd6cc)
    const horn = ctx.lambertMat(0x9e9a92)
    addPart(0.22, 0.62, 0.22, -0.22, 0.31, 0.42, coat)
    addPart(0.22, 0.62, 0.22, 0.22, 0.31, 0.42, coat)
    addPart(0.22, 0.62, 0.22, -0.22, 0.31, -0.42, coat)
    addPart(0.22, 0.62, 0.22, 0.22, 0.31, -0.42, coat)
    hit = addPart(0.68, 0.6, 1.12, 0, 0.9, 0, coat)
    addPart(0.7, 0.28, 0.44, 0, 0.96, -0.12, patch)
    addPart(0.48, 0.48, 0.42, 0, 1.12, 0.68, coat)
    addPart(0.32, 0.18, 0.08, 0, 0.98, 0.9, patch)
    addPart(0.07, 0.18, 0.07, -0.24, 1.38, 0.64, horn)
    addPart(0.07, 0.18, 0.07, 0.24, 1.38, 0.64, horn)
    if (isMooshroom) {
      const shroom = ctx.lambertMat(0xd32f2f)
      addPart(0.2, 0.2, 0.2, -0.1, 1.3, 0.15, shroom)
      addPart(0.2, 0.2, 0.2, 0.12, 1.3, -0.28, shroom)
    }
    labelY = 1.65

  // --- SHEEP ---
  } else if (t.includes('sheep')) {
    faceYaw()
    const wool = ctx.lambertMat(0xf0ede6)
    const face = ctx.lambertMat(0xd4b292)
    addPart(0.18, 0.56, 0.18, -0.2, 0.28, 0.36, face)
    addPart(0.18, 0.56, 0.18, 0.2, 0.28, 0.36, face)
    addPart(0.18, 0.56, 0.18, -0.2, 0.28, -0.36, face)
    addPart(0.18, 0.56, 0.18, 0.2, 0.28, -0.36, face)
    hit = addPart(0.68, 0.62, 1.02, 0, 0.84, 0, wool)
    addPart(0.44, 0.42, 0.46, 0, 1.04, 0.62, face)
    addPart(0.48, 0.2, 0.4, 0, 1.2, 0.58, wool)
    addPart(0.07, 0.06, 0.03, -0.12, 1.06, 0.855, darkMat)
    addPart(0.07, 0.06, 0.03, 0.12, 1.06, 0.855, darkMat)
    labelY = 1.55

  // --- CHICKEN ---
  } else if (t.includes('chicken')) {
    faceYaw()
    const white = ctx.lambertMat(0xf5f5f5)
    const beak = ctx.lambertMat(0xf5b82e)
    const wattle = ctx.lambertMat(0xd32f2f)
    addPart(0.06, 0.26, 0.06, -0.09, 0.13, 0, beak)
    addPart(0.06, 0.26, 0.06, 0.09, 0.13, 0, beak)
    hit = addPart(0.36, 0.34, 0.46, 0, 0.4, 0, white)
    // Folded wings
    addPart(0.06, 0.22, 0.34, -0.21, 0.42, 0, ctx.lambertMat(0xe6e6e6))
    addPart(0.06, 0.22, 0.34, 0.21, 0.42, 0, ctx.lambertMat(0xe6e6e6))
    // Head + beak + red wattle
    addPart(0.24, 0.32, 0.24, 0, 0.66, 0.22, white)
    addPart(0.16, 0.08, 0.12, 0, 0.64, 0.38, beak)
    addPart(0.08, 0.1, 0.06, 0, 0.56, 0.34, wattle)
    labelY = 1.05

  // --- HORSE / DONKEY / MULE ---
  } else if (t.includes('horse') || t.includes('donkey') || t.includes('mule')) {
    faceYaw()
    const isDonkey = t.includes('donkey') || t.includes('mule')
    const isSkel = t.includes('skeleton')
    const isZomb = t.includes('zombie')
    const coat = ctx.lambertMat(isSkel ? 0xdcdcdc : isZomb ? 0x628c4b : isDonkey ? 0x7c7066 : 0x8f5d3b)
    const mane = ctx.lambertMat(isSkel ? 0xbcbcbc : 0x3b2618)
    const s = isDonkey ? 0.88 : 1.0
    addPart(0.2 * s, 0.82 * s, 0.2 * s, -0.24 * s, 0.41 * s, 0.52 * s, coat)
    addPart(0.2 * s, 0.82 * s, 0.2 * s, 0.24 * s, 0.41 * s, 0.52 * s, coat)
    addPart(0.2 * s, 0.82 * s, 0.2 * s, -0.24 * s, 0.41 * s, -0.52 * s, coat)
    addPart(0.2 * s, 0.82 * s, 0.2 * s, 0.24 * s, 0.41 * s, -0.52 * s, coat)
    hit = addPart(0.68 * s, 0.62 * s, 1.42 * s, 0, 1.06 * s, 0, coat)
    // Angled neck + long horse head + muzzle + ears + tail
    addPart(0.28 * s, 0.78 * s, 0.38 * s, 0, 1.48 * s, 0.68 * s, coat, [0.35, 0, 0])
    addPart(0.34 * s, 0.34 * s, 0.62 * s, 0, 1.76 * s, 0.94 * s, coat, [0.3, 0, 0])
    const earH = isDonkey ? 0.36 * s : 0.18 * s
    addPart(0.08 * s, earH, 0.08 * s, -0.11 * s, 1.98 * s + earH * 0.3, 0.72 * s, coat)
    addPart(0.08 * s, earH, 0.08 * s, 0.11 * s, 1.98 * s + earH * 0.3, 0.72 * s, coat)
    addPart(0.14 * s, 0.7 * s, 0.14 * s, 0, 0.92 * s, -0.78 * s, mane, [0.22, 0, 0])
    labelY = 2.25 * s

  // --- LLAMA / CAMEL ---
  } else if (t.includes('llama') || t.includes('camel')) {
    faceYaw()
    const isCamel = t.includes('camel')
    const coat = ctx.lambertMat(isCamel ? 0xd9a86c : 0xe0ceb4)
    const blanket = ctx.lambertMat(isCamel ? 0xc99658 : 0x3b6ea5)
    const legH = isCamel ? 1.05 : 0.78
    addPart(0.22, legH, 0.22, -0.24, legH * 0.5, 0.44, coat)
    addPart(0.22, legH, 0.22, 0.24, legH * 0.5, 0.44, coat)
    addPart(0.22, legH, 0.22, -0.24, legH * 0.5, -0.44, coat)
    addPart(0.22, legH, 0.22, 0.24, legH * 0.5, -0.44, coat)
    hit = addPart(0.7, 0.62, isCamel ? 1.55 : 1.15, 0, legH + 0.28, 0, coat)
    if (isCamel) {
      addPart(0.54, 0.38, 0.62, 0, legH + 0.72, 0, coat)
      addPart(0.32, 0.9, 0.34, 0, legH + 0.68, 0.94, coat, [0.2, 0, 0])
      addPart(0.42, 0.44, 0.66, 0, legH + 1.08, 1.12, coat)
    } else {
      addPart(0.73, 0.42, 0.56, 0, legH + 0.32, 0, blanket)
      addPart(0.32, 0.96, 0.32, 0, legH + 0.86, 0.48, coat)
      addPart(0.28, 0.26, 0.36, 0, legH + 1.24, 0.68, coat)
      addPart(0.08, 0.24, 0.08, -0.11, legH + 1.44, 0.46, coat)
      addPart(0.08, 0.24, 0.08, 0.11, legH + 1.44, 0.46, coat)
    }
    labelY = isCamel ? 2.6 : 2.35

  // --- WOLF / FOX / CAT / OCELOT ---
  } else if (t.includes('wolf') || t.includes('fox') || t.includes('cat') || t.includes('ocelot')) {
    faceYaw()
    const isWolf = t.includes('wolf')
    const isFox = t.includes('fox')
    const s = isWolf ? 1.0 : 0.76
    const coat = ctx.lambertMat(isWolf ? 0xd2cfc7 : isFox ? 0xe07428 : 0xd4a056)
    const tip = ctx.lambertMat(isFox ? 0xf5f5f5 : isWolf ? 0x9e9a92 : 0x7a5730)
    addPart(0.12 * s, 0.4 * s, 0.12 * s, -0.13 * s, 0.2 * s, 0.28 * s, coat)
    addPart(0.12 * s, 0.4 * s, 0.12 * s, 0.13 * s, 0.2 * s, 0.28 * s, coat)
    addPart(0.12 * s, 0.4 * s, 0.12 * s, -0.13 * s, 0.2 * s, -0.28 * s, coat)
    addPart(0.12 * s, 0.4 * s, 0.12 * s, 0.13 * s, 0.2 * s, -0.28 * s, coat)
    hit = addPart(0.36 * s, 0.34 * s, 0.78 * s, 0, 0.52 * s, 0, coat)
    // Head + snout + pointed ears
    addPart(0.34 * s, 0.32 * s, 0.34 * s, 0, 0.62 * s, 0.48 * s, coat)
    addPart(0.18 * s, 0.14 * s, 0.18 * s, 0, 0.55 * s, 0.7 * s, tip)
    addPart(0.08 * s, 0.14 * s, 0.06 * s, -0.12 * s, 0.82 * s, 0.44 * s, coat)
    addPart(0.08 * s, 0.14 * s, 0.06 * s, 0.12 * s, 0.82 * s, 0.44 * s, coat)
    // Tail
    addPart(0.14 * s, 0.14 * s, 0.48 * s, 0, 0.58 * s, -0.58 * s, tip, [isWolf ? -0.3 : 0.35, 0, 0])
    if (isWolf) {
      addPart(0.38 * s, 0.12 * s, 0.14 * s, 0, 0.58 * s, 0.32 * s, ctx.lambertMat(0xd32f2f))
    }
    labelY = 1.1 * s

  // --- PANDA / POLAR BEAR ---
  } else if (t.includes('panda') || t.includes('polar_bear')) {
    faceYaw()
    const isPanda = t.includes('panda')
    const white = ctx.lambertMat(0xf0f2f4)
    const dark = ctx.lambertMat(isPanda ? 0x24262b : 0xdce4e8)
    const s = isPanda ? 1.0 : 1.15
    addPart(0.28 * s, 0.46 * s, 0.28 * s, -0.28 * s, 0.23 * s, 0.44 * s, dark)
    addPart(0.28 * s, 0.46 * s, 0.28 * s, 0.28 * s, 0.23 * s, 0.44 * s, dark)
    addPart(0.28 * s, 0.46 * s, 0.28 * s, -0.28 * s, 0.23 * s, -0.44 * s, dark)
    addPart(0.28 * s, 0.46 * s, 0.28 * s, 0.28 * s, 0.23 * s, -0.44 * s, dark)
    hit = addPart(0.84 * s, 0.68 * s, 1.24 * s, 0, 0.72 * s, 0, white)
    if (isPanda) addPart(0.86 * s, 0.69 * s, 0.34 * s, 0, 0.72 * s, 0.32 * s, dark)
    addPart(0.62 * s, 0.52 * s, 0.52 * s, 0, 0.84 * s, 0.76 * s, white)
    addPart(0.16 * s, 0.16 * s, 0.1 * s, -0.26 * s, 1.14 * s, 0.7 * s, dark)
    addPart(0.16 * s, 0.16 * s, 0.1 * s, 0.26 * s, 1.14 * s, 0.7 * s, dark)
    addPart(0.14 * s, 0.12 * s, 0.04, -0.16 * s, 0.88 * s, 1.03 * s, darkMat)
    addPart(0.14 * s, 0.12 * s, 0.04, 0.16 * s, 0.88 * s, 1.03 * s, darkMat)
    labelY = 1.5 * s

  // --- RABBIT ---
  } else if (t.includes('rabbit')) {
    faceYaw()
    const fur = ctx.lambertMat(0xc9a98b)
    hit = addPart(0.28, 0.24, 0.38, 0, 0.16, 0, fur)
    addPart(0.22, 0.2, 0.22, 0, 0.3, 0.22, fur)
    addPart(0.06, 0.24, 0.05, -0.07, 0.48, 0.18, fur, [-0.15, 0, 0.12])
    addPart(0.06, 0.24, 0.05, 0.07, 0.48, 0.18, fur, [-0.15, 0, -0.12])
    addPart(0.1, 0.1, 0.1, 0, 0.2, -0.22, whiteMat)
    labelY = 0.78

  // --- GOAT ---
  } else if (t.includes('goat')) {
    faceYaw()
    const fur = ctx.lambertMat(0xeae6de)
    const horn = ctx.lambertMat(0x5d534a)
    addPart(0.16, 0.52, 0.16, -0.18, 0.26, 0.34, fur)
    addPart(0.16, 0.52, 0.16, 0.18, 0.26, 0.34, fur)
    addPart(0.16, 0.52, 0.16, -0.18, 0.26, -0.34, fur)
    addPart(0.16, 0.52, 0.16, 0.18, 0.26, -0.34, fur)
    hit = addPart(0.52, 0.5, 0.96, 0, 0.74, 0, fur)
    addPart(0.32, 0.44, 0.46, 0, 1.04, 0.58, fur, [0.35, 0, 0])
    addPart(0.07, 0.32, 0.07, -0.11, 1.32, 0.46, horn, [-0.35, 0, 0])
    addPart(0.07, 0.32, 0.07, 0.11, 1.32, 0.46, horn, [-0.35, 0, 0])
    labelY = 1.62

  // --- BEE ---
  } else if (t.includes('bee')) {
    faceYaw()
    const yellow = ctx.lambertMat(0xf5c531)
    const stripe = ctx.lambertMat(0x2e2318)
    const wing = ctx.basicMat(0xe8f5ff, 0.65)
    hit = addPart(0.42, 0.42, 0.58, 0, 0.35, 0, yellow)
    addPart(0.43, 0.43, 0.11, 0, 0.35, 0.04, stripe)
    addPart(0.43, 0.43, 0.11, 0, 0.35, -0.16, stripe)
    addPart(0.36, 0.04, 0.24, -0.26, 0.6, 0, wing, [0, 0, 0.28])
    addPart(0.36, 0.04, 0.24, 0.26, 0.6, 0, wing, [0, 0, -0.28])
    addPart(0.06, 0.08, 0.03, -0.11, 0.37, 0.3, darkMat)
    addPart(0.06, 0.08, 0.03, 0.11, 0.37, 0.3, darkMat)
    labelY = 0.88

  // --- BAT ---
  } else if (t.includes('bat')) {
    faceYaw()
    const fur = ctx.lambertMat(0x4e4039)
    const wing = ctx.lambertMat(0x2e2622)
    hit = addPart(0.22, 0.26, 0.22, 0, 0.32, 0, fur)
    addPart(0.06, 0.12, 0.04, -0.07, 0.48, 0, fur)
    addPart(0.06, 0.12, 0.04, 0.07, 0.48, 0, fur)
    addPart(0.44, 0.18, 0.04, -0.3, 0.34, 0, wing, [0, 0.25, 0.25])
    addPart(0.44, 0.18, 0.04, 0.3, 0.34, 0, wing, [0, -0.25, -0.25])
    labelY = 0.72

  // --- PARROT ---
  } else if (t.includes('parrot')) {
    faceYaw()
    const red = ctx.lambertMat(0xe53935)
    const blue = ctx.lambertMat(0x1e88e5)
    const gold = ctx.lambertMat(0xfdd835)
    hit = addPart(0.22, 0.34, 0.22, 0, 0.3, 0, red)
    addPart(0.2, 0.22, 0.2, 0, 0.56, 0.04, red)
    addPart(0.06, 0.14, 0.16, 0, 0.72, 0.02, red)
    addPart(0.1, 0.12, 0.1, 0, 0.54, 0.18, darkMat)
    addPart(0.05, 0.26, 0.18, -0.13, 0.32, 0, blue)
    addPart(0.05, 0.26, 0.18, 0.13, 0.32, 0, blue)
    addPart(0.14, 0.06, 0.28, 0, 0.18, -0.18, gold, [-0.5, 0, 0])
    labelY = 0.98

  // --- FROG ---
  } else if (t.includes('frog')) {
    faceYaw()
    const frog = ctx.lambertMat(0xd98a36)
    const belly = ctx.lambertMat(0xf2d7a7)
    hit = addPart(0.46, 0.24, 0.46, 0, 0.18, 0, frog)
    addPart(0.42, 0.08, 0.42, 0, 0.06, 0, belly)
    addPart(0.12, 0.12, 0.12, -0.14, 0.34, 0.14, frog)
    addPart(0.12, 0.12, 0.12, 0.14, 0.34, 0.14, frog)
    addPart(0.06, 0.06, 0.04, -0.14, 0.35, 0.21, darkMat)
    addPart(0.06, 0.06, 0.04, 0.14, 0.35, 0.21, darkMat)
    labelY = 0.65

  // --- STRIDER ---
  } else if (t.includes('strider')) {
    faceYaw()
    const body = ctx.lambertMat(0xa8485a)
    const leg = ctx.lambertMat(0x52393d)
    const bristle = ctx.lambertMat(0xdcd6d8)
    addPart(0.22, 0.9, 0.22, -0.24, 0.45, 0, leg)
    addPart(0.22, 0.9, 0.22, 0.24, 0.45, 0, leg)
    hit = addPart(0.95, 0.82, 0.95, 0, 1.3, 0, body)
    addPart(0.24, 0.08, 0.8, -0.58, 1.56, 0, bristle, [0, 0, 0.35])
    addPart(0.24, 0.08, 0.8, 0.58, 1.56, 0, bristle, [0, 0, -0.35])
    addPart(0.14, 0.1, 0.03, -0.22, 1.38, 0.48, darkMat)
    addPart(0.14, 0.1, 0.03, 0.22, 1.38, 0.48, darkMat)
    labelY = 1.98

  // --- SNIFFER ---
  } else if (t.includes('sniffer')) {
    faceYaw()
    const red = ctx.lambertMat(0x9e3b33)
    const moss = ctx.lambertMat(0x5a8c43)
    const snout = ctx.lambertMat(0xd9b86c)
    for (const z of [0.68, 0, -0.68]) {
      addPart(0.34, 0.5, 0.34, -0.58, 0.25, z, red)
      addPart(0.34, 0.5, 0.34, 0.58, 0.25, z, red)
    }
    hit = addPart(1.5, 1.05, 1.95, 0, 0.98, 0, red)
    addPart(1.56, 0.36, 1.98, 0, 1.48, 0, moss)
    addPart(0.86, 0.68, 0.62, 0, 0.92, 1.24, red)
    addPart(0.72, 0.42, 0.36, 0, 0.84, 1.66, snout)
    addPart(0.1, 0.64, 0.48, -0.48, 0.9, 1.18, red)
    addPart(0.1, 0.64, 0.48, 0.48, 0.9, 1.18, red)
    labelY = 2.0

  // --- ARMADILLO ---
  } else if (t.includes('armadillo')) {
    faceYaw()
    const shell = ctx.lambertMat(0xb5867d)
    const plate = ctx.lambertMat(0x8c635b)
    hit = addPart(0.52, 0.36, 0.66, 0, 0.3, 0, shell)
    addPart(0.55, 0.14, 0.18, 0, 0.34, 0.12, plate)
    addPart(0.55, 0.14, 0.18, 0, 0.34, -0.14, plate)
    addPart(0.24, 0.22, 0.28, 0, 0.24, 0.44, plate)
    addPart(0.12, 0.16, 0.12, -0.18, 0.08, 0.22, plate)
    addPart(0.12, 0.16, 0.12, 0.18, 0.08, 0.22, plate)
    addPart(0.12, 0.16, 0.12, -0.18, 0.08, -0.22, plate)
    addPart(0.12, 0.16, 0.12, 0.18, 0.08, -0.22, plate)
    labelY = 0.78

  // --- SQUID / GLOW SQUID ---
  } else if (t.includes('squid')) {
    faceYaw()
    const isGlow = t.includes('glow')
    const mantle = isGlow ? ctx.basicMat(0x3ad6ba) : ctx.lambertMat(0x3b5270)
    const tent = isGlow ? ctx.basicMat(0x28a894) : ctx.lambertMat(0x2a3b52)
    hit = addPart(0.62, 0.84, 0.62, 0, 0.92, 0, mantle)
    addPart(0.12, 0.12, 0.04, -0.16, 0.72, 0.32, whiteMat)
    addPart(0.12, 0.12, 0.04, 0.16, 0.72, 0.32, whiteMat)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      addPart(0.1, 0.66, 0.1, Math.cos(a) * 0.22, 0.24, Math.sin(a) * 0.22, tent)
    }
    labelY = 1.55

  // --- DOLPHIN ---
  } else if (t.includes('dolphin')) {
    faceYaw()
    const skin = ctx.lambertMat(0x9ab3c9)
    const fin = ctx.lambertMat(0x7c96ad)
    hit = addPart(0.48, 0.42, 0.98, 0, 0.38, 0, skin)
    addPart(0.42, 0.34, 0.38, 0, 0.36, 0.64, skin)
    addPart(0.18, 0.14, 0.28, 0, 0.28, 0.92, skin)
    // Dorsal fin + pectoral fins + horizontal tail fluke
    addPart(0.08, 0.26, 0.26, 0, 0.68, 0.02, fin, [-0.4, 0, 0])
    addPart(0.36, 0.06, 0.22, -0.36, 0.28, 0.18, fin, [0, 0.3, -0.25])
    addPart(0.36, 0.06, 0.22, 0.36, 0.28, 0.18, fin, [0, -0.3, 0.25])
    addPart(0.24, 0.22, 0.56, 0, 0.36, -0.74, skin)
    addPart(0.56, 0.06, 0.26, 0, 0.36, -1.08, fin)
    labelY = 1.05

  // --- TURTLE ---
  } else if (t.includes('turtle')) {
    faceYaw()
    const shell = ctx.lambertMat(0x4c8c42)
    const skin = ctx.lambertMat(0x6eb85e)
    hit = addPart(0.86, 0.3, 0.98, 0, 0.24, 0, shell)
    addPart(0.32, 0.24, 0.34, 0, 0.22, 0.62, skin)
    addPart(0.52, 0.08, 0.22, -0.58, 0.14, 0.26, skin, [0, -0.3, 0])
    addPart(0.52, 0.08, 0.22, 0.58, 0.14, 0.26, skin, [0, 0.3, 0])
    addPart(0.36, 0.08, 0.2, -0.44, 0.14, -0.36, skin, [0, 0.4, 0])
    addPart(0.36, 0.08, 0.2, 0.44, 0.14, -0.36, skin, [0, -0.4, 0])
    labelY = 0.72

  // --- AXOLOTL ---
  } else if (t.includes('axolotl')) {
    faceYaw()
    const body = ctx.lambertMat(0xf4a4c8)
    const gill = ctx.lambertMat(0xd83b7a)
    hit = addPart(0.34, 0.18, 0.54, 0, 0.16, 0, body)
    addPart(0.38, 0.22, 0.26, 0, 0.18, 0.36, body)
    addPart(0.18, 0.18, 0.04, -0.24, 0.22, 0.34, gill)
    addPart(0.18, 0.18, 0.04, 0.24, 0.22, 0.34, gill)
    addPart(0.06, 0.22, 0.56, 0, 0.18, -0.5, gill)
    labelY = 0.62

  // --- PUFFERFISH ---
  } else if (t.includes('pufferfish')) {
    faceYaw()
    const gold = ctx.lambertMat(0xf2c94c)
    const belly = ctx.lambertMat(0xf7ecd0)
    hit = addPart(0.46, 0.46, 0.46, 0, 0.32, 0, gold)
    addPart(0.42, 0.16, 0.42, 0, 0.16, 0, belly)
    addPart(0.54, 0.08, 0.08, 0, 0.36, 0.14, gold)
    addPart(0.54, 0.08, 0.08, 0, 0.36, -0.14, gold)
    labelY = 0.8

  // --- OTHER AQUATIC (COD, SALMON, TROPICAL FISH, TADPOLE) ---
  } else if (ent.category === 'aquatic') {
    faceYaw()
    const isSalmon = t.includes('salmon')
    const len = isSalmon ? 0.85 : 0.58
    hit = addPart(0.24, 0.3, len, 0, 0.3, 0, bodyMat)
    addPart(0.06, 0.14, len * 0.5, 0, 0.5, -0.04, accentMat)
    addPart(0.06, 0.28, 0.24, 0, 0.3, -(len * 0.5 + 0.12), accentMat)
    labelY = 0.82

  // --- BOAT / CHEST BOAT ---
  } else if (t.includes('boat')) {
    faceYaw()
    const wood = ctx.lambertMat(0x9c6f44)
    const rim = ctx.lambertMat(0x7c5633)
    hit = addPart(1.24, 0.14, 1.72, 0, 0.12, 0, wood)
    addPart(0.12, 0.38, 1.72, -0.58, 0.34, 0, rim)
    addPart(0.12, 0.38, 1.72, 0.58, 0.34, 0, rim)
    addPart(1.24, 0.38, 0.14, 0, 0.34, 0.8, rim)
    addPart(1.24, 0.38, 0.14, 0, 0.34, -0.8, rim)
    if (t.includes('chest')) {
      addPart(0.68, 0.62, 0.68, 0, 0.52, -0.22, ctx.lambertMat(0xb8803c))
    }
    labelY = 1.15

  // --- MINECART ---
  } else if (t.includes('minecart')) {
    faceYaw()
    const iron = ctx.lambertMat(0x78828a)
    const inner = ctx.lambertMat(0x454c52)
    hit = addPart(0.98, 0.16, 1.18, 0, 0.14, 0, iron)
    addPart(0.1, 0.54, 1.18, -0.44, 0.44, 0, iron)
    addPart(0.1, 0.54, 1.18, 0.44, 0.44, 0, iron)
    addPart(0.98, 0.54, 0.1, 0, 0.44, 0.54, iron)
    addPart(0.98, 0.54, 0.1, 0, 0.44, -0.54, iron)
    if (t.includes('chest')) {
      addPart(0.68, 0.64, 0.68, 0, 0.56, 0, ctx.lambertMat(0xb8803c))
    } else if (t.includes('tnt')) {
      addPart(0.68, 0.64, 0.68, 0, 0.56, 0, ctx.lambertMat(0xd32f2f))
      addPart(0.7, 0.18, 0.7, 0, 0.56, 0, whiteMat)
    } else {
      addPart(0.74, 0.08, 0.94, 0, 0.24, 0, inner)
    }
    labelY = 1.2

  // --- ARMOR STAND ---
  } else if (t.includes('armor_stand')) {
    faceYaw()
    const wood = ctx.lambertMat(0xb59161)
    const stone = ctx.lambertMat(0x9e9e9e)
    addPart(0.72, 0.08, 0.72, 0, 0.04, 0, stone)
    addPart(0.1, 0.68, 0.1, -0.14, 0.42, 0, wood)
    addPart(0.1, 0.68, 0.1, 0.14, 0.42, 0, wood)
    hit = addPart(0.46, 0.12, 0.12, 0, 0.8, 0, wood)
    addPart(0.1, 0.56, 0.1, -0.12, 1.12, 0, wood)
    addPart(0.1, 0.56, 0.1, 0.12, 1.12, 0, wood)
    addPart(0.72, 0.12, 0.12, 0, 1.42, 0, wood)
    addPart(0.12, 0.44, 0.12, 0, 1.68, 0, wood)
    labelY = 2.15

  // --- END CRYSTAL ---
  } else if (t.includes('ender_crystal') || t.includes('end_crystal')) {
    const spin = (Date.now() * 0.002 + ent.x) % (Math.PI * 2)
    hit = addPart(0.76, 0.76, 0.76, 0, 1.15, 0, ctx.basicMat(0xf06292, 0.72), [0.6, spin, 0.6])
    addPart(0.94, 0.94, 0.94, 0, 1.15, 0, ctx.basicMat(0xffffff, 0.28), [-0.5, -spin, 0.4])
    addPart(0.95, 0.22, 0.95, 0, 0.11, 0, ctx.lambertMat(0x3a3a40))
    labelY = 2.05

  // --- PRIMED TNT ---
  } else if (t === 'tnt') {
    hit = addPart(0.98, 0.98, 0.98, 0, 0.49, 0, ctx.lambertMat(0xd32f2f))
    addPart(1.0, 0.3, 1.0, 0, 0.49, 0, whiteMat)
    labelY = 1.3

  // --- PROJECTILES ---
  } else if (t.includes('arrow') || t.includes('trident')) {
    faceYaw()
    const isTrident = t.includes('trident')
    const shaft = ctx.lambertMat(isTrident ? 0x4dd0e1 : 0x8d6e63)
    hit = addPart(0.08, 0.08, isTrident ? 1.1 : 0.68, 0, 0.18, 0, shaft)
    addPart(0.16, 0.16, 0.16, 0, 0.18, isTrident ? 0.56 : 0.34, isTrident ? shaft : whiteMat)
    labelY = 0.6
  } else if (t.includes('fireball') || t.includes('snowball') || t.includes('egg') || t.includes('ender_pearl') || t.includes('potion') || t.includes('bullet') || t.includes('wind_charge')) {
    const isFire = t.includes('fireball')
    const s = isFire ? 0.48 : 0.26
    hit = addPart(s, s, s, 0, 0.3, 0, isFire ? ctx.basicMat(0xff7043) : bodyMat)
    labelY = 0.72

  // --- IMPROVED GENERIC HUMANOID FALLBACK ---
  } else {
    faceYaw()
    addPart(0.22, 0.68, 0.22, -0.13, 0.34, 0, accentMat)
    addPart(0.22, 0.68, 0.22, 0.13, 0.34, 0, accentMat)
    hit = addPart(0.48, 0.7, 0.26, 0, 1.03, 0, bodyMat)
    addPart(0.18, 0.66, 0.2, -0.34, 1.02, 0, accentMat)
    addPart(0.18, 0.66, 0.2, 0.34, 1.02, 0, accentMat)
    addPart(0.46, 0.46, 0.46, 0, 1.61, 0, bodyMat)
    addPart(0.28, 0.09, 0.04, 0, 1.64, 0.235, ctx.basicMat(0xffe082))
    labelY = 2.15
  }

  if (applyEntityScale && ent.scale != null && ent.scale > 0 && Math.abs(ent.scale - 1) > 0.04) {
    const s = Math.max(0.35, Math.min(3.5, ent.scale))
    modelGroup.scale.setScalar(s)
    labelY = labelY * s
  }

  return { group, hit, labelY }
}
