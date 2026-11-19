import { createEffect, createSignal } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import '@material/web/switch/switch.js'
import AboutDialog from '../components/AboutDialog'
import CardTitle from '../components/CardTitle'
import { submitFormOnEnter } from '../form-enter'
import { pixelChat, setPixelChat } from '../prefs'
import { postJson, state } from '../store'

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

  async function save (event: Event) {
    event.preventDefault()
    setError('')
    try {
      await postJson('/api/settings', { action: 'save', master: master().trim(), prefix: prefix().trim() })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The setting did not save')
    }
  }

  async function patchBehavior (key: 'quietCommands' | 'antiAfk' | 'autoWalkHome' | 'autoSleep', value: boolean) {
    setError('')
    try {
      await postJson('/api/settings', { action: 'patch', [key]: value })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The setting did not save')
    }
  }

  return (
    <div class="settings-screen">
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
      </md-filled-card>

      <md-filled-card class="card">
        <CardTitle title="Display" />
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
