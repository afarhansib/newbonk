'use strict'

const { SignalType } = require('nethernet')
const { attachIdentity } = require('nethernet/src/identity')

const IDP_DOMAIN = 'auth.minecraft.org'

function waitForIce (rtc, signal) {
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      rtc.removeEventListener('icegatheringstatechange', onChange)
      signal.removeEventListener('abort', onAbort)
      if (error) reject(error)
      else resolve()
    }
    const onChange = () => {
      if (rtc.iceGatheringState === 'complete') finish()
    }
    const onAbort = () => finish(signal.reason)
    rtc.addEventListener('icegatheringstatechange', onChange)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    else onChange()
  })
}

/**
 * Route Nethernet WebRTC offers through BDS HTTP signalling (online-mode dedicated servers).
 * @param {import('bedrock-protocol').Client} client
 * @param {string} joinBase e.g. http://host:19214
 */
function attachHttpNethernetSignalling (client, joinBase) {
  const nethernet = client.connection?.nethernet
  if (!nethernet) throw new Error('Client is not using Nethernet transport')

  const controller = new AbortController()
  client.once('close', () => controller.abort(new Error('Client closed')))

  nethernet.signalHandler = (signal) => {
    if (signal.type === SignalType.ConnectRequest) {
      postOffer(signal.data).catch((error) => client.onConnectionError(error))
    }
  }

  async function postOffer (offerSdp) {
    const rtc = nethernet.rtcConnection
    if (!rtc) throw new Error('Nethernet WebRTC not ready')

    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
    await waitForIce(rtc, signal)

    let sdp = rtc.localDescription?.sdp ?? offerSdp
    if (!sdp.startsWith('v=')) throw new Error('Invalid local SDP offer')

    if (client.multiplayerToken && client.ecdhKeyPair?.privateKey) {
      sdp = sdp.split(/\r?\n/).filter((line) => !line.startsWith('a=identity:')).join('\r\n')
      sdp = attachIdentity(sdp, {
        privateKey: client.ecdhKeyPair.privateKey,
        token: client.multiplayerToken,
        domain: IDP_DOMAIN
      })
    }

    const networkId = String(nethernet.networkId)
    const response = await fetch(`${joinBase}/v1/join/${networkId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/sdp' },
      body: sdp,
      signal
    })

    const body = await response.text()
    if (!response.ok) {
      throw new Error(`POST /v1/join/${networkId} HTTP ${response.status}: ${body.slice(0, 200)}`)
    }
    if (!body.startsWith('v=')) {
      throw new Error(`Server rejected offer: ${body.slice(0, 200)}`)
    }

    const answerSdp = body.split(/\r?\n/).filter((line) => !line.startsWith('a=identity:')).join('\r\n')
    signal.throwIfAborted()
    await nethernet.handleAnswer({ data: answerSdp, networkId: nethernet.serverNetworkId })
  }
}

module.exports = { attachHttpNethernetSignalling, waitForIce }
