#!/usr/bin/env node
'use strict'

const { ping } = require('bedrock-protocol')
const Options = require('bedrock-protocol/src/options')
const { loadDotEnv } = require('../lib/load-env')
const { fetchServerInfo } = require('../lib/fetch-server-info')
const { resolveBedrockVersion } = require('../lib/resolve-version')

loadDotEnv()

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 19214)
const timeout = Number(process.env.PING_TIMEOUT || 15000)

async function tryPing (label, opts) {
  try {
    const res = await ping({ host, port, timeout, ...opts })
    console.log(`\n=== ${label} OK ===`)
    console.log(JSON.stringify(res, null, 2))
    if (res.protocol != null) {
      const version = Object.entries(Options.Versions).find(([, p]) => p === Number(res.protocol))?.[0]
      if (version) console.log(`Suggested VERSION=${version} (protocol ${res.protocol})`)
    }
    if (res.gameVersion) console.log(`gameVersion: ${res.gameVersion}`)
    return true
  } catch (err) {
    console.log(`\n=== ${label} failed ===`)
    console.log(err.message || err)
    return false
  }
}

;(async () => {
  console.log(`Probing ${host}:${port}…\n`)

  try {
    const info = await fetchServerInfo(host, port, timeout)
    console.log('=== BDS HTTP /v1/join OK ===')
    console.log(JSON.stringify(info, null, 2))
    let suggested
    try {
      suggested = resolveBedrockVersion(info.version, info.protocol)
    } catch {
      suggested = info.version
    }
    console.log(`\nSuggested .env:\n  TRANSPORT=nethernet\n  VERSION=${suggested}`)
    if (suggested !== info.version) {
      console.log(`  (server reports ${info.version}; library uses ${suggested} for protocol ${info.protocol})`)
    }
    console.log('\n(RakNet ping often fails when server.properties has transport=nethernet — that is expected.)')
    process.exit(0)
  } catch (err) {
    console.log('=== BDS HTTP /v1/join failed ===')
    console.log(err.message || err)
  }

  console.log(`\nTrying legacy RakNet / LAN discovery (timeout ${timeout}ms)…`)
  const raknet = await tryPing('RakNet', { transport: 'raknet' })
  const nethernet = await tryPing('Nethernet LAN', { transport: 'nethernet' })

  if (!raknet && !nethernet) {
    console.log(`
No legacy Bedrock advertisement received.

If the server uses transport=nethernet (BDS 1.26.50+), use TRANSPORT=nethernet and npm start.
`)
    process.exit(1)
  }
})()
