'use strict'

const Options = require('bedrock-protocol/src/options')

const { Versions } = Options

function normalizeVersion (raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (/^26\./.test(s)) return '1.' + s
  return s
}

function latestSupportedVersion () {
  return Object.keys(Versions).sort(compareSemver).pop()
}

/**
 * Pick a minecraft-data Bedrock version the library can speak.
 * Patch releases (e.g. 1.26.61) often share protocol with the previous entry (1.26.60).
 * Newer releases (e.g. 1.26.70 / 26.70) fall back to the newest supported codec so
 * index.js can override protocolVersion + GameVersion on the wire.
 *
 * @param {string} serverVersion - from server /v1/join, RakNet ping, or VERSION env
 * @param {number} [protocol] - Bedrock protocol number from server
 * @returns {string} supported minecraft version string
 */
function resolveBedrockVersion (serverVersion, protocol) {
  const normalized = normalizeVersion(serverVersion)
  const protocolNum = protocol != null && !Number.isNaN(Number(protocol)) ? Number(protocol) : undefined

  if (!normalized && protocolNum == null) {
    throw new Error('No Bedrock version to resolve (set VERSION or fix server discovery)')
  }

  if (normalized && Versions[normalized]) {
    return normalized
  }

  if (protocolNum != null) {
    const matches = Object.entries(Versions)
      .filter(([, p]) => p === protocolNum)
      .map(([v]) => v)
    if (matches.length) {
      return matches.sort(compareSemver).pop()
    }
  }

  if (normalized) {
    const sameMinor = Object.keys(Versions)
      .filter((v) => v.startsWith(normalized.split('.').slice(0, 2).join('.') + '.'))
      .sort(compareSemver)
    if (sameMinor.length) {
      return sameMinor.pop()
    }
  }

  const latest = latestSupportedVersion()
  if (latest && protocolNum != null && protocolNum > Versions[latest]) {
    return latest
  }

  throw new Error(
    `Unsupported server version ${serverVersion || 'unknown'}` +
    (protocol != null ? ` (protocol ${protocol})` : '') +
    '. Set VERSION= to a supported release (see bedrock-protocol / npm run ping).'
  )
}

function compareSemver (a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

module.exports = { resolveBedrockVersion, supportedVersions: Versions }
