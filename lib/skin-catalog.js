'use strict'

const fs = require('fs')
const path = require('path')
const { prepareSkinForLogin } = require('./skin-login-prep')
const { writeSwapSignal } = require('./skin-swap-signal')

function capturedDir (projectRoot) {
  return path.join(projectRoot, 'data', 'skins', 'captured')
}

function metaFromLoginText (text) {
  const pick = (key) => text.match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`))?.[1]
  const pickBool = (key) => {
    const m = text.match(new RegExp(`"${key}"\\s*:\\s*(true|false)`))
    return m ? m[1] === 'true' : undefined
  }
  const pickNum = (key) => {
    const m = text.match(new RegExp(`"${key}"\\s*:\\s*(\\d+)`))
    return m ? Number(m[1]) : undefined
  }
  return {
    skinId: pick('SkinId') || '',
    personaSkin: pickBool('PersonaSkin'),
    premiumSkin: pickBool('PremiumSkin'),
    width: pickNum('SkinImageWidth'),
    height: pickNum('SkinImageHeight'),
    armSize: pick('ArmSize') || ''
  }
}

function readLoginMeta (loginPath) {
  const stat = fs.statSync(loginPath)
  const text = fs.readFileSync(loginPath, 'utf8')
  return {
    ...metaFromLoginText(text),
    loginPath,
    mtimeMs: stat.mtimeMs,
    sizeBytes: stat.size
  }
}

function listCaptures (projectRoot) {
  const dir = capturedDir(projectRoot)
  if (!fs.existsSync(dir)) return []

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.login.json'))
  const byKey = new Map()

  for (const f of files) {
    const key = f.replace(/\.login\.json$/, '')
    const loginPath = path.join(dir, f)
    let meta
    try {
      meta = readLoginMeta(loginPath)
    } catch {
      continue
    }
    byKey.set(key, {
      key,
      displayName: key.replace(/_/g, ' '),
      loginPath,
      wirePath: path.join(dir, `${key}.skin.json`),
      skinId: meta.skinId,
      personaSkin: meta.personaSkin,
      width: meta.width,
      height: meta.height,
      updatedAt: meta.mtimeMs
    })
  }

  const manifestPath = path.join(dir, 'manifest.json')
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      for (const e of manifest.entries || []) {
        const row = byKey.get(e.key)
        if (!row) continue
        if (e.displayName) row.displayName = e.displayName
        if (e.updatedAt) row.updatedAt = Math.max(row.updatedAt || 0, e.updatedAt)
        if (e.skinId) row.skinId = e.skinId
      }
    } catch (_) { /* ignore */ }
  }

  return [...byKey.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

function resolveCaptureKey (projectRoot, query) {
  const q = (query || '').trim()
  if (!q) return null

  const entries = listCaptures(projectRoot)
  if (q === 'latest' || q === '@latest') {
    return entries[0]?.key || null
  }

  const lower = q.toLowerCase()
  const exact = entries.find((e) => e.key.toLowerCase() === lower)
  if (exact) return exact.key

  const partial = entries.filter((e) =>
    e.key.toLowerCase().includes(lower) ||
    (e.skinId && e.skinId.toLowerCase().includes(lower))
  )
  if (partial.length === 1) return partial[0].key
  if (partial.length > 1) {
    const err = new Error(`Ambiguous skin "${query}": ${partial.map((p) => p.key).join(', ')}`)
    err.matches = partial
    throw err
  }
  return null
}

function activeSkinPath (projectRoot, profile) {
  return path.join(projectRoot, 'data', 'skins', `${profile}.json`)
}

function readActivePointer (projectRoot, profile) {
  const pointerPath = path.join(projectRoot, 'data', 'skins', `${profile}.active.json`)
  if (!fs.existsSync(pointerPath)) return null
  try {
    return JSON.parse(fs.readFileSync(pointerPath, 'utf8'))
  } catch {
    return null
  }
}

function applyCapture (projectRoot, { key, profile, log = console.log }) {
  const entries = listCaptures(projectRoot)
  const entry = entries.find((e) => e.key === key)
  if (!entry || !fs.existsSync(entry.loginPath)) {
    throw new Error(`No capture "${key}" (missing ${entry?.loginPath || 'login file'})`)
  }

  const outDir = path.join(projectRoot, 'data', 'skins')
  fs.mkdirSync(outDir, { recursive: true })
  const dest = activeSkinPath(projectRoot, profile)

  let stored = JSON.parse(fs.readFileSync(entry.loginPath, 'utf8'))
  stored = prepareSkinForLogin(stored, { profile })
  fs.writeFileSync(dest, JSON.stringify(stored, null, 2))

  const pointer = {
    captureKey: key,
    displayName: entry.displayName,
    skinId: entry.skinId,
    appliedAt: new Date().toISOString(),
    source: path.relative(projectRoot, entry.loginPath),
    dest: path.relative(projectRoot, dest)
  }
  fs.writeFileSync(
    path.join(outDir, `${profile}.active.json`),
    JSON.stringify(pointer, null, 2)
  )

  log(`Active skin for ${profile}: ${key}`)
  log(`  → ${dest}`)
  log(`  SkinId: ${entry.skinId}`)
  writeSwapSignal(projectRoot, { profile, key })
  log('Live swap signal sent (SKIN_HOT_SWAP=1). Restart optional.')
  return { dest, pointer, entry }
}

/** Update login JSON + active pointer only (no swap.signal — for in-bot live apply). */
function persistActiveCapture (projectRoot, { key, profile }) {
  const entries = listCaptures(projectRoot)
  const entry = entries.find((e) => e.key === key)
  if (!entry || !fs.existsSync(entry.loginPath)) {
    throw new Error(`No capture "${key}" (missing ${entry?.loginPath || 'login file'})`)
  }

  const outDir = path.join(projectRoot, 'data', 'skins')
  fs.mkdirSync(outDir, { recursive: true })
  const dest = activeSkinPath(projectRoot, profile)

  let stored = JSON.parse(fs.readFileSync(entry.loginPath, 'utf8'))
  stored = prepareSkinForLogin(stored, { profile })
  fs.writeFileSync(dest, JSON.stringify(stored, null, 2))

  const pointer = {
    captureKey: key,
    displayName: entry.displayName,
    skinId: entry.skinId,
    appliedAt: new Date().toISOString(),
    source: path.relative(projectRoot, entry.loginPath),
    dest: path.relative(projectRoot, dest)
  }
  fs.writeFileSync(
    path.join(outDir, `${profile}.active.json`),
    JSON.stringify(pointer, null, 2)
  )
  return { dest, pointer, entry }
}

module.exports = {
  applyCapture,
  persistActiveCapture,
  capturedDir,
  listCaptures,
  readActivePointer,
  resolveCaptureKey,
  activeSkinPath
}
