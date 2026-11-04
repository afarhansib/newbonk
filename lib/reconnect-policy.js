'use strict'

function createReconnectPolicy () {
  const baseMs = Number(process.env.RECONNECT_MS ?? 15000)
  const maxMs = Number(process.env.RECONNECT_MAX_MS ?? 300000)
  const backoff = process.env.RECONNECT_BACKOFF !== 'false'
  const skipConflict = process.env.RECONNECT_SKIP_CONFLICT !== 'false'

  let attempts = 0

  function resetAttempts () {
    attempts = 0
  }

  function nextDelayMs () {
    if (!baseMs) return 0
    if (!backoff) return baseMs
    const exp = Math.min(attempts, 8)
    const delay = baseMs * (2 ** exp)
    return maxMs > 0 ? Math.min(delay, maxMs) : delay
  }

  function recordReconnectScheduled () {
    attempts += 1
  }

  function shouldReconnectAfterKick (packet) {
    const reason = packet?.reason ?? ''
    if (skipConflict && reason === 'server_id_conflict') {
      return {
        ok: false,
        message: 'server_id_conflict — same Xbox account online twice; not auto-reconnecting (set RECONNECT_SKIP_CONFLICT=false to override)'
      }
    }
    return { ok: true }
  }

  return {
    baseMs,
    resetAttempts,
    nextDelayMs,
    recordReconnectScheduled,
    shouldReconnectAfterKick
  }
}

module.exports = { createReconnectPolicy }
