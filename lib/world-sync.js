'use strict'

const { isSupport, isPassable } = require('./pathfinder')

/**
 * Server-authoritative Bedrock expects steady player_auth_input. If the server never
 * sends move_player / corrections, we must not claim vertical_collision at a stale Y.
 */
function attachWorldSync (client, { log = console.log, onActivity, getBlockInfo } = {}) {
  const debug = process.env.PACKET_DEBUG === 'true' || process.env.PACKET_DEBUG === '1'
  const presence = process.env.PLAYER_PRESENCE !== 'false'
  const authInputMs = Math.max(20, Number(process.env.AUTH_INPUT_MS || 50) || 50)

  const GRAVITY_PER_TICK = 0.08
  const HORIZONTAL_DRAG_AIR = 0.91
  const HORIZONTAL_DRAG_GROUND = 0.546
  const VELOCITY_EPS = 0.002

  let pos = { x: 0, y: 0, z: 0 }
  let vel = { x: 0, y: 0, z: 0 }
  let pitch = 0
  let yaw = 0
  let tick = 0n
  let chunks = 0
  let gameLoopTimer
  let debugTimer
  let diagPosTimer
  let spawnFallbackTimer
  let tickSyncTimer
  let warnedNoServerMove = false

  let onGround = false
  let serverGroundAt = 0
  let lastServerMoveAt = 0
  let receivedServerData = false
  let runtimeId = null
  let presenceStarted = false
  let lastLoggedHealth = null

  let walkStrafe = 0
  let walkForward = 0
  let walkUntil = 0
  let sneaking = false
  let sneakChanged = false
  let jumpQueued = false
  let jumpReleaseNext = false
  let jumpFloorY = null
  let lastJumpAt = 0
  let activePath = []
  let stepTarget = null
  let pathGoal = null
  let pathLabel = ''
  let waypointStartedAt = 0
  let mining = null
  let pendingBlockActions = []
  let antiAfkEnabled = true
  let lastActiveAt = Date.now()
  let idleNudgeAt = Date.now() + 42000
  let idleYawSign = 1
  let idleSneakUntil = 0

  function vec3 (v) {
    return { x: v.x ?? 0, y: v.y ?? 0, z: v.z ?? 0 }
  }

  function matchesSelf (id) {
    if (id == null || runtimeId == null) return false
    try {
      return BigInt(id) === BigInt(runtimeId)
    } catch {
      return false
    }
  }

  function bumpActivity () {
    onActivity?.()
  }

  function setClientTick (value) {
    tick = BigInt(value)
    client.tick = tick
  }

  function applyServerPose (position, rotation, ground, packetTick, delta) {
    if (position) pos = vec3(position)
    if (rotation) {
      pitch = rotation.x ?? pitch
      yaw = rotation.y ?? yaw
    }
    if (ground != null) {
      onGround = ground
      if (ground) serverGroundAt = Date.now()
    }
    if (packetTick != null) setClientTick(packetTick)
    lastServerMoveAt = Date.now()
    // Correction packets often include a residual delta after knockback. If we
    // keep a positive Y while the server says we are grounded, auth prediction
    // hops forever and the server spams corrections (and the 3D map bobbles).
    if (delta) {
      vel = vec3(delta)
      if (onGround) vel.y = 0
    } else if (onGround) {
      vel = { x: 0, y: 0, z: 0 }
    }
  }

  function isBlockUnderFeet (blockPos) {
    const bx = blockPos.x
    const by = blockPos.y
    const bz = blockPos.z
    const fx = Math.floor(pos.x)
    const fz = Math.floor(pos.z)
    const supportY = Math.floor(pos.y - 0.05) - 1
    return bx === fx && bz === fz && by === supportY
  }

  function predictFallFromBlockChange (packet) {
    if (!presenceStarted || !onGround) return
    if (!isBlockUnderFeet(packet.position)) return
    onGround = false
    if (vel.y > -VELOCITY_EPS) vel.y = 0
    pushAuthInput()
  }

  client.on('start_game', (p) => {
    runtimeId = p.runtime_entity_id
    pos = vec3(p.player_position)
    pitch = p.rotation?.x ?? 0
    yaw = p.rotation?.y ?? 0
    setClientTick(p.current_tick ?? 0)
    chunks = 0
    vel = { x: 0, y: 0, z: 0 }
    onGround = true
    serverGroundAt = Date.now()
    lastServerMoveAt = Date.now()
    log(`Spawn data: gamemode=${p.player_gamemode} runtime_id=${runtimeId} pos=${pos.x.toFixed(2)},${pos.y.toFixed(2)},${pos.z.toFixed(2)}`)
    if (p.player_gamemode === 'fallback') {
      log('Note: gamemode "fallback" is often a 1.26.61 vs 1.26.60 label — your server.properties can still be survival.')
    }
  })

  client.on('level_chunk', () => {
    chunks++
  })

  client.on('tick_sync', (p) => {
    if (p.response_time != null && p.response_time !== 0n) {
      setClientTick(p.response_time)
      bumpActivity()
      if (debug) log(`[pkt] tick_sync response_time=${tick}`)
    }
  })

  client.on('set_movement_authority', (p) => {
    log(`Movement authority: ${p.movement_authority}`)
  })

  client.on('client_movement_prediction_sync', (p) => {
    if (!matchesSelf(p.entity_runtime_id)) return
    if (debug) {
      log(`[pkt] movement_prediction_sync speed=${p.movement_speed} fly=${p.is_flying}`)
    }
  })

  client.on('update_block', predictFallFromBlockChange)
  client.on('update_block_synced', predictFallFromBlockChange)

  client.on('move_player', (p) => {
    if (!matchesSelf(p.runtime_id)) return
    applyServerPose(p.position, { x: p.pitch, y: p.yaw }, p.on_ground, null)
    if (p.mode === 'teleport' && runtimeId != null) {
      const block = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) }
      try {
        client.write('player_action', {
          runtime_entity_id: runtimeId,
          action: 'handled_teleport',
          position: block,
          result_position: block,
          face: 0
        })
      } catch { /* ignore */ }
      log(`Teleported → ${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}`)
    } else if (debug) {
      log(`[pkt] move_player → ${pos.x.toFixed(2)},${pos.y.toFixed(2)},${pos.z.toFixed(2)} ground=${p.on_ground}`)
    }
    bumpActivity()
    pushAuthInput()
  })

  client.on('change_dimension', (p) => {
    const dimNames = ['overworld', 'nether', 'end']
    const dimLabel = dimNames[p.dimension] || String(p.dimension)
    if (p.position) {
      applyServerPose(p.position, null, false, null)
    }
    log(`Dimension change → ${dimLabel} (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}, respawn=${Boolean(p.respawn)})`)
    if (runtimeId != null) {
      const block = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) }
      try {
        if (p.loading_screen_id != null) {
          client.write('serverbound_loading_screen', { type: 1, has_loading_screen_id: true, loading_screen_id: p.loading_screen_id })
        }
        client.write('player_action', {
          runtime_entity_id: runtimeId,
          action: 'dimension_change_ack',
          position: block,
          result_position: block,
          face: 0
        })
        if (p.loading_screen_id != null) {
          client.write('serverbound_loading_screen', { type: 2, has_loading_screen_id: true, loading_screen_id: p.loading_screen_id })
        }
        client.queue('request_chunk_radius', { chunk_radius: client.viewDistance || 10 })
      } catch (err) {
        log('dimension_change_ack failed:', err.message)
      }
    }
    bumpActivity()
    pushAuthInput()
  })

  client.on('respawn', (p) => {
    if (p.state === 1 && p.position) {
      applyServerPose(p.position, null, false, null)
      bumpActivity()
    }
  })

  client.on('correct_player_move_prediction', (p) => {
    if (p.prediction_type !== 'player') return
    applyServerPose(p.position, p.rotation, p.on_ground, p.tick, p.delta)
    if (debug) {
      const d = p.delta
      const deltaText = d
        ? ` delta=${Number(d.x).toFixed(3)},${Number(d.y).toFixed(3)},${Number(d.z).toFixed(3)}`
        : ''
      log(`[pkt] correction → ${pos.x.toFixed(2)},${pos.y.toFixed(2)},${pos.z.toFixed(2)} ground=${p.on_ground}${deltaText}`)
    }
    bumpActivity()
    pushAuthInput()
  })

  client.on('set_entity_motion', (p) => {
    if (!matchesSelf(p.runtime_entity_id)) return
    vel = vec3(p.velocity)
    onGround = false
    if (p.tick != null) setClientTick(p.tick)
    lastServerMoveAt = Date.now()
    if (debug) log(`[pkt] set_entity_motion ${vel.x.toFixed(3)},${vel.y.toFixed(3)},${vel.z.toFixed(3)}`)
    bumpActivity()
    pushAuthInput()
  })

  client.on('set_health', (p) => {
    if (debug) log(`[pkt] set_health health=${p.health}`)
  })

  client.on('update_attributes', (p) => {
    if (!debug || !matchesSelf(p.runtime_entity_id)) return
    for (const attr of p.attributes ?? []) {
      if (!String(attr.name).includes('health')) continue
      const current = attr.current ?? attr.min
      if (current === lastLoggedHealth) continue
      lastLoggedHealth = current
      log(`[pkt] health → ${current}`)
    }
  })

  client.on('hurt_armor', (p) => {
    if (debug) log(`[pkt] hurt_armor cause=${p.cause} damage=${p.damage}`)
  })

  client.on('entity_event', (p) => {
    if (!debug) return
    if (p.event === 'hurt_animation' || p.event === 'hurt_without_receiving_damage') {
      log(`[pkt] entity_event ${p.event}`)
    }
  })

  function isMoving () {
    return (
      Math.abs(vel.x) > VELOCITY_EPS ||
      Math.abs(vel.y) > VELOCITY_EPS ||
      Math.abs(vel.z) > VELOCITY_EPS
    )
  }

  function canMoveTo (nx, feetY, nz) {
    if (typeof getBlockInfo !== 'function') return true
    const halfW = 0.28
    const y0 = Math.floor(feetY + 0.05)
    const y1 = Math.floor(feetY + 1.55)
    const minX = Math.floor(nx - halfW)
    const maxX = Math.floor(nx + halfW)
    const minZ = Math.floor(nz - halfW)
    const maxZ = Math.floor(nz + halfW)
    for (let bx = minX; bx <= maxX; bx++) {
      for (let bz = minZ; bz <= maxZ; bz++) {
        for (let by = y0; by <= y1; by++) {
          const info = getBlockInfo(bx, by, bz)
          if (info && !isPassable(info)) return false
        }
      }
    }
    return true
  }

  let climbTask = null

  function isClimbable (info) {
    return Boolean(info && info.name && /vine|ladder/.test(info.name))
  }

  function inClimbableAt (x, feetY, z) {
    if (typeof getBlockInfo !== 'function') return false
    const bx = Math.floor(x)
    const bz = Math.floor(z)
    return (
      isClimbable(getBlockInfo(bx, Math.floor(feetY + 0.1), bz)) ||
      isClimbable(getBlockInfo(bx, Math.floor(feetY + 0.9), bz))
    )
  }

  function stepClimbTask () {
    if (!climbTask) return null
    lastActiveAt = Date.now()
    const feetY = pos.y - 1.62
    if (Date.now() - climbTask.startedAt > 25000) {
      climbTask = null
      vel.x = 0; vel.z = 0; vel.y = 0
      return null
    }

    const steerToward = (tx, tz) => {
      const dx = tx - pos.x
      const dz = tz - pos.z
      const dist = Math.hypot(dx, dz)
      if (dist <= 0.08) return { arrived: true, walk: null }
      const yawRad = (yaw * Math.PI) / 180
      const sin = Math.sin(yawRad)
      const cos = Math.cos(yawRad)
      const nx = dx / dist
      const nz = dz / dist
      const forward = -sin * nx + cos * nz
      const strafe = cos * nx + sin * nz
      const scale = Math.min(1, Math.max(0.3, dist / 0.3))
      return { arrived: false, walk: { strafe: strafe * scale, forward: forward * scale } }
    }

    const vx = climbTask.vineX + 0.5
    const vz = climbTask.vineZ + 0.5

    if (climbTask.phase === 'enter') {
      const s = steerToward(vx, vz)
      if (s.arrived || Math.hypot(vx - pos.x, vz - pos.z) <= 0.18) {
        climbTask.phase = 'climb'
        vel.x = 0; vel.z = 0
      } else {
        return { walk: s.walk, climbUp: false }
      }
    }

    if (climbTask.phase === 'climb') {
      const goingUp = climbTask.targetFeetY > feetY + 0.12
      const goingDown = climbTask.targetFeetY < feetY - 0.15
      const s = steerToward(vx, vz)
      if (!goingUp && !goingDown) {
        if (climbTask.stepOff) {
          climbTask.phase = 'exit'
          vel.y = 0
        } else {
          climbTask = null
          vel.x = 0; vel.z = 0; vel.y = 0
          return null
        }
      } else {
        return { walk: s.arrived ? null : s.walk, climbUp: goingUp }
      }
    }

    if (climbTask.phase === 'exit' && climbTask.stepOff) {
      const tx = climbTask.stepOff.x + 0.5
      const tz = climbTask.stepOff.z + 0.5
      const s = steerToward(tx, tz)
      if (s.arrived || Math.hypot(tx - pos.x, tz - pos.z) <= 0.22) {
        climbTask = null
        vel.x = 0; vel.z = 0
        return null
      }
      const needUp = feetY < climbTask.targetFeetY - 0.05
      return { walk: s.walk, climbUp: needUp }
    }

    return null
  }

  function stepPredictedMotion (wasOnGround = onGround, climbingUp = false) {
    const feetNow = pos.y - 1.62
    const inVine = inClimbableAt(pos.x, feetNow, pos.z)
    if (climbingUp && (inVine || climbTask)) {
      onGround = false
      vel.y = 0.2
      jumpFloorY = null
    } else if (onGround) {
      vel.y = 0
      jumpFloorY = pos.y
    }
    if (onGround && !isMoving() && !climbingUp) return

    if (typeof getBlockInfo === 'function') {
      const feetY = pos.y - 1.62
      const alreadyBlocked = !canMoveTo(pos.x, feetY, pos.z)
      if (alreadyBlocked || canMoveTo(pos.x + vel.x, feetY, pos.z)) pos.x += vel.x
      else vel.x = 0
      if (alreadyBlocked || canMoveTo(pos.x, feetY, pos.z + vel.z)) pos.z += vel.z
      else vel.z = 0
    } else {
      pos.x += vel.x
      pos.z += vel.z
    }

    if (!onGround) {
      pos.y += vel.y
      if (climbingUp && (inVine || climbTask)) {
        vel.y = 0.2
      } else if (inVine) {
        vel.y = Math.max(-0.15, (vel.y - GRAVITY_PER_TICK) * 0.98)
      } else {
        vel.y = (vel.y - GRAVITY_PER_TICK) * 0.98
      }
      if (vel.y < 0) {
        let landed = false
        if (typeof getBlockInfo === 'function') {
          const bx = Math.floor(pos.x)
          const by = Math.floor(pos.y - 1.62 - 0.02)
          const bz = Math.floor(pos.z)
          const under = getBlockInfo(bx, by, bz)
          if (isSupport(under) && !isClimbable(under)) {
            pos.y = by + 1 + 1.62
            vel.y = 0
            onGround = true
            landed = true
          }
        }
        if (!landed && !inVine && jumpFloorY != null && pos.y <= jumpFloorY) {
          pos.y = jumpFloorY
          vel.y = 0
          onGround = true
        }
      }
    } else if (typeof getBlockInfo === 'function') {
      const bx = Math.floor(pos.x)
      const by = Math.floor(pos.y - 1.62 - 0.1)
      const bz = Math.floor(pos.z)
      const under = getBlockInfo(bx, by, bz)
      if (under && (!isSupport(under) || isClimbable(under))) {
        onGround = false
      }
    }

    const drag = (onGround || wasOnGround) ? HORIZONTAL_DRAG_GROUND : HORIZONTAL_DRAG_AIR
    vel.x *= drag
    vel.z *= drag

    if (!onGround && Math.abs(vel.y) < VELOCITY_EPS && vel.y < 0) {
      vel.y = 0
    }
  }

  function activeWalk () {
    if (Date.now() >= walkUntil) return null
    return { strafe: walkStrafe, forward: walkForward }
  }

  // Keyboard input, then Bedrock acceleration (~0.098/tick on ground, 0.546 drag -> ~4.3 blocks/s).
  // Yaw 0 faces +Z. Positive strafe is left.
  function applyWalkVelocity ({ strafe, forward }) {
    const mag = Math.hypot(strafe, forward)
    const s = mag > 1 ? strafe / mag : strafe
    const f = mag > 1 ? forward / mag : forward
    const sneakScale = sneaking ? 0.3 : 1
    const baseAccel = onGround ? (Number(process.env.MOVE_ACCEL) || 0.098) : 0.02
    const accel = baseAccel * sneakScale * (authInputMs / 50)
    const yawRad = (yaw * Math.PI) / 180
    const sin = Math.sin(yawRad)
    const cos = Math.cos(yawRad)
    vel.x += (-sin * f + cos * s) * accel
    vel.z += (cos * f + sin * s) * accel
    if (onGround) vel.y = 0
  }

  function swingArm () {
    if (!presenceStarted || runtimeId == null) return
    try {
      client.write('animate', {
        action_id: 'swing_arm',
        runtime_entity_id: runtimeId,
        data: 0,
        has_swing_source: true,
        swing_source: 'attack',
        hand: 'main_hand'
      })
    } catch { /* ignore if closing */ }
  }

  function lookAt (tx, ty, tz) {
    const dx = Number(tx) - pos.x
    const dy = Number(ty) - pos.y
    const dz = Number(tz) - pos.z
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return
    const horiz = Math.hypot(dx, dz)
    yaw = (Math.atan2(-dx, dz) * 180) / Math.PI
    pitch = Math.max(-89, Math.min(89, (Math.atan2(-dy, Math.max(1e-4, horiz)) * 180) / Math.PI))
    lastActiveAt = Date.now()
  }

  function stepPathFollower () {
    if (!activePath.length) return null
    lastActiveAt = Date.now()
    const wp = activePath[0]
    const tx = wp.x + 0.5
    const tz = wp.z + 0.5
    const feetY = pos.y - 1.62
    const dx = tx - pos.x
    const dz = tz - pos.z
    const dist = Math.hypot(dx, dz)
    if (dist < 0.32 && Math.abs(wp.y - feetY) < 1.4) {
      activePath.shift()
      waypointStartedAt = Date.now()
      if (!activePath.length) {
        pathGoal = null
        pathLabel = ''
        vel.x = 0
        vel.z = 0
        return null
      }
      return stepPathFollower()
    }
    if (Date.now() - waypointStartedAt > 4500) {
      activePath = []
      pathGoal = null
      pathLabel = ''
      vel.x = 0
      vel.z = 0
      return null
    }
    yaw = (Math.atan2(-dx, dz) * 180) / Math.PI
    if (wp.y > feetY + 0.4 && onGround && dist <= 1.35 && Date.now() - lastJumpAt >= 450) {
      jumpQueued = true
      lastJumpAt = Date.now()
    }
    return { strafe: 0, forward: 1 }
  }

  function stepToTarget () {
    if (!stepTarget) return null
    lastActiveAt = Date.now()
    const dx = stepTarget.x - pos.x
    const dz = stepTarget.z - pos.z
    const dist = Math.hypot(dx, dz)
    if (dist <= 0.06 || Date.now() > stepTarget.until) {
      stepTarget = null
      vel.x = 0
      vel.z = 0
      return null
    }
    const yawRad = (yaw * Math.PI) / 180
    const sin = Math.sin(yawRad)
    const cos = Math.cos(yawRad)
    const nx = dx / dist
    const nz = dz / dist
    const forward = -sin * nx + cos * nz
    const strafe = cos * nx + sin * nz
    const scale = Math.min(1, Math.max(0.25, dist / 0.22))
    return { strafe: strafe * scale, forward: forward * scale }
  }

  function sendAuthInput () {
    const climbStep = stepClimbTask()
    const pathWalk = climbStep ? null : stepPathFollower()
    const stepWalk = climbStep ? null : stepToTarget()
    const walk = activeWalk() || (climbStep ? climbStep.walk : null) || stepWalk || pathWalk
    const climbingUp = Boolean(climbStep?.climbUp)
    if (walk || mining || climbTask) lastActiveAt = Date.now()

    if (antiAfkEnabled && !walk && !mining && !climbTask && Date.now() >= idleNudgeAt && Date.now() - lastActiveAt >= 30000) {
      idleNudgeAt = Date.now() + 40000 + Math.floor(Math.random() * 15000)
      yaw += idleYawSign * 6
      idleYawSign = -idleYawSign
      idleSneakUntil = Date.now() + 450
      swingArm()
    }

    if (walk) applyWalkVelocity(walk)

    const inputData = ['block_breaking_delay_enabled']
    if (!receivedServerData) {
      inputData.push('received_server_data')
      receivedServerData = true
    }

    const wasOnGround = onGround
    if (climbingUp) {
      inputData.push('jumping', 'jump_down', 'want_up', 'jump_current_raw')
    } else if (jumpQueued) {
      if (onGround) {
        jumpFloorY = pos.y
        vel.y = 0.42
        onGround = false
      }
      inputData.push('jumping', 'start_jumping', 'jump_down', 'want_up', 'jump_pressed_raw', 'jump_current_raw')
      jumpQueued = false
      jumpReleaseNext = true
    } else if (jumpReleaseNext) {
      inputData.push('jump_released_raw')
      jumpReleaseNext = false
    }

    stepPredictedMotion(wasOnGround, climbingUp)
    const actualDelta = { x: vel.x, y: onGround ? -0.0784 : vel.y, z: vel.z }

    if (walk) {
      if (walk.forward > 0) inputData.push('up')
      else if (walk.forward < 0) inputData.push('down')
      if (walk.strafe > 0) inputData.push('left')
      else if (walk.strafe < 0) inputData.push('right')
    }
    if (sneaking || Date.now() < idleSneakUntil) {
      inputData.push('sneaking', 'sneak_down', 'sneak_current_raw')
    }
    if (sneakChanged) {
      inputData.push(sneaking ? 'start_sneaking' : 'stop_sneaking')
      sneakChanged = false
    }

    if (mining) {
      lookAt(mining.x + 0.5, mining.y + 0.5, mining.z + 0.5)
      if (!mining.started) {
        mining.started = true
        pendingBlockActions.push({
          action: 'start_break',
          position: { x: mining.x, y: mining.y, z: mining.z },
          face: mining.face
        })
      } else {
        pendingBlockActions.push(
          { action: 'continue_break', position: { x: mining.x, y: mining.y, z: mining.z }, face: mining.face },
          { action: 'crack_break', position: { x: mining.x, y: mining.y, z: mining.z }, face: mining.face }
        )
      }
      if (Date.now() - mining.lastSwingAt >= 250) {
        mining.lastSwingAt = Date.now()
        swingArm()
      }
    }

    // Always claim ground contact while grounded — even during horizontal
    // knockback slide — otherwise the server keeps rejecting our prediction.
    if (onGround) inputData.push('vertical_collision')

    const move = walk ? { x: walk.strafe, z: walk.forward } : { x: 0, z: 0 }
    const delta = actualDelta

    const pRad = (pitch * Math.PI) / 180
    const yRad = (yaw * Math.PI) / 180
    const packet = {
      pitch,
      yaw,
      position: pos,
      move_vector: move,
      head_yaw: yaw,
      input_data: inputData,
      input_mode: 'mouse',
      play_mode: 'screen',
      interaction_model: 'touch',
      interact_rotation: { x: pitch, z: yaw },
      tick,
      delta,
      analogue_move_vector: { x: 0, z: 0 },
      camera_orientation: {
        x: Math.cos(pRad) * Math.sin(yRad),
        y: Math.sin(pRad),
        z: -Math.cos(pRad) * Math.cos(yRad)
      },
      raw_move_vector: move
    }
    if (pendingBlockActions.length) {
      inputData.push('block_action')
      packet.block_action = pendingBlockActions.splice(0, pendingBlockActions.length)
    }
    // write() bypasses the ~20ms outbound batch queue for snappier server sim
    client.write('player_auth_input', packet)
    setClientTick(tick + 1n)
  }

  function pushAuthInput () {
    if (!presenceStarted || !presence) return
    sendAuthInput()
  }

  function scheduleAuthLoop () {
    gameLoopTimer = setTimeout(() => {
      if (presenceStarted && presence) sendAuthInput()
      scheduleAuthLoop()
    }, authInputMs)
  }

  function startPlayerPresence () {
    if (presenceStarted) return
    presenceStarted = true

    if (debug) {
      debugTimer = setTimeout(() => {
        log(`[diag] level_chunk packets received: ${chunks}`)
      }, 4000)
      diagPosTimer = setTimeout(() => {
        if (!warnedNoServerMove && !isMoving() && Date.now() - lastServerMoveAt > 10000) {
          warnedNoServerMove = true
          log('[diag] no move_player/correction yet — knockback uses set_entity_motion + auth prediction')
        }
      }, 10000)
    }
    if (!presence) {
      if (debug) log('[diag] PLAYER_PRESENCE=false — not sending player_auth_input')
      return
    }
    log(`Sending player_auth_input every ${authInputMs}ms (immediate flush on corrections / knockback / block under feet)`)
    sendAuthInput()
    scheduleAuthLoop()
    tickSyncTimer = setInterval(() => {
      client.write('tick_sync', { request_time: tick, response_time: 0n })
    }, 500)
  }

  client.on('spawn', () => {
    clearTimeout(spawnFallbackTimer)
    spawnFallbackTimer = null
    startPlayerPresence()
  })

  client.once('start_game', () => {
    clearTimeout(spawnFallbackTimer)
    spawnFallbackTimer = setTimeout(() => {
      spawnFallbackTimer = null
      if (presenceStarted) return
      log('Spawn did not arrive — starting player_auth_input anyway (autoInitPlayer must be true)')
      startPlayerPresence()
    }, 30000)
  })

  client.on('close', () => {
    clearTimeout(spawnFallbackTimer)
    clearTimeout(gameLoopTimer)
    clearInterval(tickSyncTimer)
    clearTimeout(diagPosTimer)
    clearTimeout(debugTimer)
  })

  return {
    setMove ({ strafe = 0, forward = 0, ms = 1000 } = {}) {
      stepTarget = null
      walkStrafe = strafe
      walkForward = forward
      walkUntil = Date.now() + ms
      lastActiveAt = Date.now()
    },
    moveToPoint ({ x, z, maxMs = 2500 } = {}) {
      const tx = Number(x)
      const tz = Number(z)
      if (!Number.isFinite(tx) || !Number.isFinite(tz)) return null
      walkUntil = 0
      activePath = []
      stepTarget = { x: tx, z: tz, until: Date.now() + maxMs }
      lastActiveAt = Date.now()
      return { x: tx, z: tz }
    },
    stepCenter ({ direction = 'center', blocks = 1 } = {}) {
      const count = direction === 'center' ? 0 : Math.max(1, Math.min(10, Math.round(Number(blocks) || 1)))
      const cardRad = (Math.round(yaw / 90) * 90 * Math.PI) / 180
      const fx = Math.round(-Math.sin(cardRad))
      const fz = Math.round(Math.cos(cardRad))
      const lx = Math.round(Math.cos(cardRad))
      const lz = Math.round(Math.sin(cardRad))
      let dx = 0
      let dz = 0
      if (direction === 'forward' || direction === 'w') { dx = fx; dz = fz } else if (direction === 'back' || direction === 's') { dx = -fx; dz = -fz } else if (direction === 'left' || direction === 'a') { dx = lx; dz = lz } else if (direction === 'right' || direction === 'd') { dx = -lx; dz = -lz }
      const tx = Math.floor(pos.x) + 0.5 + dx * count
      const tz = Math.floor(pos.z) + 0.5 + dz * count
      walkUntil = 0
      activePath = []
      stepTarget = { x: tx, z: tz, until: Date.now() + Math.max(2000, count * 2500) }
      lastActiveAt = Date.now()
      return { x: tx, z: tz }
    },
    stopMove () {
      walkStrafe = 0
      walkForward = 0
      walkUntil = 0
      stepTarget = null
      activePath = []
      pathGoal = null
      pathLabel = ''
      vel.x = 0
      vel.z = 0
      if (mining) {
        pendingBlockActions.push({
          action: 'abort_break',
          position: { x: mining.x, y: mining.y, z: mining.z },
          face: mining.face
        })
        mining = null
      }
    },
    setYaw (degrees) {
      yaw = Number(degrees) || 0
      lastActiveAt = Date.now()
    },
    setPitch (degrees) {
      pitch = Math.max(-89, Math.min(89, Number(degrees) || 0))
      lastActiveAt = Date.now()
    },
    lookAt,
    jump () {
      jumpQueued = true
      lastActiveAt = Date.now()
    },
    setSneak (enabled) {
      const next = Boolean(enabled)
      if (next !== sneaking) {
        sneaking = next
        sneakChanged = true
      }
      lastActiveAt = Date.now()
    },
    swingArm () {
      swingArm()
      lastActiveAt = Date.now()
    },
    setPath (waypoints, { goal = null, label = '' } = {}) {
      activePath = Array.isArray(waypoints) ? waypoints.slice() : []
      pathGoal = goal
      pathLabel = label
      waypointStartedAt = Date.now()
      lastActiveAt = Date.now()
    },
    clearPath () {
      activePath = []
      pathGoal = null
      pathLabel = ''
      climbTask = null
      vel.x = 0
      vel.z = 0
    },
    climbVine ({ vineX, vineZ, targetFeetY, stepOff = null, label = 'Climbing vines' }) {
      activePath = []
      pathGoal = null
      pathLabel = label
      climbTask = {
        vineX: Math.floor(Number(vineX)),
        vineZ: Math.floor(Number(vineZ)),
        targetFeetY: Number(targetFeetY),
        stepOff: stepOff ? { x: Math.floor(Number(stepOff.x)), y: Math.floor(Number(stepOff.y)), z: Math.floor(Number(stepOff.z)) } : null,
        phase: 'enter',
        startedAt: Date.now(),
        label
      }
      lastActiveAt = Date.now()
    },
    isClimbing () {
      return Boolean(climbTask)
    },
    stopClimb () {
      climbTask = null
      pathLabel = ''
      vel.x = 0
      vel.z = 0
      vel.y = 0
    },
    startMining ({ x, y, z, face = 1 }) {
      const bx = Math.floor(Number(x))
      const by = Math.floor(Number(y))
      const bz = Math.floor(Number(z))
      if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) return
      if (mining && (mining.x !== bx || mining.y !== by || mining.z !== bz)) {
        pendingBlockActions.push({
          action: 'abort_break',
          position: { x: mining.x, y: mining.y, z: mining.z },
          face: mining.face
        })
      }
      mining = { x: bx, y: by, z: bz, face: Number(face) || 1, started: false, lastSwingAt: 0 }
      lastActiveAt = Date.now()
    },
    stopMining () {
      if (!mining) return
      pendingBlockActions.push({
        action: 'abort_break',
        position: { x: mining.x, y: mining.y, z: mining.z },
        face: mining.face
      })
      mining = null
    },
    setAntiAfk (enabled) {
      antiAfkEnabled = Boolean(enabled)
      if (antiAfkEnabled) idleNudgeAt = Date.now() + 40000
    },
    interactBlock ({ x, y, z, face = 1, hotbarSlot = 0, heldItem = { network_id: 0 }, blockRuntimeId = 0 }) {
      const bx = Math.floor(Number(x))
      const by = Math.floor(Number(y))
      const bz = Math.floor(Number(z))
      if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) return
      lookAt(bx + 0.5, by + 0.5, bz + 0.5)
      swingArm()
      try {
        client.queue('inventory_transaction', {
          transaction: {
            legacy: { legacy_request_id: 0 },
            transaction_type: 'item_use',
            actions: [],
            transaction_data: {
              action_type: 'click_block',
              trigger_type: 'player_input',
              block_position: { x: bx, y: by, z: bz },
              face: Number(face) || 1,
              hotbar_slot: Number(hotbarSlot) || 0,
              hand: 'main_hand',
              held_item: heldItem || { network_id: 0 },
              player_pos: { x: pos.x, y: pos.y, z: pos.z },
              click_pos: { x: 0.5, y: 0.85, z: 0.5 },
              block_runtime_id: Number(blockRuntimeId) || 0,
              client_prediction: 'success',
              client_cooldown_state: 'off'
            }
          }
        })
      } catch (err) {
        log('Interact block failed:', err.message)
      }
      lastActiveAt = Date.now()
    },
    getBotAction () {
      return {
        moving: Boolean(activeWalk() || activePath.length || climbTask),
        sneaking,
        mining: mining ? { x: mining.x, y: mining.y, z: mining.z } : null,
        path: activePath.slice(),
        pathGoal,
        pathLabel: climbTask ? climbTask.label : pathLabel
      }
    },
    getPose () {
      return { x: pos.x, y: pos.y, z: pos.z, yaw, pitch, onGround }
    }
  }
}

module.exports = { attachWorldSync }
