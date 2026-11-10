import { createEffect, createSignal } from 'solid-js'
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
