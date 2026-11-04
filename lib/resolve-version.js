'use strict'

const Options = require('bedrock-protocol/src/options')

const { Versions } = Options

/**
 * Pick a minecraft-data Bedrock version the library can speak.
 * Patch releases (e.g. 1.26.61) often share protocol with the previous entry (1.26.60).
 *
 * @param {string} serverVersion - from server /v1/join or VERSION env
 * @param {number} [protocol] - Bedrock protocol number from server
 * @returns {string} supported minecraft version string
 */
function resolveBedrockVersion (serverVersion, protocol) {
  if (!serverVersion) {
    throw new Error('No Bedrock version to resolve (set VERSION or fix server discovery)')
  }

  if (Versions[serverVersion]) {
    return serverVersion
  }

  const protocolNum = protocol != null ? Number(protocol) : Versions[serverVersion]
  if (protocolNum != null && !Number.isNaN(protocolNum)) {
    const matches = Object.entries(Versions)
      .filter(([, p]) => p === protocolNum)
      .map(([v]) => v)
    if (matches.length) {
      return matches.sort(compareSemver).pop()
    }
  }

  const sameMinor = Object.keys(Versions)
    .filter((v) => v.startsWith(serverVersion.split('.').slice(0, 2).join('.') + '.'))
    .sort(compareSemver)
  if (sameMinor.length) {
    return sameMinor.pop()
  }

  throw new Error(
    `Unsupported server version ${serverVersion}` +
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
