import { createSignal } from 'solid-js'
import { submitFormOnEnter } from '../form-enter'
import { unlock } from '../store'

export default function LockScreen (props: { error: string }) {
  const [value, setValue] = createSignal('')
  return (
    <form class="lock" onSubmit={(event) => { event.preventDefault(); void unlock(value().trim()) }}>
      <md-elevated-card class="lock-card">
        <p class="eyebrow">newbonk</p>
        <h1>Unlock dashboard</h1>
        <p class="muted">This panel needs the token from DASHBOARD_TOKEN.</p>
        <md-outlined-text-field
          label="Token"
          type="password"
          value={value()}
          onInput={(event) => setValue((event.currentTarget as HTMLInputElement).value)}
          onKeyDown={submitFormOnEnter}
        />
        {props.error && <p class="error">{props.error}</p>}
        <md-filled-button type="submit">Continue</md-filled-button>
      </md-elevated-card>
    </form>
  )
}
