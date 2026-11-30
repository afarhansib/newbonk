'use strict'

const assert = require('assert')
const { EventEmitter } = require('events')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createSerializer, createDeserializer } = require('bedrock-protocol/src/transforms/serializer')
const { loadDotEnv } = require('../lib/load-env')
const {
  computeStripOffsets,
  computeStripPlan,
  computeTunnelPlan,
  getTunnelWaypoint,
  getWaypointForProgress,
  advanceProgress,
  evaluateStepSafety,
  findExposedOreVein,
  parseMineCommand,
  createStripMiner
} = require('../lib/strip-miner')
const {
  createRequestIdRemapper,
  getItemDurability,
  faceClickPos,
  pickPlacementSupport,
  createProxyController
} = require('../lib/proxy-controller')

function makeBlock (name) {
  if (!name || name === 'air' || name === 'cave_air') {
    return { name: name || 'air', layer: 0, alpha: 0 }
  }
  if (name.includes('lava') || name.includes('water')) {
    return { name, layer: 3, alpha: 155 }
  }
  return { name, layer: 1, alpha: 255 }
}

function makeWorld (overrides = {}, defaultName = 'deepslate') {
  return (x, y, z) => {
    const key = `${x},${y},${z}`
    if (Object.hasOwn(overrides, key)) {
      const val = overrides[key]
      return val === null ? null : makeBlock(val)
    }
    return makeBlock(defaultName)
  }
}

function testStripOffsetsCoverage () {
  for (const width of [1, 2, 3, 4, 10, 11, 12, 13, 100, 1000]) {
    const offsets = computeStripOffsets(width, 2)
    assert(offsets.length >= 1, `width=${width} has at least 1 strip`)
    assert.strictEqual(offsets[0], 0, `width=${width} starts at 0`)
    for (let col = 0; col < width; col++) {
      const minDist = Math.min(...offsets.map((o) => Math.abs(o - col)))
      assert(minDist <= 1, `width=${width} col=${col} missed (minDist=${minDist})`)
    }
  }
  const offsets1000 = computeStripOffsets(1000, 2)
  assert.strictEqual(offsets1000.length, 334, '1000 width with gap=2 has 334 strips')
  assert.strictEqual(offsets1000[offsets1000.length - 1], 999)
  console.log('PASS: 1000x1000 strip coverage proof (0% missed columns, 334/1000 mined)')
}

function testSerpentineTraversal () {
  const plan = computeStripPlan({
    originX: 10,
    originZ: 20,
    y: -54,
    length: 4,
    width: 7,
    gap: 2,
    forwardDir: [0, 1],
    sideDir: [1, 0]
  })
  assert.deepStrictEqual(plan.offsets, [0, 3, 6])

  const visited = []
  let cur = { stripIndex: 0, stepIndex: 0, phase: 'strip', turnOffset: 0, done: false }
  while (!cur.done) {
    const wp = getWaypointForProgress(plan, cur.stripIndex, cur.stepIndex, cur.phase, cur.turnOffset)
    if (wp.done) break
    visited.push(`${wp.x},${wp.y},${wp.z}`)
    cur = advanceProgress(plan, cur)
  }

  // Strip 0 (x=10): z=20,21,22,23 -> turn x=11,12,13 @ z=23 -> Strip 1 (x=13): z=23,22,21,20 -> turn x=14,15,16 @ z=20 -> Strip 2 (x=16): z=20..23
  assert.strictEqual(visited[0], '10,-54,20')
  assert.strictEqual(visited[3], '10,-54,23')
  assert.strictEqual(visited[4], '11,-54,23')
  assert.strictEqual(visited[6], '13,-54,23')
  assert.strictEqual(visited[10], '13,-54,20')
  assert.strictEqual(visited[visited.length - 1], '16,-54,23')

  // Verify consecutive waypoints always differ by exactly 0 or 1 Manhattan step
  for (let i = 1; i < visited.length; i++) {
    const [ax, , az] = visited[i - 1].split(',').map(Number)
    const [bx, , bz] = visited[i].split(',').map(Number)
    const d = Math.abs(bx - ax) + Math.abs(bz - az)
    assert(d <= 1, `unexpected jump from ${visited[i - 1]} to ${visited[i]}`)
  }
  console.log('PASS: serpentine boustrophedon traversal & turn waypoints')
}

function testSafetyEvaluator () {
  // 1. Lava under feet -> needsBridge & overLava
  const wLavaFloor = makeWorld({ '0,-55,1': 'lava' })
  const s1 = evaluateStepSafety({ getBlockInfo: wLavaFloor, curX: 0, curZ: 0, nextX: 0, nextZ: 1, y: -54, dirX: 0, dirZ: 1 })
  assert.strictEqual(s1.needsBridge, true)
  assert.strictEqual(s1.overLava, true)
  assert.strictEqual(s1.blocksToMine.length, 2)
  assert.strictEqual(s1.blocksToMine[0].y, -53)
  assert.strictEqual(s1.blocksToMine[1].y, -54)

  // 2. Air under feet -> needsBridge, not overLava
  const wAirFloor = makeWorld({ '0,-55,1': 'air' })
  const s2 = evaluateStepSafety({ getBlockInfo: wAirFloor, curX: 0, curZ: 0, nextX: 0, nextZ: 1, y: -54, dirX: 0, dirZ: 1 })
  assert.strictEqual(s2.needsBridge, true)
  assert.strictEqual(s2.overLava, false)

  // 3. Lava in left wall + ceiling
  const wSideCeil = makeWorld({ '1,-53,1': 'lava', '0,-52,1': 'flowing_lava' })
  const s3 = evaluateStepSafety({ getBlockInfo: wSideCeil, curX: 0, curZ: 0, nextX: 0, nextZ: 1, y: -54, dirX: 0, dirZ: 1 })
  assert.strictEqual(s3.ceilingLava, true)
  assert.strictEqual(s3.plugLava.length, 2)

  // 4. Falling gravel above
  const wGravel = makeWorld({ '0,-52,1': 'gravel' })
  const s4 = evaluateStepSafety({ getBlockInfo: wGravel, curX: 0, curZ: 0, nextX: 0, nextZ: 1, y: -54, dirX: 0, dirZ: 1 })
  assert.strictEqual(s4.fallingAbove, true)

  // 5. Protected / hazard block -> abortReason
  for (const blk of ['bedrock', 'mob_spawner', 'chest', 'sculk_shrieker']) {
    const wHaz = makeWorld({ '0,-53,1': blk })
    const s5 = evaluateStepSafety({ getBlockInfo: wHaz, curX: 0, curZ: 0, nextX: 0, nextZ: 1, y: -54, dirX: 0, dirZ: 1 })
    assert(s5.abortReason && s5.abortReason.includes(blk), `expected abortReason for ${blk}`)
  }

  // 6. Unloaded chunk -> waitChunk
  const wNull = makeWorld({ '0,-54,1': null })
  const s6 = evaluateStepSafety({ getBlockInfo: wNull, curX: 0, curZ: 0, nextX: 0, nextZ: 1, y: -54, dirX: 0, dirZ: 1 })
  assert.strictEqual(s6.waitChunk, true)

  console.log('PASS: step safety evaluator (lava floor/walls/ceiling, gravel, hazards, unloaded chunks)')
}

function testExposedOreVein () {
  const world = makeWorld({
    // Exposed 4-block vein touching right wall (+X = 1) of tunnel (0, -54, 5)
    '1,-54,5': 'deepslate_diamond_ore',
    '1,-53,5': 'deepslate_diamond_ore',
    '2,-53,5': 'deepslate_diamond_ore',
    '2,-53,6': 'deepslate_diamond_ore',
    // Floor ore directly under foot
    '0,-55,5': 'diamond_ore',
    // Hidden unexposed diamond buried 2 blocks into -X wall (must NOT be detected!)
    '-2,-54,5': 'deepslate_diamond_ore'
  })

  const found = findExposedOreVein({
    getBlockInfo: world,
    tunnelX: 0,
    tunnelY: -54,
    tunnelZ: 5
  })
  const coords = new Set(found.map((b) => `${b.x},${b.y},${b.z}`))
  assert.strictEqual(found.length, 5)
  assert(coords.has('1,-54,5'))
  assert(coords.has('1,-53,5'))
  assert(coords.has('2,-53,5'))
  assert(coords.has('2,-53,6'))
  assert(coords.has('0,-55,5'))
  assert(!coords.has('-2,-54,5'), 'hidden unexposed ore must not be X-rayed')
  const floorOre = found.find((b) => b.x === 0 && b.y === -55 && b.z === 5)
  assert.strictEqual(floorOre.isFloor, true)
  console.log('PASS: exposed diamond vein BFS & no-X-ray boundary check')
}

function testRequestIdRemapper () {
  const remapper = createRequestIdRemapper()

  // Client sends -1, proxy sends one, client sends -3
  const cReq1 = [{ request_id: -1, actions: [] }]
  remapper.remapClientRequests(cReq1)
  assert.strictEqual(cReq1[0].request_id, -1)

  const proxyId1 = remapper.allocateProxyId()
  assert.strictEqual(proxyId1, -3)

  const cReq2 = [{ request_id: -3, actions: [] }]
  remapper.remapClientRequests(cReq2)
  assert.strictEqual(cReq2[0].request_id, -5)

  // Server responds out of order for all three
  const { forClient, forProxy } = remapper.remapServerResponses([
    { status: 'ok', request_id: -3, containers: [] },
    { status: 'ok', request_id: -5, containers: [] },
    { status: 'ok', request_id: -1, containers: [] }
  ])

  assert.strictEqual(forProxy.length, 1)
  assert.strictEqual(forProxy[0].request_id, -3)
  assert.strictEqual(forClient.length, 2)
  assert.strictEqual(forClient[0].request_id, -3)
  assert.strictEqual(forClient[1].request_id, -1)
  console.log('PASS: item_stack_request ID remapper prevents client/proxy collisions')
}

function testDurabilityAndPlacementHelpers () {
  const durMap = new Map([[320, 1561]])
  const itemWithNbt = {
    network_id: 320,
    count: 1,
    metadata: 0,
    extra: {
      has_nbt: true,
      nbt: {
        type: 'compound',
        name: '',
        value: { Damage: { type: 'int', value: 1500 } }
      }
    }
  }
  const dur = getItemDurability(itemWithNbt, durMap)
  assert.deepStrictEqual(dur, { max: 1561, damage: 1500, remaining: 61 })

  assert.deepStrictEqual(faceClickPos(1), { x: 0.5, y: 1.0, z: 0.5 })
  // Wide lava lake (only behind cur floor 0,-55,0 is solid)
  const wWideLava = makeWorld({
    '0,-54,1': 'air',
    '0,-53,1': 'air',
    '0,-55,1': 'lava',
    '0,-56,1': 'lava',
    '0,-55,2': 'lava',
    '1,-55,1': 'lava',
    '-1,-55,1': 'lava'
  })
  const supWide = pickPlacementSupport(wWideLava, 0, -55, 1, { x: 0.5, y: -52.38, z: 0.5 }, [1, 2, 3, 4, 5, 0])
  assert(supWide && supWide.sx === 0 && supWide.sy === -55 && supWide.sz === 0 && supWide.face === 3, 'selects cur floor forward face over wide lava lake')

  // 1-block lava gap (prefers visible far bank 0,-55,2 face 2 over blind edge)
  const wGap = makeWorld({
    '0,-54,1': 'air',
    '0,-53,1': 'air',
    '0,-55,1': 'lava',
    '0,-56,1': 'lava',
    '1,-55,1': 'lava',
    '-1,-55,1': 'lava'
  })
  const supGap = pickPlacementSupport(wGap, 0, -55, 1, { x: 0.5, y: -52.38, z: 0.5 }, [1, 2, 3, 4, 5, 0])
  assert(supGap && supGap.sx === 0 && supGap.sy === -55 && supGap.sz === 2 && supGap.face === 2, 'prefers visible far bank for 1-block lava gap')
  console.log('PASS: durability NBT parser & placement support selector')
}

function testCommandParserAndStatePersistence () {
  assert.deepStrictEqual(parseMineCommand('!mine start'), { cmd: 'start', length: 1000, width: 1000, gap: 2 })
  assert.deepStrictEqual(parseMineCommand('!mine start 200 100 2'), { cmd: 'start', length: 200, width: 100, gap: 2 })
  assert.deepStrictEqual(parseMineCommand('!mine resume'), { cmd: 'resume' })
  assert.deepStrictEqual(parseMineCommand('!mine pause'), { cmd: 'pause' })
  assert.deepStrictEqual(parseMineCommand('!mine ores deepslate_diamond_ore ancient_debris'), {
    cmd: 'ores',
    list: ['deepslate_diamond_ore', 'ancient_debris']
  })
  assert.deepStrictEqual(parseMineCommand('!mine tunnel -500 1200'), {
    cmd: 'tunnel',
    x: -500,
    z: 1200,
    mineVeins: undefined
  })
  assert.deepStrictEqual(parseMineCommand('!mine goto 100 -200 fast'), {
    cmd: 'tunnel',
    x: 100,
    z: -200,
    mineVeins: false
  })
  assert.deepStrictEqual(parseMineCommand('!mine veins off'), { cmd: 'veins', mode: 'off' })
  assert(parseMineCommand('!mine tunnel abc').error, 'invalid tunnel args must return usage error')

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newbonk-miner-'))
  const stateFile = path.join(tmpDir, 'state.json')
  const logs = []
  const fakeCtrl = {
    getPose: () => ({ x: 100.5, y: -52.38, z: 200.5, yaw: 0, pitch: 0, onGround: true }),
    getHealth: () => ({ health: 20, maxHealth: 20, onFire: false }),
    getNearbyHostiles: () => [],
    getInventorySummary: () => ({ emptySlots: 20, fillerCount: 64, torchCount: 64, diamondCount: 0, pickaxes: [] }),
    equipBestPickaxe: async () => ({ ok: false, reason: 'test stop' }),
    setAutopilot: () => {},
    setAutoYield: () => {},
    isAutoYield: () => true,
    sendLocalChat: (m) => logs.push(m),
    sendActionBar: () => {}
  }

  const miner1 = createStripMiner(fakeCtrl, { stateFile, log: () => {} })
  miner1.handleCommand('!mine ores deepslate_diamond_ore diamond_ore ancient_debris')
  miner1.handleCommand('!mine torch 12')
  miner1.handleCommand('!mine start 500 500 2')
  miner1.pause('test pause')

  const miner2 = createStripMiner(fakeCtrl, { stateFile, log: () => {} })
  const loaded = miner2.getState()
  assert.strictEqual(loaded.plan.mode, 'strip')
  assert.strictEqual(loaded.plan.length, 500)
  assert.strictEqual(loaded.plan.width, 500)
  assert.strictEqual(loaded.plan.y, -54)
  assert.strictEqual(loaded.options.torchInterval, 12)
  assert.deepStrictEqual(loaded.options.targetOres, ['deepslate_diamond_ore', 'diamond_ore', 'ancient_debris'])

  miner2.handleCommand('!mine tunnel -250 450 fast')
  miner2.pause('test tunnel pause')
  const miner3 = createStripMiner(fakeCtrl, { stateFile, log: () => {} })
  const loadedTunnel = miner3.getState()
  assert.strictEqual(loadedTunnel.plan.mode, 'tunnel')
  assert.strictEqual(loadedTunnel.plan.originX, 100)
  assert.strictEqual(loadedTunnel.plan.originZ, 200)
  assert.strictEqual(loadedTunnel.plan.targetX, -250)
  assert.strictEqual(loadedTunnel.plan.targetZ, 450)
  assert.strictEqual(loadedTunnel.options.mineVeins, false)

  fs.rmSync(tmpDir, { recursive: true, force: true })
  console.log('PASS: command parser & state JSON persistence (strip + tunnel)')
}

function testTunnelPathGeneration () {
  // 1. Cardinal straight line (0, 0) -> (10, 0)
  const card = computeTunnelPlan({ originX: 0, originZ: 0, targetX: 10, targetZ: 0, y: -54 })
  assert.strictEqual(card.totalSteps, 11)
  const cardPts = []
  for (let i = 0; i < card.totalSteps; i++) {
    const wp = getTunnelWaypoint(card, i)
    assert.strictEqual(wp.done, false)
    assert.strictEqual(wp.z, 0)
    cardPts.push(wp.x)
  }
  assert.deepStrictEqual(cardPts, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.strictEqual(getTunnelWaypoint(card, 11).done, true)

  // 2. 45-deg diagonal (0, 0) -> (5, 5)
  const diag = computeTunnelPlan({ originX: 0, originZ: 0, targetX: 5, targetZ: 5, y: -54 })
  assert.strictEqual(diag.totalSteps, 11)
  const diagPts = []
  let s = { stripIndex: 0, stepIndex: 0, phase: 'tunnel', turnOffset: 0, done: false }
  while (!s.done) {
    const wp = getWaypointForProgress(diag, s.stripIndex, s.stepIndex, s.phase, s.turnOffset)
    if (wp.done) break
    diagPts.push([wp.x, wp.z])
    s = advanceProgress(diag, s)
  }
  assert.deepStrictEqual(diagPts[0], [0, 0])
  assert.deepStrictEqual(diagPts[diagPts.length - 1], [5, 5])

  // 3. Angled negative coordinates (-10, 25) -> (-23, 18)
  const angled = computeTunnelPlan({ originX: -10, originZ: 25, targetX: -23, targetZ: 18, y: -54 })
  assert.strictEqual(angled.totalSteps, 21)
  const pts = []
  for (let i = 0; i < angled.totalSteps; i++) {
    const wp = getWaypointForProgress(angled, 0, i, 'tunnel', 0)
    assert.strictEqual(wp.done, false)
    pts.push(wp)
  }
  assert.strictEqual(pts[0].x, -10)
  assert.strictEqual(pts[0].z, 25)
  assert.strictEqual(pts[pts.length - 1].x, -23)
  assert.strictEqual(pts[pts.length - 1].z, 18)

  const vx = -23 - (-10)
  const vz = 18 - 25
  const vLen = Math.hypot(vx, vz)
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      const stepDist = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].z - pts[i - 1].z)
      assert.strictEqual(stepDist, 1, `tunnel step ${i} must be strictly 4-connected`)
    }
    const cross = Math.abs(vx * (pts[i].z - 25) - vz * (pts[i].x - (-10)))
    const perpDist = cross / vLen
    assert(perpDist <= 0.75, `waypoint ${i} (${pts[i].x},${pts[i].z}) deviated by ${perpDist}`)
  }

  // 4. Zero-distance (7, -3) -> (7, -3)
  const zero = computeTunnelPlan({ originX: 7, originZ: -3, targetX: 7, targetZ: -3, y: -54 })
  assert.strictEqual(zero.totalSteps, 1)
  const z0 = getTunnelWaypoint(zero, 0)
  assert.strictEqual(z0.x, 7)
  assert.strictEqual(z0.z, -3)
  assert.strictEqual(z0.done, false)
  assert.strictEqual(advanceProgress(zero, { stepIndex: 0 }).done, true)

  console.log('PASS: 4-connected coordinate tunnel path generation (straight, diagonal, negative, zero)')
}

function testLoadDotEnvInlineComments () {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newbonk-env-'))
  const envFile = path.join(tmpDir, '.env')
  fs.writeFileSync(envFile, [
    'TEST_ENV_UNQUOTED=nethernet   # inline comment',
    'TEST_ENV_QUOTED="hello # keep hash"',
    'TEST_ENV_SINGLE=\'world # also keep\''
  ].join('\n'))
  delete process.env.TEST_ENV_UNQUOTED
  delete process.env.TEST_ENV_QUOTED
  delete process.env.TEST_ENV_SINGLE
  loadDotEnv(envFile)
  assert.strictEqual(process.env.TEST_ENV_UNQUOTED, 'nethernet')
  assert.strictEqual(process.env.TEST_ENV_QUOTED, 'hello # keep hash')
  assert.strictEqual(process.env.TEST_ENV_SINGLE, 'world # also keep')
  delete process.env.TEST_ENV_UNQUOTED
  delete process.env.TEST_ENV_QUOTED
  delete process.env.TEST_ENV_SINGLE
  fs.rmSync(tmpDir, { recursive: true, force: true })
  console.log('PASS: .env inline comment stripping & quoted # preservation')
}

function testBedrockPacketSerialization () {
  const serializer = createSerializer('1.26.60')
  const deserializer = createDeserializer('1.26.60')

  const packets = [
    {
      name: 'move_player',
      params: {
        runtime_id: 1,
        position: { x: 10.5, y: -52.38, z: 20.5 },
        pitch: 0,
        yaw: 90,
        head_yaw: 90,
        mode: 'teleport',
        on_ground: true,
        ridden_runtime_id: 0,
        teleport: { cause: 'unknown', source_entity_type: 'player' },
        tick: 120n
      }
    },
    {
      name: 'player_hotbar',
      params: {
        selected_slot: 2,
        window_id: 'inventory',
        select_slot: true
      }
    },
    {
      name: 'mob_equipment',
      params: {
        runtime_entity_id: 1n,
        item: {
          network_id: 320,
          count: 1,
          metadata: 0,
          has_stack_id: true,
          stack_id: 42,
          block_runtime_id: 0,
          extra: { has_nbt: 'false', can_place_on: [], can_destroy: [] }
        },
        slot: 2,
        selected_slot: 2,
        window_id: 'inventory'
      }
    },
    {
      name: 'animate',
      params: {
        action_id: 'swing_arm',
        runtime_entity_id: 1n,
        data: 0,
        has_swing_source: true,
        swing_source: 'attack',
        hand: 'main_hand'
      }
    },
    {
      name: 'text',
      params: {
        needs_translation: false,
        category: 'message_only',
        type: 'system',
        message: '[Miner] Hello Sensei!',
        xuid: '',
        platform_chat_id: '',
        has_filtered_message: false
      }
    },
    {
      name: 'set_title',
      params: {
        type: 'action_bar_message',
        text: 'Strip 1/334 | Step 1/1000',
        fade_in_time: 0,
        stay_time: 40,
        fade_out_time: 10,
        xuid: '',
        platform_online_id: '',
        filtered_message: ''
      }
    },
    {
      name: 'play_sound',
      params: {
        name: 'block.bell.hit',
        coordinates: { x: 84, y: -419, z: 164 },
        volume: 1.0,
        pitch: 1.2,
        loop_count: 0,
        bypass_listener_range_check: true,
        handle: undefined,
        playback_position_seconds: undefined
      }
    },
    {
      name: 'inventory_transaction',
      params: {
        transaction: {
          legacy: { legacy_request_id: 0 },
          transaction_type: 'item_use',
          actions: [],
          transaction_data: {
            action_type: 'click_block',
            trigger_type: 'player_input',
            block_position: { x: 0, y: -55, z: 0 },
            face: 3,
            hotbar_slot: 1,
            hand: 'main_hand',
            held_item: { network_id: 0 },
            player_pos: { x: 0.5, y: -52.38, z: 0.5 },
            click_pos: { x: 0.5, y: 0.5, z: 1.0 },
            block_runtime_id: 1234,
            client_prediction: 'success',
            client_cooldown_state: 'off'
          }
        }
      }
    },
    {
      name: 'item_stack_request',
      params: {
        requests: [{
          request_id: -3,
          actions: [
            {
              type_id: 'take',
              legacy_type_id: 0,
              count: 1,
              source: { slot_type: { container_id: 'inventory' }, slot: 28, stack_id: 77 },
              destination: { slot_type: { container_id: 'cursor' }, slot: 0, stack_id: 0 }
            },
            {
              type_id: 'place',
              legacy_type_id: 1,
              count: 1,
              source: { slot_type: { container_id: 'cursor' }, slot: 0, stack_id: 77 },
              destination: { slot_type: { container_id: 'hotbar' }, slot: 2, stack_id: 0 }
            },
            {
              type_id: 'swap',
              legacy_type_id: 2,
              source: { slot_type: { container_id: 'inventory' }, slot: 28, stack_id: 10 },
              destination: { slot_type: { container_id: 'hotbar' }, slot: 1, stack_id: 12 }
            },
            {
              type_id: 'drop',
              legacy_type_id: 3,
              count: 64,
              source: { slot_type: { container_id: 'inventory' }, slot: 29, stack_id: 11 },
              randomly: false
            }
          ],
          custom_names: [],
          cause: -1
        }]
      }
    },
    {
      name: 'interact',
      params: {
        action_id: 'open_inventory',
        target_entity_id: 16369n,
        has_position: false
      }
    },
    {
      name: 'container_close',
      params: {
        window_id: 2,
        window_type: 'none',
        server: false
      }
    },
    {
      name: 'inventory_slot',
      params: {
        window_id: 'inventory',
        slot: 1,
        container: undefined,
        storage_item: undefined,
        item: { network_id: 0 }
      }
    },
    {
      name: 'player_auth_input',
      params: {
        pitch: 15,
        yaw: 0,
        position: { x: 0.5, y: -52.38, z: 0.5 },
        move_vector: { x: 0, z: 1 },
        head_yaw: 0,
        input_data: ['block_breaking_delay_enabled', 'up', 'sneaking', 'vertical_collision', 'block_action'],
        input_mode: 'mouse',
        play_mode: 'screen',
        interaction_model: 'touch',
        interact_rotation: { x: 15, z: 0 },
        tick: 250n,
        delta: { x: 0, y: -0.0784, z: 0.08 },
        transaction: undefined,
        item_stack_request: undefined,
        block_action: [{ action: 'start_break', position: { x: 0, y: -53, z: 1 }, face: 2 }],
        vehicle_rotation: undefined,
        predicted_vehicle: undefined,
        analogue_move_vector: { x: 0, z: 0 },
        camera_orientation: { x: 0, y: 0.25, z: -0.96 },
        raw_move_vector: { x: 0, z: 1 }
      }
    }
  ]

  for (const pkt of packets) {
    const buf = serializer.createPacketBuffer(pkt)
    const parsed = deserializer.parsePacketBuffer(buf)
    assert.strictEqual(parsed.data.name, pkt.name, `round-trip mismatch for ${pkt.name}`)
  }
  console.log(`PASS: Bedrock 1.26.60 ProtoDef round-trip (${packets.length} proxy packets)`)
}

async function testProxyControllerInventoryMove () {
  const player = new EventEmitter()
  const upstream = new EventEmitter()
  const toClient = []
  const toServer = []

  player.queue = (name, params) => toClient.push({ name, params })

  const sendToProxy = (name, params) => {
    const des = { canceled: false }
    player.emit('clientbound', { name, params }, des)
    return des
  }

  const controller = createProxyController(player, upstream, { version: '1.26.60', log: () => {} })

  upstream.write = (name, params) => {
    toServer.push({ name, params })
    if (name === 'interact' && params.action_id === 'open_inventory') {
      queueMicrotask(() => {
        const des = sendToProxy('container_open', {
          window_id: 2,
          window_type: 'inventory',
          coordinates: { x: 0, y: -54, z: 0 },
          runtime_entity_id: -1n
        })
        assert.strictEqual(des.canceled, true, 'proxy-opened container_open must be hidden from client')
      })
    } else if (name === 'item_stack_request') {
      const req = params.requests[0]
      const act = req.actions[0]
      queueMicrotask(() => {
        const containers = []
        if (act.destination?.slot_type?.container_id === 'hotbar') {
          containers.push({
            slot_type: { container_id: 'hotbar' },
            slots: [{ slot: act.destination.slot, hotbar_slot: act.destination.slot, count: 1, item_stack_id: 501 }]
          })
        }
        if (act.type_id === 'swap' && act.source?.slot_type?.container_id === 'inventory') {
          containers.push({
            slot_type: { container_id: 'inventory' },
            slots: [{ slot: act.source.slot, hotbar_slot: act.source.slot, count: 64, item_stack_id: 502 }]
          })
        }
        sendToProxy('item_stack_response', {
          responses: [{ status: 'ok', request_id: req.request_id, containers }]
        })
      })
    } else if (name === 'container_close') {
      queueMicrotask(() => {
        const des = sendToProxy('container_close', { window_id: params.window_id, window_type: 'none', server: false })
        assert.strictEqual(des.canceled, true, 'proxy-closed container_close must be hidden from client')
      })
    }
  }
  upstream.queue = (name, params) => toServer.push({ name, params })

  // 1. Spawn and populate inventory: slot 28 has diamond_pickaxe (320), slot 1 has cobble (4), slot 0 empty
  sendToProxy('start_game', {
    runtime_entity_id: 16369n,
    entity_id: 16369n,
    dimension: 'overworld',
    player_position: { x: 0.5, y: -52.38, z: 0.5 },
    rotation: { x: 0, y: 0 },
    current_tick: 10n
  })

  const empty = () => ({ network_id: 0, count: 0 })
  const invSlots = Array.from({ length: 36 }, empty)
  invSlots[1] = { network_id: 4, count: 64, has_stack_id: true, stack_id: 88 }
  invSlots[28] = { network_id: 320, count: 1, metadata: 0, has_stack_id: true, stack_id: 77 }
  sendToProxy('inventory_content', { window_id: 'inventory', input: invSlots })

  // Move from bag slot 28 -> empty hotbar slot 0 (must use open_inventory + place @ slot 28)
  const resEmpty = await controller.equipBestPickaxe({ minDurability: 15 })
  assert.strictEqual(resEmpty.ok, true)
  assert.strictEqual(resEmpty.slot, 0)

  const openPkt = toServer.find((p) => p.name === 'interact' && p.params.action_id === 'open_inventory')
  assert(openPkt, 'must send interact open_inventory before bag move')
  const placeReq = toServer.find((p) => p.name === 'item_stack_request')?.params.requests[0].actions[0]
  assert.strictEqual(placeReq.type_id, 'place', 'empty hotbar target must use place instead of swap')
  assert.strictEqual(placeReq.source.slot_type.container_id, 'inventory')
  assert.strictEqual(placeReq.source.slot, 28, 'must use window slot 28, not 28-9')
  assert.strictEqual(placeReq.destination.slot_type.container_id, 'hotbar')
  assert.strictEqual(placeReq.destination.slot, 0)
  assert(toServer.some((p) => p.name === 'container_close' && p.params.window_id === 2), 'must close silent inventory window')
  assert(toClient.some((p) => p.name === 'inventory_slot' && p.params.slot === 0 && p.params.item.stack_id === 501), 'client hotbar receives updated stack_id')
  assert(toClient.some((p) => p.name === 'player_hotbar' && p.params.selected_slot === 0), 'client hotbar selection synced')

  // Now test swap into occupied hotbar slot 0 when slot 29 holds cobble (fill hotbar 0..8 first)
  toServer.length = 0
  const invFullHotbar = Array.from({ length: 36 }, empty)
  for (let i = 0; i < 9; i++) {
    invFullHotbar[i] = { network_id: 4, count: 64, has_stack_id: true, stack_id: 100 + i }
  }
  invFullHotbar[28] = { network_id: 320, count: 1, metadata: 0, has_stack_id: true, stack_id: 99 }
  sendToProxy('inventory_content', { window_id: 'inventory', input: invFullHotbar })
  const resSwap = await controller.equipBestPickaxe({ minDurability: 15 })
  assert.strictEqual(resSwap.ok, true)
  const swapReq = toServer.find((p) => p.name === 'item_stack_request')?.params.requests[0].actions[0]
  assert.strictEqual(swapReq.type_id, 'swap', 'occupied hotbar target must use swap')
  assert.strictEqual(swapReq.source.slot_type.container_id, 'inventory')
  assert.strictEqual(swapReq.source.slot, 28)

  controller.destroy()
  console.log('PASS: proxy-controller silent inventory open, bag slot 9..35 indexing, place/swap & client sync')
}

async function testDamagePauseBehavior () {
  const player = new EventEmitter()
  const upstream = new EventEmitter()
  player.queue = () => {}
  upstream.queue = () => {}
  upstream.write = () => {}

  const damageEvents = []
  const controller = createProxyController(player, upstream, {
    version: '1.26.60',
    log: () => {},
    onDamage: (info) => damageEvents.push(info)
  })

  const send = (name, params) => player.emit('clientbound', { name, params }, { canceled: false })

  send('start_game', {
    runtime_entity_id: 10n,
    entity_id: 10n,
    dimension: 'overworld',
    player_position: { x: 0.5, y: -52.38, z: 0.5 },
    rotation: { x: 0, y: 0 },
    current_tick: 1n
  })

  // 1. Initial health sync (<20) and damage while autopilot OFF must NOT trigger onDamage
  send('set_health', { health: 18 })
  send('entity_event', { runtime_entity_id: 10n, event_id: 'hurt_animation', data: 0 })
  assert.strictEqual(damageEvents.length, 0, 'must not trigger on initial health sync or manual play')

  // 2. Nearby hostile mob while autopilot ON must NOT trigger onDamage or pause strip miner
  controller.setAutopilot(true)
  send('add_entity', {
    runtime_id: 99n,
    unique_id: 99n,
    entity_type: 'minecraft:zombie',
    position: { x: 2.5, y: -54, z: 0.5 }
  })
  assert.strictEqual(controller.getNearbyHostiles(7).length, 1)
  assert.strictEqual(damageEvents.length, 0, 'nearby mob alone must not trigger damage pause')

  // 3. Real damage signals while autopilot ON MUST trigger onDamage
  send('entity_event', { runtime_entity_id: 10n, event_id: 'hurt_animation', data: 0 })
  send('hurt_armor', { cause: 2, damage: 2, armor_slots: 15n })
  send('update_attributes', {
    runtime_entity_id: 10n,
    attributes: [{ name: 'minecraft:health', current: 15, max: 20 }],
    tick: 5n
  })
  send('set_entity_data', {
    runtime_entity_id: 10n,
    metadata: [{ key: 'flags', value: 1n }],
    properties: { ints: [], floats: [] },
    tick: 6n
  })
  assert.strictEqual(damageEvents.length, 4)
  assert(damageEvents[0].reason.includes('hurt'))
  assert(damageEvents[1].reason.includes('armor'))
  assert(damageEvents[2].reason.includes('took damage'))
  assert(damageEvents[3].reason.includes('fire'))

  // 4. Verify createStripMiner does not pause for nearby hostiles (stops only on pickaxe/chunk in fake env)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newbonk-dmg-'))
  let pausedReason = null
  let autoState = false
  const fakeCtrl = {
    getPose: () => ({ x: 0.5, y: -52.38, z: 0.5, yaw: 0, pitch: 0, onGround: true }),
    getHealth: () => ({ health: 20, maxHealth: 20, onFire: false }),
    getNearbyHostiles: () => [{ type: 'minecraft:zombie', distance: 2.0 }],
    getInventorySummary: () => ({ emptySlots: 20, fillerCount: 64, torchCount: 64, diamondCount: 0, pickaxes: [] }),
    equipBestPickaxe: async () => ({ ok: false, reason: 'reached pickaxe check' }),
    setAutopilot: (v) => { autoState = v },
    setAutoYield: () => {},
    isAutoYield: () => true,
    sendLocalChat: (m) => { if (m.includes('Paused:')) pausedReason = m },
    sendActionBar: () => {}
  }
  const miner = createStripMiner(fakeCtrl, { stateFile: path.join(tmpDir, 's.json'), log: () => {} })
  miner.start({ length: 10, width: 10, gap: 2 })
  await new Promise((r) => setTimeout(r, 40))
  assert.strictEqual(autoState, false)
  assert(pausedReason && pausedReason.includes('reached pickaxe check'), `nearby zombie must not pause miner (got: ${pausedReason})`)
  fs.rmSync(tmpDir, { recursive: true, force: true })

  controller.destroy()
  console.log('PASS: pauses on taking damage / fire, ignores nearby mobs behind walls')
}

async function testPlaySoundAlerts () {
  const player = new EventEmitter()
  const upstream = new EventEmitter()
  const toClient = []
  player.queue = (name, params) => toClient.push({ name, params })
  upstream.queue = () => {}
  upstream.write = () => {}

  const controller = createProxyController(player, upstream, { version: '1.26.60', log: () => {} })
  player.emit('clientbound', {
    name: 'start_game',
    params: {
      runtime_entity_id: 10n,
      entity_id: 10n,
      dimension: 'overworld',
      player_position: { x: 10.5, y: -52.38, z: -20.25 },
      rotation: { x: 0, y: 0 },
      current_tick: 1n
    }
  }, { canceled: false })

  controller.playSound('block.bell.hit', { volume: 1.0, pitch: 1.2 })
  const sfxPkt = toClient.find((p) => p.name === 'play_sound')
  assert(sfxPkt, 'playSound must queue play_sound downstream to client')
  assert.strictEqual(sfxPkt.params.name, 'block.bell.hit')
  assert.deepStrictEqual(sfxPkt.params.coordinates, { x: 84, y: -419, z: -162 })
  assert.strictEqual(sfxPkt.params.bypass_listener_range_check, true)

  assert.deepStrictEqual(parseMineCommand('!mine sound off'), { cmd: 'sound', mode: 'off' })
  assert.deepStrictEqual(parseMineCommand('!mine sfx random.levelup 1.2 0.8'), {
    cmd: 'sfx',
    name: 'random.levelup',
    pitch: 1.2,
    volume: 0.8
  })

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newbonk-sfx-'))
  const sounds = []
  const fakeCtrl = {
    getPose: () => ({ x: 0.5, y: -52.38, z: 0.5, yaw: 0, pitch: 0, onGround: true }),
    getHealth: () => ({ health: 20, maxHealth: 20, onFire: false }),
    getInventorySummary: () => ({ emptySlots: 20, fillerCount: 64, torchCount: 64, diamondCount: 0, pickaxes: [] }),
    equipBestPickaxe: async () => ({ ok: false, reason: 'no pickaxe' }),
    setAutopilot: () => {},
    setAutoYield: () => {},
    isAutoYield: () => true,
    sendLocalChat: () => {},
    sendActionBar: () => {},
    playSound: (name, opts) => sounds.push({ name, ...opts })
  }

  const miner = createStripMiner(fakeCtrl, { stateFile: path.join(tmpDir, 's.json'), log: () => {} })
  miner.start({ length: 10, width: 10, gap: 2 })
  await new Promise((r) => setTimeout(r, 40))
  assert(sounds.some((s) => s.name === 'note.harp'), 'start must play start sound')
  assert(sounds.some((s) => s.name === 'block.bell.hit'), 'error pause must play alert sound')

  sounds.length = 0
  miner.handleCommand('!mine sfx random.orb 1.5 0.7')
  assert.strictEqual(sounds.length, 1)
  assert.strictEqual(sounds[0].name, 'random.orb')
  assert.strictEqual(sounds[0].pitch, 1.5)

  sounds.length = 0
  miner.handleCommand('!mine sound off')
  miner.start({ length: 10, width: 10, gap: 2 })
  await new Promise((r) => setTimeout(r, 40))
  assert.strictEqual(sounds.length, 0, 'notifications must stay muted when sound is off')

  fs.rmSync(tmpDir, { recursive: true, force: true })
  controller.destroy()
  console.log('PASS: proxy-to-client play_sound alerts, !mine sound on/off & !mine sfx')
}

async function testGravelAndShovelHandling () {
  // 1. Test equipBestShovel tier & durability protection + hasFallingBlockInColumn entity tracking
  const player = new EventEmitter()
  const upstream = new EventEmitter()
  const toServer = []
  player.queue = () => {}
  upstream.queue = (name, params) => toServer.push({ name, params })
  upstream.write = (name, params) => toServer.push({ name, params })

  const controller = createProxyController(player, upstream, { version: '1.26.60', log: () => {} })
  const send = (name, params) => player.emit('clientbound', { name, params }, { canceled: false })

  send('start_game', {
    runtime_entity_id: 10n,
    entity_id: 10n,
    dimension: 'overworld',
    player_position: { x: 0.5, y: -52.38, z: 0.5 },
    rotation: { x: 0, y: 0 },
    current_tick: 1n
  })

  const empty = () => ({ network_id: 0, count: 0 })
  const inv = Array.from({ length: 36 }, empty)
  // Slot 2: netherite_shovel (620, maxDur 2031) almost broken (remaining 5)
  inv[2] = {
    network_id: 620,
    count: 1,
    metadata: 0,
    extra: { has_nbt: true, nbt: { type: 'compound', name: '', value: { Damage: { type: 'int', value: 2026 } } } }
  }
  // Slot 4: healthy diamond_shovel (319, maxDur 1561, Damage 100 -> remaining 1461)
  inv[4] = {
    network_id: 319,
    count: 1,
    metadata: 0,
    extra: { has_nbt: true, nbt: { type: 'compound', name: '', value: { Damage: { type: 'int', value: 100 } } } }
  }
  send('inventory_content', { window_id: 'inventory', input: inv })

  const eq = await controller.equipBestShovel({ minDurability: 15 })
  assert.strictEqual(eq.ok, true)
  assert.strictEqual(eq.name, 'diamond_shovel', 'must pick healthy diamond_shovel over worn netherite_shovel')
  assert.strictEqual(eq.slot, 4)

  // Falling block entity tracking
  assert.strictEqual(controller.hasFallingBlockInColumn(0, 1, -54), false)
  send('add_entity', {
    runtime_id: 777n,
    unique_id: 777n,
    entity_type: 'minecraft:falling_block',
    position: { x: 0.5, y: -52.0, z: 1.5 }
  })
  assert.strictEqual(controller.hasFallingBlockInColumn(0, 1, -54), true)
  send('remove_entity', { entity_id_self: 777n })
  assert.strictEqual(controller.hasFallingBlockInColumn(0, 1, -54), false)
  controller.destroy()

  // 2. End-to-end tall gravel + late-falling gravel recovery with shovel
  const blocks = {
    '0,-55,0': 'deepslate',
    '0,-54,0': 'air',
    '0,-53,0': 'air',
    '0,-52,0': 'deepslate',
    '0,-55,1': 'deepslate',
    '0,-54,1': 'gravel',
    '0,-53,1': 'gravel',
    '0,-52,1': 'gravel'
  }
  const minedTools = []
  let heldTool = 'diamond_pickaxe'
  let pose = { x: 0.5, y: -52.38, z: 0.5, yaw: 0, pitch: 0, onGround: true }
  let gravelDropQueue = ['gravel', 'gravel'] // extra gravel blocks dropping into tunnel as we dig!
  let walkCount = 0
  let pausedMsg = null

  const simCtrl = {
    getBlockInfo: (x, y, z) => makeBlock(blocks[`${x},${y},${z}`] || 'deepslate'),
    getPose: () => pose,
    getHealth: () => ({ health: 20, maxHealth: 20, onFire: false }),
    hasFallingBlockInColumn: () => false,
    getInventorySummary: () => ({
      emptySlots: 15,
      fillerCount: 64,
      torchCount: 16,
      diamondCount: 0,
      pickaxes: [{ slot: 0, name: 'diamond_pickaxe', remaining: 1000 }]
    }),
    equipBestPickaxe: async () => { heldTool = 'diamond_pickaxe'; return { ok: true, slot: 0, name: 'diamond_pickaxe', tier: 5 } },
    equipBestShovel: async () => { heldTool = 'diamond_shovel'; return { ok: true, slot: 1, name: 'diamond_shovel', tier: 5 } },
    mineBlock: async (x, y, z) => {
      minedTools.push({ x, y, z, tool: heldTool })
      blocks[`${x},${y},${z}`] = 'air'
      if (x === 0 && z === 1 && y === -53 && gravelDropQueue.length) {
        // Simulate gravel falling down from y=-52 -> -53 right after clearing -53
        blocks['0,-53,1'] = gravelDropQueue.shift()
        if (!gravelDropQueue.length) blocks['0,-52,1'] = 'deepslate'
      }
      return { ok: true, broken: true }
    },
    placeBlockAt: async (x, y, z) => { blocks[`${x},${y},${z}`] = 'cobbled_deepslate'; return { ok: true } },
    placeTorchAt: async () => ({ ok: true }),
    walkToBlockCenter: async (x, z) => {
      walkCount++
      if (walkCount === 1) {
        // Late falling gravel drops right as we start walking, causing first walk to fail!
        blocks['0,-54,1'] = 'gravel'
        return false
      }
      pose = { ...pose, x: x + 0.5, z: z + 0.5 }
      return true
    },
    setAutopilot: () => {},
    setAutoYield: () => {},
    isAutoYield: () => true,
    setSneak: () => {},
    sendLocalChat: (m) => { if (m.includes('Paused:')) pausedMsg = m },
    sendActionBar: () => {},
    playSound: () => {}
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'newbonk-gravel-'))
  const miner = createStripMiner(simCtrl, { stateFile: path.join(tmpDir, 's.json'), log: () => {} })
  miner.startTunnel({ targetX: 0, targetZ: 1, y: -54 })
  for (let i = 0; i < 60 && miner.isRunning(); i++) {
    await new Promise((r) => setTimeout(r, 40))
  }
  fs.rmSync(tmpDir, { recursive: true, force: true })

  assert.strictEqual(miner.isRunning(), false)
  assert(pausedMsg && pausedMsg.includes('Arrived at (0, -54, 1)'), `expected clean arrival through falling gravel, got: ${pausedMsg}`)
  assert(minedTools.length >= 4 && minedTools.every((m) => m.tool === 'diamond_shovel'), 'all gravel blocks must be mined with diamond_shovel')
  console.log('PASS: falling gravel clearing loop, late-fall walk retry & equipBestShovel selection')
}

async function main () {
  testStripOffsetsCoverage()
  testSerpentineTraversal()
  testSafetyEvaluator()
  testExposedOreVein()
  testRequestIdRemapper()
  testDurabilityAndPlacementHelpers()
  testCommandParserAndStatePersistence()
  testTunnelPathGeneration()
  testLoadDotEnvInlineComments()
  testBedrockPacketSerialization()
  await testProxyControllerInventoryMove()
  await testDamagePauseBehavior()
  await testPlaySoundAlerts()
  await testGravelAndShovelHandling()
  console.log('ALL TESTS PASSED')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
