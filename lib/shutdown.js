'use strict'

/**
 * Graceful leave: disconnect packet, no reconnect, then exit.
 */
function attachGracefulShutdown ({
  getClient,
  log = console.log,
  setIntentionalClose,
  clearReconnectTimer,
  onShutdown
}) {
  let exiting = false

  async function shutdown (signal = 'signal') {
    if (exiting) return
    exiting = true
    setIntentionalClose(true)
    clearReconnectTimer()
    log(`Leaving server (${signal})…`)

    const client = getClient()
    if (!client) {
      process.exit(0)
      return
    }

    await new Promise((resolve) => {
      const finish = () => resolve()
      client.once('close', finish)
      setTimeout(finish, 4000)
      try {
        client.disconnect('AFK bot stopped')
      } catch {
        try { client.close() } catch { /* ignore */ }
      }
    })

    log('Goodbye')
    onShutdown?.()
    process.exit(0)
  }

  process.on('SIGINT', () => { shutdown('SIGINT').catch(() => process.exit(1)) })
  process.on('SIGTERM', () => { shutdown('SIGTERM').catch(() => process.exit(1)) })

  return { shutdown }
}

module.exports = { attachGracefulShutdown }
