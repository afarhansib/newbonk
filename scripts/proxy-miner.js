#!/usr/bin/env node
'use strict'

/**
 * MITM proxy autopilot strip miner for Minecraft Bedrock.
 *
 * Your real Minecraft client joins this proxy; the proxy joins the target server
 * upstream, mirrors your character's motion & hotbar back to your screen, and mines
 * an optimized 1000x1000 strip pattern (default Y=-54, gap=2) with lava bridging.
 *
 * Usage:
 *   npm run proxy:mine
 *
 * In-game chat commands (canceled locally before reaching the server):
 *   !mine help | start [len] [wid] [gap] | resume | pause | stop | status
 */

const path = require('path')
const { loadDotEnv } = require('../lib/load-env')
const { createProxyRelay } = require('../lib/proxy-relay')
const { createProxyController } = require('../lib/proxy-controller')
const { createStripMiner } = require('../lib/strip-miner')

loadDotEnv()

const projectRoot = path.join(__dirname, '..')
const upHost = process.env.PROXY_HOST || process.env.HOST || '127.0.0.1'
const upPort = Number(process.env.PROXY_PORT || process.env.PORT || 19132)
const upTransport = (process.env.PROXY_TRANSPORT || process.env.TRANSPORT || 'nethernet').toLowerCase()
const listenMode = (process.env.LISTEN_MODE || 'http').toLowerCase()
const listenHost = process.env.LISTEN_HOST || '0.0.0.0'
const listenPort = Number(process.env.LISTEN_PORT || 19140)
const profile = process.env.PROXY_PROFILE || 'proxy-miner'
const offline = process.env.PROXY_OFFLINE === 'true' || process.env.OFFLINE === 'true'

const profilesFolder = path.join(projectRoot, 'data', 'profiles', profile)
const stateFile = path.join(projectRoot, 'data', 'strip-miner-state.json')

async function main () {
  const { relay, version, listenInfo } = await createProxyRelay({
    upHost,
    upPort,
    upTransport,
    listenMode,
    listenHost,
    listenPort,
    version: process.env.VERSION,
    profilesFolder,
    motdName: 'proxy-miner',
    offline,
    log: console.log
  })

  const sessions = new Set()

  relay.on('join', (player, upstream) => {
    console.log(`[proxy] ${player.profile?.name || 'Player'} joined upstream — autopilot bridge ready`)

    let miner = null
    const controller = createProxyController(player, upstream, {
      version,
      log: console.log,
      onChatCommand: (rawText) => miner?.handleCommand(rawText),
      onAutoYield: () => miner?.pause('manual player movement detected (auto-yield)'),
      onDamage: (info) => miner?.pause(info?.reason || 'took damage!')
    })

    miner = createStripMiner(controller, { stateFile, log: console.log })
    sessions.add(miner)

    setTimeout(() => {
      controller.sendLocalChat('§b[Miner] §fProxy connected! Type §e!mine start§f (at Y=-54) or §e!mine help§f.')
    }, 1500)

    player.once('close', () => {
      console.log('[proxy] Client disconnected — pausing miner')
      miner.pause('disconnected')
      sessions.delete(miner)
    })
  })

  relay.on('error', (err) => {
    console.error('[proxy] Relay error:', err.message || err)
  })

  await relay.listen()
  console.log(`Proxy Strip Miner (Bedrock ${version}) listening on ${listenInfo}`)
  console.log(`Upstream: ${upTransport}://${upHost}:${upPort}`)
  console.log(`State file: ${path.relative(projectRoot, stateFile)}`)
  console.log('Join the proxy with your real Minecraft client and type !mine start in chat.')

  const shutdown = () => {
    console.log('\n[proxy] Shutting down...')
    for (const miner of sessions) {
      try { miner.pause('shutdown') } catch { /* ignore */ }
    }
    try { relay.close() } catch { /* ignore */ }
    setTimeout(() => process.exit(0), 300)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error('Fatal:', err.message || err)
  process.exit(1)
})
