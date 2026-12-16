import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'

export interface DateTimeRangePickerProps {
  fromMs: number
  toMs: number
  minMs?: number | null
  maxMs?: number | null
  busy?: boolean
  onApply: (fromMs: number, toMs: number) => void
  onCancel?: () => void
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function pad2 (n: number) {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0')
}

function startOfDayMs (d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function formatEndpoint (ms: number) {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return '—'
  const mon = d.toLocaleString(undefined, { month: 'short' })
  return `${mon} ${d.getDate()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function formatSpan (ms: number) {
  if (ms <= 0) return 'Invalid range'
  const totalMin = Math.round(ms / 60_000)
  if (totalMin < 60) return `${totalMin}m`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h < 24) return m ? `${h}h ${m}m` : `${h}h`
  const days = Math.floor(h / 24)
  const remH = h % 24
  return remH ? `${days}d ${remH}h` : `${days}d`
}

export default function DateTimeRangePicker (props: DateTimeRangePickerProps) {
  const [active, setActive] = createSignal<'from' | 'to'>('from')
  const [fromVal, setFromVal] = createSignal(props.fromMs)
  const [toVal, setToVal] = createSignal(props.toMs)
  const [viewYear, setViewYear] = createSignal(new Date(props.fromMs).getFullYear())
  const [viewMonth, setViewMonth] = createSignal(new Date(props.fromMs).getMonth())

  createEffect(() => {
    const f = props.fromMs
    const t = props.toMs
    if (Number.isFinite(f) && f > 0) setFromVal(f)
    if (Number.isFinite(t) && t > 0) setToVal(t)
  })

  const activeMs = () => (active() === 'from' ? fromVal() : toVal())
  const activeDate = createMemo(() => new Date(activeMs()))

  function switchActive (next: 'from' | 'to') {
    setActive(next)
    const d = new Date(next === 'from' ? fromVal() : toVal())
    if (!Number.isNaN(d.getTime())) {
      setViewYear(d.getFullYear())
      setViewMonth(d.getMonth())
    }
  }

  function updateActiveDate (mutator: (d: Date) => void) {
    const d = new Date(activeMs())
    mutator(d)
    const ms = d.getTime()
    if (active() === 'from') {
      setFromVal(ms)
      if (ms >= toVal()) {
        setToVal(ms + 15 * 60_000)
      }
    } else {
      setToVal(ms)
      if (ms <= fromVal()) {
        setFromVal(ms - 15 * 60_000)
      }
    }
  }

  function shiftMonth (delta: number) {
    const d = new Date(viewYear(), viewMonth() + delta, 1)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth())
  }

  function pickDay (year: number, month: number, day: number) {
    updateActiveDate((d) => {
      d.setFullYear(year, month, day)
    })
  }

  function stepHour (delta: number) {
    updateActiveDate((d) => {
      d.setHours((d.getHours() + delta + 24) % 24)
    })
  }

  function stepMinute (delta: number) {
    updateActiveDate((d) => {
      d.setMinutes((d.getMinutes() + delta + 60) % 60)
    })
  }

  function setHourDirect (raw: string) {
    const n = Number(raw)
    if (!Number.isFinite(n)) return
    updateActiveDate((d) => {
      d.setHours(Math.max(0, Math.min(23, Math.floor(n))))
    })
  }

  function setMinuteDirect (raw: string) {
    const n = Number(raw)
    if (!Number.isFinite(n)) return
    updateActiveDate((d) => {
      d.setMinutes(Math.max(0, Math.min(59, Math.floor(n))))
    })
  }

  const monthLabel = createMemo(() => {
    const d = new Date(viewYear(), viewMonth(), 1)
    return d.toLocaleString(undefined, { month: 'long', year: 'numeric' })
  })

  const calendarCells = createMemo(() => {
    const y = viewYear()
    const m = viewMonth()
    const firstDow = new Date(y, m, 1).getDay()
    const daysInMonth = new Date(y, m + 1, 0).getDate()
    const cells: Array<{ day: number; ms: number } | null> = []
    for (let i = 0; i < firstDow; i++) cells.push(null)
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({ day, ms: new Date(y, m, day).getTime() })
    }
    return cells
  })

  const fromDayMs = createMemo(() => startOfDayMs(new Date(fromVal())))
  const toDayMs = createMemo(() => startOfDayMs(new Date(toVal())))
  const minDayMs = createMemo(() => (props.minMs ? startOfDayMs(new Date(props.minMs)) : null))
  const maxDayMs = createMemo(() => (props.maxMs ? startOfDayMs(new Date(props.maxMs)) : null))
  const spanMs = () => toVal() - fromVal()
  const isValid = () => spanMs() > 0

  return (
    <div class="m3-dtp">
      {/* Dual From / To Endpoint Selector */}
      <div class="m3-dtp-endpoints">
        <button
          type="button"
          class={active() === 'from' ? 'm3-dtp-endpoint active' : 'm3-dtp-endpoint'}
          onClick={() => switchActive('from')}
        >
          <span class="m3-dtp-ep-lbl">From</span>
          <span class="m3-dtp-ep-val">{formatEndpoint(fromVal())}</span>
        </button>
        <md-icon class="m3-dtp-arrow">arrow_forward</md-icon>
        <button
          type="button"
          class={active() === 'to' ? 'm3-dtp-endpoint active' : 'm3-dtp-endpoint'}
          onClick={() => switchActive('to')}
        >
          <span class="m3-dtp-ep-lbl">To</span>
          <span class="m3-dtp-ep-val">{formatEndpoint(toVal())}</span>
        </button>
      </div>

      {/* Month Calendar */}
      <div class="m3-dtp-cal-head">
        <button
          type="button"
          class="map-icon-btn"
          aria-label="Previous month"
          onClick={() => shiftMonth(-1)}
        >
          <md-icon>chevron_left</md-icon>
        </button>
        <span class="m3-dtp-month">{monthLabel()}</span>
        <button
          type="button"
          class="map-icon-btn"
          aria-label="Next month"
          onClick={() => shiftMonth(1)}
        >
          <md-icon>chevron_right</md-icon>
        </button>
      </div>

      <div class="m3-dtp-weekdays">
        <For each={WEEKDAYS}>{(w) => <span>{w}</span>}</For>
      </div>

      <div class="m3-dtp-grid">
        <For each={calendarCells()}>{(cell) => {
          if (!cell) return <span class="m3-dtp-empty" />
          const isStart = () => cell.ms === fromDayMs()
          const isEnd = () => cell.ms === toDayMs()
          const inRange = () => cell.ms > fromDayMs() && cell.ms < toDayMs()
          const hasData = () => {
            const lo = minDayMs()
            const hi = maxDayMs()
            if (lo == null || hi == null) return true
            return cell.ms >= lo && cell.ms <= hi
          }
          return (
            <button
              type="button"
              class={`m3-dtp-day${isStart() || isEnd() ? ' endpoint' : ''}${inRange() ? ' in-range' : ''}${!hasData() ? ' muted' : ''}`}
              onClick={() => pickDay(viewYear(), viewMonth(), cell.day)}
            >
              {cell.day}
            </button>
          )
        }}</For>
      </div>

      {/* Custom 24h Time Picker */}
      <div class="m3-dtp-time">
        <span class="m3-dtp-time-lbl">
          {active() === 'from' ? 'Start time' : 'End time'}
        </span>
        <div class="m3-dtp-time-inputs">
          <div class="m3-dtp-spinner">
            <button type="button" class="m3-dtp-step" aria-label="Increase hour" onClick={() => stepHour(1)}>
              <md-icon>keyboard_arrow_up</md-icon>
            </button>
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              class="m3-dtp-num"
              aria-label="Hour"
              value={pad2(activeDate().getHours())}
              onChange={(e) => setHourDirect(e.currentTarget.value)}
            />
            <button type="button" class="m3-dtp-step" aria-label="Decrease hour" onClick={() => stepHour(-1)}>
              <md-icon>keyboard_arrow_down</md-icon>
            </button>
          </div>
          <span class="m3-dtp-colon">:</span>
          <div class="m3-dtp-spinner">
            <button type="button" class="m3-dtp-step" aria-label="Increase minute" onClick={() => stepMinute(1)}>
              <md-icon>keyboard_arrow_up</md-icon>
            </button>
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              class="m3-dtp-num"
              aria-label="Minute"
              value={pad2(activeDate().getMinutes())}
              onChange={(e) => setMinuteDirect(e.currentTarget.value)}
            />
            <button type="button" class="m3-dtp-step" aria-label="Decrease minute" onClick={() => stepMinute(-1)}>
              <md-icon>keyboard_arrow_down</md-icon>
            </button>
          </div>
          <div class="m3-dtp-quick-mins">
            <For each={[0, 15, 30, 45]}>{(m) => (
              <button
                type="button"
                class={activeDate().getMinutes() === m ? 'm3-dtp-qmin on' : 'm3-dtp-qmin'}
                onClick={() => updateActiveDate((d) => { d.setMinutes(m, 0, 0) })}
              >
                :{pad2(m)}
              </button>
            )}</For>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div class="m3-dtp-footer">
        <span class={isValid() ? 'm3-dtp-span' : 'm3-dtp-span invalid'}>
          {formatSpan(spanMs())}
          <Show when={spanMs() > 30 * 60_000}> · 3D frames cap 30m</Show>
        </span>
        <div class="m3-dtp-actions">
          <Show when={props.onCancel}>
            <button type="button" class="map-icon-chip" onClick={() => props.onCancel?.()}>
              Cancel
            </button>
          </Show>
          <button
            type="button"
            class="map-icon-chip primary"
            disabled={props.busy || !isValid()}
            onClick={() => props.onApply(fromVal(), toVal())}
          >
            <md-icon>check</md-icon>
            <span>Apply</span>
          </button>
        </div>
      </div>
    </div>
  )
}
