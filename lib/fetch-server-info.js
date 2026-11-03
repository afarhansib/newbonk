'use strict'

/**
 * Bedrock Dedicated Server (Nethernet) metadata from GET /v1/join
 * @param {string} host
 * @param {number} port
 * @param {number} [timeoutMs]
 */
async function fetchServerInfo (host, port, timeoutMs = 12000) {
  const url = `http://${host}:${port}/v1/join`
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) {
    throw new Error(`GET /v1/join returned HTTP ${res.status}`)
  }
  const info = await res.json()
  if (!info.version) {
    throw new Error('GET /v1/join response missing version')
  }
  return info
}

module.exports = { fetchServerInfo }
