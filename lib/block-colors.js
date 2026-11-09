'use strict'

const fs = require('fs')
const path = require('path')

const EMPTY = 0xffffffff

const SKY = new Set(['air', 'cave_air', 'void_air', 'structure_void', 'light_block', 'barrier'])
const WATER = new Set(['water', 'flowing_water', 'bubble_column'])
const PLANT = new Set(['kelp', 'seagrass', 'tall_seagrass', 'sea_pickle'])

// Flat colors, matched from the block name. Real block textures are a separate pack.
const SWATCHES = [
  ['dark_prismarine', [52, 91, 84]],
  ['prismarine_bricks', [90, 158, 142]],
  ['prismarine', [98, 170, 156]],
  ['sea_lantern', [214, 232, 216]],
  ['wet_sponge', [170, 176, 64]],
  ['sponge', [206, 206, 64]],
  ['flowing_water', [46, 92, 176]],
  ['bubble_column', [46, 92, 176]],
  ['water', [46, 92, 176]],
  ['lava', [214, 90, 18]],
  ['crying_obsidian', [92, 32, 142]],
  ['obsidian', [30, 18, 48]],
  ['ancient_debris', [96, 62, 54]],
  ['nether_bricks', [48, 24, 28]],
  ['red_nether_bricks', [72, 16, 20]],
  ['netherrack', [112, 48, 46]],
  ['soul_sand', [84, 64, 52]],
  ['soul_soil', [76, 58, 48]],
  ['magma', [150, 62, 28]],
  ['basalt', [72, 72, 78]],
  ['blackstone', [42, 36, 42]],
  ['gilded_blackstone', [96, 78, 32]],
  ['end_stone', [220, 224, 164]],
  ['purpur', [170, 126, 170]],
  ['chorus', [148, 108, 148]],
  ['deepslate', [70, 70, 76]],
  ['reinforced_deepslate', [70, 74, 70]],
  ['tuff', [108, 108, 100]],
  ['calcite', [222, 222, 214]],
  ['dripstone', [134, 108, 92]],
  ['amethyst', [150, 110, 190]],
  ['pointed_dripstone', [134, 108, 92]],
  ['moss', [78, 128, 62]],
  ['grass_block', [112, 156, 72]],
  ['short_grass', [96, 150, 64]],
  ['tall_grass', [96, 150, 64]],
  ['fern', [80, 130, 58]],
  ['leaves', [46, 112, 42]],
  ['azalea', [86, 140, 64]],
  ['mud', [60, 46, 38]],
  ['podzol', [122, 92, 52]],
  ['mycelium', [112, 98, 106]],
  ['dirt', [134, 96, 66]],
  ['sandstone', [216, 202, 148]],
  ['sand', [216, 206, 156]],
  ['gravel', [136, 130, 126]],
  ['clay', [160, 166, 176]],
  ['packed_ice', [150, 186, 220]],
  ['blue_ice', [120, 164, 214]],
  ['powder_snow', [232, 238, 244]],
  ['snow', [240, 246, 250]],
  ['ice', [160, 196, 220]],
  ['oak_', [162, 130, 78]],
  ['spruce_', [112, 84, 50]],
  ['birch_', [198, 182, 132]],
  ['jungle_', [152, 112, 72]],
  ['acacia_', [170, 92, 52]],
  ['dark_oak_', [72, 48, 26]],
  ['mangrove_', [122, 58, 50]],
  ['cherry_', [214, 176, 176]],
  ['bamboo', [112, 152, 52]],
  ['crimson', [142, 52, 72]],
  ['warped', [52, 122, 112]],
  ['planks', [170, 138, 86]],
  ['log', [152, 122, 74]],
  ['wood', [152, 122, 74]],
  ['cobblestone', [122, 122, 122]],
  ['mossy_cobblestone', [96, 120, 86]],
  ['stone_bricks', [122, 122, 122]],
  ['stone', [124, 124, 124]],
  ['andesite', [136, 136, 138]],
  ['diorite', [188, 188, 190]],
  ['granite', [152, 104, 90]],
  ['copper', [186, 114, 80]],
  ['exposed_copper', [166, 130, 100]],
  ['oxidized_copper', [90, 150, 120]],
  ['iron', [206, 206, 206]],
  ['gold', [236, 198, 64]],
  ['diamond', [92, 228, 208]],
  ['emerald', [80, 210, 110]],
  ['lapis', [38, 72, 180]],
  ['redstone', [176, 28, 28]],
  ['coal', [42, 42, 42]],
  ['quartz', [232, 226, 220]],
  ['glass', [176, 208, 214]],
  ['terracotta', [152, 94, 70]],
  ['concrete', [156, 156, 156]],
  ['wool', [210, 210, 210]],
  ['bricks', [152, 90, 74]],
  ['bedrock', [64, 64, 64]],
  ['chest', [170, 132, 52]],
  ['barrel', [142, 112, 62]],
  ['hopper', [122, 122, 126]],
  ['lantern', [240, 196, 78]],
  ['glowstone', [186, 146, 78]],
  ['shroomlight', [240, 150, 80]],
  ['coral', [196, 96, 148]],
  ['dead_', [120, 114, 110]]
]

const WATER_RGB = [46, 92, 176]

function hashColor (name) {
  let hash = 2166136261
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return [70 + (hash & 120), 70 + ((hash >>> 8) & 120), 70 + ((hash >>> 16) & 120)]
}

function swatch (name) {
  for (const [needle, rgb] of SWATCHES) {
    if (name.includes(needle)) return rgb
  }
  return hashColor(name)
}

function mix (base, tint, amount) {
  return [
    Math.round(base[0] * (1 - amount) + tint[0] * amount),
    Math.round(base[1] * (1 - amount) + tint[1] * amount),
    Math.round(base[2] * (1 - amount) + tint[2] * amount)
  ]
}

function fnv1a32 (bytes) {
  let hash = 2166136261
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619)
  return hash >>> 0
}

function writeString (out, text) {
  const bytes = Buffer.from(text)
  out.push(bytes.length & 255, (bytes.length >> 8) & 255, ...bytes)
}

function networkBlockHash (name, props) {
  const out = [10, 0, 0, 8]
  writeString(out, 'name')
  writeString(out, name.startsWith('minecraft:') ? name : `minecraft:${name}`)
  out.push(10)
  writeString(out, 'states')
  for (const key of Object.keys(props).sort()) {
    const value = props[key]
    if (value.type === 'string') {
      out.push(8)
      writeString(out, key)
      writeString(out, value.value)
    } else if (value.type === 'byte') {
      out.push(1)
      writeString(out, key)
      out.push(value.value & 255)
    } else if (value.type === 'int') {
      out.push(3)
      writeString(out, key)
      const n = value.value | 0
      out.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255)
    }
  }
  out.push(0, 0)
  return fnv1a32(out)
}

function loadBlocks () {
  const root = path.join(path.dirname(require.resolve('minecraft-data/package.json')), 'minecraft-data', 'data', 'bedrock', '1.26.60')
  const blocks = JSON.parse(fs.readFileSync(path.join(root, 'blocks.json'), 'utf8'))
  const states = JSON.parse(fs.readFileSync(path.join(root, 'blockStates.json'), 'utf8'))
  let max = 0
  for (const block of blocks) max = Math.max(max, block.maxStateId)
  const names = new Array(max + 1).fill('')
  for (const block of blocks) {
    const name = String(block.name || '')
    for (let id = block.minStateId; id <= block.maxStateId && id < names.length; id++) names[id] = name
  }
  const byHash = new Map()
  for (const state of states) byHash.set(networkBlockHash(state.name, state.states || {}), state.name)
  return { names, byHash }
}

const BLOCKS = loadBlocks()

function blockName (state) {
  const id = Number(state)
  if (!Number.isInteger(id) || id < 0) return ''
  if (BLOCKS.byHash.has(id >>> 0)) return BLOCKS.byHash.get(id >>> 0)
  if (id < BLOCKS.names.length) return BLOCKS.names[id]
  return ''
}

function blockKind (state) {
  const name = blockName(state)
  if (!name) return 'solid'
  if (SKY.has(name)) return 'sky'
  if (PLANT.has(name) || name.startsWith('kelp')) return 'plant'
  if (WATER.has(name)) return 'water'
  return 'solid'
}

function blockRgb (state, underwater) {
  const name = blockName(state)
  const base = name ? swatch(name) : hashColor(String(state))
  if (!underwater || WATER.has(name)) return base
  return mix(base, WATER_RGB, 0.45)
}

module.exports = { EMPTY, blockName, blockKind, blockRgb, hashBlock: networkBlockHash }
