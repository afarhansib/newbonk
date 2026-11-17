import { createSignal, For, Show } from 'solid-js'
import CardTitle from '../components/CardTitle'
import ItemIcon from '../components/ItemIcon'
import NavIcon from '../components/NavIcon'
import PixelPin from '../components/PixelPin'
import { postJson, sessionText, state } from '../store'
import type { InventorySlot, Player } from '../types'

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

export default function StatusScreen () {
  const [controlError, setControlError] = createSignal('')
  const [invError, setInvError] = createSignal('')
  const [farmError, setFarmError] = createSignal('')

  const running = () => state()?.control?.desired !== 'stopped'
  const inv = () => state()?.inventory || null
  const heldItem = () => {
    const current = inv()
    if (!current) return null
    return current.hotbar[current.selectedSlot] || null
  }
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

  async function invAction (body: Record<string, unknown>) {
    setInvError('')
    try {
      await postJson('/api/inventory', body)
    } catch (err) {
      setInvError(err instanceof Error ? err.message : 'Inventory update failed')
    }
  }

  async function resetFarm () {
    setFarmError('')
    try {
      await postJson('/api/action', { action: 'reset_farm' })
    } catch (err) {
      setFarmError(err instanceof Error ? err.message : 'Could not reset farm tally')
    }
  }

  function renderSlot (slot: InventorySlot, active: boolean, onClick?: () => void) {
    const label = slot.empty
      ? `Empty slot ${slot.slot}`
      : `${slot.name || 'Item'}${(slot.count || 1) > 1 ? ` ×${slot.count}` : ''}`
    return (
      <button
        type="button"
        class={active ? 'inv-slot active' : 'inv-slot'}
        aria-label={label}
        disabled={slot.empty && !onClick}
        onClick={onClick}
      >
        <Show when={!slot.empty}>
          <ItemIcon rawName={slot.rawName} name={slot.name} size={26} />
          <Show when={(slot.count || 1) > 1}>
            <span class="inv-count">{slot.count}</span>
          </Show>
        </Show>
        <span class="inv-tooltip" role="tooltip">{label}</span>
      </button>
    )
  }

  return (
    <div class="status-screen">
      <div class="card-grid">
        <md-filled-card class="card">
          <CardTitle title="You" />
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
          <CardTitle title="World" />
          <dl class="facts">
            <div><dt>Dimension</dt><dd>{state()?.dimension || '—'}</dd></div>
            <div><dt>Game mode</dt><dd>{state()?.gamemode || '—'}</dd></div>
            <div><dt>Seed</dt><dd class="mono">{state()?.seed || '—'}</dd></div>
            <div><dt>Server</dt><dd class="mono">{state()?.host ? state()!.host + ':' + state()!.port : '—'}</dd></div>
          </dl>
        </md-filled-card>
      </div>
      <md-filled-card class="card">
        <CardTitle title="Players" meta={state()?.players?.length || 0} />
        <Show when={!state()?.players?.length}><p class="empty">Nobody else is on the player list yet.</p></Show>
        <md-list class="dense-list">
          <For each={state()?.players || []}>{(player) => (
            <md-list-item>
              <span slot="start" class="pixel-pin-slot">
                <PixelPin
                  color={player.self ? 'var(--md-sys-color-primary)' : (player.color || '#89d7a6')}
                  hidden={player.hidden}
                  label={player.name || 'Player'}
                />
              </span>
              <div slot="headline">{player.name || 'Player'}</div>
              <div slot="supporting-text">{formatDistance(player.distance) + ' · ' + placeLabel(player)}</div>
              <Show when={player.master}>
                <div slot="trailing-supporting-text">master</div>
              </Show>
            </md-list-item>
          )}</For>
        </md-list>
      </md-filled-card>
      <md-filled-card class="card">
        <div class="card-head">
          <h2 class="card-title">Inventory</h2>
          <div class="card-head-actions">
            <span class="card-meta habbo-meta">
              {heldItem() && !heldItem()!.empty ? `${heldItem()!.name} ×${heldItem()!.count || 1}` : 'Empty hand'}
            </span>
            <md-icon-button
              aria-label="Refresh inventory"
              disabled={state()?.status !== 'online'}
              onClick={() => invAction({ action: 'refresh' })}
            >
              <NavIcon name="refresh" />
            </md-icon-button>
          </div>
        </div>
        <Show
          when={inv()?.synced ? inv() : null}
          fallback={<p class="empty">{state()?.status === 'online' ? 'Press refresh to sync inventory from the server.' : 'Bot is offline.'}</p>}
        >
          {(data) => (
            <div class="inv-wrap">
              <div class="inv-equip-row">
                <div class="inv-grid inv-armor">
                  <For each={data().armor}>{(slot) => renderSlot(slot, false)}</For>
                </div>
                <div class="inv-grid inv-offhand">
                  <For each={data().offhand}>{(slot) => renderSlot(slot, false)}</For>
                </div>
              </div>
              <p class="inv-section-label">Hotbar (tap to hold)</p>
              <div class="inv-grid inv-hotbar">
                <For each={data().hotbar}>
                  {(slot) => renderSlot(slot, slot.slot === data().selectedSlot, () => invAction({ action: 'select', slot: slot.slot }))}
                </For>
              </div>
              <p class="inv-section-label">Bag (tap item to swap to hand)</p>
              <div class="inv-grid inv-bag">
                <For each={data().inventory}>
                  {(slot) => renderSlot(slot, false, slot.empty ? undefined : () => invAction({ action: 'equip', slot: slot.slot }))}
                </For>
              </div>
            </div>
          )}
        </Show>
        {invError() && <p class="error">{invError()}</p>}
      </md-filled-card>
      <md-filled-card class="card">
        <div class="card-head">
          <h2 class="card-title">Farm</h2>
          <div class="card-head-actions">
            <span class="card-meta">
              {`${state()?.farm?.total || 0} · ${state()?.farm?.perMin || 0}/m · ${state()?.farm?.perHour || 0}/h`}
            </span>
            <md-filled-tonal-button onClick={resetFarm}>Reset</md-filled-tonal-button>
          </div>
        </div>
        <Show when={!state()?.farm?.mobs?.length}><p class="empty">No mobs have died in view yet.</p></Show>
        <md-list class="dense-list">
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
        {farmError() && <p class="error">{farmError()}</p>}
      </md-filled-card>
    </div>
  )
}
