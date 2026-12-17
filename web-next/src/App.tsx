import { createEffect, createSignal, For, onMount, Show, type ParentProps } from 'solid-js'
import { useLocation, useNavigate } from '@solidjs/router'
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
import NavigationBar, { type BarDestination } from './components/NavigationBar'
import NavigationRail from './components/NavigationRail'
import { DESTINATIONS, MAIN, pathFor, screenFromPath, type Screen } from './routes'
import { activeBot, lockError, state, unlock, unlocked } from './store'

const MOBILE_PRIMARY: BarDestination[] = [
  { id: 'status', label: 'Status', icon: 'status' },
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'more', label: 'More', icon: 'more' }
]

const MOBILE_MORE_ITEMS: Array<{ id: Screen; label: string; icon: 'raids' | 'trades' | 'skins' | 'fleet' | 'settings' }> = [
  { id: 'raids', label: 'Raids', icon: 'raids' },
  { id: 'trades', label: 'Trades', icon: 'trades' },
  { id: 'skins', label: 'Skins', icon: 'skins' },
  { id: 'fleet', label: 'Fleet', icon: 'fleet' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
]

export default function App (props: ParentProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const [moreOpen, setMoreOpen] = createSignal(false)

  onMount(() => { void unlock() })
  createEffect(() => syncChat(state()))

  const screen = () => screenFromPath(location.pathname) || 'status'

  function go (name: Screen) {
    setMoreOpen(false)
    navigate(pathFor(name))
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
    return MAIN.includes(current as Exclude<Screen, 'settings'>) ? current : null
  }

  const mobileActive = () => {
    const current = screen()
    if (current === 'status' || current === 'map' || current === 'chat') return current
    return 'more'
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
            <md-assist-chip onClick={() => go('fleet')}>
              <md-icon slot="icon">hub</md-icon>
              {activeBot()}
            </md-assist-chip>
            <md-assist-chip>
              <md-icon slot="icon">{chipIcon()}</md-icon>
              {chip()}
            </md-assist-chip>
            <md-icon-button aria-label="Settings" onClick={() => go('settings')}>
              <NavIcon name="settings" />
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
            {props.children}
          </main>
        </div>
        <NavigationBar
          destinations={MOBILE_PRIMARY}
          activeId={moreOpen() ? 'more' : mobileActive()}
          onSelect={(id) => {
            if (id === 'more') setMoreOpen(!moreOpen())
            else go(id as Screen)
          }}
        />
        <Show when={moreOpen()}>
          <div class="mobile-more-backdrop" onClick={() => setMoreOpen(false)}>
            <div class="mobile-more-sheet" onClick={(e) => e.stopPropagation()}>
              <div class="mobile-more-handle" />
              <div class="mobile-more-grid">
                <For each={MOBILE_MORE_ITEMS}>
                  {(item) => (
                    <button
                      type="button"
                      class={screen() === item.id ? 'mobile-more-btn active' : 'mobile-more-btn'}
                      onClick={() => go(item.id)}
                    >
                      <NavIcon name={item.icon} filled={screen() === item.id} />
                      <span>{item.label}</span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  )
}
