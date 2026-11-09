'use strict'

const TOKEN_KEY = 'newbonk-token'
const screens = ['status', 'map', 'chat']

const lock = document.getElementById('lock')
const lockForm = document.getElementById('lock-form')
const lockError = document.getElementById('lock-error')
const tokenInput = document.getElementById('token')
const app = document.getElementById('app')

const botName = document.getElementById('bot-name')
const worldName = document.getElementById('world-name')
const statusChip = document.getElementById('status-chip')
const coords = document.getElementById('coords')
const poseMeta = document.getElementById('pose-meta')
const healthBar = document.getElementById('health-bar')
const healthLabel = document.getElementById('health-label')
const dimension = document.getElementById('dimension')
const gamemode = document.getElementById('gamemode')
const seedEl = document.getElementById('seed')
const serverEl = document.getElementById('server')
const playerList = document.getElementById('player-list')
const playerCount = document.getElementById('player-count')
const playerEmpty = document.getElementById('player-empty')
const chatLog = document.getElementById('chat-log')
const chatEmpty = document.getElementById('chat-empty')
const mapStage = document.getElementById('map-stage')
const canvas = document.getElementById('map')
const mapChip = document.getElementById('map-chip')

let token = new URLSearchParams(location.search).get('token') || sessionStorage.getItem(TOKEN_KEY) || ''
if (new URLSearchParams(location.search).has('token')) {
  const url = new URL(location.href)
  url.searchParams.delete('token')
  history.replaceState(null, '', url.pathname + url.search)
}

let state = null
let source = null
let pxPerBlock = 4
let panX = 0
let panZ = 0
let mapDirty = true
let activeScreen = 'status'

function authQuery () {
  return token ? '?token=' + encodeURIComponent(token) : ''
}

function showLock (failed) {
  app.hidden = true
  lock.hidden = false
  lockError.hidden = !failed
}

function showApp () {
  lock.hidden = true
  app.hidden = false
  resizeMap()
}

async function unlock () {
  try {
    const res = await fetch('/api/state' + authQuery(), { cache: 'no-store' })
    if (res.status === 401) {
      showLock(Boolean(token))
      return
    }
    if (!res.ok) throw new Error('status ' + res.status)
    if (token) sessionStorage.setItem(TOKEN_KEY, token)
    state = await res.json()
    showApp()
    render()
    openStream()
  } catch (err) {
    showLock(false)
    lockError.hidden = false
    lockError.textContent = 'The dashboard did not answer. ' + err.message
  }
}

function openStream () {
  if (source) source.close()
  source = new EventSource('/api/events' + authQuery())
  source.onmessage = (event) => {
    state = JSON.parse(event.data)
    render()
  }
}

lockForm.addEventListener('submit', (event) => {
  event.preventDefault()
  token = tokenInput.value.trim()
  unlock()
})

function setScreen (name) {
  activeScreen = name
  for (const screen of screens) {
    document.getElementById('screen-' + screen).classList.toggle('active', screen === name)
  }
  for (const button of document.querySelectorAll('[data-screen]')) {
    if (button.dataset.screen === name) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  if (name === 'map') requestAnimationFrame(resizeMap)
  if (name === 'chat') scrollChat()
}

for (const button of document.querySelectorAll('button[data-screen]')) {
  button.addEventListener('click', () => setScreen(button.dataset.screen))
}

function text (value, fallback) {
  const raw = value == null || value === '' ? '' : String(value)
  return raw || fallback
}

function formatCoord (value) {
  return Number(value).toFixed(1)
}

function formatDistance (blocks) {
  if (blocks == null) return 'no position yet'
  if (blocks < 10) return blocks.toFixed(1) + ' blocks'
  return Math.round(blocks) + ' blocks'
}

function sourceLabel (player) {
  if (player.hidden) return 'hidden'
  if (!player.hasPosition) return 'on the server'
  if (player.source === 'far') return 'far'
  return 'near'
}

function render () {
  if (!state) return
  botName.textContent = text(state.username, 'newbonk')
  worldName.textContent = text(state.worldName, 'Not in a world')

  statusChip.textContent = state.status === 'online' ? 'Online' : state.status === 'connecting' ? 'Connecting' : 'Offline'
  statusChip.className = 'chip ' + (state.status || 'offline')

  if (state.self) {
    coords.textContent = formatCoord(state.self.x) + '  ' + formatCoord(state.self.y) + '  ' + formatCoord(state.self.z)
    poseMeta.textContent = 'Yaw ' + Math.round(state.self.yaw) + '° · ' + (state.self.onGround ? 'on ground' : 'in the air')
    mapChip.textContent = formatCoord(state.self.x) + ', ' + formatCoord(state.self.z)
  } else {
    coords.textContent = '—'
    poseMeta.textContent = 'Waiting for spawn'
    mapChip.textContent = state.status === 'online' ? 'Waiting for spawn' : 'Bot is offline'
  }

  const maxHealth = state.maxHealth > 0 ? state.maxHealth : 20
  const health = state.health == null ? null : Math.max(0, state.health)
  healthBar.style.width = health == null ? '0%' : Math.min(100, (health / maxHealth) * 100) + '%'
  healthLabel.textContent = health == null ? 'Health —' : 'Health ' + (Number.isInteger(health) ? health : health.toFixed(1)) + ' / ' + maxHealth

  dimension.textContent = text(state.dimension, '—')
  gamemode.textContent = text(state.gamemode, '—')
  seedEl.textContent = text(state.seed, '—')
  serverEl.textContent = state.host ? state.host + ':' + state.port : '—'

  renderPlayers()
  renderChat()
  mapDirty = true
}

function renderPlayers () {
  const players = state.players || []
  playerCount.textContent = String(players.length)
  playerEmpty.hidden = players.length > 0
  playerList.replaceChildren()
  for (const player of players) {
    const item = document.createElement('li')
    item.className = 'person'

    const avatar = document.createElement('span')
    avatar.className = 'avatar'
    avatar.style.background = player.color
    avatar.textContent = (player.name || '?').slice(0, 1).toUpperCase()

    const copy = document.createElement('div')
    const name = document.createElement('p')
    name.className = 'person-name'
    name.textContent = player.name || 'Player'
    const meta = document.createElement('p')
    meta.className = 'person-meta'
    meta.textContent = formatDistance(player.distance)
    copy.append(name, meta)

    const tag = document.createElement('span')
    tag.className = 'tag'
    tag.textContent = sourceLabel(player)

    item.append(avatar, copy, tag)
    playerList.append(item)
  }
}

function renderChat () {
  const lines = state.chat || []
  chatEmpty.hidden = lines.length > 0
  const screen = document.getElementById('screen-chat')
  const stick = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 64
  chatLog.replaceChildren()
  for (const line of lines) {
    const item = document.createElement('li')
    const top = document.createElement('div')
    top.className = 'chat-top'
    const kind = document.createElement('span')
    kind.textContent = line.type || 'chat'
    const time = document.createElement('time')
    time.dateTime = line.at
    time.textContent = formatTime(line.at)
    top.append(kind, time)
    const body = document.createElement('p')
    body.textContent = line.text
    item.append(top, body)
    chatLog.append(item)
  }
  if (stick) scrollChat()
}

function scrollChat () {
  const screen = document.getElementById('screen-chat')
  screen.scrollTop = screen.scrollHeight
}

function formatTime (iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function cssColor (name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function resizeMap () {
  const rect = mapStage.getBoundingClientRect()
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const width = Math.max(1, Math.floor(rect.width * ratio))
  const height = Math.max(1, Math.floor(rect.height * ratio))
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  mapDirty = true
}

function pixelRatio () {
  return Math.min(window.devicePixelRatio || 1, 2)
}

function blockScale () {
  return pxPerBlock * pixelRatio()
}

function setZoom (next) {
  const clamped = Math.min(28, Math.max(0.08, next))
  if (clamped === pxPerBlock) return
  const factor = clamped / pxPerBlock
  panX *= factor
  panZ *= factor
  pxPerBlock = clamped
  mapDirty = true
}

function worldToScreen (x, z, self) {
  const originX = self ? self.x : 0
  const originZ = self ? self.z : 0
  const scale = blockScale()
  return {
    sx: canvas.width / 2 + panX + (x - originX) * scale,
    sy: canvas.height / 2 + panZ + (z - originZ) * scale
  }
}

function drawMap () {
  if (!mapDirty && activeScreen !== 'map') return
  mapDirty = false
  if (activeScreen !== 'map') return

  const ctx = canvas.getContext('2d')
  const width = canvas.width
  const height = canvas.height
  const self = state && state.self
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = cssColor('--md-sys-color-surface-container-low', '#181d19')
  ctx.fillRect(0, 0, width, height)

  const origin = worldToScreen(self ? self.x : 0, self ? self.z : 0, self)
  const scale = blockScale()
  const left = (self ? self.x : 0) + (0 - origin.sx) / scale
  const right = (self ? self.x : 0) + (width - origin.sx) / scale
  const top = (self ? self.z : 0) + (0 - origin.sy) / scale
  const bottom = (self ? self.z : 0) + (height - origin.sy) / scale

  const ratio = pixelRatio()
  ctx.lineWidth = ratio
  ctx.strokeStyle = cssColor('--md-sys-color-outline-variant', '#3e4941')
  ctx.globalAlpha = 0.45
  ctx.beginPath()
  for (let x = Math.floor(left / 16) * 16; x <= right; x += 16) {
    const sx = worldToScreen(x, 0, self).sx
    ctx.moveTo(sx, 0)
    ctx.lineTo(sx, height)
  }
  for (let z = Math.floor(top / 16) * 16; z <= bottom; z += 16) {
    const sy = worldToScreen(0, z, self).sy
    ctx.moveTo(0, sy)
    ctx.lineTo(width, sy)
  }
  ctx.stroke()
  ctx.globalAlpha = 1

  ctx.fillStyle = cssColor('--md-sys-color-on-surface-variant', '#bdc9c0')
  ctx.font = `${12 * ratio}px Roboto, sans-serif`
  ctx.fillText('N', width / 2 - 4 * ratio, 22 * ratio)

  const players = (state && state.players) || []
  for (const player of players) {
    if (!player.hasPosition) continue
    const point = worldToScreen(player.x, player.z, self)
    ctx.beginPath()
    ctx.arc(point.sx, point.sy, (player.hidden ? 7 : 8) * ratio, 0, Math.PI * 2)
    if (player.hidden) {
      ctx.strokeStyle = player.color
      ctx.lineWidth = 2 * ratio
      ctx.stroke()
    } else {
      ctx.fillStyle = player.color
      ctx.fill()
    }
    ctx.fillStyle = cssColor('--md-sys-color-on-surface', '#dee4dd')
    ctx.font = `${13 * ratio}px Roboto, sans-serif`
    ctx.fillText(player.name || 'Player', point.sx + 12 * ratio, point.sy + 4 * ratio)
  }

  if (self) {
    const here = worldToScreen(self.x, self.z, self)
    const yaw = (self.yaw * Math.PI) / 180
    const nose = 16 * ratio
    ctx.fillStyle = cssColor('--md-sys-color-primary', '#89d7a6')
    ctx.beginPath()
    ctx.arc(here.sx, here.sy, 9 * ratio, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = cssColor('--md-sys-color-on-primary', '#003920')
    ctx.lineWidth = 2 * ratio
    ctx.beginPath()
    ctx.moveTo(here.sx, here.sy)
    ctx.lineTo(here.sx + Math.sin(-yaw) * nose, here.sy + Math.cos(yaw) * nose)
    ctx.stroke()
  }
}

function frame () {
  drawMap()
  requestAnimationFrame(frame)
}

new ResizeObserver(resizeMap).observe(mapStage)

document.getElementById('zoom-in').addEventListener('click', () => setZoom(pxPerBlock * 1.25))
document.getElementById('zoom-out').addEventListener('click', () => setZoom(pxPerBlock / 1.25))
document.getElementById('recenter').addEventListener('click', () => {
  panX = 0
  panZ = 0
  mapDirty = true
})

const pointers = new Map()
let pinch = null

mapStage.addEventListener('pointerdown', (event) => {
  mapStage.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()]
    pinch = {
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      scale: pxPerBlock,
      panX,
      panZ
    }
  }
})

mapStage.addEventListener('pointermove', (event) => {
  const previous = pointers.get(event.pointerId)
  if (!previous) return
  const next = { x: event.clientX, y: event.clientY }
  pointers.set(event.pointerId, next)
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  if (pointers.size === 1) {
    panX += (next.x - previous.x) * ratio
    panZ += (next.y - previous.y) * ratio
    mapDirty = true
    return
  }
  if (pointers.size === 2 && pinch) {
    const [a, b] = [...pointers.values()]
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
    setZoom(pinch.scale * (dist / pinch.dist))
  }
})

function endPointer (event) {
  pointers.delete(event.pointerId)
  if (pointers.size < 2) pinch = null
}

mapStage.addEventListener('pointerup', endPointer)
mapStage.addEventListener('pointercancel', endPointer)
mapStage.addEventListener('wheel', (event) => {
  event.preventDefault()
  const factor = event.deltaY > 0 ? 1 / 1.1 : 1.1
  setZoom(pxPerBlock * factor)
}, { passive: false })

requestAnimationFrame(frame)
unlock()
