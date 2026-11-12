'use strict'

const { parentPort, workerData } = require('worker_threads')

const addon = require(workerData.addonPath)

parentPort.on('message', (req) => {
  try {
    const kind = req.kind || 'sample'
    let buf
    if (kind === 'structures') {
      buf = addon.structures(req.seed, req.dim, req.x, req.z, req.sx, req.sz)
    } else {
      buf = addon.sample(req.seed, req.dim, req.x, req.z, req.sx, req.sz, req.scale, req.y)
    }
    const copy = Buffer.from(buf)
    parentPort.postMessage({ id: req.id, ok: true, buf: copy })
  } catch (err) {
    parentPort.postMessage({ id: req.id, ok: false, error: err.message })
  }
})
