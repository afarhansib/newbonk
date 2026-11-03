'use strict'

const fs = require('fs')
const path = require('path')

/**
 * Xbox / Microsoft token cache directory.
 *
 * - AUTH_PROFILE=yotbu  →  data/profiles/yotbu/
 * - PROFILES_FOLDER=... →  exact path (overrides AUTH_PROFILE)
 * - (unset)             →  data/auth-cache/  (legacy default)
 */
function resolveProfilesFolder (projectRoot = path.join(__dirname, '..')) {
  const custom = process.env.PROFILES_FOLDER?.trim()
  if (custom) {
    return path.isAbsolute(custom) ? custom : path.join(projectRoot, custom)
  }

  const profile = process.env.AUTH_PROFILE?.trim()
  if (profile) {
    if (!/^[a-zA-Z0-9._-]+$/.test(profile)) {
      throw new Error('AUTH_PROFILE may only contain letters, numbers, dot, underscore, hyphen')
    }
    return path.join(projectRoot, 'data', 'profiles', profile)
  }

  return path.join(projectRoot, 'data', 'auth-cache')
}

function ensureProfilesFolder (dir) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

module.exports = { resolveProfilesFolder, ensureProfilesFolder }
