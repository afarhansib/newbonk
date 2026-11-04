'use strict'

/**
 * Real Bedrock clients dismiss the loading UI and mark the local player initialized
 * early in the join flow. bedrock-protocol only sends set_local_player_as_initialized
 * on play_status spawn; some BDS builds (1.26+) may wait for loading_screen + init
 * before simulating movement / damage.
 */
function attachClientReadyHandshake (client, { log = console.log } = {}) {
  if (process.env.CLIENT_READY_HANDSHAKE === 'false') return

  client.once('start_game', (packet) => {
    const runtimeEntityId = packet.runtime_entity_id
    log('Sending client-ready handshake (loading_screen, interact, set_local_player_as_initialized)')

    client.queue('serverbound_loading_screen', { type: 1 })
    client.queue('serverbound_loading_screen', { type: 2 })

    client.queue('interact', {
      action_id: 'mouse_over_entity',
      target_entity_id: 0n,
      has_position: true,
      position: { x: 0, y: 0, z: 0 }
    })

    client.queue('set_local_player_as_initialized', {
      runtime_entity_id: runtimeEntityId
    })
  })
}

module.exports = { attachClientReadyHandshake }
