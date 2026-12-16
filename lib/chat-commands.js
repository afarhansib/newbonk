'use strict'

const { sendChat } = require('./chat-send')
const { flattenJsonText } = require('./chat-log')
const { normalizeMark } = require('./bot-settings')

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

function helpFor (prefix) {
  return `${prefix}w ${prefix}s ${prefix}a ${prefix}d [seconds]  ${prefix}stop  ${prefix}yaw <deg>  ${prefix}pitch <deg>  ${prefix}jump  ${prefix}sneak  ${prefix}home  ${prefix}sethome  ${prefix}follow  ${prefix}goto <x y z>  ${prefix}mine  ${prefix}afkmine  ${prefix}bed  ${prefix}pos  ${prefix}inv  ${prefix}hold <item|0-8>  ${prefix}reroll <enchant|check|once|stop>`
}

function visibleChat (message) {
  let text = String(message || '').trim()
  const strippedLead = text.replace(/^(?:§.)+/, '')
  if (strippedLead.startsWith('{')) {
    try {
      const flat = flattenJsonText(JSON.parse(strippedLead))
      if (flat) text = flat
    } catch { /* the message is ordinary text */ }
  }
  return text.replace(/§./g, '').replace(/\s+/g, ' ').trim()
}

// This server wraps the typed line in JSON and a glyph name, so the command
// is the text after ">". Vanilla servers put the typed line in the message.
function commandBody (message, prefix) {
  const text = visibleChat(message)
  if (!prefix || !text) return null
  if (text.startsWith(prefix)) return text
  const arrow = text.indexOf('>')
  if (arrow === -1) return null
  const tail = text.slice(arrow + 1).trim()
  return tail.startsWith(prefix) ? tail : null
}

function speakerMark (message) {
  const text = visibleChat(message)
  const arrow = text.indexOf('>')
  if (arrow <= 0) return ''
  return normalizeMark(text.slice(0, arrow))
}

function commandHead (body, prefix) {
  const rest = body.slice(prefix.length).trim()
  if (!rest) return null
  const space = rest.search(/\s/)
  const name = (space === -1 ? rest : rest.slice(0, space)).toLowerCase()
  const tail = space === -1 ? '' : rest.slice(space + 1).trim()
  if (!name) return null
  return { name, tail, args: tail ? tail.split(/\s+/) : [] }
}

/**
 * @returns {{ name: string, strafe?: number, forward?: number, ms?: number, yaw?: number } | { error: string } | null}
 */
function parseCommand (message, prefix = '!') {
  const body = commandBody(message, prefix)
  if (!body) return null
  const head = commandHead(body, prefix)
  if (!head) return null
  const { name, args } = head
  // Skin chat has its own listener and the same prefix.
  if (name === 'skin') return null

  if (name === 'help') return { name: 'help' }
  if (name === 'stop') return { name: 'stop' }
  if (name === 'pos') return { name: 'pos' }
  if (name === 'jump') return { name: 'jump' }
  if (name === 'sneak' || name === 'crouch') return { name: 'sneak' }
  if (name === 'home') return { name: 'home' }
  if (name === 'sethome') return { name: 'sethome' }
  if (name === 'follow') return { name: 'follow' }
  if (name === 'mine') return { name: 'mine' }
  if (name === 'afkmine') return { name: 'afkmine', args }
  if (name === 'bed' || name === 'sleep') return { name: 'bed' }
  if (name === 'inv' || name === 'inventory') return { name: 'inv' }
  if (name === 'hold' || name === 'hand') {
    return { name: 'hold', query: head.tail }
  }
  if (name === 'eat' || name === 'food') {
    return { name: 'eat', query: head.tail }
  }
  if (name === 'armor' || name === 'equiparmor') {
    return { name: 'armor' }
  }
  if (name === 'throw' || name === 'trident') {
    return { name: 'throw' }
  }
  if (name === 'setflush') {
    return { name: 'setflush' }
  }
  if (name === 'flush') {
    return { name: 'flush' }
  }
  if (name === 'raid') {
    return { name: 'raid', args }
  }
  if (name === 'reroll') {
    return { name: 'reroll', tail: head.tail, args }
  }
  if (name === 'hall') {
    return { name: 'hall', tail: head.tail, args }
  }
  if (name === 'center') {
    return { name: 'step', direction: 'center', blocks: 0 }
  }
  if (name === 'step') {
    const dir = (args[0] || '').toLowerCase()
    if (!['left', 'right', 'forward', 'back', 'center', 'l', 'r', 'w', 's', 'a', 'd'].includes(dir)) {
      return { error: `usage: ${prefix}step <left|right|forward|back|center> [blocks]` }
    }
    const norm = dir === 'l' ? 'left' : dir === 'r' ? 'right' : dir
    const blocks = args[1] == null ? 1 : Number(args[1])
    if (!Number.isFinite(blocks) || blocks < 0) return { error: `usage: ${prefix}step <left|right|forward|back|center> [blocks]` }
    return { name: 'step', direction: norm, blocks }
  }
  if (name === 'yaw' || name === 'look') {
    const yaw = Number(args[0])
    if (!Number.isFinite(yaw)) return { error: `usage: ${prefix}yaw <degrees>  (0 faces +Z)` }
    return { name: 'yaw', yaw }
  }
  if (name === 'pitch') {
    const pitch = Number(args[0])
    if (!Number.isFinite(pitch)) return { error: `usage: ${prefix}pitch <degrees>` }
    return { name: 'pitch', pitch }
  }
  if (name === 'goto') {
    const x = Number(args[0])
    const y = Number(args[1])
    const z = Number(args[2])
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return { error: `usage: ${prefix}goto <x> <y> <z>` }
    }
    return { name: 'goto', x, y, z }
  }
  if (Object.hasOwn(MOVE, name)) {
    const [strafe, forward] = MOVE[name]
    return { name, strafe, forward, ms: args[0] == null ? defaultMoveMs() : clampMs(args[0]) }
  }
  return { error: `unknown command. ${helpFor(prefix)}` }
}

function senderAllowed (packet, current) {
  const master = String(current?.master || '').trim()
  const xuid = String(current?.xuid || '').trim()
  const platform = String(current?.platformChatId || '').trim()
  const marks = current?.marks || []
  if (!master && !xuid && !platform && !marks.length) return false
  const packetXuid = String(packet?.xuid || '').trim()
  const packetPlatform = String(packet?.platform_chat_id || '').trim()
  const sender = normalizeMark(String(packet?.source_name || ''))
  if (xuid && packetXuid && packetXuid === xuid) return true
  if (platform && packetPlatform && packetPlatform === platform) return true
  if (master && sender && sender === master) return true
  const spoken = sender || speakerMark(packet?.message)
  if (!spoken) return false
  if (master && spoken === master) return true
  return marks.includes(spoken)
}

function liveSettings (settings) {
  if (settings) return settings.get()
  return {
    master: String(process.env.MASTER || '').trim(),
    xuid: '',
    platformChatId: '',
    prefix: String(process.env.COMMAND_PREFIX || '!').trim() || '!',
    marks: []
  }
}

function attachChatCommands (client, { log = console.log, settings, movement, inventory, autoEat, raidFarmer, reroller, afkMiner, hallPacker, actions, onReply } = {}) {
  const current = liveSettings(settings)
  if (!current.master) {
    log('No chat master yet. Set one from the dashboard player list.')
  } else {
    const linked = current.xuid || current.platformChatId ? ' (Xbox id saved)' : ''
    const named = (current.marks || []).filter((mark) => mark !== current.master)
    const chatName = named.length ? ` chat name ${named.map((mark) => JSON.stringify(mark)).join(' ')}` : ''
    log(`Chat commands: only "${current.master}"${linked}${chatName}  prefix "${current.prefix}"  (${helpFor(current.prefix)})`)
  }

  function say (message) {
    onReply?.(message)
    if (liveSettings(settings).quietCommands) return
    try {
      sendChat(client, message)
    } catch (err) {
      log('Chat reply failed:', err.message)
    }
  }

  client.on('text', async (packet) => {
    const live = liveSettings(settings)
    const command = parseCommand(packet.message, live.prefix)
    if (!command) return

    if (!senderAllowed(packet, live)) {
      const sender = String(packet.source_name || '').replace(/§./g, '').trim()
      const who = sender || speakerMark(packet.message) || (packet.xuid ? 'hidden name' : 'unknown')
      log(`Ignored command from "${who}" (master="${live.master}")`)
      return
    }
    if (command.error) {
      log(command.error)
      say(command.error)
      return
    }

    if (command.name === 'help') {
      say(helpFor(live.prefix))
      return
    }
    if (command.name === 'eat') {
      if (!autoEat) {
        say('eating is not available')
        return
      }
      const res = autoEat.eatNow({ query: command.query || '', manual: true })
      log(res.message)
      say(res.message)
      return
    }
    if (command.name === 'armor') {
      try {
        const res = actions?.equipArmor?.()
        const msg = res?.message || 'armor check done'
        log(msg)
        say(msg)
      } catch (err) {
        say(err.message || 'could not equip armor')
      }
      return
    }
    if (command.name === 'throw') {
      try {
        const res = actions?.throwTrident?.()
        const msg = res?.message || 'throwing trident'
        log(msg)
        say(msg)
      } catch (err) {
        say(err.message || 'could not throw trident')
      }
      return
    }
    if (command.name === 'setflush') {
      try {
        const res = actions?.saveFlushPoint?.()
        const msg = res?.message || 'flush point saved'
        log(msg)
        say(msg)
      } catch (err) {
        say(err.message || 'could not save flush point')
      }
      return
    }
    if (command.name === 'flush') {
      try {
        const res = actions?.flushNow?.()
        const msg = res?.message || 'starting cap-flush'
        log(msg)
        say(msg)
      } catch (err) {
        say(err.message || 'could not start cap-flush')
      }
      return
    }
    if (command.name === 'raid') {
      if (!raidFarmer) {
        say('raid farmer is not available')
        return
      }
      const sub = (command.args?.[0] || '').toLowerCase()
      if (sub === 'stop' || sub === 'off') {
        const res = raidFarmer.stop('chat command')
        say(res.message)
      } else if (sub === 'status') {
        const st = raidFarmer.status()
        say(st.running ? `raid: ${st.phase} (${st.raidsCompleted} done)` : `raid: idle (${st.raidsCompleted} done)`)
      } else {
        const res = sub === 'start' || sub === 'on' || !raidFarmer.status().running
          ? raidFarmer.start()
          : raidFarmer.stop('toggle')
        say(res.message)
      }
      return
    }
    if (command.name === 'stop') {
      reroller?.stop()
      afkMiner?.stop('stop command')
      raidFarmer?.stop('stop command')
      hallPacker?.pauseByUser()
      await actions?.stop?.() ?? movement.stopMove()
      log('Move: stop')
      say('stopped')
      return
    }
    if (command.name === 'pos') {
      const p = movement.getPose()
      const line = `pos ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)} yaw ${p.yaw.toFixed(0)} pitch ${p.pitch.toFixed(0)}`
      log(line)
      say(line)
      return
    }
    if (command.name === 'jump') {
      movement.jump?.()
      log('Move: jump')
      say('jump')
      return
    }
    if (command.name === 'sneak') {
      const cur = movement.getBotAction?.()?.sneaking
      const next = !cur
      movement.setSneak?.(next)
      log(`Sneak: ${next ? 'on' : 'off'}`)
      say(`sneak ${next ? 'on' : 'off'}`)
      return
    }
    if (command.name === 'pitch') {
      movement.setPitch?.(command.pitch)
      log(`Pitch → ${command.pitch}`)
      say(`pitch ${command.pitch}`)
      return
    }
    if (command.name === 'home') {
      try {
        const res = await actions?.goHome?.()
        say(res?.message || 'walking home')
      } catch (err) {
        say(err.message)
      }
      return
    }
    if (command.name === 'sethome') {
      try {
        const res = await actions?.saveHome?.()
        say(res?.message || 'home saved')
      } catch (err) {
        say(err.message)
      }
      return
    }
    if (command.name === 'follow') {
      try {
        const res = await actions?.toggleFollow?.()
        say(res?.message || 'follow toggled')
      } catch (err) {
        say(err.message)
      }
      return
    }
    if (command.name === 'goto') {
      try {
        const res = await actions?.gotoBlock?.(command.x, command.y, command.z)
        say(res?.message || `walking to ${command.x} ${command.y} ${command.z}`)
      } catch (err) {
        say(err.message)
      }
      return
    }
    if (command.name === 'mine') {
      try {
        const res = await actions?.toggleMine?.()
        say(res?.message || 'mine toggled')
      } catch (err) {
        say(err.message)
      }
      return
    }
    if (command.name === 'afkmine') {
      if (!afkMiner) {
        say('afk miner not available')
        return
      }
      const sub = (command.args[0] || '').toLowerCase()
      if (sub === 'stop' || sub === 'off') {
        const st = afkMiner.getStatus()
        const stopped = afkMiner.stop('chat')
        say(stopped ? `afk miner stopped (${st.blocksBroken} blocks broken)` : 'afk miner is not running')
        return
      }
      if (sub === 'status') {
        const st = afkMiner.getStatus()
        const posText = st.target ? `${st.target.x},${st.target.y},${st.target.z}` : 'none'
        say(`afkmine running=${st.running} target=${posText} broken=${st.blocksBroken}`)
        return
      }
      if (command.args.length >= 3) {
        const x = Number(command.args[0])
        const y = Number(command.args[1])
        const z = Number(command.args[2])
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          say(`usage: ${live.prefix}afkmine [<x> <y> <z> | stop | status]`)
          return
        }
        const res = afkMiner.start({ x, y, z, say })
        if (!res.ok) say(res.error)
        return
      }
      const res = afkMiner.start({ say })
      if (!res.ok) say(res.error)
      return
    }
    if (command.name === 'bed') {
      try {
        const res = await actions?.tapBed?.()
        say(res?.message || 'tapped bed')
      } catch (err) {
        say(err.message)
      }
      return
    }
    if (command.name === 'inv') {
      if (!inventory) {
        say('inventory not available')
        return
      }
      await inventory.refresh()
      const lines = inventory.formatChat()
      for (const line of lines) {
        log(line)
        say(line)
      }
      return
    }
    if (command.name === 'hold') {
      if (!inventory) {
        say('inventory not available')
        return
      }
      await inventory.refresh()
      const result = inventory.hold(command.query)
      const line = result.error || result.message
      log(line)
      say(line)
      return
    }
    if (command.name === 'reroll') {
      if (!reroller) {
        say('reroller not available')
        return
      }
      const sub = (command.args[0] || '').toLowerCase()
      if (sub === 'stop' || sub === 'off') {
        const stopped = reroller.stop()
        say(stopped ? 'reroller stopped' : 'reroller is not running')
        return
      }
      if (sub === 'check') {
        await reroller.checkOnce({ say })
        return
      }
      if (sub === 'once') {
        reroller.start(command.args.slice(1).join(' '), { say, once: true })
        return
      }
      if (sub === 'infinite' || sub === 'survey') {
        reroller.start('', { say, infinite: true })
        return
      }
      if (sub === 'stats') {
        const st = reroller.getStats(command.args.slice(1).join(' '))
        if (!st.lines.length) {
          say(`survey: ${st.totalRolls} rolls (no matching enchantments yet)`)
        } else {
          say(`survey (${st.totalRolls} rolls): ${st.lines.join(' | ')}`)
        }
        return
      }
      if (sub === 'status') {
        const st = reroller.getStatus()
        const leverText = st.lever ? `${st.lever.x},${st.lever.y},${st.lever.z}` : 'none'
        say(`running=${st.running} mode=${st.mode || 'idle'} attempts=${st.attempts} survey=${st.totalSurveyRolls} lever=${leverText} villager=${st.villager || 'none'}`)
        return
      }
      if (sub === 'lever') {
        const x = Number(command.args[1])
        const y = Number(command.args[2])
        const z = Number(command.args[3])
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          say('usage: !reroll lever <x> <y> <z>')
          return
        }
        const pos = reroller.setLever(x, y, z)
        say(`lever set to ${pos.x}, ${pos.y}, ${pos.z}`)
        return
      }
      if (sub === 'block' || sub === 'workstation') {
        const x = Number(command.args[1])
        const y = Number(command.args[2])
        const z = Number(command.args[3])
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          say('usage: !reroll block <x> <y> <z>')
          return
        }
        const pos = reroller.setWorkstation(x, y, z)
        say(`workstation set to ${pos.x}, ${pos.y}, ${pos.z}`)
        return
      }
      if (sub === 'lock') {
        const res = await reroller.lockCurrent()
        say(res.ok ? `locked via ${res.trade}` : `lock failed: ${res.reason}`)
        return
      }
      reroller.start(command.tail, { say })
      return
    }
    if (command.name === 'hall') {
      if (!hallPacker) {
        say('hall packer not available')
        return
      }
      const sub = (command.args[0] || 'status').toLowerCase()
      if (sub === 'start' || sub === 'resume') {
        const res = hallPacker.startOrResume()
        say(res.ok ? `hall ${res.state.status} (${res.state.locked.length}/${res.state.config.maxVillagers}, need ${res.state.requiredNow}+)` : res.error)
        return
      }
      if (sub === 'pause' || sub === 'stop') {
        hallPacker.pauseByUser()
        say('hall paused')
        return
      }
      if (sub === 'skip') {
        await hallPacker.skipBay()
        say('hall stepped to next bay')
        return
      }
      if (sub === 'locknext') {
        const res = await hallPacker.markLockedAndNext()
        say(res.ok ? 'hall marked locked and advancing' : res.error)
        return
      }
      const st = hallPacker.getState()
      say(`hall=${st.status} locked=${st.locked.length}/${st.config.maxVillagers} rem=${st.remaining.length} batch=${st.batchCount}/${st.config.pauseEvery} need=${st.requiredNow}+`)
      return
    }
    if (command.name === 'yaw') {
      movement.setYaw(command.yaw)
      log(`Yaw → ${command.yaw}`)
      say(`facing ${command.yaw}`)
      return
    }
    if (command.name === 'step') {
      const target = movement.stepCenter({ direction: command.direction, blocks: command.blocks })
      const msg = command.direction === 'center'
        ? `centering to ${target.x.toFixed(1)}, ${target.z.toFixed(1)}`
        : `stepping ${command.direction} ${command.blocks} to ${target.x.toFixed(1)}, ${target.z.toFixed(1)}`
      log(msg)
      say(msg)
      return
    }

    movement.setMove({ strafe: command.strafe, forward: command.forward, ms: command.ms })
    log(`Move: ${command.name} for ${command.ms}ms`)
    say(`${command.name} ${command.ms / 1000}s`)
  })
}

module.exports = { attachChatCommands, parseCommand, commandBody, commandHead, senderAllowed, speakerMark }
