import { createSignal, For, onCleanup, Show } from 'solid-js'
import type { PlayerEffectState } from '../types'

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']

function formatLevel (amplifier: number): string {
  if (amplifier <= 0) return ''
  return ROMAN[amplifier] || String(amplifier + 1)
}

function formatRemaining (eff: PlayerEffectState, nowMs: number): string {
  if (eff.infinite || eff.expiresAt == null) return '∞'
  const sec = Math.max(0, Math.ceil((eff.expiresAt - nowMs) / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function effectIcon (eff: PlayerEffectState): string {
  if (eff.category === 'omen') return 'science'
  if (eff.category === 'harmful') return 'warning'
  if (eff.id === 29) return 'military_tech' // Hero of the Village
  if (eff.id === 10 || eff.id === 21 || eff.id === 22) return 'favorite'
  if (eff.id === 12) return 'local_fire_department'
  if (eff.id === 16) return 'visibility'
  return 'auto_awesome'
}

export default function PlayerEffectsStrip (props: {
  effects?: PlayerEffectState[]
  emptyText?: string
}) {
  const [nowMs, setNowMs] = createSignal(Date.now())
  const id = window.setInterval(() => setNowMs(Date.now()), 1000)
  onCleanup(() => window.clearInterval(id))

  const visible = () => {
    const now = nowMs()
    return (props.effects || []).filter((e) => e.infinite || e.expiresAt == null || e.expiresAt > now - 1000)
  }

  return (
    <Show
      when={visible().length > 0}
      fallback={
        <Show when={props.emptyText}>
          <span class="effects-empty">{props.emptyText}</span>
        </Show>
      }
    >
      <div class="effects-strip" aria-label="Active status effects">
        <For each={visible()}>{(eff) => {
          const lvl = () => formatLevel(eff.amplifier)
          return (
            <span class={`effect-pill cat-${eff.category}`} title={`${eff.name}${lvl() ? ` ${lvl()}` : ''} (${formatRemaining(eff, nowMs())})`}>
              <md-icon>{effectIcon(eff)}</md-icon>
              <span class="effect-pill-name">
                {eff.name}{lvl() ? ` ${lvl()}` : ''}
              </span>
              <span class="effect-pill-time">{formatRemaining(eff, nowMs())}</span>
            </span>
          )
        }}</For>
      </div>
    </Show>
  )
}
