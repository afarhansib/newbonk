import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import '@material/web/dialog/dialog.js'
import '@material/web/button/text-button.js'
import '@material/web/button/filled-tonal-button.js'
import { api, authQuery } from '../api'
import CardTitle from '../components/CardTitle'
import NavIcon from '../components/NavIcon'
import {
  enqueueSkinThumbnail,
  getCachedThumbnail,
  mountOrbitViewer,
  parseBedrockGeometry,
  type OrbitViewerHandle,
  type SkinModelPayload,
  type ThumbnailResult
} from '../skin-geometry'
import { postJson, token } from '../store'

interface SkinEntry {
  key: string
  displayName: string
  width?: number
  height?: number
  hasWire?: boolean
  hasLogin?: boolean
  mtimeMs?: number
}

const imageCache = new Map<string, Promise<HTMLImageElement>>()
const modelCache = new Map<string, Promise<SkinModelPayload>>()

function skinTextureUrl (key: string) {
  const q = authQuery(token())
  const sep = q ? '&' : '?'
  return `/api/skins/texture${q}${sep}key=${encodeURIComponent(key)}`
}

function loadTextureImage (key: string): Promise<HTMLImageElement> {
  const url = skinTextureUrl(key)
  let pending = imageCache.get(url)
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      const img = new Image()
      img.decoding = 'async'
      img.onload = () => resolve(img)
      img.onerror = () => {
        imageCache.delete(url)
        reject(new Error('Failed to load skin texture'))
      }
      img.src = url
    })
    imageCache.set(url, pending)
  }
  return pending
}

function loadSkinModel (key: string): Promise<SkinModelPayload> {
  let pending = modelCache.get(key)
  if (!pending) {
    pending = api<SkinModelPayload>(token(), `/api/skins/model?key=${encodeURIComponent(key)}`).catch((err) => {
      modelCache.delete(key)
      throw err
    })
    modelCache.set(key, pending)
  }
  return pending
}

async function loadSkinAssets (key: string): Promise<{ model: SkinModelPayload; image: HTMLImageElement }> {
  const [model, image] = await Promise.all([loadSkinModel(key), loadTextureImage(key)])
  return { model, image }
}

function SkinCard (props: {
  skin: SkinEntry
  active: boolean
  busy: boolean
  onApply: (key: string) => void
  onInspect: (skin: SkinEntry) => void
}) {
  let stageRef: HTMLButtonElement | undefined
  const [visible, setVisible] = createSignal(Boolean(getCachedThumbnail(props.skin.key)))
  const [thumb, setThumb] = createSignal<ThumbnailResult | null>(getCachedThumbnail(props.skin.key) ?? null)
  const [failed, setFailed] = createSignal(false)

  onMount(() => {
    if (visible()) return
    if (!stageRef || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '220px' }
    )
    observer.observe(stageRef)
    onCleanup(() => observer.disconnect())
  })

  createEffect(() => {
    const key = props.skin.key
    if (!visible() || !key) return
    const cached = getCachedThumbnail(key)
    if (cached) {
      setThumb(cached)
      return
    }
    let cancelled = false
    setFailed(false)
    enqueueSkinThumbnail(key, () => loadSkinAssets(key))
      .then((res) => {
        if (!cancelled) setThumb(res)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    onCleanup(() => { cancelled = true })
  })

  const dimsLabel = () => {
    const t = thumb()
    const w = t?.width || props.skin.width || 0
    const h = t?.height || props.skin.height || 0
    return w && h ? `${w}×${h}` : ''
  }

  return (
    <md-filled-card class={props.active ? 'skin-card active' : 'skin-card'}>
      <button
        ref={stageRef}
        type="button"
        class="skin-card-stage"
        onClick={() => props.onInspect(props.skin)}
        title="Click to inspect in 3D"
      >
        <Show
          when={thumb()}
          fallback={
            <div class="skin-card-placeholder">
              <Show when={!failed()} fallback={<span class="muted">Unavailable</span>}>
                <span class="skin-spinner" aria-hidden="true" />
              </Show>
            </div>
          }
        >
          {(t) => (
            <img
              class="skin-card-img"
              src={t().dataUrl}
              alt={props.skin.displayName || props.skin.key}
              draggable={false}
            />
          )}
        </Show>
        <span class="skin-card-3d-hint" aria-hidden="true">
          <NavIcon name="view-3d" />
        </span>
      </button>

      <div class="skin-card-body">
        <div class="skin-card-name" title={props.skin.displayName || props.skin.key}>
          {props.skin.displayName || props.skin.key}
        </div>
        <div class="skin-card-badges">
          <Show when={thumb()}>
            {(t) => (
              <span class={t().isCustom ? 'hall-book done' : 'hall-book'}>
                {t().isCustom ? 'Custom 3D' : 'Standard'}
              </span>
            )}
          </Show>
          <Show when={dimsLabel()}>
            <span class="hall-book">{dimsLabel()}</span>
          </Show>
        </div>
        <button
          type="button"
          class={props.active ? 'plan-btn active skin-card-apply' : 'plan-btn skin-card-apply'}
          disabled={props.busy}
          onClick={() => props.onApply(props.skin.key)}
        >
          {props.active ? 'Active' : 'Apply'}
        </button>
      </div>
    </md-filled-card>
  )
}

function SkinOrbitDialog (props: {
  skin: SkinEntry | null
  active: boolean
  busy: boolean
  onClose: () => void
  onApply: (key: string) => void
}) {
  let canvasRef: HTMLCanvasElement | undefined
  let viewer: OrbitViewerHandle | null = null
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal('')
  const [geoInfo, setGeoInfo] = createSignal<{ id: string; isCustom: boolean; w: number; h: number } | null>(null)

  createEffect(() => {
    const skin = props.skin
    viewer?.dispose()
    viewer = null
    setGeoInfo(null)
    setError('')
    if (!skin) return

    let cancelled = false
    setLoading(true)
    loadSkinAssets(skin.key)
      .then(({ model, image }) => {
        if (cancelled) return
        const parsed = parseBedrockGeometry(model)
        setGeoInfo({
          id: parsed.identifier || 'standard',
          isCustom: parsed.isCustom,
          w: model.width || image.naturalWidth,
          h: model.height || image.naturalHeight
        })
        setLoading(false)
        // Mount after the dialog layout is visible
        requestAnimationFrame(() => {
          if (cancelled || !canvasRef) return
          viewer = mountOrbitViewer(canvasRef, model, image)
        })
      })
      .catch((err) => {
        if (cancelled) return
        setLoading(false)
        setError(err instanceof Error ? err.message : 'Failed to load 3D model')
      })

    onCleanup(() => {
      cancelled = true
      viewer?.dispose()
      viewer = null
    })
  })

  return (
    <md-dialog
      class="skin-orbit-dialog"
      prop:open={Boolean(props.skin)}
      on:close={() => props.onClose()}
      on:cancel={() => props.onClose()}
    >
      <div slot="headline">{props.skin?.displayName || props.skin?.key || 'Skin Preview'}</div>
      <div slot="content" class="skin-orbit-content">
        <div class="skin-orbit-stage">
          <canvas ref={canvasRef} class="skin-orbit-canvas" />
          <Show when={loading()}>
            <div class="skin-orbit-overlay">
              <span class="skin-spinner" aria-hidden="true" />
            </div>
          </Show>
          <Show when={error()}>
            <div class="skin-orbit-overlay">
              <span class="error">{error()}</span>
            </div>
          </Show>
        </div>
        <div class="skin-orbit-meta">
          <span class="muted">Drag to rotate · Scroll to zoom</span>
          <Show when={geoInfo()}>
            {(info) => (
              <div class="skin-card-badges">
                <span class={info().isCustom ? 'hall-book done' : 'hall-book'}>
                  {info().isCustom ? 'Custom 3D' : 'Standard'}
                </span>
                <span class="hall-book">{info().w}×{info().h}</span>
                <span class="hall-book mono">{info().id}</span>
              </div>
            )}
          </Show>
        </div>
      </div>
      <div slot="actions">
        <md-text-button onClick={() => viewer?.reset()}>Reset view</md-text-button>
        <Show when={props.skin}>
          {(s) => (
            <md-filled-tonal-button
              disabled={props.busy}
              onClick={() => props.onApply(s().key)}
            >
              {props.active ? 'Active' : 'Apply'}
            </md-filled-tonal-button>
          )}
        </Show>
        <md-text-button onClick={() => props.onClose()}>Close</md-text-button>
      </div>
    </md-dialog>
  )
}

export default function SkinsScreen () {
  const [skins, setSkins] = createSignal<SkinEntry[]>([])
  const [activeSkin, setActiveSkin] = createSignal<string | null>(null)
  const [filter, setFilter] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [loading, setLoading] = createSignal(true)
  const [statusMsg, setStatusMsg] = createSignal('')
  const [inspectSkin, setInspectSkin] = createSignal<SkinEntry | null>(null)

  async function loadSkins () {
    setLoading(true)
    try {
      const res = await api<{ active: string | null; skins: SkinEntry[] }>(token(), '/api/skins')
      setActiveSkin(res.active)
      setSkins(res.skins || [])
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to load skins')
    } finally {
      setLoading(false)
    }
  }

  onMount(() => { void loadSkins() })

  const filteredSkins = createMemo(() => {
    const q = filter().trim().toLowerCase()
    const list = skins()
    if (!q) return list
    return list.filter((s) =>
      s.key.toLowerCase().includes(q) || s.displayName.toLowerCase().includes(q)
    )
  })

  const activeEntry = createMemo(() => {
    const key = activeSkin()
    if (!key) return null
    return skins().find((s) => s.key === key) || null
  })

  async function applySkin (key: string) {
    setBusy(true)
    setStatusMsg('')
    try {
      const res = await postJson('/api/skins', { key }) as { active?: string }
      const next = res.active || key
      setActiveSkin(next)
      const entry = skins().find((s) => s.key === next)
      setStatusMsg(`Switched to ${entry?.displayName || next}`)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Skin switch failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="skins-screen">
      <md-filled-card class="card skins-toolbar">
        <div class="skins-toolbar-head">
          <div class="skins-toolbar-title">
            <CardTitle title={`Skin Catalog (${filteredSkins().length}${filter().trim() ? ` / ${skins().length}` : ''})`} />
            <span class="hall-book done">
              Active: {activeEntry()?.displayName || activeSkin() || 'default'}
            </span>
          </div>
          <div class="skins-toolbar-controls">
            <input
              class="trade-search"
              type="search"
              placeholder="Search skins…"
              value={filter()}
              onInput={(e) => setFilter(e.currentTarget.value)}
            />
            <md-filled-tonal-button onClick={() => void loadSkins()} disabled={busy() || loading()}>
              Refresh
            </md-filled-tonal-button>
          </div>
        </div>
        <Show when={statusMsg()}>
          <p class="muted skins-status">{statusMsg()}</p>
        </Show>
      </md-filled-card>

      <Show
        when={!loading() || skins().length > 0}
        fallback={<p class="muted">Loading captured skins…</p>}
      >
        <Show
          when={filteredSkins().length > 0}
          fallback={<p class="muted">No skins match "{filter().trim()}".</p>}
        >
          <div class="skins-grid">
            <For each={filteredSkins()}>
              {(skin) => (
                <SkinCard
                  skin={skin}
                  active={activeSkin() === skin.key}
                  busy={busy()}
                  onApply={(key) => void applySkin(key)}
                  onInspect={(s) => setInspectSkin(s)}
                />
              )}
            </For>
          </div>
        </Show>
      </Show>

      <SkinOrbitDialog
        skin={inspectSkin()}
        active={Boolean(inspectSkin() && activeSkin() === inspectSkin()!.key)}
        busy={busy()}
        onClose={() => setInspectSkin(null)}
        onApply={(key) => void applySkin(key)}
      />
    </div>
  )
}
