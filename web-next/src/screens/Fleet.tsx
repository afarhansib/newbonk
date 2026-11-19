import { createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import '@material/web/dialog/dialog.js'
import '@material/web/button/text-button.js'
import { api } from '../api'
import CardTitle from '../components/CardTitle'
import NavIcon from '../components/NavIcon'
import { activeBot, postJson, selectBot, token } from '../store'

interface FleetBot {
  id: string
  name: string
  primary: boolean
  host: string
  port: number
  transport?: string
  username: string
  authProfile?: string
  worldName: string
  status: 'online' | 'connecting' | 'offline'
  desired: 'running' | 'stopped'
  onlineSince: string | null
}

interface FleetResponse {
  bots: FleetBot[]
}

export default function FleetScreen () {
  const navigate = useNavigate()
  const [bots, setBots] = createSignal<FleetBot[]>([])
  const [accounts, setAccounts] = createSignal<string[]>([])
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const [spawnOpen, setSpawnOpen] = createSignal(false)

  const [newId, setNewId] = createSignal('')
  const [newName, setNewName] = createSignal('')
  const [newHost, setNewHost] = createSignal('')
  const [newPort, setNewPort] = createSignal('19132')
  const [newTransport, setNewTransport] = createSignal<'nethernet' | 'raknet'>('nethernet')
  const [newUser, setNewUser] = createSignal('')

  async function loadFleet () {
    try {
      const res = await api<FleetResponse>(token(), '/api/fleet')
      setBots(res.bots || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load fleet')
    }
  }

  async function loadAccounts () {
    try {
      const res = await api<{ accounts: Array<{ username: string; authProfile: string }> }>(token(), '/api/profiles')
      const names = (res.accounts || []).map((a) => a.authProfile || a.username).filter(Boolean)
      setAccounts(names)
      if (!newUser() && names.length) setNewUser(names[0])
    } catch { /* ignore */ }
  }

  onMount(() => {
    void loadFleet()
    void loadAccounts()
    const timer = setInterval(() => { void loadFleet() }, 4000)
    onCleanup(() => clearInterval(timer))
  })

  async function fleetAction (body: Record<string, unknown>) {
    setBusy(true)
    setError('')
    try {
      const res = await postJson<FleetResponse>('/api/fleet', body)
      setBots(res.bots || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fleet action failed')
    } finally {
      setBusy(false)
    }
  }

  async function openBot (id: string) {
    await selectBot(id)
    navigate('/status')
  }

  const onlineCount = () => bots().filter((b) => b.status === 'online').length

  return (
    <div class="trades-screen">
      <md-filled-card class="card">
        <div class="card-head">
          <div class="hall-title-row">
            <CardTitle title="Bot Fleet Orchestrator" meta={`${onlineCount()}/${bots().length} online`} />
          </div>
          <div class="card-head-actions">
            <md-filled-tonal-button onClick={() => void loadFleet()} disabled={busy()}>
              <NavIcon name="refresh" slot="icon" />
              Refresh
            </md-filled-tonal-button>
            <md-filled-button onClick={() => setSpawnOpen(true)}>
              + Spawn Bot
            </md-filled-button>
          </div>
        </div>
        <p class="muted" style={{ margin: 0 }}>
          Run multiple independent Minecraft Bedrock bots inside one server. Click <strong>Open</strong> on any bot to inspect its live Status, 3D Map, Chat, Trades, and Skins.
        </p>
        <Show when={error()}><p class="error" style={{ 'margin-top': '8px' }}>{error()}</p></Show>
      </md-filled-card>

      <div class="fleet-grid">
        <For each={bots()}>
          {(b) => {
            const isSelected = () => activeBot() === b.id
            const isRunning = () => b.desired === 'running'
            return (
              <md-filled-card class={isSelected() ? 'card fleet-card active' : 'card fleet-card'}>
                <div class="card-head">
                  <div class="hall-title-row">
                    <strong>{b.name}</strong>
                    <span class="mono muted" style={{ 'font-size': '12px' }}>#{b.id}</span>
                  </div>
                  <span class={`status-pill ${b.status === 'online' ? 'running' : b.status === 'connecting' ? 'completed' : ''}`}>
                    {b.desired === 'stopped' ? 'Stopped' : b.status}
                  </span>
                </div>

                <dl class="facts">
                  <div><dt>Account</dt><dd>{b.username || '—'}</dd></div>
                  <div><dt>Server</dt><dd class="mono">{b.host ? `${b.host}:${b.port}` : '—'}</dd></div>
                  <div><dt>World</dt><dd>{b.worldName || '—'}</dd></div>
                </dl>

                <div class="row" style={{ 'margin-top': '12px', 'flex-wrap': 'wrap' }}>
                  <md-filled-button onClick={() => void openBot(b.id)}>
                    {isSelected() ? 'Viewing' : 'Open'}
                  </md-filled-button>
                  <Show when={!isRunning()} fallback={
                    <md-filled-tonal-button disabled={busy()} onClick={() => void fleetAction({ action: 'stop', id: b.id })}>
                      Stop
                    </md-filled-tonal-button>
                  }>
                    <md-filled-tonal-button disabled={busy()} onClick={() => void fleetAction({ action: 'start', id: b.id })}>
                      Start
                    </md-filled-tonal-button>
                  </Show>
                  <md-filled-tonal-button disabled={busy()} onClick={() => void fleetAction({ action: 'restart', id: b.id })}>
                    Restart
                  </md-filled-tonal-button>
                  <Show when={!b.primary}>
                    <md-icon-button
                      aria-label={`Delete ${b.name}`}
                      disabled={busy()}
                      onClick={() => {
                        if (activeBot() === b.id) void selectBot('main')
                        void fleetAction({ action: 'delete', id: b.id })
                      }}
                    >
                      <md-icon>delete</md-icon>
                    </md-icon-button>
                  </Show>
                </div>
              </md-filled-card>
            )
          }}
        </For>
      </div>

      <md-dialog prop:open={spawnOpen()} on:closed={() => setSpawnOpen(false)}>
        <div slot="headline">Spawn New Bot</div>
        <div slot="content" class="profile-dialog-form">
          <md-outlined-text-field
            label="Bot ID (e.g. survey)"
            value={newId()}
            onInput={(e: Event) => setNewId((e.currentTarget as HTMLInputElement).value)}
          />
          <md-outlined-text-field
            label="Display Name (optional)"
            value={newName()}
            onInput={(e: Event) => setNewName((e.currentTarget as HTMLInputElement).value)}
          />
          <md-outlined-text-field
            label="Server Host"
            placeholder="dolphin.skyes.id"
            value={newHost()}
            onInput={(e: Event) => setNewHost((e.currentTarget as HTMLInputElement).value)}
          />
          <md-outlined-text-field
            label="Server Port"
            type="number"
            value={newPort()}
            onInput={(e: Event) => setNewPort((e.currentTarget as HTMLInputElement).value)}
          />
          <div class="seg-group">
            <button type="button" class={newTransport() === 'nethernet' ? 'seg-btn active' : 'seg-btn'} onClick={() => setNewTransport('nethernet')}>Nethernet</button>
            <button type="button" class={newTransport() === 'raknet' ? 'seg-btn active' : 'seg-btn'} onClick={() => setNewTransport('raknet')}>RakNet</button>
          </div>
          <md-outlined-text-field
            label="Account / Auth Profile"
            placeholder="sayaafkjuga or akunafk"
            value={newUser()}
            onInput={(e: Event) => setNewUser((e.currentTarget as HTMLInputElement).value)}
          />
          <Show when={accounts().length > 0}>
            <div class="plan-chips">
              <For each={accounts()}>
                {(acc) => (
                  <button type="button" class="plan-chip" onClick={() => setNewUser(acc)}>
                    {acc}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
        <div slot="actions">
          <md-text-button onClick={() => setSpawnOpen(false)}>Cancel</md-text-button>
          <md-filled-button
            disabled={busy() || !newHost().trim() || !newUser().trim()}
            onClick={() => {
              const id = newId().trim() || newUser().trim()
              const name = newName().trim() || id
              const host = newHost().trim()
              const port = Number(newPort()) || 19132
              const username = newUser().trim()
              setNewId('')
              setNewName('')
              setSpawnOpen(false)
              void fleetAction({
                action: 'add',
                id,
                name,
                host,
                port,
                transport: newTransport(),
                username,
                authProfile: username,
                autostart: true
              })
            }}
          >
            Spawn &amp; Start
          </md-filled-button>
        </div>
      </md-dialog>
    </div>
  )
}
