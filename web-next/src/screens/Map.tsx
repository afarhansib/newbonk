import { createEffect, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import ChatRow from '../components/ChatRow'
import NavIcon from '../components/NavIcon'
import { chatTail } from '../chat-feed'
import { submitFormOnEnter } from '../form-enter'
import { WorldMap } from '../map'
import { pixelChat } from '../prefs'
import { postJson, state } from '../store'

const SIM_KEY = 'newbonk-map-sim'
const CHAT_KEY = 'newbonk-map-chat'

export default function MapScreen (props: { active: boolean }) {
  let stage: HTMLDivElement | undefined
  let canvas: HTMLCanvasElement | undefined
  let map: WorldMap | undefined
  const [showSim, setShowSim] = createSignal(sessionStorage.getItem(SIM_KEY) === '1')
  const [showChat, setShowChat] = createSignal(sessionStorage.getItem(CHAT_KEY) === '1')
  const [text, setText] = createSignal('')
  const [error, setError] = createSignal('')

  onMount(() => {
    if (!canvas || !stage) return
    map = new WorldMap(canvas, stage, () => state(), () => props.active, () => showSim())
    map.start()
    const observer = new ResizeObserver(() => map?.resize())
    observer.observe(stage)
    onCleanup(() => {
      observer.disconnect()
      map?.stop()
    })
  })

  createEffect(() => {
    state()
    showSim()
    if (props.active) map?.resize()
    if (map) map.dirty = true
  })

  async function send (event: Event) {
    event.preventDefault()
    const value = text().trim()
    if (!value) return
    setError('')
    try {
      await postJson('/api/chat', { text: value })
      setText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The bot could not send that')
    }
  }

  const chip = () => {
    const self = state()?.self
    if (self) return self.x.toFixed(1) + ', ' + self.z.toFixed(1)
    return state()?.status === 'online' ? 'Waiting for spawn' : 'Bot is offline'
  }

  return (
    <section class="screen map-screen active">
      <div class="map-stage" ref={stage}>
        <canvas ref={canvas} />
        <div class="map-tools">
          <md-filled-tonal-icon-button aria-label="Zoom in" onClick={() => map?.zoomIn()}><NavIcon name="zoom-in" /></md-filled-tonal-icon-button>
          <md-filled-tonal-icon-button aria-label="Zoom out" onClick={() => map?.zoomOut()}><NavIcon name="zoom-out" /></md-filled-tonal-icon-button>
          <md-filled-tonal-icon-button aria-label="Recenter on the bot" onClick={() => map?.recenter()}><NavIcon name="recenter" /></md-filled-tonal-icon-button>
          <Show
            when={showSim()}
            fallback={
              <md-filled-tonal-icon-button
                aria-label="Show simulation distance"
                aria-pressed="false"
                onClick={() => { setShowSim(true); sessionStorage.setItem(SIM_KEY, '1') }}
              >
                <NavIcon name="sim" />
              </md-filled-tonal-icon-button>
            }
          >
            <md-filled-tonal-icon-button
              class="map-tool-on"
              aria-label="Hide simulation distance"
              aria-pressed="true"
              onClick={() => { setShowSim(false); sessionStorage.setItem(SIM_KEY, '0') }}
            >
              <NavIcon name="sim" filled />
            </md-filled-tonal-icon-button>
          </Show>
          <Show
            when={showChat()}
            fallback={
              <md-filled-tonal-icon-button
                aria-label="Show chat on the map"
                aria-pressed="false"
                onClick={() => { setShowChat(true); sessionStorage.setItem(CHAT_KEY, '1') }}
              >
                <NavIcon name="map-chat" />
              </md-filled-tonal-icon-button>
            }
          >
            <md-filled-tonal-icon-button
              class="map-tool-on"
              aria-label="Hide chat on the map"
              aria-pressed="true"
              onClick={() => { setShowChat(false); sessionStorage.setItem(CHAT_KEY, '0') }}
            >
              <NavIcon name="map-chat" filled />
            </md-filled-tonal-icon-button>
          </Show>
        </div>
        <Show when={showChat()}>
          <div
            class={pixelChat() ? 'map-chat pixel-font' : 'map-chat'}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div class="chat-scroll">
              <Show when={!chatTail().length}><p class="empty">No chat yet.</p></Show>
              <ol class="chat">
                <For each={chatTail()}>{(line) => <ChatRow line={line} />}</For>
              </ol>
            </div>
            <form class="composer" onSubmit={send}>
              <md-outlined-text-field
                label="Message, or /command"
                value={text()}
                onInput={(event) => setText((event.currentTarget as HTMLInputElement).value)}
                onKeyDown={submitFormOnEnter}
              />
              <md-filled-button type="submit">Send</md-filled-button>
            </form>
            {error() && <p class="error">{error()}</p>}
          </div>
        </Show>
        <p class="map-chip">{chip()}</p>
      </div>
    </section>
  )
}
