import { createMemo, createSignal, For, Show } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import CardTitle from '../components/CardTitle'
import ChatRow from '../components/ChatRow'
import ItemIcon from '../components/ItemIcon'
import NavIcon from '../components/NavIcon'
import PixelPin from '../components/PixelPin'
import PlayerEffectsStrip from '../components/PlayerEffectsStrip'
import { postJson, sessionText, state } from '../store'
import type { CombatEvent, EntityCategory, InventorySlot, Player, SavedPoint } from '../types'

function formatCombatTime (ms: number) {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  const mon = d.toLocaleString(undefined, { month: 'short' })
  return `${mon} ${d.getDate()}, ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatAgo (ms: number) {
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 60) return `${sec}s ago`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ${min % 60}m ago`
  return `${Math.floor(hr / 24)}d ${hr % 24}h ago`
}

function combatKindLabel (kind: string) {
  if (kind === 'death') return 'DEATH'
  if (kind === 'hurt') return 'HURT'
  if (kind === 'armor_hit') return 'ARMOR'
  if (kind === 'respawn') return 'RESPAWN'
  return kind.toUpperCase()
}

function combatDetail (ev: CombatEvent) {
  const parts: string[] = []
  if (ev.kind === 'death') {
    if (ev.cause && ev.cause !== 'set_health' && ev.cause !== 'unknown') parts.push(ev.cause)
    if (ev.damage != null) parts.push(`-${ev.damage.toFixed(1)} HP`)
  } else if (ev.kind === 'hurt') {
    if (ev.damage != null) parts.push(`-${ev.damage.toFixed(1)} HP`)
    if (ev.hp != null && ev.maxHp != null) parts.push(`→ ${ev.hp.toFixed(1)}/${ev.maxHp}`)
  } else if (ev.kind === 'armor_hit') {
    if (ev.cause) parts.push(ev.cause)
    if (ev.damage != null) parts.push(`dmg ${ev.damage}`)
  } else if (ev.kind === 'respawn') {
    parts.push('Back alive')
  }
  if (ev.nearestMob) {
    parts.push(`${ev.nearestMob}${ev.nearestDist != null ? ` (${ev.nearestDist.toFixed(1)}b)` : ''}`)
  }
  if (ev.x != null && ev.y != null && ev.z != null) {
    parts.push(`${formatDimension(ev.dim || undefined)} (${Math.round(ev.x)}, ${Math.round(ev.y)}, ${Math.round(ev.z)})`)
  } else if (ev.dim) {
    parts.push(formatDimension(ev.dim))
  }
  return parts.join(' · ') || ev.summary || 'Combat event'
}

function formatCoord (value: number) {
  return Number(value).toFixed(1)
}

function formatPoint (point: SavedPoint | null | undefined) {
  if (!point) return 'Not set'
  return `${Math.round(point.x)}, ${Math.round(point.y)}, ${Math.round(point.z)}`
}

function formatDistance (blocks: number | null) {
  if (blocks == null) return 'no position yet'
  if (blocks < 10) return blocks.toFixed(1) + ' blocks'
  return Math.round(blocks) + ' blocks'
}

function formatDimension (dim: string | undefined) {
  if (!dim) return '—'
  if (dim === 'overworld') return 'Overworld'
  if (dim === 'nether') return 'Nether'
  if (dim === 'the_end' || dim === 'end') return 'The End'
  return dim.charAt(0).toUpperCase() + dim.slice(1).replace(/_/g, ' ')
}

function formatGamemode (mode: string | undefined) {
  if (!mode) return '—'
  return mode.charAt(0).toUpperCase() + mode.slice(1)
}

function placeLabel (player: Player) {
  if (player.self) return 'you'
  if (player.hidden) return 'hidden'
  if (!player.hasPosition) return 'on the server'
  if (player.source === 'far') return 'far'
  return 'near'
}

const ENTITY_CATEGORIES: { key: EntityCategory; label: string }[] = [
  { key: 'hostile', label: 'hostile' },
  { key: 'passive', label: 'passive' },
  { key: 'aquatic', label: 'aquatic' },
  { key: 'item', label: 'items' },
  { key: 'other', label: 'other' }
]

type SettingToggleKey = 'antiAfk' | 'autoWalkHome' | 'autoSleep' | 'quietCommands'

const AUTOMATION_TOGGLES: { key: SettingToggleKey; label: string }[] = [
  { key: 'antiAfk', label: 'Anti-AFK' },
  { key: 'autoWalkHome', label: 'Auto-Home' },
  { key: 'autoSleep', label: 'Auto-Sleep' },
  { key: 'quietCommands', label: 'Quiet Cmds' }
]

export default function StatusScreen () {
  const navigate = useNavigate()
  const [controlError, setControlError] = createSignal('')
  const [actionError, setActionError] = createSignal('')
  const [invError, setInvError] = createSignal('')
  const [farmError, setFarmError] = createSignal('')
  const [settingsError, setSettingsError] = createSignal('')
  const [copiedKey, setCopiedKey] = createSignal<'coords' | 'seed' | null>(null)
  const [entityFilter, setEntityFilter] = createSignal<'all' | EntityCategory>('all')
  const [feedTab, setFeedTab] = createSignal<'chat' | 'combat' | 'logs'>('chat')
  const [combatFilter, setCombatFilter] = createSignal<'all' | 'death' | 'hurt'>('all')
  const [dismissedDeathId, setDismissedDeathId] = createSignal<number | null>(null)

  const online = () => state()?.status === 'online'
  const running = () => state()?.control?.desired !== 'stopped'
  const inv = () => state()?.inventory || null
  const heldItem = () => {
    const current = inv()
    if (!current) return null
    return current.hotbar[current.selectedSlot] || null
  }
  const usedSlots = createMemo(() => {
    const current = inv()
    if (!current?.synced) return null
    const all = [...current.hotbar, ...current.inventory]
    const used = all.filter((s) => !s.empty).length
    return { used, total: all.length }
  })

  const health = () => {
    const current = state()
    if (!current || current.health == null) return null
    return Math.max(0, current.health)
  }
  const maxHealth = () => state()?.maxHealth || 20
  const lowHealth = () => {
    const h = health()
    return h != null && h <= Math.min(6, maxHealth() * 0.3)
  }
  const hunger = () => {
    const current = state()
    if (!current || current.hunger == null) return null
    return Math.max(0, Math.round(current.hunger))
  }
  const maxHunger = () => state()?.maxHunger || 20
  const lowHunger = () => {
    const f = hunger()
    return f != null && f <= 6
  }

  const statusTone = () => {
    const snap = state()
    if (!snap) return 'offline'
    if (snap.control?.desired === 'stopped' && snap.status !== 'online') return 'stopped'
    if (snap.status === 'online') return 'online'
    if (snap.status === 'connecting') return 'connecting'
    return 'offline'
  }

  const lastDisconnect = () => {
    const value = state()?.lastDisconnect
    if (!value) return ''
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    return 'Last leave ' + date.toLocaleString(undefined, { hourCycle: 'h23' })
  }

  const botAction = () => state()?.botAction || null
  const hasActiveAction = () => {
    const act = botAction()
    if (!act) return false
    return Boolean(act.follow || act.mining || act.moving || act.sneaking || (act.path && act.path.length))
  }

  const sortedPlayers = createMemo(() => {
    const list = [...(state()?.players || [])]
    list.sort((a, b) => {
      if (a.self !== b.self) return a.self ? -1 : 1
      if (Boolean(a.master) !== Boolean(b.master)) return a.master ? -1 : 1
      if (a.distance == null && b.distance == null) return (a.name || '').localeCompare(b.name || '')
      if (a.distance == null) return 1
      if (b.distance == null) return -1
      return a.distance - b.distance
    })
    return list
  })

  const entityCounts = createMemo(() => {
    const list = state()?.entities || []
    const counts: Record<EntityCategory, number> = {
      hostile: 0,
      passive: 0,
      aquatic: 0,
      item: 0,
      other: 0
    }
    for (const ent of list) {
      counts[ent.category] = (counts[ent.category] || 0) + 1
    }
    return { total: list.length, counts }
  })

  const filteredEntities = createMemo(() => {
    const filter = entityFilter()
    const list = [...(state()?.entities || [])]
    const filtered = filter === 'all' ? list : list.filter((e) => e.category === filter)
    filtered.sort((a, b) => {
      if (a.distance == null && b.distance == null) return 0
      if (a.distance == null) return 1
      if (b.distance == null) return -1
      return a.distance - b.distance
    })
    return filtered.slice(0, 40)
  })

  const recentChat = createMemo(() => {
    const lines = state()?.chat || []
    return lines.slice(-12).reverse()
  })

  const combatEvents = createMemo(() => state()?.combat || [])

  const recentDeaths = createMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    return combatEvents().filter((e) => e.kind === 'death' && e.t >= cutoff)
  })

  const lastDeath = createMemo(() => {
    const d = recentDeaths()[0] || null
    if (!d || d.id === dismissedDeathId()) return null
    return d
  })

  const filteredCombat = createMemo(() => {
    const f = combatFilter()
    const list = combatEvents()
    if (f === 'all') return list
    if (f === 'death') return list.filter((e) => e.kind === 'death')
    return list.filter((e) => e.kind === 'hurt' || e.kind === 'armor_hit')
  })

  function openReplayAt (t: number) {
    navigate(`/map?replayAt=${Math.round(t)}`)
  }

  const recentLogs = createMemo(() => {
    const lines = state()?.logs || []
    const pad = (n: number) => String(n).padStart(2, '0')
    return lines.slice(-150).map((l) => {
      if (!l.at) return l.text
      const d = new Date(l.at)
      if (Number.isNaN(d.getTime())) return l.text
      return `[${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}] ${l.text}`
    }).join('\n')
  })

  const simText = () => {
    const radius = state()?.chunkRadius
    if (radius == null) return '—'
    const despawn = radius >= 6 ? 128 : 44
    return `${radius} chunks (${despawn}b despawn)`
  }

  const farmMaxMobCount = createMemo(() => {
    const mobs = state()?.farm?.mobs || []
    return mobs.reduce((max, m) => Math.max(max, m.count || 0), 0)
  })

  function copyText (key: 'coords' | 'seed', text: string) {
    if (!text) return
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key)
      setTimeout(() => {
        if (copiedKey() === key) setCopiedKey(null)
      }, 1500)
    }).catch(() => {})
  }

  async function control (action: string) {
    setControlError('')
    try {
      await postJson('/api/control', { action })
    } catch (err) {
      setControlError(err instanceof Error ? err.message : 'The bot did not change')
    }
  }

  async function botAct (body: Record<string, unknown>) {
    setActionError('')
    try {
      await postJson('/api/action', body)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed')
    }
  }

  async function toggleSetting (key: SettingToggleKey) {
    setSettingsError('')
    const current = Boolean(state()?.settings?.[key])
    try {
      await postJson('/api/settings', { action: 'patch', [key]: !current })
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Could not update setting')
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
      {/* Column 1: Bot Telemetry, Inventory & Automation */}
      <div class="status-col status-col-primary">
        <Show when={lastDeath()}>
          {(death) => (
            <div class="death-alert-banner" role="alert">
              <div class="death-alert-body">
                <div class="death-alert-head">
                  <span class="combat-badge kind-death">DIED</span>
                  <span class="death-alert-time">{formatAgo(death().t)} · {formatCombatTime(death().t)}</span>
                </div>
                <p class="death-alert-detail">{combatDetail(death())}</p>
              </div>
              <div class="death-alert-actions">
                <button
                  type="button"
                  class="combat-replay-btn primary"
                  onClick={() => openReplayAt(death().t)}
                >
                  <md-icon>play_arrow</md-icon>
                  <span>Watch Replay</span>
                </button>
                <button
                  type="button"
                  class="combat-replay-btn"
                  onClick={() => setFeedTab('combat')}
                >
                  <md-icon>history</md-icon>
                  <span>History</span>
                </button>
                <button
                  type="button"
                  class="death-alert-close"
                  aria-label="Dismiss death alert"
                  onClick={() => setDismissedDeathId(death().id)}
                >
                  <md-icon>close</md-icon>
                </button>
              </div>
            </div>
          )}
        </Show>
        <md-filled-card class="card status-card-you">
          <div class="card-head">
            <h2 class="card-title">You</h2>
            <span class={`bot-status-pill status-${statusTone()}`}>
              <span class="status-dot" />
              {sessionText()}
            </span>
          </div>
          <div class="coord-row">
            <Show
              when={state()?.self}
              fallback={<p class="coords">—</p>}
            >
              {(self) => (
                <>
                  <div class="coord-axes mono">
                    <span><em class="axis-lbl">X</em>{formatCoord(self().x)}</span>
                    <span><em class="axis-lbl">Y</em>{formatCoord(self().y)}</span>
                    <span><em class="axis-lbl">Z</em>{formatCoord(self().z)}</span>
                  </div>
                  <md-icon-button
                    aria-label="Copy coordinates"
                    title="Copy coordinates"
                    onClick={() => copyText('coords', `${Math.round(self().x)} ${Math.round(self().y)} ${Math.round(self().z)}`)}
                  >
                    <NavIcon name={copiedKey() === 'coords' ? 'check' : 'copy'} />
                  </md-icon-button>
                </>
              )}
            </Show>
          </div>
          <p class="muted status-sub">
            {state()?.self
              ? `Yaw ${Math.round(state()!.self!.yaw)}° · Pitch ${Math.round(state()!.self!.pitch)}° · ${state()!.self!.onGround ? 'on ground' : 'in the air'}`
              : 'Waiting for spawn'}
          </p>
          <div class={lowHealth() ? 'health-block health-low' : 'health-block'}>
            <div class="health-row">
              <span class="muted">Health</span>
              <span class="mono">{health() == null ? '—' : `${health()} / ${maxHealth()}`}</span>
            </div>
            <md-linear-progress
              prop:value={health() == null ? 0 : health()!}
              prop:max={maxHealth()}
              aria-label="Health"
            />
          </div>
          <div class={lowHunger() ? 'health-block health-low' : 'health-block'}>
            <div class="health-row">
              <span class="muted">Hunger</span>
              <span class="mono">{hunger() == null ? '—' : `${hunger()} / ${maxHunger()}`}</span>
            </div>
            <md-linear-progress
              prop:value={hunger() == null ? 0 : hunger()!}
              prop:max={maxHunger()}
              aria-label="Hunger"
            />
          </div>

          <Show when={online() && (state()?.effects?.length || 0) > 0}>
            <div class="status-effects-wrap">
              <PlayerEffectsStrip effects={state()?.effects} />
            </div>
          </Show>

          <Show when={online()}>
            <div class="activity-bar">
              <div class="activity-pills">
                <Show when={!hasActiveAction()}>
                  <span class="em-pill muted">Idle</span>
                </Show>
                <Show when={botAction()?.follow}>
                  <span class="em-pill pill-active">Following master</span>
                </Show>
                <Show when={botAction()?.mining}>
                  {(mine) => (
                    <span class="em-pill pill-active">
                      Mining {mine().x}, {mine().y}, {mine().z}
                    </span>
                  )}
                </Show>
                <Show when={botAction()?.path?.length}>
                  <span class="em-pill pill-active">
                    {botAction()!.pathLabel || 'Walking'} ({botAction()!.path.length} steps)
                  </span>
                </Show>
                <Show when={botAction()?.moving && !botAction()?.path?.length}>
                  <span class="em-pill pill-active">Moving</span>
                </Show>
                <Show when={botAction()?.sneaking}>
                  <span class="em-pill pill-active">Sneaking</span>
                </Show>
              </div>
              <Show when={hasActiveAction()}>
                <md-filled-tonal-button onClick={() => botAct({ action: 'stop' })}>
                  <NavIcon name="stop" slot="icon" />
                  Stop action
                </md-filled-tonal-button>
              </Show>
            </div>
            <div class="quick-actions">
              <md-filled-tonal-button
                onClick={() => botAct({ action: 'follow', enabled: !botAction()?.follow })}
              >
                <NavIcon name="follow" slot="icon" />
                {botAction()?.follow ? 'Unfollow' : 'Follow'}
              </md-filled-tonal-button>
              <md-filled-tonal-button
                onClick={() => botAct({ action: 'sneak', enabled: !botAction()?.sneaking })}
              >
                {botAction()?.sneaking ? 'Stand' : 'Sneak'}
              </md-filled-tonal-button>
              <Show when={state()?.settings?.home}>
                <md-filled-tonal-button
                  title={`Go home (${formatPoint(state()?.settings?.home)})`}
                  onClick={() => botAct({ action: 'go_home' })}
                >
                  <NavIcon name="home_pin" slot="icon" />
                  Go home
                </md-filled-tonal-button>
              </Show>
              <md-filled-tonal-button onClick={() => botAct({ action: 'save_home' })}>
                Save home
              </md-filled-tonal-button>
              <Show when={state()?.settings?.bed}>
                <md-filled-tonal-button
                  title={`Tap bed (${formatPoint(state()?.settings?.bed)})`}
                  onClick={() => botAct({ action: 'tap_bed' })}
                >
                  <NavIcon name="bed" slot="icon" />
                  Bed
                </md-filled-tonal-button>
              </Show>
            </div>
          </Show>

          <Show when={lastDisconnect()}><p class="muted status-sub">{lastDisconnect()}</p></Show>
          <div class="row">
            <Show when={!running()}><md-filled-button onClick={() => control('start')}>Start</md-filled-button></Show>
            <Show when={running()}>
              <md-filled-tonal-button onClick={() => control('stop')}>Stop</md-filled-tonal-button>
              <md-filled-tonal-button onClick={() => control('restart')}>Restart</md-filled-tonal-button>
            </Show>
          </div>
          {actionError() && <p class="error">{actionError()}</p>}
          {controlError() && <p class="error">{controlError()}</p>}
        </md-filled-card>

        <md-filled-card class="card status-card-inv">
          <div class="card-head">
            <h2 class="card-title">Inventory</h2>
            <div class="card-head-actions">
              <span class="card-meta habbo-meta">
                {heldItem() && !heldItem()!.empty ? `${heldItem()!.name} ×${heldItem()!.count || 1}` : 'Empty hand'}
              </span>
              <Show when={usedSlots()}>
                {(usage) => <span class="card-meta">{usage().used}/{usage().total}</span>}
              </Show>
              <md-icon-button
                aria-label="Refresh inventory"
                disabled={!online()}
                onClick={() => invAction({ action: 'refresh' })}
              >
                <NavIcon name="refresh" />
              </md-icon-button>
            </div>
          </div>
          <Show
            when={inv()?.synced ? inv() : null}
            fallback={<p class="empty">{online() ? 'Press refresh to sync inventory from the server.' : 'Bot is offline.'}</p>}
          >
            {(data) => (
              <div class="inv-wrap">
                <div class="inv-equip-row">
                  <div>
                    <p class="inv-section-label">Armor</p>
                    <div class="inv-grid inv-armor">
                      <For each={data().armor}>{(slot) => renderSlot(slot, false)}</For>
                    </div>
                  </div>
                  <div>
                    <p class="inv-section-label">Offhand</p>
                    <div class="inv-grid inv-offhand">
                      <For each={data().offhand}>{(slot) => renderSlot(slot, false)}</For>
                    </div>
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

        <md-filled-card class="card status-card-auto">
          <div class="card-head">
            <h2 class="card-title">Automation</h2>
            <span class="card-meta">
              {state()?.settings?.master ? `Master: ${state()!.settings.master}` : 'No master'}
              {state()?.settings?.prefix ? ` · Prefix ${state()!.settings.prefix}` : ''}
            </span>
          </div>
          <div class="toggle-chip-row">
            <For each={AUTOMATION_TOGGLES}>{(item) => {
              const active = () => Boolean(state()?.settings?.[item.key])
              return (
                <button
                  type="button"
                  class={active() ? 'toggle-chip on' : 'toggle-chip'}
                  onClick={() => toggleSetting(item.key)}
                >
                  <span class="toggle-chip-dot" />
                  {item.label}
                </button>
              )
            }}</For>
          </div>
          {settingsError() && <p class="error">{settingsError()}</p>}
        </md-filled-card>
      </div>

      {/* Column 2: World, Farm & Live Feed */}
      <div class="status-col status-col-secondary">
        <md-filled-card class="card status-card-world">
          <CardTitle title="World" />
          <dl class="facts">
            <div><dt>Dimension</dt><dd>{formatDimension(state()?.dimension)}</dd></div>
            <div><dt>Game mode</dt><dd>{formatGamemode(state()?.gamemode)}</dd></div>
            <div><dt>Server</dt><dd class="mono">{state()?.host ? state()!.host + ':' + state()!.port : '—'}</dd></div>
            <div>
              <dt>Seed</dt>
              <dd class="fact-copy">
                <span class="mono">{state()?.seed || '—'}</span>
                <Show when={state()?.seed}>
                  <button
                    type="button"
                    class="inline-copy-btn"
                    aria-label="Copy seed"
                    title="Copy seed"
                    onClick={() => copyText('seed', state()!.seed!)}
                  >
                    <NavIcon name={copiedKey() === 'seed' ? 'check' : 'copy'} />
                  </button>
                </Show>
              </dd>
            </div>
            <div><dt>Sim distance</dt><dd>{simText()}</dd></div>
            <div><dt>Home</dt><dd class="mono">{formatPoint(state()?.settings?.home)}</dd></div>
            <div><dt>Bed</dt><dd class="mono">{formatPoint(state()?.settings?.bed)}</dd></div>
          </dl>
        </md-filled-card>

        <md-filled-card class="card status-card-farm">
          <div class="card-head">
            <h2 class="card-title">Farm</h2>
            <div class="card-head-actions">
              <md-filled-tonal-button
                disabled={!state()?.farm?.total}
                onClick={resetFarm}
              >
                Reset
              </md-filled-tonal-button>
            </div>
          </div>
          <div class="kpi-row">
            <div class="kpi">
              <span class="kpi-val">{state()?.farm?.total || 0}</span>
              <span class="kpi-lbl">Total kills</span>
            </div>
            <div class="kpi">
              <span class="kpi-val">{state()?.farm?.perMin || 0}</span>
              <span class="kpi-lbl">Per min</span>
            </div>
            <div class="kpi">
              <span class="kpi-val">{state()?.farm?.perHour || 0}</span>
              <span class="kpi-lbl">Per hour</span>
            </div>
          </div>
          <Show when={!state()?.farm?.mobs?.length}><p class="empty">No mobs have died in view yet.</p></Show>
          <div class="farm-mob-list">
            <For each={state()?.farm?.mobs || []}>{(mob) => {
              const pct = () => farmMaxMobCount() > 0 ? Math.round((mob.count / farmMaxMobCount()) * 100) : 0
              return (
                <div class="farm-mob-row">
                  <span class="farm-mob-name">{mob.name || mob.type || 'Unknown'}</span>
                  <div class="bar-track">
                    <div class="bar-fill" style={{ width: `${pct()}%` }} />
                  </div>
                  <span class="farm-mob-count mono">{mob.count}</span>
                </div>
              )
            }}</For>
          </div>
          <Show when={state()?.farm?.since && state()?.farm?.total}>
            <p class="muted status-sub">Since {new Date(state()!.farm.since!).toLocaleString(undefined, { hourCycle: 'h23' })}</p>
          </Show>
          {farmError() && <p class="error">{farmError()}</p>}
        </md-filled-card>
      </div>

      {/* Column 3: Players & Nearby Entities */}
      <div class="status-col status-col-radar">
        <md-filled-card class="card status-card-players">
          <CardTitle title="Players" meta={sortedPlayers().length} />
          <Show when={!sortedPlayers().length}><p class="empty">Nobody else is on the player list yet.</p></Show>
          <div class="card-scroll-list">
            <md-list class="dense-list">
              <For each={sortedPlayers()}>{(player) => (
                <md-list-item>
                  <span slot="start" class="pixel-pin-slot">
                    <PixelPin
                      color={player.self ? 'var(--md-sys-color-primary)' : (player.color || '#89d7a6')}
                      hidden={player.hidden}
                      label={player.name || 'Player'}
                    />
                  </span>
                  <div slot="headline" class="player-headline">
                    <span>{player.name || 'Player'}</span>
                    <Show when={player.self}><span class="player-badge self">you</span></Show>
                    <Show when={player.master}><span class="player-badge master">master</span></Show>
                  </div>
                  <div slot="supporting-text">
                    {formatDistance(player.distance) + ' · ' + placeLabel(player)}
                    {player.hasPosition ? ` · (${Math.round(player.x)}, ${Math.round(player.y)}, ${Math.round(player.z)})` : ''}
                  </div>
                  <Show when={online() && !player.self && player.hasPosition}>
                    <md-icon-button
                      slot="end"
                      aria-label={`Look at ${player.name || 'player'}`}
                      title={`Look at ${player.name || 'player'}`}
                      onClick={() => botAct({ action: 'look_at', x: player.x, y: player.y + 1.6, z: player.z })}
                    >
                      <NavIcon name="pov" />
                    </md-icon-button>
                  </Show>
                </md-list-item>
              )}</For>
            </md-list>
          </div>
        </md-filled-card>

        <md-filled-card class="card status-card-entities">
          <CardTitle title="Nearby Entities" meta={entityCounts().total} />
          <Show
            when={online() && entityCounts().total > 0}
            fallback={<p class="empty">{online() ? 'No entities in view.' : 'Bot is offline.'}</p>}
          >
            <div class="filter-chip-row">
              <button
                type="button"
                class={entityFilter() === 'all' ? 'filter-chip active' : 'filter-chip'}
                onClick={() => setEntityFilter('all')}
              >
                All ({entityCounts().total})
              </button>
              <For each={ENTITY_CATEGORIES.filter((c) => entityCounts().counts[c.key] > 0)}>
                {(cat) => (
                  <button
                    type="button"
                    class={entityFilter() === cat.key ? 'filter-chip active' : 'filter-chip'}
                    onClick={() => setEntityFilter(cat.key)}
                  >
                    {entityCounts().counts[cat.key]} {cat.label}
                  </button>
                )}
              </For>
            </div>
            <div class="card-scroll-list">
              <md-list class="dense-list">
                <For each={filteredEntities()}>{(ent) => (
                  <md-list-item>
                    <div slot="headline" class="player-headline">
                      <span>{ent.nametag || ent.name || ent.type}</span>
                      <span class="player-badge">{ent.category}</span>
                    </div>
                    <div slot="supporting-text">
                      {formatDistance(ent.distance)} · ({Math.round(ent.x)}, {Math.round(ent.y)}, {Math.round(ent.z)})
                    </div>
                    <md-icon-button
                      slot="end"
                      aria-label={`Look at ${ent.name || ent.type}`}
                      title={`Look at ${ent.name || ent.type}`}
                      onClick={() => botAct({ action: 'look_at', x: ent.x, y: ent.y + 0.8, z: ent.z })}
                    >
                      <NavIcon name="pov" />
                    </md-icon-button>
                  </md-list-item>
                )}</For>
              </md-list>
            </div>
          </Show>
        </md-filled-card>
      </div>

      {/* Column 4 (2K) / Flows into Col 2 on smaller screens: Live Feed */}
      <div class="status-col status-col-feed">
        <md-filled-card class="card status-card-feed">
          <div class="card-head">
            <h2 class="card-title">Live Feed</h2>
            <div class="card-head-actions">
              <div class="seg-tabs">
                <button
                  type="button"
                  class={feedTab() === 'chat' ? 'seg-tab active' : 'seg-tab'}
                  onClick={() => setFeedTab('chat')}
                >
                  Chat
                </button>
                <button
                  type="button"
                  class={feedTab() === 'combat' ? 'seg-tab active' : 'seg-tab'}
                  onClick={() => setFeedTab('combat')}
                >
                  Combat
                  <Show when={recentDeaths().length > 0}>
                    <span class="seg-tab-badge">{recentDeaths().length}</span>
                  </Show>
                </button>
                <button
                  type="button"
                  class={feedTab() === 'logs' ? 'seg-tab active' : 'seg-tab'}
                  onClick={() => setFeedTab('logs')}
                >
                  Logs
                </button>
              </div>
              <md-icon-button
                aria-label="Open full chat"
                title="Open full chat"
                onClick={() => navigate('/chat')}
              >
                <NavIcon name="arrow" />
              </md-icon-button>
            </div>
          </div>
          <Show when={feedTab() === 'chat'}>
            <Show
              when={recentChat().length}
              fallback={<p class="empty">No recent chat messages.</p>}
            >
              <ul class="mini-chat-list">
                <For each={recentChat()}>{(line) => <ChatRow line={line} />}</For>
              </ul>
            </Show>
          </Show>
          <Show when={feedTab() === 'combat'}>
            <div class="filter-chip-row combat-filter-row">
              <button
                type="button"
                class={combatFilter() === 'all' ? 'filter-chip active' : 'filter-chip'}
                onClick={() => setCombatFilter('all')}
              >
                All ({combatEvents().length})
              </button>
              <button
                type="button"
                class={combatFilter() === 'death' ? 'filter-chip active' : 'filter-chip'}
                onClick={() => setCombatFilter('death')}
              >
                Deaths ({combatEvents().filter((e) => e.kind === 'death').length})
              </button>
              <button
                type="button"
                class={combatFilter() === 'hurt' ? 'filter-chip active' : 'filter-chip'}
                onClick={() => setCombatFilter('hurt')}
              >
                Hurt ({combatEvents().filter((e) => e.kind === 'hurt' || e.kind === 'armor_hit').length})
              </button>
            </div>
            <Show
              when={filteredCombat().length}
              fallback={<p class="empty">No combat or death events recorded yet.</p>}
            >
              <div class="combat-list">
                <For each={filteredCombat()}>{(ev) => (
                  <div class={`combat-row kind-${ev.kind}`}>
                    <div class="combat-row-top">
                      <span class={`combat-badge kind-${ev.kind}`}>{combatKindLabel(ev.kind)}</span>
                      <span class="combat-time" title={formatCombatTime(ev.t)}>
                        {formatCombatTime(ev.t)} ({formatAgo(ev.t)})
                      </span>
                      <button
                        type="button"
                        class="combat-replay-btn"
                        title="Open 3D Entity Replay at this exact moment"
                        onClick={() => openReplayAt(ev.t)}
                      >
                        <md-icon>play_arrow</md-icon>
                        <span>Replay</span>
                      </button>
                    </div>
                    <div class="combat-row-detail">{combatDetail(ev)}</div>
                  </div>
                )}</For>
              </div>
            </Show>
          </Show>
          <Show when={feedTab() === 'logs'}>
            <pre class="control-log mini-log">{recentLogs() || 'Waiting for logs...'}</pre>
          </Show>
        </md-filled-card>
      </div>
    </div>
  )
}
