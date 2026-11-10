import { createEffect, createSignal, For, Show } from 'solid-js'
import { postJson, sessionText, state } from '../store'
import type { Player } from '../types'

function formatCoord (value: number) {
  return Number(value).toFixed(1)
}

function formatDistance (blocks: number | null) {
  if (blocks == null) return 'no position yet'
  if (blocks < 10) return blocks.toFixed(1) + ' blocks'
  return Math.round(blocks) + ' blocks'
}

function placeLabel (player: Player) {
  if (player.self) return 'you'
  if (player.hidden) return 'hidden'
  if (!player.hasPosition) return 'on the server'
  if (player.source === 'far') return 'far'
  return 'near'
}

function commandSummary () {
  const settings = state()?.settings
  if (!settings?.master) return 'No master yet. Prefix ' + (settings?.prefix || '!')
  const how = settings.chatName ? 'chat name saved' : settings.linked ? 'Xbox id saved' : 'name match'
  return settings.master + ' · ' + how + ' · prefix ' + (settings.prefix || '!')
}

export default function StatusScreen () {
  const [master, setMaster] = createSignal('')
  const [prefix, setPrefix] = createSignal('!')
  const [error, setError] = createSignal('')
  const [controlError, setControlError] = createSignal('')
  let shownMaster = ''
  let shownPrefix = '!'

  createEffect(() => {
    const settings = state()?.settings
    if (!settings) return
    const active = document.activeElement?.tagName === 'MD-OUTLINED-TEXT-FIELD'
    if (active) return
    if (shownMaster !== (settings.master || '')) {
      shownMaster = settings.master || ''
      setMaster(shownMaster)
    }
    if (shownPrefix !== (settings.prefix || '!')) {
      shownPrefix = settings.prefix || '!'
      setPrefix(shownPrefix)
    }
  })

  const running = () => state()?.control?.desired !== 'stopped'
  const health = () => {
    const current = state()
    if (!current || current.health == null) return null
    return Math.max(0, current.health)
  }
  const maxHealth = () => state()?.maxHealth || 20
  const lastDisconnect = () => {
    const value = state()?.lastDisconnect
    if (!value) return ''
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    return 'Last leave ' + date.toLocaleString(undefined, { hourCycle: 'h23' })
  }

  async function control (action: string) {
    setControlError('')
    try {
      await postJson('/api/control', { action })
    } catch (err) {
      setControlError(err instanceof Error ? err.message : 'The bot did not change')
    }
  }

  async function save (event: Event) {
    event.preventDefault()
    setError('')
    try {
      await postJson('/api/settings', { action: 'save', master: master().trim(), prefix: prefix().trim() })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The setting did not save')
    }
  }

  async function setPlayer (player: Player) {
    setError('')
    try {
      await postJson('/api/settings', player.master ? { action: 'clear-master' } : { action: 'master', id: player.id })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The setting did not save')
    }
  }

  return (
    <div class="status-screen">
      <div class="card-grid">
        <md-filled-card class="card">
          <p class="card-label">You</p>
          <p class="coords">{state()?.self ? formatCoord(state()!.self!.x) + '  ' + formatCoord(state()!.self!.y) + '  ' + formatCoord(state()!.self!.z) : '—'}</p>
          <p class="muted">{state()?.self ? 'Yaw ' + Math.round(state()!.self!.yaw) + '° · ' + (state()!.self!.onGround ? 'on ground' : 'in the air') : 'Waiting for spawn'}</p>
          <md-linear-progress
            prop:value={health() == null ? 0 : health()!}
            prop:max={maxHealth()}
            aria-label="Health"
          />
          <p>{health() == null ? 'Health —' : 'Health ' + health() + ' / ' + maxHealth()}</p>
          <p class="muted">{sessionText()}</p>
          <Show when={lastDisconnect()}><p class="muted">{lastDisconnect()}</p></Show>
          <div class="row">
            <Show when={!running()}><md-filled-button onClick={() => control('start')}>Start</md-filled-button></Show>
            <Show when={running()}>
              <md-filled-tonal-button onClick={() => control('stop')}>Stop</md-filled-tonal-button>
              <md-filled-tonal-button onClick={() => control('restart')}>Restart</md-filled-tonal-button>
            </Show>
          </div>
          {controlError() && <p class="error">{controlError()}</p>}
        </md-filled-card>
        <md-filled-card class="card">
          <p class="card-label">World</p>
          <dl class="facts">
            <div><dt>Dimension</dt><dd>{state()?.dimension || '—'}</dd></div>
            <div><dt>Game mode</dt><dd>{state()?.gamemode || '—'}</dd></div>
            <div><dt>Seed</dt><dd class="mono">{state()?.seed || '—'}</dd></div>
            <div><dt>Server</dt><dd class="mono">{state()?.host ? state()!.host + ':' + state()!.port : '—'}</dd></div>
          </dl>
        </md-filled-card>
      </div>
      <md-filled-card class="card">
        <p class="card-label">Log</p>
        <pre class="control-log">{state()?.logs?.length ? state()!.logs.map((line) => line.text).join('\n') : 'Waiting for the bot.'}</pre>
      </md-filled-card>
      <md-filled-card class="card">
        <div class="card-head"><p class="card-label">Farm</p><p class="muted">{state()?.farm?.total || 0}</p></div>
        <Show when={!state()?.farm?.mobs?.length}><p class="empty">No mobs have died in view yet.</p></Show>
        <md-list>
          <For each={state()?.farm?.mobs || []}>{(mob) => (
            <md-list-item>
              <div slot="headline">{mob.name || mob.type || 'Unknown'}</div>
              <div slot="trailing-supporting-text">{mob.count}</div>
            </md-list-item>
          )}</For>
        </md-list>
        <Show when={state()?.farm?.since && state()?.farm?.total}>
          <p class="muted">Since {new Date(state()!.farm.since!).toLocaleString(undefined, { hourCycle: 'h23' })}</p>
        </Show>
      </md-filled-card>
      <md-filled-card class="card">
        <p class="card-label">Commands</p>
        <p class="muted">{commandSummary()}</p>
        <form class="command-form" onSubmit={save}>
          <md-outlined-text-field label="Master gamertag" value={master()} onInput={(event) => setMaster((event.currentTarget as HTMLInputElement).value)} />
          <md-outlined-text-field label="Prefix" value={prefix()} onInput={(event) => setPrefix((event.currentTarget as HTMLInputElement).value)} />
          <md-filled-tonal-button type="submit">Save</md-filled-tonal-button>
        </form>
        {error() && <p class="error">{error()}</p>}
        <p class="empty">Set master on a player. A typed gamertag still matches servers that show it. When chat uses a nickname or badge, the bot learns that from the player's name tag.</p>
      </md-filled-card>
      <md-filled-card class="card">
        <div class="card-head"><p class="card-label">Players</p><p class="muted">{state()?.players?.length || 0}</p></div>
        <Show when={!state()?.players?.length}><p class="empty">Nobody else is on the player list yet.</p></Show>
        <md-list>
          <For each={state()?.players || []}>{(player) => (
            <md-list-item>
              <span
                slot="start"
                class="avatar"
                style={{ background: player.self ? 'var(--md-sys-color-primary)' : (player.color || '#89d7a6') }}
              >
                {(player.name || '?').slice(0, 1).toUpperCase()}
              </span>
              <div slot="headline">{player.name || 'Player'}</div>
              <div slot="supporting-text">{formatDistance(player.distance)}</div>
              <div slot="end" class="person-actions">
                <md-assist-chip>{player.master ? 'master · ' + placeLabel(player) : placeLabel(player)}</md-assist-chip>
                <Show when={!player.self}>
                  <md-filled-tonal-button onClick={() => setPlayer(player)}>{player.master ? 'Clear' : 'Set master'}</md-filled-tonal-button>
                </Show>
              </div>
            </md-list-item>
          )}</For>
        </md-list>
      </md-filled-card>
    </div>
  )
}
