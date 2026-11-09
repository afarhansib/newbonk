'use strict'

const crypto = require('crypto')

function sendChat (client, message) {
  client.queue('text', {
    needs_translation: false,
    category: 'authored',
    type: 'chat',
    source_name: client.username || '',
    message,
    xuid: '',
    platform_chat_id: '',
    has_filtered_message: false
  })
}

function sendCommand (client, command) {
  const line = command.startsWith('/') ? command : `/${command}`
  client.queue('command_request', {
    command: line,
    origin: {
      type: 'player',
      uuid: crypto.randomUUID(),
      request_id: '',
      player_entity_id: 0n
    },
    internal: false,
    version: 'latest'
  })
}

module.exports = { sendChat, sendCommand }
