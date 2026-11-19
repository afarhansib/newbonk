'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

function slugId (prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`
}

function discoverCachedProfiles (projectRoot) {
  const dir = path.join(projectRoot, 'data', 'profiles')
  if (!fs.existsSync(dir)) return []
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== 'relay' && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort()
  } catch {
    return []
  }
}

function createConnectionProfiles (projectRoot, { log = console.log } = {}) {
  const inst = String(process.env.BOT_INSTANCE || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
  const file = path.join(projectRoot || process.cwd(), 'data', inst ? `connection-profiles.${inst}.json` : 'connection-profiles.json')
  let state = load()

  function seed () {
    const envHost = String(process.env.HOST || '127.0.0.1').trim()
    const envPort = Number(process.env.PORT || 19214) || 19214
    const envTransport = String(process.env.TRANSPORT || 'nethernet').toLowerCase()
    const envOffline = process.env.OFFLINE === 'true'
    const envUser = String(process.env.USERNAME || '').trim()
    const envProfile = String(process.env.AUTH_PROFILE || envUser || '').trim()

    const servers = [{
      id: 'srv_env',
      name: `${envHost}:${envPort}`,
      host: envHost,
      port: envPort,
      transport: envTransport,
      offline: envOffline
    }]
    if (envHost !== '127.0.0.1' || envPort !== 19132) {
      servers.push({
        id: 'srv_local',
        name: 'Local BDS (127.0.0.1:19132)',
        host: '127.0.0.1',
        port: 19132,
        transport: 'nethernet',
        offline: false
      })
    }

    const discovered = discoverCachedProfiles(projectRoot)
    const names = [...new Set([envProfile || envUser, ...discovered].filter(Boolean))]
    const accounts = names.map((n) => ({
      id: `acc_${n}`,
      username: n === envProfile && envUser ? envUser : n,
      authProfile: n
    }))

    return {
      servers,
      accounts,
      activeServerId: servers[0]?.id || '',
      activeAccountId: accounts[0]?.id || ''
    }
  }

  function load () {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (Array.isArray(parsed.servers) && Array.isArray(parsed.accounts) && parsed.servers.length && parsed.accounts.length) {
        return parsed
      }
    } catch { /* seed on first run */ }
    const seeded = seed()
    save(seeded)
    return seeded
  }

  function save (next = state) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2))
      fs.renameSync(tmp, file)
    } catch (err) {
      log(`[profiles] Save failed: ${err.message}`)
    }
  }

  function getActive () {
    const srv = state.servers.find((s) => s.id === state.activeServerId) || state.servers[0]
    const acc = state.accounts.find((a) => a.id === state.activeAccountId) || state.accounts[0]
    return {
      serverId: srv?.id || '',
      accountId: acc?.id || '',
      name: srv?.name || '',
      host: srv?.host || String(process.env.HOST || '127.0.0.1'),
      port: Number(srv?.port || process.env.PORT || 19214),
      transport: String(srv?.transport || process.env.TRANSPORT || 'nethernet').toLowerCase(),
      offline: Boolean(srv?.offline),
      username: acc?.username || String(process.env.USERNAME || ''),
      authProfile: acc?.authProfile || acc?.username || String(process.env.AUTH_PROFILE || process.env.USERNAME || '')
    }
  }

  function select ({ serverId, accountId } = {}) {
    if (serverId && state.servers.some((s) => s.id === serverId)) {
      state.activeServerId = serverId
    }
    if (accountId && state.accounts.some((a) => a.id === accountId)) {
      state.activeAccountId = accountId
    }
    save()
    return getState()
  }

  function addServer ({ name, host, port, transport = 'nethernet', offline = false } = {}) {
    const h = String(host || '').trim()
    const p = Number(port)
    if (!h || !Number.isInteger(p) || p < 1 || p > 65535) {
      throw new Error('Valid host and port (1-65535) are required')
    }
    const entry = {
      id: slugId('srv'),
      name: String(name || '').trim() || `${h}:${p}`,
      host: h,
      port: p,
      transport: String(transport || 'nethernet').toLowerCase() === 'raknet' ? 'raknet' : 'nethernet',
      offline: Boolean(offline)
    }
    state.servers.push(entry)
    save()
    return { entry, state: getState() }
  }

  function deleteServer (id) {
    if (state.servers.length <= 1) throw new Error('Cannot delete the last server')
    state.servers = state.servers.filter((s) => s.id !== id)
    if (state.activeServerId === id) state.activeServerId = state.servers[0].id
    save()
    return getState()
  }

  function addAccount ({ username, authProfile } = {}) {
    const u = String(username || '').trim()
    const prof = String(authProfile || u).trim()
    if (!u || !prof) throw new Error('Username / auth profile is required')
    const entry = {
      id: slugId('acc'),
      username: u,
      authProfile: prof
    }
    state.accounts.push(entry)
    save()
    return { entry, state: getState() }
  }

  function deleteAccount (id) {
    if (state.accounts.length <= 1) throw new Error('Cannot delete the last account')
    state.accounts = state.accounts.filter((a) => a.id !== id)
    if (state.activeAccountId === id) state.activeAccountId = state.accounts[0].id
    save()
    return getState()
  }

  function getState () {
    return {
      servers: state.servers,
      accounts: state.accounts,
      activeServerId: state.activeServerId,
      activeAccountId: state.activeAccountId,
      active: getActive()
    }
  }

  return {
    getState,
    getActive,
    select,
    addServer,
    deleteServer,
    addAccount,
    deleteAccount
  }
}

module.exports = { createConnectionProfiles }
