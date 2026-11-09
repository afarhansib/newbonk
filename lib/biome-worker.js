'use strict'

const { parentPort, workerData } = require('worker_threads')

const addon = require(workerData.addonPath)

parentPort.on('message', (req) => {
  try {
    const buf = addon.sample(req.seed, req.dim, req.x, req.z, req.sx, req.sz, req.scale, req.y)
    const copy = Buffer.from(buf)
    parentPort.postMessage({ id: req.id, ok: true, buf: copy })
  } catch (err) {
    parentPort.postMessage({ id: req.id, ok: false, error: err.message })
  }
})
