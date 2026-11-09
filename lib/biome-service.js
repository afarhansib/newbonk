'use strict'

const fs = require('fs')
const path = require('path')
const { Worker } = require('worker_threads')

const Y_SURFACE = 63

function dimensionId (name) {
  if (name === 'nether') return -1
  if (name === 'end') return 1
  return 0
}

/**
 * One cubiomes generator on a worker thread, so a map request cannot stall
 * the bot's player_auth_input loop.
 */
function createBiomeService (projectRoot, log = console.log) {
  const addonPath = path.join(projectRoot, 'build', 'biome.node')
  if (!fs.existsSync(addonPath)) {
    log('Biome map off — build it with scripts/build-biome.sh')
    return null
  }

  const worker = new Worker(path.join(__dirname, 'biome-worker.js'), {
    workerData: { addonPath }
  })
  let seq = 0
  let pending = null
  let queued = null

  worker.on('error', (err) => {
    log('Biome worker error:', err.message)
  })
  worker.on('exit', (code) => {
    if (code) log('Biome worker exited', code)
  })

  function settle (job, message) {
    if (!message.ok) job.reject(new Error(message.error || 'biome sample failed'))
    else job.resolve(Buffer.from(message.buf))
  }

  worker.on('message', (message) => {
    const job = pending
    pending = null
    if (job && job.id === message.id) settle(job, message)
    else if (job) job.reject(new Error('stale biome sample'))
    if (queued) {
      const next = queued
      queued = null
      dispatch(next)
    }
  })

  function dispatch (job) {
    pending = job
    worker.postMessage(job.req)
  }

  function sample (req) {
    const id = ++seq
    const jobReq = { ...req, id, y: req.y ?? Y_SURFACE }
    return new Promise((resolve, reject) => {
      const job = { id, req: jobReq, resolve, reject }
      if (pending) {
        if (queued) queued.reject(new Error('superseded'))
        queued = job
      } else {
        dispatch(job)
      }
    })
  }

  function close () {
    worker.terminate().catch(() => {})
  }

  log('Biome map ready (Bedrock 26.60 surface)')
  return { sample, close, dimensionId }
}

module.exports = { createBiomeService, dimensionId }
