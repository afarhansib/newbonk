import { createEffect, createSignal, onMount, Show } from 'solid-js'
import '@material/web/button/filled-button.js'
import '@material/web/button/filled-tonal-button.js'
import '@material/web/chips/assist-chip.js'
import '@material/web/icon/icon.js'
import '@material/web/iconbutton/icon-button.js'
import '@material/web/iconbutton/filled-tonal-icon-button.js'
import '@material/web/labs/card/elevated-card.js'
import '@material/web/labs/card/filled-card.js'
import '@material/web/list/list.js'
import '@material/web/list/list-item.js'
import '@material/web/progress/linear-progress.js'
import '@material/web/textfield/outlined-text-field.js'
import { syncChat } from './chat-feed'
import LockScreen from './components/LockScreen'
import NavIcon from './components/NavIcon'
import NavigationBar from './components/NavigationBar'
import NavigationRail from './components/NavigationRail'
import AboutScreen from './screens/About'
import ChatScreen from './screens/Chat'
import MapScreen from './screens/Map'
import StatusScreen from './screens/Status'
import { lockError, state, unlock, unlocked } from './store'

type Screen = 'status' | 'map' | 'chat' | 'about'
const MAIN: Array<Exclude<Screen, 'about'>> = ['status', 'map', 'chat']

const DESTINATIONS = MAIN.map((id) => ({
  id,
  label: labelFor(id),
  icon: id
}))

export default function App () {
  const [screen, setScreen] = createSignal<Screen>('status')

  onMount(() => { void unlock() })
  createEffect(() => syncChat(state()))

  function go (name: Screen) {
    setScreen(name)
  }

  const chip = () => {
    const snap = state()
    if (snap?.control?.desired === 'stopped') return 'Stopped'
    if (snap?.status === 'online') return 'Online'
    if (snap?.status === 'connecting') return 'Connecting'
    return 'Offline'
  }

  const chipIcon = () => {
    const snap = state()
    if (snap?.control?.desired === 'stopped') return 'stop_circle'
    if (snap?.status === 'online') return 'check_circle'
    if (snap?.status === 'connecting') return 'pending'
    return 'cancel'
  }

  const navActive = () => {
    const current = screen()
    return MAIN.includes(current as Exclude<Screen, 'about'>) ? current : null
  }

  return (
    <Show when={unlocked()} fallback={<LockScreen error={lockError()} />}>
      <div class="app">
        <header class="top-app-bar">
          <div class="titles">
            <p class="eyebrow">{state()?.username || 'newbonk'}</p>
            <h1>{state()?.worldName || 'Not in a world'}</h1>
          </div>
          <div class="bar-actions">
            <md-assist-chip>
              <md-icon slot="icon">{chipIcon()}</md-icon>
              {chip()}
            </md-assist-chip>
            <md-icon-button aria-label="About" onClick={() => go('about')}>
              <NavIcon name="about" />
            </md-icon-button>
          </div>
        </header>
        <div class="body">
          <NavigationRail
            destinations={DESTINATIONS}
            activeId={navActive()}
            onSelect={(id) => go(id as Screen)}
          />
          <main class={screen() === 'map' || screen() === 'chat' ? 'main-flush' : 'main-pane'}>
            <Show when={screen() === 'status'}><StatusScreen /></Show>
            <Show when={screen() === 'map'}><MapScreen active={screen() === 'map'} /></Show>
            <Show when={screen() === 'chat'}><ChatScreen /></Show>
            <Show when={screen() === 'about'}><AboutScreen /></Show>
          </main>
        </div>
        <NavigationBar
          destinations={DESTINATIONS}
          activeId={navActive()}
          onSelect={(id) => go(id as Screen)}
        />
      </div>
    </Show>
  )
}

function labelFor (name: Exclude<Screen, 'about'>) {
  if (name === 'status') return 'Status'
  if (name === 'map') return 'Map'
  return 'Chat'
}
