'use strict'

const TOKEN_KEY = 'newbonk-token'
const screens = ['status', 'map', 'chat', 'about']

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
const sessionLine = document.getElementById('session-line')
const sessionLast = document.getElementById('session-last')
const controlStart = document.getElementById('control-start')
const controlStop = document.getElementById('control-stop')
const controlRestart = document.getElementById('control-restart')
const controlError = document.getElementById('control-error')
const controlLog = document.getElementById('control-log')
const farmTotal = document.getElementById('farm-total')
const farmList = document.getElementById('farm-list')
const farmEmpty = document.getElementById('farm-empty')
const farmSince = document.getElementById('farm-since')
const dimension = document.getElementById('dimension')
const gamemode = document.getElementById('gamemode')
const seedEl = document.getElementById('seed')
const serverEl = document.getElementById('server')
const playerList = document.getElementById('player-list')
const playerCount = document.getElementById('player-count')
const playerEmpty = document.getElementById('player-empty')
const commandSummary = document.getElementById('command-summary')
const commandForm = document.getElementById('command-form')
const commandMaster = document.getElementById('command-master')
const commandPrefix = document.getElementById('command-prefix')
const commandSave = document.getElementById('command-save')
const commandError = document.getElementById('command-error')
const chatLog = document.getElementById('chat-log')
const chatEmpty = document.getElementById('chat-empty')
const chatScroll = document.getElementById('chat-scroll')
const chatForm = document.getElementById('chat-form')
const chatInput = document.getElementById('chat-input')
const chatError = document.getElementById('chat-error')
const mapStage = document.getElementById('map-stage')
const canvas = document.getElementById('map')
const mapChip = document.getElementById('map-chip')
const mapSim = document.getElementById('map-sim')
const mapChatToggle = document.getElementById('map-chat-toggle')
const mapChat = document.getElementById('map-chat')
const mapChatScroll = document.getElementById('map-chat-scroll')
const mapChatLog = document.getElementById('map-chat-log')
const mapChatEmpty = document.getElementById('map-chat-empty')
const mapChatForm = document.getElementById('map-chat-form')
const mapChatInput = document.getElementById('map-chat-input')
const mapChatError = document.getElementById('map-chat-error')
const MAP_SIM_KEY = 'newbonk-map-sim'
const MAP_CHAT_KEY = 'newbonk-map-chat'
let showSim = sessionStorage.getItem(MAP_SIM_KEY) === '1'
let showChat = sessionStorage.getItem(MAP_CHAT_KEY) === '1'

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
let biomeTile = null
let biomeKey = ''
let biomeTimer = 0
let biomeRequest = 0
let terrainTile = null
let terrainKey = ''
let terrainTimer = 0
let terrainRequest = 0

document.fonts.load('32px Habbo').then(() => { mapDirty = true })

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
  loadGlyphs()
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

chatForm.addEventListener('submit', (event) => {
  event.preventDefault()
  postChat(chatInput, chatError, chatForm.querySelector('button'))
})

mapChatForm.addEventListener('submit', (event) => {
  event.preventDefault()
  postChat(mapChatInput, mapChatError, mapChatForm.querySelector('button'))
})

async function postChat (input, errorEl, button) {
  const text = input.value.trim()
  if (!text) return
  errorEl.hidden = true
  input.disabled = true
  button.disabled = true
  try {
    const res = await fetch('/api/chat' + authQuery(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      },
      body: JSON.stringify({ text })
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'The bot could not send that')
    input.value = ''
  } catch (err) {
    errorEl.hidden = false
    errorEl.textContent = err.message
  } finally {
    input.disabled = false
    button.disabled = false
    input.focus()
  }
}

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
  if (name === 'chat') {
    loadGlyphs().then(() => render())
    scrollChat()
  }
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

function placeLabel (player) {
  if (player.self) return 'you'
  if (player.hidden) return 'hidden'
  if (!player.hasPosition) return 'on the server'
  if (player.source === 'far') return 'far'
  return 'near'
}

function sourceLabel (player) {
  const place = placeLabel(player)
  return player.master ? 'master · ' + place : place
}

function render () {
  if (!state) return
  applyGlyphPages(state.glyphs)
  botName.textContent = text(state.username, 'newbonk')
  worldName.textContent = text(state.worldName, 'Not in a world')

  statusChip.textContent = state.control && state.control.desired === 'stopped'
    ? 'Stopped'
    : state.status === 'online' ? 'Online' : state.status === 'connecting' ? 'Connecting' : 'Offline'
  statusChip.className = 'chip ' + (state.control && state.control.desired === 'stopped'
    ? 'stopped'
    : (state.status || 'offline'))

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
  renderSession()
  renderControl()
  renderFarm()

  dimension.textContent = text(state.dimension, '—')
  gamemode.textContent = text(state.gamemode, '—')
  seedEl.textContent = text(state.seed, '—')
  serverEl.textContent = state.host ? state.host + ':' + state.port : '—'

  renderPlayers()
  renderCommands()
  renderChat()
  mapDirty = true
}

function formatDuration (ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (hours) return hours + 'h ' + minutes + 'm'
  if (minutes) return minutes + 'm ' + rest + 's'
  return rest + 's'
}

function renderSession () {
  if (state.control && state.control.desired === 'stopped' && state.status !== 'online') {
    sessionLine.textContent = 'Stopped'
  } else if (state.status === 'online' && state.onlineSince) {
    const started = Date.parse(state.onlineSince)
    sessionLine.textContent = 'Online ' + formatDuration(Date.now() - started)
  } else if (state.status === 'connecting') {
    sessionLine.textContent = 'Connecting'
  } else {
    sessionLine.textContent = 'Offline'
  }
  if (state.lastDisconnect) {
    sessionLast.hidden = false
    sessionLast.textContent = 'Last disconnect: ' + state.lastDisconnect
  } else {
    sessionLast.hidden = true
    sessionLast.textContent = ''
  }
}

let controlBusy = false

function renderControl () {
  const running = !state.control || state.control.desired !== 'stopped'
  controlStart.hidden = running
  controlStop.hidden = !running
  controlRestart.hidden = !running
  const lines = state.logs || []
  controlLog.textContent = lines.length
    ? lines.map((line) => line.text).join('\n')
    : 'Waiting for the bot.'
}

async function sendControl (action) {
  if (controlBusy) return
  controlBusy = true
  controlError.hidden = true
  controlStart.disabled = true
  controlStop.disabled = true
  controlRestart.disabled = true
  try {
    const res = await fetch('/api/control' + authQuery(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      },
      body: JSON.stringify({ action })
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'The bot did not change')
  } catch (err) {
    controlError.hidden = false
    controlError.textContent = err.message
  } finally {
    controlBusy = false
    controlStart.disabled = false
    controlStop.disabled = false
    controlRestart.disabled = false
  }
}

controlStart.addEventListener('click', () => sendControl('start'))
controlStop.addEventListener('click', () => sendControl('stop'))
controlRestart.addEventListener('click', () => sendControl('restart'))

function renderFarm () {
  const farm = state.farm || { total: 0, mobs: [] }
  const mobs = farm.mobs || []
  farmTotal.textContent = String(farm.total || 0)
  farmEmpty.hidden = mobs.length > 0
  farmList.replaceChildren()
  for (const mob of mobs) {
    const item = document.createElement('li')
    item.className = 'farm-row'
    const name = document.createElement('span')
    name.textContent = mob.name || mob.type || 'Unknown'
    const count = document.createElement('span')
    count.className = 'farm-count'
    count.textContent = String(mob.count)
    item.append(name, count)
    farmList.append(item)
  }
  if (farm.since && farm.total) {
    const since = new Date(farm.since)
    farmSince.hidden = false
    farmSince.textContent = 'Since ' + since.toLocaleString(undefined, { hourCycle: 'h23' })
  } else {
    farmSince.hidden = true
  }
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
    avatar.style.background = player.self
      ? cssColor('--md-sys-color-primary', '#89d7a6')
      : player.color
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

    const actions = document.createElement('div')
    actions.className = 'person-actions'
    actions.append(tag)
    if (!player.self) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'mini' + (player.master ? ' current' : '')
      button.textContent = player.master ? 'Clear' : 'Set master'
      button.addEventListener('click', () => {
        sendSettings(player.master ? { action: 'clear-master' } : { action: 'master', id: player.id })
      })
      actions.append(button)
    }

    item.append(avatar, copy, actions)
    playerList.append(item)
  }
}

let shownMaster = null
let shownPrefix = null
let settingsBusy = false

function renderCommands () {
  const settings = state.settings || { master: '', prefix: '!', linked: false, chatName: false }
  const prefix = settings.prefix || '!'
  if (!settings.master) {
    commandSummary.textContent = 'No master yet. Prefix ' + prefix
  } else {
    const how = settings.chatName ? 'chat name saved' : settings.linked ? 'Xbox id saved' : 'name match'
    commandSummary.textContent = settings.master + ' · ' + how + ' · prefix ' + prefix
  }
  if (document.activeElement !== commandMaster && shownMaster !== (settings.master || '')) {
    commandMaster.value = settings.master || ''
    shownMaster = settings.master || ''
  }
  if (document.activeElement !== commandPrefix && shownPrefix !== prefix) {
    commandPrefix.value = prefix
    shownPrefix = prefix
  }
}

async function sendSettings (body) {
  if (settingsBusy) return
  settingsBusy = true
  commandError.hidden = true
  commandSave.disabled = true
  try {
    const res = await fetch('/api/settings' + authQuery(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      },
      body: JSON.stringify(body)
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'The setting did not save')
    if (data.settings) {
      commandMaster.value = data.settings.master || ''
      commandPrefix.value = data.settings.prefix || '!'
      shownMaster = commandMaster.value
      shownPrefix = commandPrefix.value
      state.settings = data.settings
      renderCommands()
      renderPlayers()
    }
  } catch (err) {
    commandError.hidden = false
    commandError.textContent = err.message
  } finally {
    settingsBusy = false
    commandSave.disabled = false
  }
}

commandForm.addEventListener('submit', (event) => {
  event.preventDefault()
  sendSettings({
    action: 'save',
    master: commandMaster.value.trim(),
    prefix: commandPrefix.value.trim()
  })
})

let glyphPages = new Map()
let glyphKey = ''
let glyphSheets = new Map()
let glyphRev = 0
let chatLines = []
let chatGlyph = -1
let mapChatPaint = ''
let olderBusy = false
let olderDone = false

function applyGlyphPages (pages) {
  const list = pages || []
  const key = list.map((page) => page.page + ':' + page.columns + 'x' + page.rows).join(',')
  if (key === glyphKey) return
  glyphKey = key
  glyphPages = new Map()
  glyphSheets = new Map()
  for (const page of list) {
    const id = String(page.page).toUpperCase()
    glyphPages.set(id, page)
    loadGlyphSheet(id, page)
  }
}

function glyphUrl (page) {
  const entry = glyphPages.get(page)
  if (!entry) return ''
  if (!token) return entry.url
  const join = entry.url.includes('?') ? '&' : '?'
  return entry.url + join + 'token=' + encodeURIComponent(token)
}

async function loadGlyphs () {
  const query = token ? '?token=' + encodeURIComponent(token) : ''
  try {
    const res = await fetch('/api/glyphs' + query, { cache: 'no-store' })
    if (!res.ok) return
    const data = await res.json()
    applyGlyphPages(data.pages || [])
  } catch {
    glyphPages = new Map()
    glyphSheets = new Map()
    glyphKey = ''
  }
}

function loadGlyphSheet (page, entry) {
  const url = glyphUrl(page)
  if (!url) return
  const job = { url, cells: null }
  glyphSheets.set(page, job)
  const image = new Image()
  image.onload = () => {
    if (glyphSheets.get(page) !== job) return
    job.cells = sliceGlyphSheet(image, entry.columns || 16, entry.rows || 16)
    glyphRev++
    if (state) renderChat()
  }
  image.onerror = () => {
    if (glyphSheets.get(page) !== job) return
    job.cells = []
    if (state) renderChat()
  }
  image.src = url
}

// Minecraft draws a 16px-tall band from the middle of each cell, however large
// that cell is, then drops the transparent columns on either side.
function sliceGlyphSheet (image, columns, rows) {
  const cellW = Math.floor(image.width / columns)
  const cellH = Math.floor(image.height / rows)
  if (!cellW || !cellH) return []
  const sheet = document.createElement('canvas')
  sheet.width = image.width
  sheet.height = image.height
  const ctx = sheet.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(image, 0, 0)
  const pixels = ctx.getImageData(0, 0, image.width, image.height).data
  const band = Math.min(16, cellH)
  const bandTop = Math.floor((cellH - band) / 2)
  const glyphs = []
  for (let index = 0; index < columns * rows; index++) {
    const column = index % columns
    const row = Math.floor(index / columns)
    const x0 = column * cellW
    const y0 = row * cellH + bandTop
    let left = -1
    let right = -1
    for (let x = 0; x < cellW; x++) {
      let ink = false
      for (let y = 0; y < band; y++) {
        const alpha = pixels[((y0 + y) * image.width + (x0 + x)) * 4 + 3]
        if (alpha > 0) {
          ink = true
          break
        }
      }
      if (!ink) continue
      if (left < 0) left = x
      right = x
    }
    if (left < 0) {
      glyphs.push(null)
      continue
    }
    const width = right - left + 1
    const glyph = document.createElement('canvas')
    glyph.width = width
    glyph.height = band
    glyph.getContext('2d').drawImage(sheet, x0 + left, y0, width, band, 0, 0, width, band)
    glyphs.push({ url: glyph.toDataURL(), width, height: band })
  }
  return glyphs
}

// The sheet crop stays 16 source pixels tall. Chat draws it larger than that.
const GLYPH_SCALE = 2
const GLYPH_PX = 16 * GLYPH_SCALE
document.documentElement.style.setProperty('--chat-row', GLYPH_PX + 'px')

function appendChatRun (parent, text, style) {
  if (!text) return
  const run = document.createElement('span')
  if (style.magic) {
    run.textContent = scramble(text)
    run.className = 'mc-magic'
  } else {
    run.textContent = text
  }
  if (style.color) {
    run.style.color = style.color
    run.classList.add('mc-color')
  }
  if (style.bold) run.classList.add('mc-bold')
  if (style.italic) run.classList.add('mc-italic')
  const lines = []
  if (style.underline) lines.push('underline')
  if (style.strike) lines.push('line-through')
  if (lines.length) run.style.textDecoration = lines.join(' ')
  parent.append(run)
}

const MC_COLORS = {
  0: '#000000', 1: '#0000aa', 2: '#00aa00', 3: '#00aaaa',
  4: '#aa0000', 5: '#aa00aa', 6: '#ffaa00', 7: '#aaaaaa',
  8: '#555555', 9: '#5555ff', a: '#55ff55', b: '#55ffff',
  c: '#ff5555', d: '#ff55ff', e: '#ffff55', f: '#ffffff'
}

function blankStyle () {
  return { color: '', bold: false, italic: false, underline: false, strike: false, magic: false }
}

function scramble (text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let out = ''
  for (const ch of text) {
    if (ch === ' ' || ch === '\n') out += ch
    else out += alphabet[Math.floor(Math.random() * alphabet.length)]
  }
  return out
}

function readMcHex (text, start) {
  let hex = ''
  let i = start
  for (let n = 0; n < 6; n++) {
    if (text[i] !== '§' || !/[0-9a-f]/i.test(text[i + 1] || '')) return null
    hex += text[i + 1]
    i += 2
  }
  return { hex, end: i }
}

function appendChatText (parent, text) {
  let style = blankStyle()
  let buf = ''
  let i = 0
  const flush = () => {
    if (!buf) return
    appendChatRun(parent, buf, style)
    buf = ''
  }
  while (i < text.length) {
    if (text[i] === '§' && i + 1 < text.length) {
      const code = text[i + 1].toLowerCase()
      if (code === 'x') {
        const hex = readMcHex(text, i + 2)
        if (hex) {
          flush()
          style = { ...blankStyle(), color: '#' + hex.hex }
          i = hex.end
          continue
        }
      }
      if (code === '#' && /^[0-9a-f]{6}$/i.test(text.slice(i + 2, i + 8))) {
        flush()
        style = { ...blankStyle(), color: '#' + text.slice(i + 2, i + 8) }
        i += 8
        continue
      }
      if (MC_COLORS[code] || 'klmnor'.includes(code)) {
        flush()
        if (MC_COLORS[code]) style = { ...blankStyle(), color: MC_COLORS[code] }
        else if (code === 'r') style = blankStyle()
        else if (code === 'l') style = { ...style, bold: true }
        else if (code === 'o') style = { ...style, italic: true }
        else if (code === 'n') style = { ...style, underline: true }
        else if (code === 'm') style = { ...style, strike: true }
        else style = { ...style, magic: true }
        i += 2
        continue
      }
    }
    const cp = text.codePointAt(i)
    if (cp >= 0xE000 && cp <= 0xF8FF) {
      flush()
      appendGlyph(parent, cp)
      i += cp > 0xFFFF ? 2 : 1
      continue
    }
    buf += text[i]
    i++
  }
  flush()
}

function appendGlyph (parent, code) {
  const page = (code >> 8).toString(16).toUpperCase().padStart(2, '0')
  const cell = code & 0xff
  const sheet = glyphSheets.get(page)
  const glyph = sheet && sheet.cells ? sheet.cells[cell] : null
  if (glyph) {
    const mark = document.createElement('img')
    mark.className = 'glyph'
    mark.alt = ''
    mark.draggable = false
    mark.title = 'U+' + code.toString(16).toUpperCase().padStart(4, '0')
    mark.src = glyph.url
    mark.width = glyph.width * GLYPH_SCALE
    mark.height = GLYPH_PX
    parent.append(mark)
    return
  }
  if (!glyphPages.has(page) && !(sheet && sheet.cells)) {
    appendChatRun(parent, String.fromCodePoint(code), blankStyle())
  }
}
function chatItem (line) {
  const item = document.createElement('li')
  const body = document.createElement('p')
  appendChatText(body, line.text)
  const time = document.createElement('time')
  time.dateTime = line.at
  time.textContent = formatTime(line.at)
  item.append(body, time)
  return item
}

function mergeChatFeed (feed) {
  const lines = feed || []
  if (!chatLines.length) {
    chatLines = lines.slice()
    return chatLines.slice()
  }
  const lastId = chatLines[chatLines.length - 1].id || 0
  const fresh = lines.filter((line) => line.id > lastId)
  if (fresh.length) chatLines.push(...fresh)
  return fresh
}

function renderChat () {
  const fresh = mergeChatFeed(state.chat || [])
  chatEmpty.hidden = chatLines.length > 0
  const rebuilt = chatGlyph !== glyphRev
  if (rebuilt) {
    chatGlyph = glyphRev
    fillChatList(chatLog, chatLines, chatScroll)
  } else if (!chatLog.childElementCount && chatLines.length) {
    fillChatList(chatLog, chatLines, chatScroll)
  } else if (fresh.length && fresh.length !== chatLines.length) {
    const stick = chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight < 80
    for (const line of fresh) chatLog.append(chatItem(line))
    if (stick) chatScroll.scrollTop = chatScroll.scrollHeight
  }
  renderMapChat()
}

function fillChatList (list, lines, scrollEl) {
  list.replaceChildren()
  for (const line of lines) list.append(chatItem(line))
  if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight
}

async function loadOlderChat () {
  const oldest = chatLines[0]
  if (!oldest || olderBusy || olderDone) return
  olderBusy = true
  const params = new URLSearchParams({ before: String(oldest.id), limit: '200' })
  if (token) params.set('token', token)
  try {
    const res = await fetch('/api/chat?' + params, {
      headers: token ? { Authorization: 'Bearer ' + token } : {}
    })
    const data = await res.json().catch(() => ({}))
    const older = data.lines || []
    if (!res.ok || !older.length) {
      olderDone = true
      return
    }
    chatLines = older.concat(chatLines)
    const before = chatScroll.scrollHeight
    const frag = document.createDocumentFragment()
    for (const line of older) frag.append(chatItem(line))
    chatLog.prepend(frag)
    chatScroll.scrollTop += chatScroll.scrollHeight - before
  } catch {
    olderDone = false
  } finally {
    olderBusy = false
  }
}

chatScroll.addEventListener('scroll', () => {
  if (chatScroll.scrollTop < 40) loadOlderChat()
})

function renderMapChat () {
  mapChat.hidden = !showChat
  const lines = chatLines.slice(-40)
  mapChatEmpty.hidden = !showChat || lines.length > 0
  if (!showChat) return
  const last = lines[lines.length - 1]
  const paint = glyphRev + ':' + lines.length + ':' + (last ? last.id : '')
  if (paint === mapChatPaint && mapChatLog.childElementCount === lines.length) return
  mapChatPaint = paint
  fillChatList(mapChatLog, lines, mapChatScroll)
}

function scrollChat () {
  const screen = document.getElementById('chat-scroll')
  screen.scrollTop = screen.scrollHeight
}

function formatTime (iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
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

function chooseBiomeScale (blocks) {
  for (const scale of [4, 16, 64, 256]) {
    if (blocks / scale <= 200) return scale
  }
  return 256
}

function scheduleBiomes (bounds) {
  const seed = state && state.seed
  const dim = (state && state.dimension) || 'overworld'
  if (!seed || seed === '0') {
    biomeTile = null
    return
  }
  const span = Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top, 1)
  const scale = chooseBiomeScale(span)
  const x = Math.floor(bounds.left / scale) * scale
  const z = Math.floor(bounds.top / scale) * scale
  const sx = Math.max(1, Math.min(256, Math.ceil((bounds.right - x) / scale) + 1))
  const sz = Math.max(1, Math.min(256, Math.ceil((bounds.bottom - z) / scale) + 1))
  const key = [seed, dim, x, z, sx, sz, scale].join(':')
  if (key === biomeKey) return
  biomeKey = key
  clearTimeout(biomeTimer)
  biomeTimer = setTimeout(() => {
    requestBiomes({ key, x, z, sx, sz, scale, seed, dim })
  }, 200)
}

async function requestBiomes (job) {
  const id = ++biomeRequest
  const params = new URLSearchParams({
    x: String(job.x),
    z: String(job.z),
    sx: String(job.sx),
    sz: String(job.sz),
    scale: String(job.scale)
  })
  if (token) params.set('token', token)
  try {
    const res = await fetch('/api/biomes?' + params)
    if (id !== biomeRequest) return
    if (res.status === 204) return
    if (!res.ok) return
    const buf = await res.arrayBuffer()
    if (id !== biomeRequest || buf.byteLength < 24) return
    const view = new DataView(buf)
    const tile = {
      x: view.getInt32(0, true),
      z: view.getInt32(4, true),
      step: view.getInt32(8, true),
      sx: view.getInt32(12, true),
      sz: view.getInt32(16, true),
      seed: job.seed,
      dim: job.dim
    }
    if (tile.sx < 1 || tile.sz < 1 || 24 + tile.sx * tile.sz * 3 > buf.byteLength) return
    const rgb = new Uint8Array(buf, 24, tile.sx * tile.sz * 3)
    const sheet = document.createElement('canvas')
    sheet.width = tile.sx
    sheet.height = tile.sz
    const ictx = sheet.getContext('2d')
    const image = ictx.createImageData(tile.sx, tile.sz)
    for (let i = 0, p = 0; i < tile.sx * tile.sz; i++, p += 3) {
      const offset = i * 4
      image.data[offset] = rgb[p]
      image.data[offset + 1] = rgb[p + 1]
      image.data[offset + 2] = rgb[p + 2]
      image.data[offset + 3] = 255
    }
    ictx.putImageData(image, 0, 0)
    tile.canvas = sheet
    biomeTile = tile
    mapDirty = true
  } catch (err) {
    if (id === biomeRequest) mapDirty = true
  }
}

function drawBiomes (ctx, self, blockPx) {
  if (!biomeTile || !state) return
  const dim = state.dimension || 'overworld'
  if (biomeTile.seed !== state.seed || biomeTile.dim !== dim) {
    biomeTile = null
    return
  }
  const origin = worldToScreen(biomeTile.x, biomeTile.z, self)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(
    biomeTile.canvas,
    origin.sx,
    origin.sy,
    biomeTile.sx * biomeTile.step * blockPx,
    biomeTile.sz * biomeTile.step * blockPx
  )
}

const TERRAIN_CAP = 24

function scheduleTerrain (bounds) {
  if (!state || state.status === 'offline') return
  let cx0 = Math.floor(bounds.left / 16)
  let cz0 = Math.floor(bounds.top / 16)
  let cx1 = Math.floor(bounds.right / 16)
  let cz1 = Math.floor(bounds.bottom / 16)
  if (cx1 - cx0 + 1 > TERRAIN_CAP) {
    const mid = Math.floor((cx0 + cx1) / 2)
    cx0 = mid - Math.floor(TERRAIN_CAP / 2)
    cx1 = cx0 + TERRAIN_CAP - 1
  }
  if (cz1 - cz0 + 1 > TERRAIN_CAP) {
    const mid = Math.floor((cz0 + cz1) / 2)
    cz0 = mid - Math.floor(TERRAIN_CAP / 2)
    cz1 = cz0 + TERRAIN_CAP - 1
  }
  const sx = cx1 - cx0 + 1
  const sz = cz1 - cz0 + 1
  const key = [state.terrainRev || 0, state.dimension || '', cx0, cz0, sx, sz].join(':')
  if (key === terrainKey) return
  terrainKey = key
  clearTimeout(terrainTimer)
  terrainTimer = setTimeout(() => {
    requestTerrain({ key, cx: cx0, cz: cz0, sx, sz })
  }, 80)
}

async function requestTerrain (job) {
  const id = ++terrainRequest
  const params = new URLSearchParams({
    cx: String(job.cx),
    cz: String(job.cz),
    sx: String(job.sx),
    sz: String(job.sz)
  })
  if (token) params.set('token', token)
  try {
    const res = await fetch('/api/terrain?' + params)
    if (id !== terrainRequest || !res.ok) return
    const buf = await res.arrayBuffer()
    if (id !== terrainRequest || buf.byteLength < 16) return
    const view = new DataView(buf)
    const tile = {
      cx: view.getInt32(0, true),
      cz: view.getInt32(4, true),
      sx: view.getInt32(8, true),
      sz: view.getInt32(12, true),
      dimension: state && state.dimension
    }
    if (tile.sx < 1 || tile.sz < 1) return
    const sheet = document.createElement('canvas')
    sheet.width = tile.sx * 16
    sheet.height = tile.sz * 16
    const ictx = sheet.getContext('2d')
    const image = ictx.createImageData(sheet.width, sheet.height)
    let offset = 16
    const bytes = new Uint8Array(buf)
    for (let dz = 0; dz < tile.sz; dz++) {
      for (let dx = 0; dx < tile.sx; dx++) {
        if (offset >= bytes.length) return
        const present = bytes[offset++]
        if (!present) continue
        if (offset + 256 * 4 > bytes.length) return
        for (let z = 0; z < 16; z++) {
          for (let x = 0; x < 16; x++) {
            const pixel = ((dz * 16 + z) * sheet.width + (dx * 16 + x)) * 4
            image.data[pixel] = bytes[offset]
            image.data[pixel + 1] = bytes[offset + 1]
            image.data[pixel + 2] = bytes[offset + 2]
            image.data[pixel + 3] = bytes[offset + 3]
            offset += 4
          }
        }
      }
    }
    ictx.putImageData(image, 0, 0)
    tile.canvas = sheet
    terrainTile = tile
    mapDirty = true
  } catch (err) {
    if (id === terrainRequest) mapDirty = true
  }
}

function drawTerrain (ctx, self, blockPx) {
  if (!terrainTile || !terrainTile.canvas || !state) return
  if (terrainTile.dimension !== state.dimension) {
    terrainTile = null
    return
  }
  const origin = worldToScreen(terrainTile.cx * 16, terrainTile.cz * 16, self)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(
    terrainTile.canvas,
    origin.sx,
    origin.sy,
    terrainTile.sx * 16 * blockPx,
    terrainTile.sz * 16 * blockPx
  )
}

function pinFontPx (ratio) {
  // Habbo's design size is 16px. The map canvas is in device pixels, so 32 CSS
  // pixels is the next integer step that still stays sharp.
  return 32 * Math.max(1, ratio)
}

function pinTextWidth (ctx, text, px) {
  ctx.font = `${px}px Habbo, monospace`
  ctx.textBaseline = 'top'
  return ctx.measureText(text).width
}

function drawPinText (ctx, text, x, y, px) {
  ctx.font = `${px}px Habbo, monospace`
  ctx.textBaseline = 'top'
  ctx.lineJoin = 'round'
  ctx.lineWidth = Math.max(3, Math.round(px / 10))
  ctx.strokeStyle = '#111111'
  ctx.strokeText(text, x, y)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(text, x, y)
}

function drawNameplate (ctx, text, x, y, px, occupied) {
  const width = pinTextWidth(ctx, text, px)
  const height = px
  const pad = Math.max(3, Math.round(px / 6))
  const plate = {
    x: x - pad,
    y: y - pad,
    w: width + pad * 2,
    h: height + pad * 2
  }
  for (const other of occupied) {
    if (plate.x < other.x + other.w && plate.x + plate.w > other.x && plate.y < other.y + other.h && plate.y + plate.h > other.y) {
      return false
    }
  }
  occupied.push(plate)
  drawPinText(ctx, text, x, y, px)
  return true
}

function roundedRowInset (index, size, cut) {
  if (index < cut) return cut - index
  if (index >= size - cut) return index - (size - 1 - cut)
  return 0
}

// A square with the corner pixels cut in steps, so the curve stays blocky.
function paintPixelRoundedSquare (ctx, cx, cy, size, cut, step, color, thickness) {
  const originX = Math.round(cx - (size * step) / 2)
  const originY = Math.round(cy - (size * step) / 2)
  const innerSize = size - thickness * 2
  const innerCut = Math.max(0, cut - thickness)
  ctx.fillStyle = color
  for (let row = 0; row < size; row++) {
    const inset = roundedRowInset(row, size, cut)
    for (let col = inset; col < size - inset; col++) {
      if (thickness > 0 && innerSize > 0) {
        const innerRow = row - thickness
        const innerCol = col - thickness
        if (innerRow >= 0 && innerRow < innerSize && innerCol >= 0 && innerCol < innerSize) {
          const innerInset = roundedRowInset(innerRow, innerSize, innerCut)
          if (innerCol >= innerInset && innerCol < innerSize - innerInset) continue
        }
      }
      ctx.fillRect(originX + col * step, originY + row * step, step, step)
    }
  }
}

function drawPlayerPin (ctx, point, color, hidden, ratio) {
  // One cell of an 8x8 sprite. The four corner cells are the only ones missing.
  const step = 2 * Math.max(1, ratio)
  const sx = Math.round(point.sx)
  const sy = Math.round(point.sy)
  const size = 8
  paintPixelRoundedSquare(ctx, sx, sy, size, 1, step, color, hidden ? 1 : 0)
  return { sx, sy, radius: (size * step) / 2 }
}

function drawMap () {
  if (!mapDirty && activeScreen !== 'map') return
  mapDirty = false
  if (activeScreen !== 'map') return

  const ctx = canvas.getContext('2d')
  const width = canvas.width
  const height = canvas.height
  const self = state && state.self
  const origin = worldToScreen(self ? self.x : 0, self ? self.z : 0, self)
  const scale = blockScale()
  const left = (self ? self.x : 0) + (0 - origin.sx) / scale
  const right = (self ? self.x : 0) + (width - origin.sx) / scale
  const top = (self ? self.z : 0) + (0 - origin.sy) / scale
  const bottom = (self ? self.z : 0) + (height - origin.sy) / scale
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = cssColor('--md-sys-color-surface-container-low', '#181d19')
  ctx.fillRect(0, 0, width, height)
  drawBiomes(ctx, self, scale)
  drawTerrain(ctx, self, scale)
  scheduleBiomes({ left, right, top, bottom })
  scheduleTerrain({ left, right, top, bottom })

  const ratio = pixelRatio()
  ctx.lineWidth = ratio
  ctx.strokeStyle = cssColor('--md-sys-color-outline-variant', '#3e4941')
  ctx.globalAlpha = biomeTile ? 0.22 : 0.45
  if (16 * scale >= 4 * ratio) {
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
  }
  ctx.globalAlpha = 1
  drawLoadedChunks(ctx, self, ratio, { left, right, top, bottom })

  const players = (state && state.players) || []
  const occupied = []
  const fontPx = pinFontPx(ratio)
  const north = 'N'
  drawNameplate(
    ctx,
    north,
    Math.round(width / 2 - pinTextWidth(ctx, north, fontPx) / 2),
    Math.round(10 * ratio),
    fontPx,
    occupied
  )

  for (const player of players) {
    if (player.self || !player.hasPosition) continue
    const point = worldToScreen(player.x, player.z, self)
    if (point.sx < -48 || point.sy < -48 || point.sx > width + 48 || point.sy > height + 48) continue
    const pin = drawPlayerPin(ctx, point, player.color, player.hidden, ratio)
    const label = player.hidden ? (player.name || 'Player') + ' hidden' : (player.name || 'Player')
    drawNameplate(ctx, label, pin.sx + pin.radius + fontPx * 0.35, pin.sy - fontPx / 2, fontPx, occupied)
  }

  if (self) {
    const here = worldToScreen(self.x, self.z, self)
    const yaw = (self.yaw * Math.PI) / 180
    const nose = 16 * ratio
    const pin = drawPlayerPin(ctx, here, cssColor('--md-sys-color-primary', '#89d7a6'), false, ratio)
    ctx.lineCap = 'round'
    ctx.strokeStyle = '#141414'
    ctx.lineWidth = Math.max(4, ratio * 3)
    ctx.beginPath()
    ctx.moveTo(pin.sx, pin.sy)
    ctx.lineTo(pin.sx + Math.sin(-yaw) * nose, pin.sy + Math.cos(yaw) * nose)
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = Math.max(2, ratio * 1.5)
    ctx.stroke()
    const you = state && state.username ? state.username : 'You'
    drawNameplate(ctx, you, pin.sx + pin.radius + fontPx * 0.35, pin.sy - fontPx / 2, fontPx, [])
  }
}

function frame () {
  drawMap()
  requestAnimationFrame(frame)
}

new ResizeObserver(resizeMap).observe(mapStage)

function drawLoadedChunks (ctx, self, ratio, view) {
  if (!showSim || !self || !state || state.chunkRadius == null) return
  const radius = state.chunkRadius
  const cx = Math.floor(self.x / 16)
  const cz = Math.floor(self.z / 16)
  // Bedrock ticks a taxicab diamond: |dx| + |dz| <= radius. The corners of the
  // square are outside that area.
  const inside = (dx, dz) => Math.abs(dx) + Math.abs(dz) <= radius
  const grid = []
  const edge = []
  for (let dz = -radius; dz <= radius; dz++) {
    const span = radius - Math.abs(dz)
    for (let dx = -span; dx <= span; dx++) {
      const x0 = (cx + dx) * 16
      const z0 = (cz + dz) * 16
      if (x0 + 16 < view.left || x0 > view.right || z0 + 16 < view.top || z0 > view.bottom) continue
      const x1 = x0 + 16
      const z1 = z0 + 16
      const side = (ndx, ndz, ax, az, bx, bz) => {
        (inside(ndx, ndz) ? grid : edge).push([ax, az, bx, bz])
      }
      side(dx, dz - 1, x0, z0, x1, z0)
      side(dx, dz + 1, x0, z1, x1, z1)
      side(dx - 1, dz, x0, z0, x0, z1)
      side(dx + 1, dz, x1, z0, x1, z1)
    }
  }

  ctx.save()
  strokeWorldLines(ctx, self, grid, Math.max(4, ratio * 3), Math.max(2, ratio * 1.5))
  strokeWorldLines(ctx, self, edge, Math.max(7, ratio * 5), Math.max(4, ratio * 3))
  ctx.restore()
}

function strokeWorldLines (ctx, self, segments, halo, core) {
  if (!segments.length) return
  ctx.beginPath()
  for (const [ax, az, bx, bz] of segments) {
    const from = worldToScreen(ax, az, self)
    const to = worldToScreen(bx, bz, self)
    ctx.moveTo(Math.round(from.sx) + 0.5, Math.round(from.sy) + 0.5)
    ctx.lineTo(Math.round(to.sx) + 0.5, Math.round(to.sy) + 0.5)
  }
  ctx.lineCap = 'square'
  ctx.strokeStyle = '#111111'
  ctx.lineWidth = halo
  ctx.stroke()
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = core
  ctx.stroke()
}

function syncMapToggles () {
  mapSim.setAttribute('aria-pressed', showSim ? 'true' : 'false')
  mapChatToggle.setAttribute('aria-pressed', showChat ? 'true' : 'false')
  renderMapChat()
  mapDirty = true
}

mapSim.addEventListener('click', () => {
  showSim = !showSim
  sessionStorage.setItem(MAP_SIM_KEY, showSim ? '1' : '0')
  syncMapToggles()
})

mapChatToggle.addEventListener('click', () => {
  showChat = !showChat
  sessionStorage.setItem(MAP_CHAT_KEY, showChat ? '1' : '0')
  if (showChat) loadGlyphs()
  syncMapToggles()
})

for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel']) {
  mapChat.addEventListener(type, (event) => event.stopPropagation())
}

syncMapToggles()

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
  if (event.target.closest('.map-tools, .map-chat, button, input, form')) return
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
setInterval(() => {
  if (state && state.status === 'online') renderSession()
}, 1000)
unlock()
