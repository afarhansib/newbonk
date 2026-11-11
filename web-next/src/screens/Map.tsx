import { createEffect, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import ChatRow from '../components/ChatRow'
import NavIcon from '../components/NavIcon'
import { chatTail } from '../chat-feed'
import { submitFormOnEnter } from '../form-enter'
import { type AreaSelection, type HoverCoords, type SelectUnit, WorldMap } from '../map'
import { pixelChat } from '../prefs'
import { postJson, state } from '../store'

const SIM_KEY = 'newbonk-map-sim'
const CHAT_KEY = 'newbonk-map-chat'
const SELECT_KEY = 'newbonk-map-select'
const UNIT_KEY = 'newbonk-map-select-unit'
const LABELS_KEY = 'newbonk-map-labels'

function loadUnit (): SelectUnit {
  return sessionStorage.getItem(UNIT_KEY) === 'chunk' ? 'chunk' : 'block'
}

export default function MapScreen (props: { active: boolean }) {
  let stage: HTMLDivElement | undefined
  let canvas: HTMLCanvasElement | undefined
  let map: WorldMap | undefined
  const [showSim, setShowSim] = createSignal(sessionStorage.getItem(SIM_KEY) === '1')
  const [showChat, setShowChat] = createSignal(sessionStorage.getItem(CHAT_KEY) === '1')
  const [showLabels, setShowLabels] = createSignal(sessionStorage.getItem(LABELS_KEY) === '1')
  const [selectOn, setSelectOn] = createSignal(sessionStorage.getItem(SELECT_KEY) === '1')
  const [unit, setUnit] = createSignal<SelectUnit>(loadUnit())
  const [selection, setSelection] = createSignal<AreaSelection | null>(null)
  const [hover, setHover] = createSignal<HoverCoords | null>(null)
  const [text, setText] = createSignal('')
  const [error, setError] = createSignal('')

  onMount(() => {
    if (!canvas || !stage) return
    map = new WorldMap(canvas, stage, () => state(), () => props.active, () => showSim(), () => showLabels())
    map.onSelectionChange(setSelection)
    map.onHoverChange(setHover)
    map.setSelectUnit(unit())
    map.setSelectMode(selectOn())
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
    showLabels()
    if (props.active) map?.resize()
    if (map) map.dirty = true
  })

  createEffect(() => {
    map?.setSelectMode(selectOn())
  })

  createEffect(() => {
    map?.setSelectUnit(unit())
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
    const cursor = hover()
    if (cursor) return cursor.x + ', ' + cursor.z
    const self = state()?.self
    if (self) return self.x.toFixed(1) + ', ' + self.z.toFixed(1)
    return state()?.status === 'online' ? 'Waiting for spawn' : 'Bot is offline'
  }

  function toggleSelect () {
    const next = !selectOn()
    setSelectOn(next)
    sessionStorage.setItem(SELECT_KEY, next ? '1' : '0')
    if (!next) setSelection(null)
  }

  function setSelectUnit (next: SelectUnit) {
    setUnit(next)
    sessionStorage.setItem(UNIT_KEY, next)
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
          <md-filled-tonal-icon-button
            class={selectOn() ? 'map-tool-on' : undefined}
            aria-label={selectOn() ? 'Turn off area select' : 'Select an area'}
            aria-pressed={selectOn() ? 'true' : 'false'}
            onClick={toggleSelect}
          >
            <NavIcon name="select" filled={selectOn()} />
          </md-filled-tonal-icon-button>
          <md-filled-tonal-icon-button
            class={showLabels() ? 'map-tool-on' : undefined}
            aria-label={showLabels() ? 'Hide grid labels' : 'Show grid labels'}
            aria-pressed={showLabels() ? 'true' : 'false'}
            onClick={() => {
              const next = !showLabels()
              setShowLabels(next)
              sessionStorage.setItem(LABELS_KEY, next ? '1' : '0')
            }}
          >
            <NavIcon name="labels" filled={showLabels()} />
          </md-filled-tonal-icon-button>
        </div>
        <Show when={selectOn()}>
          <div class="map-area" onPointerDown={(event) => event.stopPropagation()}>
            <div class="map-area-modes">
              <button
                type="button"
                class={unit() === 'block' ? 'map-area-mode on' : 'map-area-mode'}
                aria-pressed={unit() === 'block' ? 'true' : 'false'}
                onClick={() => setSelectUnit('block')}
              >
                Block
              </button>
              <button
                type="button"
                class={unit() === 'chunk' ? 'map-area-mode on' : 'map-area-mode'}
                aria-pressed={unit() === 'chunk' ? 'true' : 'false'}
                onClick={() => setSelectUnit('chunk')}
              >
                Chunk
              </button>
              <button
                type="button"
                class="map-area-mode"
                disabled={!selection()}
                onClick={() => map?.clearSelection()}
              >
                Clear
              </button>
            </div>
            <Show
              when={selection()}
              fallback={<p class="map-area-hint">Drag on the map to select {unit()}s. Pan is paused while select is on.</p>}
            >
              {(current) => (
                <>
                  <dl class="map-area-stats">
                    <div><dt>Start</dt><dd>{current().start.x}, {current().start.z}</dd></div>
                    <div><dt>End</dt><dd>{current().end.x}, {current().end.z}</dd></div>
                    <div><dt>Min</dt><dd>{current().min.x}, {current().min.z}</dd></div>
                    <div><dt>Max</dt><dd>{current().max.x}, {current().max.z}</dd></div>
                    <div><dt>Size</dt><dd>{current().width} × {current().height}</dd></div>
                    <div><dt>Area</dt><dd>{current().area} {current().unit}{current().area === 1 ? '' : 's'}</dd></div>
                    <div class="map-area-span">
                      <dt>Blocks</dt>
                      <dd>
                        <span>{current().blockMin.x},{current().blockMin.z}</span>
                        <NavIcon name="arrow" />
                        <span>{current().blockMax.x},{current().blockMax.z}</span>
                      </dd>
                    </div>
                  </dl>
                  <p class="map-area-label">Corners</p>
                  <ul class="map-area-list">
                    <For each={current().corners}>
                      {(corner) => <li>{corner.label} {corner.x}, {corner.z}</li>}
                    </For>
                  </ul>
                </>
              )}
            </Show>
          </div>
        </Show>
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
