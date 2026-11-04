'use strict'

/**
 * Reconnect if the session goes silent (no server/client activity touches).
 */
function createWatchdog ({ log = console.log, intervalMs, onStale }) {
  const watchdogMs = Math.max(0, Number(intervalMs ?? process.env.WATCHDOG_MS ?? 600000) || 0)
  let lastActivityAt = Date.now()
  let timer = null

  function touch () {
    lastActivityAt = Date.now()
  }

  function start () {
    if (!watchdogMs || !onStale) return
    stop()
    const pollMs = Math.min(Math.max(watchdogMs / 4, 15000), 120000)
    log(`Watchdog: reconnect if idle ${watchdogMs}ms (check every ${pollMs}ms)`)
    timer = setInterval(() => {
      const idle = Date.now() - lastActivityAt
      if (idle >= watchdogMs) {
        log(`WATCHDOG stale ${Math.round(idle / 1000)}s — forcing reconnect`)
        touch()
        onStale('watchdog')
      }
    }, pollMs)
    touch()
  }

  function stop () {
    if (timer) clearInterval(timer)
    timer = null
  }

  return { touch, start, stop, watchdogMs }
}

module.exports = { createWatchdog }
