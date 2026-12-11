import { createEffect, createSignal, For } from 'solid-js'
import { submitFormOnEnter } from '../form-enter'
import { unlock } from '../store'

interface FloatPill {
  id: number
  text: string
  rot1: string
  rot2: string
  dx1: string
  dx2: string
}

let nextPillId = 1

export default function LockScreen (props: { error: string }) {
  const [value, setValue] = createSignal('')
  const [shake, setShake] = createSignal(false)
  const [pills, setPills] = createSignal<FloatPill[]>([])
  let lastErrorSeen = ''

  function spawnPill (text: string) {
    const sign = Math.random() < 0.5 ? -1 : 1
    const rot1 = sign * (2.5 + Math.random() * 4.5)
    const rot2 = rot1 + sign * (2 + Math.random() * 4)
    const dx1 = (Math.random() - 0.5) * 44
    const dx2 = dx1 + (Math.random() - 0.5) * 32
    const id = nextPillId++
    setPills((list) => [
      ...list.slice(-6),
      {
        id,
        text,
        rot1: rot1.toFixed(1) + 'deg',
        rot2: rot2.toFixed(1) + 'deg',
        dx1: dx1.toFixed(0) + 'px',
        dx2: dx2.toFixed(0) + 'px'
      }
    ])
  }

  function triggerShake () {
    setShake(false)
    requestAnimationFrame(() => setShake(true))
  }

  createEffect(() => {
    const err = props.error
    if (!err) {
      lastErrorSeen = ''
      return
    }
    if (err === lastErrorSeen) return
    lastErrorSeen = err
    spawnPill(err)
    triggerShake()
  })

  async function handleSubmit (event: Event) {
    event.preventDefault()
    const trimmed = value().trim()
    if (!trimmed) {
      spawnPill('Enter a passphrase first.')
      triggerShake()
      return
    }
    lastErrorSeen = ''
    await unlock(trimmed)
  }

  return (
    <form class="lock" onSubmit={(e) => void handleSubmit(e)}>
      <div class="airlock-blob airlock-blob-1" aria-hidden="true" />
      <div class="airlock-blob airlock-blob-2" aria-hidden="true" />
      <div class="airlock-blob airlock-blob-3" aria-hidden="true" />
      <div class="airlock-grid" aria-hidden="true" />

      <div class={shake() ? 'lock-card lock-shake' : 'lock-card'} onAnimationEnd={() => setShake(false)}>
        <div class="lock-pill-layer" aria-live="polite">
          <For each={pills()}>
            {(pill) => (
              <div
                class="lock-float-pill"
                role="status"
                style={{
                  '--rot': pill.rot1,
                  '--rot2': pill.rot2,
                  '--dx': pill.dx1,
                  '--dx2': pill.dx2
                }}
                onAnimationEnd={() => setPills((list) => list.filter((p) => p.id !== pill.id))}
              >
                {pill.text}
              </div>
            )}
          </For>
        </div>

        <div class="lock-top">
          <span class="lock-badge">
            <span class="lock-dot" />
            AIRLOCK
          </span>
          <span class="lock-code">0x1A · LOCKED</span>
        </div>

        <div class="lock-head">
          <h1>Knock, knock.</h1>
          <p class="muted">Present a valid key to step inside.</p>
        </div>

        <div class="lock-fields">
          <md-outlined-text-field
            label="Passphrase"
            type="password"
            value={value()}
            onInput={(event) => setValue((event.currentTarget as HTMLInputElement).value)}
            onKeyDown={submitFormOnEnter}
          />
          <md-filled-button type="submit" class="lock-submit">Open</md-filled-button>
        </div>
      </div>
    </form>
  )
}
