import { createEffect, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import ChatRow from '../components/ChatRow'
import NavIcon from '../components/NavIcon'
import { chatTail } from '../chat-feed'
import { submitFormOnEnter } from '../form-enter'
import {
  defaultStructureFilters,
  STRUCTURE_FILTERS,
  type AreaSelection,
  type HoverCoords,
  type SelectUnit,
  type StructureDim,
  WorldMap
} from '../map'
import { WorldMap3D } from '../map3d'
import { pixelChat } from '../prefs'
import { postJson, state } from '../store'

const SIM_KEY = 'newbonk-map-sim'
const CHAT_KEY = 'newbonk-map-chat'
const SELECT_KEY = 'newbonk-map-select'
const UNIT_KEY = 'newbonk-map-select-unit'
const LABELS_KEY = 'newbonk-map-labels'
const STRUCTURES_KEY = 'newbonk-map-structures'
const STRUCTURE_FILTERS_KEY = 'newbonk-map-structure-filters'
const MODE_KEY = 'newbonk-map-mode'
const CULL_KEY = 'newbonk-map-3d-cull'

type MapMode = '2d' | '3d'

function loadUnit (): SelectUnit {
  return sessionStorage.getItem(UNIT_KEY) === 'chunk' ? 'chunk' : 'block'
}

function loadMode (): MapMode {
  return sessionStorage.getItem(MODE_KEY) === '3d' ? '3d' : '2d'
}

function loadStructureFilters (): Record<string, boolean> {
  const base = defaultStructureFilters()
  try {
    const raw = sessionStorage.getItem(STRUCTURE_FILTERS_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Record<string, unknown>
    for (const key of Object.keys(base)) {
      if (typeof parsed[key] === 'boolean') base[key] = parsed[key]
    }
  } catch {
    /* keep defaults */
  }
  return base
}

function currentDim (): StructureDim {
  const dim = state()?.dimension
  if (dim === 'nether' || dim === 'end') return dim
  return 'overworld'
}

export default function MapScreen (props: { active: boolean }) {
  let stage: HTMLDivElement | undefined
  let canvas2d: HTMLCanvasElement | undefined
  let canvas3d: HTMLCanvasElement | undefined
  let map: WorldMap | undefined
  let map3d: WorldMap3D | undefined
  const [mode, setMode] = createSignal<MapMode>(loadMode())
  const [showSim, setShowSim] = createSignal(sessionStorage.getItem(SIM_KEY) === '1')
  const [showChat, setShowChat] = createSignal(sessionStorage.getItem(CHAT_KEY) === '1')
  const [showLabels, setShowLabels] = createSignal(sessionStorage.getItem(LABELS_KEY) === '1')
  const [showStructures, setShowStructures] = createSignal(sessionStorage.getItem(STRUCTURES_KEY) === '1')
  const [structureFilters, setStructureFilters] = createSignal(loadStructureFilters())
  const [selectOn, setSelectOn] = createSignal(sessionStorage.getItem(SELECT_KEY) === '1')
  const [cullFaces, setCullFaces] = createSignal(sessionStorage.getItem(CULL_KEY) !== '0')
  const [unit, setUnit] = createSignal<SelectUnit>(loadUnit())
  const [selection, setSelection] = createSignal<AreaSelection | null>(null)
  const [hover, setHover] = createSignal<HoverCoords | null>(null)
  const [text, setText] = createSignal('')
  const [error, setError] = createSignal('')

  onMount(() => {
    if (!stage || !canvas2d || !canvas3d) return
    map = new WorldMap(canvas2d, stage, () => state(), () => props.active && mode() === '2d', () => showSim(), () => showLabels())
    map.onSelectionChange(setSelection)
    map.onHoverChange(setHover)
    map.setSelectUnit(unit())
    map.setSelectMode(selectOn() && mode() === '2d')
    map.setShowStructures(showStructures())
    map.setStructureFilters(structureFilters())
    map.start()
    map3d = new WorldMap3D(canvas3d, stage, () => state(), () => props.active && mode() === '3d')
    map3d.setCullFaces(cullFaces())
    map3d.start()
    const observer = new ResizeObserver(() => {
      map?.resize()
      map3d?.resize()
    })
    observer.observe(stage)
    onCleanup(() => {
      observer.disconnect()
      map?.stop()
      map3d?.stop()
    })
  })

  createEffect(() => {
    state()
    showSim()
    showLabels()
    mode()
    if (props.active) {
      map?.resize()
      map3d?.resize()
    }
    if (map) map.dirty = true
    map3d?.markDirty()
  })

  createEffect(() => {
    map?.setSelectMode(selectOn() && mode() === '2d')
  })

  createEffect(() => {
    map?.setSelectUnit(unit())
  })

  createEffect(() => {
    map?.setShowStructures(showStructures())
  })

  createEffect(() => {
    map?.setStructureFilters(structureFilters())
  })

  createEffect(() => {
    map3d?.setCullFaces(cullFaces())
  })

  function persistStructureFilters (next: Record<string, boolean>) {
    setStructureFilters(next)
    sessionStorage.setItem(STRUCTURE_FILTERS_KEY, JSON.stringify(next))
  }

  function toggleStructureFilter (key: string) {
    const next = { ...structureFilters(), [key]: !structureFilters()[key] }
    persistStructureFilters(next)
  }

  function setDimFilters (enabled: boolean) {
    const dim = currentDim()
    const next = { ...structureFilters() }
    for (const filter of STRUCTURE_FILTERS) {
      if (filter.dim === dim) next[filter.key] = enabled
    }
    persistStructureFilters(next)
  }

  const dimFilters = () => STRUCTURE_FILTERS.filter((filter) => filter.dim === currentDim())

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
    if (mode() === '3d') {
      const self = state()?.self
      if (self) return self.x.toFixed(1) + ', ' + self.y.toFixed(1) + ', ' + self.z.toFixed(1)
      return state()?.status === 'online' ? 'Waiting for spawn' : 'Bot is offline'
    }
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

  function toggleMode () {
    const next: MapMode = mode() === '2d' ? '3d' : '2d'
    setMode(next)
    sessionStorage.setItem(MODE_KEY, next)
    if (next === '3d') {
      map?.setSelectMode(false)
    } else {
      map?.setSelectMode(selectOn())
      if (map) map.dirty = true
    }
    queueMicrotask(() => {
      map?.resize()
      map3d?.resize()
      map3d?.markDirty()
    })
  }

  function zoomIn () {
    if (mode() === '3d') map3d?.zoomIn()
    else map?.zoomIn()
  }

  function zoomOut () {
    if (mode() === '3d') map3d?.zoomOut()
    else map?.zoomOut()
  }

  function recenter () {
    if (mode() === '3d') map3d?.recenter()
    else map?.recenter()
  }

  return (
    <section class="screen map-screen active">
      <div class="map-stage" ref={stage}>
        <canvas
          ref={canvas2d}
          class="map-canvas-2d"
          style={{ display: mode() === '2d' ? 'block' : 'none' }}
        />
        <canvas
          ref={canvas3d}
          class="map-canvas-3d"
          style={{ display: mode() === '3d' ? 'block' : 'none' }}
        />
        <div class="map-tools">
          <md-filled-tonal-icon-button
            class={mode() === '3d' ? 'map-tool-on' : undefined}
            aria-label={mode() === '3d' ? 'Switch to 2D map' : 'Switch to 3D sections'}
            aria-pressed={mode() === '3d' ? 'true' : 'false'}
            onClick={toggleMode}
          >
            <NavIcon name="view-3d" filled={mode() === '3d'} />
          </md-filled-tonal-icon-button>
          <md-filled-tonal-icon-button aria-label="Zoom in" onClick={zoomIn}><NavIcon name="zoom-in" /></md-filled-tonal-icon-button>
          <md-filled-tonal-icon-button aria-label="Zoom out" onClick={zoomOut}><NavIcon name="zoom-out" /></md-filled-tonal-icon-button>
          <md-filled-tonal-icon-button aria-label="Recenter on the bot" onClick={recenter}><NavIcon name="recenter" /></md-filled-tonal-icon-button>
          <Show when={mode() === '3d'}>
            <md-filled-tonal-icon-button
              class={cullFaces() ? 'map-tool-on' : undefined}
              aria-label={cullFaces() ? 'Disable face culling' : 'Enable face culling'}
              aria-pressed={cullFaces() ? 'true' : 'false'}
              onClick={() => {
                const next = !cullFaces()
                setCullFaces(next)
                sessionStorage.setItem(CULL_KEY, next ? '1' : '0')
              }}
            >
              <NavIcon name="cull" filled={cullFaces()} />
            </md-filled-tonal-icon-button>
          </Show>
          <Show when={mode() === '2d'}>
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
          <Show when={mode() === '2d'}>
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
            <md-filled-tonal-icon-button
              class={showStructures() ? 'map-tool-on' : undefined}
              aria-label={showStructures() ? 'Hide structures' : 'Show structures'}
              aria-pressed={showStructures() ? 'true' : 'false'}
              onClick={() => {
                const next = !showStructures()
                setShowStructures(next)
                sessionStorage.setItem(STRUCTURES_KEY, next ? '1' : '0')
              }}
            >
              <NavIcon name="structures" filled={showStructures()} />
            </md-filled-tonal-icon-button>
          </Show>
        </div>
        <Show when={mode() === '2d' && (selectOn() || showStructures())}>
          <div class="map-left-panels" onPointerDown={(event) => event.stopPropagation()}>
            <Show when={selectOn()}>
              <div class="map-area">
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
            <Show when={showStructures()}>
              <div class="map-structures">
                <div class="map-area-modes">
                  <button type="button" class="map-area-mode" onClick={() => setDimFilters(true)}>All</button>
                  <button type="button" class="map-area-mode" onClick={() => setDimFilters(false)}>None</button>
                </div>
                <div class="map-structure-filters">
                  <For each={dimFilters()}>
                    {(filter) => (
                      <button
                        type="button"
                        class={structureFilters()[filter.key] ? 'map-structure-chip on' : 'map-structure-chip'}
                        aria-pressed={structureFilters()[filter.key] ? 'true' : 'false'}
                        onClick={() => toggleStructureFilter(filter.key)}
                      >
                        <span class="map-structure-swatch" style={{ background: filter.color }} />
                        {filter.label}
                      </button>
                    )}
                  </For>
                </div>
              </div>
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
