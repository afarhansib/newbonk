import { createEffect, createSignal, For, onMount, Show } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import '@material/web/dialog/dialog.js'
import '@material/web/button/text-button.js'
import '@material/web/switch/switch.js'
import { api } from '../api'
import AboutDialog from '../components/AboutDialog'
import CardTitle from '../components/CardTitle'
import { submitFormOnEnter } from '../form-enter'
import { pixelChat, setPixelChat, setThemeMode, themeMode, type ThemeMode } from '../prefs'
import { postJson, state, token } from '../store'

interface ServerProfile {
  id: string
  name: string
  host: string
  port: number
  transport: 'nethernet' | 'raknet'
  offline: boolean
}

interface AccountProfile {
  id: string
  username: string
  authProfile: string
}

interface ProfilesState {
  servers: ServerProfile[]
  accounts: AccountProfile[]
  activeServerId: string
  activeAccountId: string
}

function commandSummary () {
  const settings = state()?.settings
  if (!settings?.master) return 'No master yet. Prefix ' + (settings?.prefix || '!')
  const how = settings.chatName ? 'chat name saved' : settings.linked ? 'Xbox id saved' : 'name match'
  return settings.master + ' · ' + how + ' · prefix ' + (settings.prefix || '!')
}

export default function SettingsScreen () {
  const navigate = useNavigate()
  const [master, setMaster] = createSignal('')
  const [prefix, setPrefix] = createSignal('!')
  const [error, setError] = createSignal('')
  const [aboutOpen, setAboutOpen] = createSignal(false)
  const [profiles, setProfiles] = createSignal<ProfilesState | null>(null)
  const [selServer, setSelServer] = createSignal('')
  const [selAccount, setSelAccount] = createSignal('')
  const [profBusy, setProfBusy] = createSignal(false)
  const [profMsg, setProfMsg] = createSignal('')
  const [newSrvName, setNewSrvName] = createSignal('')
  const [newSrvHost, setNewSrvHost] = createSignal('')
  const [newSrvPort, setNewSrvPort] = createSignal('19132')
  const [newSrvTransport, setNewSrvTransport] = createSignal<'nethernet' | 'raknet'>('nethernet')
  const [newAccName, setNewAccName] = createSignal('')
  const [addServerOpen, setAddServerOpen] = createSignal(false)
  const [addAccountOpen, setAddAccountOpen] = createSignal(false)
  let shownMaster = ''
  let shownPrefix = '!'

  async function loadProfiles () {
    try {
      const res = await api<ProfilesState>(token(), '/api/profiles')
      setProfiles(res)
      setSelServer(res.activeServerId)
      setSelAccount(res.activeAccountId)
    } catch { /* ignore */ }
  }

  onMount(() => { void loadProfiles() })

  async function profileAction (body: Record<string, unknown>, okText: string) {
    setProfBusy(true)
    setProfMsg('')
    try {
      const res = await postJson('/api/profiles', body) as ProfilesState
      setProfiles(res)
      setSelServer(res.activeServerId)
      setSelAccount(res.activeAccountId)
      setProfMsg(okText)
    } catch (err) {
      setProfMsg(err instanceof Error ? err.message : 'Profile update failed')
    } finally {
      setProfBusy(false)
    }
  }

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

  async function save (event: Event) {
    event.preventDefault()
    setError('')
    try {
      await postJson('/api/settings', { action: 'save', master: master().trim(), prefix: prefix().trim() })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The setting did not save')
    }
  }

  async function patchBehavior (key: 'quietCommands' | 'antiAfk' | 'autoWalkHome' | 'autoSleep' | 'autoEat' | 'autoFlush', value: boolean) {
    setError('')
    try {
      await postJson('/api/settings', { action: 'patch', [key]: value })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The setting did not save')
    }
  }

  async function patchFlushNum (key: 'flushStaleSec' | 'flushMinMobs' | 'flushCooldownMin', raw: string) {
    const n = Math.round(Number(raw))
    if (!Number.isFinite(n) || n <= 0) return
    setError('')
    try {
      await postJson('/api/settings', { action: 'patch', [key]: n })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The setting did not save')
    }
  }

  return (
    <div class="settings-screen">
      <Show when={profiles()}>
        {(p) => {
          const dirty = () => selServer() !== p().activeServerId || selAccount() !== p().activeAccountId
          return (
            <md-filled-card class="card">
              <div class="card-head">
                <div>
                  <CardTitle title="Connection Profile" />
                </div>
                <div class="card-head-actions">
                  <md-filled-button
                    disabled={profBusy()}
                    onClick={() => void profileAction({ action: 'select', serverId: selServer(), accountId: selAccount(), reconnect: true }, 'Switched profile & reconnecting…')}
                  >
                    {dirty() ? 'Switch & Reconnect' : 'Reconnect'}
                  </md-filled-button>
                </div>
              </div>

              <div class="profile-sections">
                <div class="profile-section">
                  <div class="profile-section-head">
                    <span class="profile-section-label">Servers</span>
                    <md-filled-tonal-button onClick={() => setAddServerOpen(true)}>+ Add Server</md-filled-tonal-button>
                  </div>
                  <div class="profile-tile-grid">
                    <For each={p().servers}>
                      {(s) => {
                        const selected = () => selServer() === s.id
                        const live = () => p().activeServerId === s.id
                        return (
                          <div
                            class={selected() ? 'profile-tile selected' : 'profile-tile'}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelServer(s.id)}
                          >
                            <div class="profile-tile-main">
                              <div class="profile-tile-title">
                                <strong>{s.name}</strong>
                                <Show when={live()}><span class="profile-badge live">Active</span></Show>
                              </div>
                              <span class="mono muted profile-tile-sub">{s.host}:{s.port} · {s.transport}</span>
                            </div>
                            <Show when={p().servers.length > 1}>
                              <md-icon-button
                                aria-label={`Delete ${s.name}`}
                                disabled={profBusy()}
                                onClick={(e: MouseEvent) => {
                                  e.stopPropagation()
                                  void profileAction({ action: 'delete_server', id: s.id }, `Removed ${s.name}`)
                                }}
                              >
                                <md-icon>delete</md-icon>
                              </md-icon-button>
                            </Show>
                          </div>
                        )
                      }}
                    </For>
                  </div>
                </div>

                <div class="profile-section">
                  <div class="profile-section-head">
                    <span class="profile-section-label">Accounts</span>
                    <md-filled-tonal-button onClick={() => setAddAccountOpen(true)}>+ Add Account</md-filled-tonal-button>
                  </div>
                  <div class="profile-chip-grid">
                    <For each={p().accounts}>
                      {(a) => {
                        const selected = () => selAccount() === a.id
                        const live = () => p().activeAccountId === a.id
                        return (
                          <div
                            class={selected() ? 'profile-tile compact selected' : 'profile-tile compact'}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelAccount(a.id)}
                          >
                            <md-icon class="profile-acc-icon">person</md-icon>
                            <div class="profile-tile-main">
                              <div class="profile-tile-title">
                                <strong>{a.username}</strong>
                                <Show when={live()}><span class="profile-badge live">Active</span></Show>
                              </div>
                            </div>
                            <Show when={p().accounts.length > 1}>
                              <md-icon-button
                                aria-label={`Delete ${a.username}`}
                                disabled={profBusy()}
                                onClick={(e: MouseEvent) => {
                                  e.stopPropagation()
                                  void profileAction({ action: 'delete_account', id: a.id }, `Removed ${a.username}`)
                                }}
                              >
                                <md-icon>close</md-icon>
                              </md-icon-button>
                            </Show>
                          </div>
                        )
                      }}
                    </For>
                  </div>
                </div>
              </div>

              <Show when={profMsg()}><p class="muted profile-msg">{profMsg()}</p></Show>

              <md-dialog prop:open={addServerOpen()} on:closed={() => setAddServerOpen(false)}>
                <div slot="headline">Add Server</div>
                <div slot="content" class="profile-dialog-form">
                  <md-outlined-text-field
                    label="Label (optional)"
                    value={newSrvName()}
                    onInput={(e: Event) => setNewSrvName((e.currentTarget as HTMLInputElement).value)}
                  />
                  <md-outlined-text-field
                    label="Host"
                    placeholder="play.example.com"
                    value={newSrvHost()}
                    onInput={(e: Event) => setNewSrvHost((e.currentTarget as HTMLInputElement).value)}
                  />
                  <md-outlined-text-field
                    label="Port"
                    type="number"
                    value={newSrvPort()}
                    onInput={(e: Event) => setNewSrvPort((e.currentTarget as HTMLInputElement).value)}
                  />
                  <div class="seg-group">
                    <button
                      type="button"
                      class={newSrvTransport() === 'nethernet' ? 'seg-btn active' : 'seg-btn'}
                      onClick={() => setNewSrvTransport('nethernet')}
                    >
                      Nethernet
                    </button>
                    <button
                      type="button"
                      class={newSrvTransport() === 'raknet' ? 'seg-btn active' : 'seg-btn'}
                      onClick={() => setNewSrvTransport('raknet')}
                    >
                      RakNet
                    </button>
                  </div>
                </div>
                <div slot="actions">
                  <md-text-button onClick={() => setAddServerOpen(false)}>Cancel</md-text-button>
                  <md-filled-button
                    disabled={profBusy() || !newSrvHost().trim()}
                    onClick={() => {
                      const host = newSrvHost().trim()
                      const port = Number(newSrvPort()) || 19132
                      const name = newSrvName().trim()
                      setNewSrvName('')
                      setNewSrvHost('')
                      setAddServerOpen(false)
                      void profileAction({ action: 'add_server', name, host, port, transport: newSrvTransport() }, `Added server ${host}:${port}`)
                    }}
                  >
                    Add
                  </md-filled-button>
                </div>
              </md-dialog>

              <md-dialog prop:open={addAccountOpen()} on:closed={() => setAddAccountOpen(false)}>
                <div slot="headline">Add Account</div>
                <div slot="content" class="profile-dialog-form">
                  <md-outlined-text-field
                    label="Profile / Gamertag label"
                    value={newAccName()}
                    onInput={(e: Event) => setNewAccName((e.currentTarget as HTMLInputElement).value)}
                  />
                </div>
                <div slot="actions">
                  <md-text-button onClick={() => setAddAccountOpen(false)}>Cancel</md-text-button>
                  <md-filled-button
                    disabled={profBusy() || !newAccName().trim()}
                    onClick={() => {
                      const u = newAccName().trim()
                      setNewAccName('')
                      setAddAccountOpen(false)
                      void profileAction({ action: 'add_account', username: u, authProfile: u }, `Added account ${u}`)
                    }}
                  >
                    Add
                  </md-filled-button>
                </div>
              </md-dialog>
            </md-filled-card>
          )
        }}
      </Show>
      <md-filled-card class="card">
        <CardTitle title="Log" />
        <pre class="control-log">{state()?.logs?.length ? state()!.logs.map((line) => line.text).join('\n') : 'Waiting for the bot.'}</pre>
      </md-filled-card>
      <md-filled-card class="card">
        <CardTitle title="Commands" />
        <p class="muted">{commandSummary()}</p>
        <form class="command-form" onSubmit={save}>
          <md-outlined-text-field label="Master gamertag" value={master()} onInput={(event) => setMaster((event.currentTarget as HTMLInputElement).value)} onKeyDown={submitFormOnEnter} />
          <md-outlined-text-field label="Prefix" value={prefix()} onInput={(event) => setPrefix((event.currentTarget as HTMLInputElement).value)} onKeyDown={submitFormOnEnter} />
          <md-filled-tonal-button type="submit">Save</md-filled-tonal-button>
        </form>
        {error() && <p class="error">{error()}</p>}
        <p class="empty">A typed gamertag still matches servers that show it. When chat uses a nickname or badge, the bot learns that from the player's name tag.</p>
      </md-filled-card>

      <md-filled-card class="card">
        <CardTitle title="Bot Behavior" />
        <label class="setting-toggle">
          <span>
            <strong>Quiet command replies</strong>
            <span class="muted">Show master command replies only on the dashboard instead of public server chat.</span>
          </span>
          <md-switch
            selected={Boolean(state()?.settings?.quietCommands)}
            aria-label="Quiet command replies"
            onChange={(event) => {
              const target = event.currentTarget as HTMLElement & { selected: boolean }
              void patchBehavior('quietCommands', Boolean(target.selected))
            }}
          />
        </label>
        <label class="setting-toggle">
          <span>
            <strong>Anti-AFK idle sway</strong>
            <span class="muted">Subtle yaw nudge, crouch, and arm swing when idle to avoid the 30m idle kick.</span>
          </span>
          <md-switch
            selected={state()?.settings?.antiAfk !== false}
            aria-label="Anti-AFK idle sway"
            onChange={(event) => {
              const target = event.currentTarget as HTMLElement & { selected: boolean }
              void patchBehavior('antiAfk', Boolean(target.selected))
            }}
          />
        </label>
        <label class="setting-toggle">
          <span>
            <strong>Walk home after spawn</strong>
            <span class="muted">Automatically path back to your saved Home anchor after joining or respawning.</span>
          </span>
          <md-switch
            selected={state()?.settings?.autoWalkHome !== false}
            aria-label="Walk home after spawn"
            onChange={(event) => {
              const target = event.currentTarget as HTMLElement & { selected: boolean }
              void patchBehavior('autoWalkHome', Boolean(target.selected))
            }}
          />
        </label>
        <label class="setting-toggle">
          <span>
            <strong>Auto-sleep in bed</strong>
            <span class="muted">Automatically tap the saved or nearby bed when night/sleep chat appears.</span>
          </span>
          <md-switch
            selected={Boolean(state()?.settings?.autoSleep)}
            aria-label="Auto-sleep in bed"
            onChange={(event) => {
              const target = event.currentTarget as HTMLElement & { selected: boolean }
              void patchBehavior('autoSleep', Boolean(target.selected))
            }}
          />
        </label>
        <label class="setting-toggle">
          <span>
            <strong>Auto-eat food</strong>
            <span class="muted">Automatically eat food from hotbar or inventory when hungry or healing.</span>
          </span>
          <md-switch
            selected={state()?.settings?.autoEat !== false}
            aria-label="Auto-eat food"
            onChange={(event) => {
              const target = event.currentTarget as HTMLElement & { selected: boolean }
              void patchBehavior('autoEat', Boolean(target.selected))
            }}
          />
        </label>
        <label class="setting-toggle">
          <span>
            <strong>Auto-flush stale mobs</strong>
            <span class="muted">
              Walk from Home → Flush Point → Home to despawn stuck hostile cap-hogs when the farm stalls.
              {state()?.settings?.home
                ? ` Home: ${state()!.settings.home!.x}, ${state()!.settings.home!.y}, ${state()!.settings.home!.z} (${state()!.settings.home!.dimension}).`
                : ' Home: not set.'}
              {state()?.settings?.flushPoint
                ? ` Flush: ${state()!.settings.flushPoint!.x}, ${state()!.settings.flushPoint!.y}, ${state()!.settings.flushPoint!.z} (${state()!.settings.flushPoint!.dimension}).`
                : ' Flush: not set.'}
            </span>
          </span>
          <md-switch
            selected={Boolean(state()?.settings?.autoFlush)}
            aria-label="Auto-flush stale mobs"
            onChange={(event) => {
              const target = event.currentTarget as HTMLElement & { selected: boolean }
              void patchBehavior('autoFlush', Boolean(target.selected))
            }}
          />
        </label>
        <div class="map-area-modes" style={{ 'margin-top': '8px', 'align-items': 'center' }}>
          <label class="muted" style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px', 'font-size': '12px' }}>
            Stale (s)
            <input
              type="number"
              min="15"
              max="3600"
              class="map-coord-input"
              style={{ width: '68px' }}
              value={state()?.settings?.flushStaleSec ?? 90}
              onChange={(e) => void patchFlushNum('flushStaleSec', e.currentTarget.value)}
            />
          </label>
          <label class="muted" style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px', 'font-size': '12px' }}>
            Min mobs
            <input
              type="number"
              min="1"
              max="16"
              class="map-coord-input"
              style={{ width: '56px' }}
              value={state()?.settings?.flushMinMobs ?? 2}
              onChange={(e) => void patchFlushNum('flushMinMobs', e.currentTarget.value)}
            />
          </label>
          <label class="muted" style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px', 'font-size': '12px' }}>
            Cooldown (m)
            <input
              type="number"
              min="1"
              max="120"
              class="map-coord-input"
              style={{ width: '56px' }}
              value={state()?.settings?.flushCooldownMin ?? 5}
              onChange={(e) => void patchFlushNum('flushCooldownMin', e.currentTarget.value)}
            />
          </label>
          <Show when={state()?.settings?.flushPoint}>
            <md-filled-tonal-button
              type="button"
              onClick={() => void postJson('/api/action', { action: 'clear_flush' })}
            >
              Clear Flush
            </md-filled-tonal-button>
          </Show>
        </div>
      </md-filled-card>

      <md-filled-card class="card">
        <CardTitle title="Display" />
        <div class="setting-toggle">
          <span>
            <strong>Theme</strong>
            <span class="muted">Follow system preference or force light/dark mode.</span>
          </span>
          <div class="seg-group" role="tablist" aria-label="Color theme">
            <For each={[
              { id: 'system' as ThemeMode, label: 'System' },
              { id: 'light' as ThemeMode, label: 'Light' },
              { id: 'dark' as ThemeMode, label: 'Dark' }
            ]}>{(opt) => (
              <button
                type="button"
                role="tab"
                class={themeMode() === opt.id ? 'seg-btn active' : 'seg-btn'}
                onClick={() => setThemeMode(opt.id)}
              >
                {opt.label}
              </button>
            )}</For>
          </div>
        </div>
        <label class="setting-toggle">
          <span>
            <strong>Pixel font for chat</strong>
            <span class="muted">Habbo on the chat screen and map overlay.</span>
          </span>
          <md-switch
            selected={pixelChat()}
            aria-label="Pixel font for chat"
            onChange={(event) => {
              const target = event.currentTarget as HTMLElement & { selected: boolean }
              setPixelChat(Boolean(target.selected))
            }}
          />
        </label>
      </md-filled-card>

      <md-filled-card class="card">
        <CardTitle title="Skin Catalog" />
        <p class="muted">Browse captured skins with full 3D Bedrock custom geometry previews.</p>
        <div class="row">
          <md-filled-tonal-button onClick={() => navigate('/skins')}>Open Skins</md-filled-tonal-button>
        </div>
      </md-filled-card>

      <md-filled-card class="card">
        <CardTitle title="About" />
        <p class="muted">Credits for fonts, chat glyphs, and the biome map.</p>
        <div class="row">
          <md-filled-tonal-button onClick={() => setAboutOpen(true)}>About newbonk</md-filled-tonal-button>
        </div>
      </md-filled-card>

      <AboutDialog open={aboutOpen()} onClose={() => setAboutOpen(false)} />
    </div>
  )
}
