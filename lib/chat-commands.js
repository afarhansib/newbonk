'use strict'

const HELP = '!w !s !a !d [seconds]  !stop  !yaw <degrees>  !pos'

const MOVE = {
  w: [0, 1],
  forward: [0, 1],
  s: [0, -1],
  back: [0, -1],
  a: [1, 0],
  left: [1, 0],
  d: [-1, 0],
  right: [-1, 0]
}

function defaultMoveMs () {
  const seconds = Number(process.env.MOVE_SECONDS)
  return Math.round((Number.isFinite(seconds) && seconds > 0 ? seconds : 1) * 1000)
}

function clampMs (seconds) {
  const n = Number(seconds)
  if (!Number.isFinite(n) || n <= 0) return defaultMoveMs()
  return Math.round(Math.min(15, Math.max(0.2, n)) * 1000)
}

/**
 * @returns {{ name: string, strafe?: number, forward?: number, ms?: number, yaw?: number } | { error: string } | null}
 */
function parseCommand (message) {
  const text = String(message || '').replace(/§./g, '').trim()
  if (!text.startsWith('!')) return null
  const [head, ...rest] = text.split(/\s+/)
  const name = head.slice(1).toLowerCase()
  if (!name) return null

  if (name === 'help') return { name: 'help' }
  if (name === 'stop') return { name: 'stop' }
  if (name === 'pos') return { name: 'pos' }
  if (name === 'yaw' || name === 'look') {
    const yaw = Number(rest[0])
    if (!Number.isFinite(yaw)) return { error: 'usage: !yaw <degrees>  (0 faces +Z)' }
    return { name: 'yaw', yaw }
  }
  if (Object.hasOwn(MOVE, name)) {
    const [strafe, forward] = MOVE[name]
    return { name, strafe, forward, ms: rest[0] == null ? defaultMoveMs() : clampMs(rest[0]) }
  }
  return { error: `unknown command. ${HELP}` }
}

function attachChatCommands (client, { log = console.log, movement } = {}) {
  const master = (process.env.MASTER || '').trim()
  if (!master) {
    log('MASTER is unset — chat movement commands are off. Set MASTER to an exact gamertag.')
  } else {
    log(`Chat commands: only "${master}"  (${HELP})`)
  }

  function say (message) {
    try {
      client.write('text', {
        needs_translation: false,
        category: 'authored',
        type: 'chat',
        source_name: client.username || '',
        message,
        xuid: '',
        platform_chat_id: '',
        has_filtered_message: false
      })
    } catch (err) {
      log('Chat reply failed:', err.message)
    }
  }

  client.on('text', (packet) => {
    if (packet.type !== 'chat' && packet.type !== 'whisper') return
    // BDS appends a formatting reset, so the field is "yotbu§r" rather than "yotbu".
    const sender = String(packet.source_name || '').replace(/§./g, '')
    const command = parseCommand(packet.message)
    if (!command) return

    if (!master || sender !== master) {
      log(`Ignored command from "${sender}" (MASTER="${master}")`)
      return
    }
    if (command.error) {
      log(command.error)
      say(command.error)
      return
    }

    if (command.name === 'help') {
      say(HELP)
      return
    }
    if (command.name === 'stop') {
      movement.stopMove()
      log('Move: stop')
      say('stopped')
      return
    }
    if (command.name === 'pos') {
      const p = movement.getPose()
      const line = `pos ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)} yaw ${p.yaw.toFixed(0)}`
      log(line)
      say(line)
      return
    }
    if (command.name === 'yaw') {
      movement.setYaw(command.yaw)
      log(`Yaw → ${command.yaw}`)
      say(`facing ${command.yaw}`)
      return
    }

    movement.setMove({ strafe: command.strafe, forward: command.forward, ms: command.ms })
    log(`Move: ${command.name} for ${command.ms}ms`)
    say(`${command.name} ${command.ms / 1000}s`)
  })
}

module.exports = { attachChatCommands, parseCommand }
