import { createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { api } from '../api'
import CardTitle from '../components/CardTitle'
import NavIcon from '../components/NavIcon'
import { token } from '../store'

interface BookStat {
  key: string
  id: number
  name: string
  lvl: number
  count: number
  rollsSeen: number
  rollProbPct: number
  slot1Count: number
  slot1ProbPct: number
  slot3Count: number
  slot5Count: number
  slot7Count: number
  expectedRolls: number | null
  expectedSlot1Rolls: number | null
  minEmeralds: number | null
  medianEmeralds: number | null
  maxEmeralds: number | null
  avgEmeralds: number | null
}

interface FamilyStat {
  name: string
  id: number
  count: number
  rollsSeen: number
  rollProbPct: number
  levels: Array<{ lvl: number; count: number }>
}

interface SlotStat {
  slot: number
  total: number
  enchCount: number
  enchPct: number
  topItems: Array<{ label: string; count: number; pct: number }>
}

interface OtherTrade {
  label: string
  count: number
  pct: number
}

interface RecentRoll {
  t: string
  attempt: number
  villagerId: string
  books: Array<{ slot: number; emeralds: number; ench: string }>
}

interface HallLocked {
  bayIndex: number
  villagerId: string
  books: Array<{ key: string; emeralds: number; slot: number }>
  lockTrade: string
  attempts: number
  lockedAt: string
}

interface HallState {
  status: 'idle' | 'running' | 'paused_batch' | 'paused_user' | 'paused_lock_failed' | 'completed'
  config: {
    maxVillagers: number
    maxEmeralds: number
    pauseEvery: number
    direction: 'right' | 'left'
    stepBlocks: number
  }
  remaining: string[]
  allBooks: string[]
  locked: HallLocked[]
  batchCount: number
  currentBayAttempts: number
  totalAttempts: number
  requiredNow: number
  lastError: string
}

interface TradeSurveyResponse {
  totalRolls: number
  totalEnchOffers: number
  avgEnchPerRoll: number
  rollsPerHour: number
  durationMs: number
  firstT: string | null
  lastT: string | null
  villagers: string[]
  books: BookStat[]
  families: FamilyStat[]
  slots: SlotStat[]
  otherTrades: OtherTrade[]
  recentRolls: RecentRoll[]
}

type SortKey = 'prob' | 'slot1' | 'minEm' | 'avgEm' | 'name'

function formatDuration (ms: number) {
  if (!ms) return '0m'
  const mins = Math.floor(ms / 60000)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h ? `${h}h ${m}m` : `${m}m`
}

export default function TradesScreen () {
  const [data, setData] = createSignal<TradeSurveyResponse | null>(null)
  const [hall, setHall] = createSignal<HallState | null>(null)
  const [hallError, setHallError] = createSignal('')
  const [hallBusy, setHallBusy] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal('')
  const [search, setSearch] = createSignal('')
  const [sortBy, setSortBy] = createSignal<SortKey>('prob')
  const [slot1Only, setSlot1Only] = createSignal(false)
  const [maxLvlOnly, setMaxLvlOnly] = createSignal(false)
  const [planned, setPlanned] = createSignal<string[]>([
    'Mending 1',
    'Unbreaking 3',
    'Efficiency 5',
    'Fortune 3',
    'Silk Touch 1',
    'Protection 4',
    'Sharpness 5'
  ])

  async function load () {
    setLoading(true)
    setError('')
    try {
      const res = await api<TradeSurveyResponse>(token(), '/api/trade-survey')
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load trade survey')
    } finally {
      setLoading(false)
    }
  }

  async function loadHall () {
    try {
      const res = await api<HallState>(token(), '/api/hall')
      setHall(res)
    } catch { /* ignore if offline */ }
  }

  async function hallAction (action: string, extra: Record<string, unknown> = {}) {
    setHallBusy(true)
    setHallError('')
    try {
      const res = await api<HallState>(token(), '/api/hall', {
        method: 'POST',
        body: JSON.stringify({ action, ...extra })
      })
      setHall(res)
    } catch (err) {
      setHallError(err instanceof Error ? err.message : 'Hall action failed')
    } finally {
      setHallBusy(false)
    }
  }

  onMount(() => {
    void load()
    void loadHall()
    const timer = setInterval(() => {
      if (hall()?.status === 'running') void loadHall()
    }, 2000)
    onCleanup(() => clearInterval(timer))
  })

  const maxLevelByFamily = createMemo(() => {
    const map = new Map<string, number>()
    for (const b of data()?.books || []) {
      map.set(b.name, Math.max(map.get(b.name) || 0, b.lvl))
    }
    return map
  })

  const filteredBooks = createMemo(() => {
    const q = search().trim().toLowerCase()
    const maxMap = maxLevelByFamily()
    const list = (data()?.books || []).filter((b) => {
      if (q && !b.key.toLowerCase().includes(q)) return false
      if (slot1Only() && b.slot1Count === 0) return false
      if (maxLvlOnly() && b.lvl !== maxMap.get(b.name)) return false
      return true
    })
    const key = sortBy()
    return list.slice().sort((a, b) => {
      if (key === 'slot1') return b.slot1Count - a.slot1Count || b.rollsSeen - a.rollsSeen
      if (key === 'minEm') return (a.minEmeralds ?? 999) - (b.minEmeralds ?? 999)
      if (key === 'avgEm') return (a.avgEmeralds ?? 999) - (b.avgEmeralds ?? 999)
      if (key === 'name') return a.key.localeCompare(b.key)
      return b.rollsSeen - a.rollsSeen || a.key.localeCompare(b.key)
    })
  })

  const maxProb = createMemo(() => {
    const books = data()?.books || []
    return books.reduce((m, b) => Math.max(m, b.rollProbPct), 1)
  })

  const planStats = createMemo(() => {
    const d = data()
    if (!d || !d.totalRolls) return { combinedPct: 0, expectedRolls: 0, estMinutes: 0, items: [] as BookStat[] }
    const byKey = new Map(d.books.map((b) => [b.key, b]))
    const items = planned().map((k) => byKey.get(k)).filter(Boolean) as BookStat[]
    const combinedPct = items.reduce((sum, b) => sum + (slot1Only() ? b.slot1ProbPct : b.rollProbPct), 0)
    const expectedRolls = combinedPct > 0 ? 100 / combinedPct : 0
    const estMinutes = d.rollsPerHour > 0 && expectedRolls > 0 ? (expectedRolls / d.rollsPerHour) * 60 : 0
    return {
      combinedPct: Number(combinedPct.toFixed(2)),
      expectedRolls: Number(expectedRolls.toFixed(1)),
      estMinutes: Number(estMinutes.toFixed(1)),
      items
    }
  })

  function togglePlan (key: string) {
    setPlanned((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key])
  }

  return (
    <div class="trades-screen">
      <div class="trades-grid">
        <Show when={hall()}>
          {(h) => {
            const remSet = () => new Set(h().remaining)
            const isRunning = () => h().status === 'running'
            return (
              <md-filled-card class="card trades-wide">
                <div class="card-body">
                  <div class="trades-head">
                    <CardTitle title={`Trading Hall Packer (${h().status})`} />
                    <div class="trades-filters">
                      <Show when={!isRunning()} fallback={
                        <md-filled-tonal-button onClick={() => void hallAction('pause')} disabled={hallBusy()}>
                          <NavIcon name="stop" slot="icon" />
                          Pause
                        </md-filled-tonal-button>
                      }>
                        <md-filled-button onClick={() => void hallAction('start')} disabled={hallBusy() || h().status === 'completed'}>
                          {h().status === 'idle' ? 'Start Hall' : 'Resume'}
                        </md-filled-button>
                      </Show>
                      <Show when={h().status === 'paused_lock_failed'}>
                        <md-filled-tonal-button onClick={() => void hallAction('mark_locked')} disabled={hallBusy()}>
                          Mark Locked &amp; Next
                        </md-filled-tonal-button>
                      </Show>
                      <md-filled-tonal-button onClick={() => void hallAction('skip')} disabled={hallBusy() || isRunning()}>
                        Skip Bay
                      </md-filled-tonal-button>
                      <md-filled-tonal-button onClick={() => void hallAction('reset')} disabled={hallBusy() || isRunning()}>
                        Reset
                      </md-filled-tonal-button>
                    </div>
                  </div>

                  <Show when={hallError()}><p class="error">{hallError()}</p></Show>
                  <Show when={h().lastError}><p class="error">{h().lastError}</p></Show>

                  <div class="kpi-row">
                    <div class="kpi"><span class="kpi-val">{h().locked.length} / {h().config.maxVillagers}</span><span class="kpi-lbl">Villagers</span></div>
                    <div class="kpi"><span class="kpi-val">{h().allBooks.length - h().remaining.length} / {h().allBooks.length}</span><span class="kpi-lbl">Books Packed</span></div>
                    <div class="kpi"><span class="kpi-val">{h().batchCount} / {h().config.pauseEvery || '∞'}</span><span class="kpi-lbl">Batch</span></div>
                    <div class="kpi"><span class="kpi-val">{h().requiredNow}+</span><span class="kpi-lbl">Need Hits Now</span></div>
                    <div class="kpi"><span class="kpi-val">{h().currentBayAttempts}</span><span class="kpi-lbl">Bay Rolls</span></div>
                    <div class="kpi"><span class="kpi-val">{h().totalAttempts}</span><span class="kpi-lbl">Total Rolls</span></div>
                  </div>

                  <div class="trades-filters">
                    <label class="trade-check">
                      Dir
                      <select
                        class="trade-select"
                        value={h().config.direction}
                        disabled={isRunning()}
                        onChange={(e) => void hallAction('config', { direction: e.currentTarget.value })}
                      >
                        <option value="right">Right</option>
                        <option value="left">Left</option>
                      </select>
                    </label>
                    <label class="trade-check">
                      Spacing
                      <select
                        class="trade-select"
                        value={String(h().config.stepBlocks)}
                        disabled={isRunning()}
                        onChange={(e) => void hallAction('config', { stepBlocks: Number(e.currentTarget.value) })}
                      >
                        <option value="1">1 block</option>
                        <option value="2">2 blocks</option>
                      </select>
                    </label>
                    <label class="trade-check">
                      Max Em
                      <input
                        class="trade-search"
                        style={{ width: '64px' }}
                        type="number"
                        value={h().config.maxEmeralds}
                        disabled={isRunning()}
                        onChange={(e) => void hallAction('config', { maxEmeralds: Number(e.currentTarget.value) })}
                      />
                    </label>
                    <label class="trade-check">
                      Target V
                      <input
                        class="trade-search"
                        style={{ width: '64px' }}
                        type="number"
                        value={h().config.maxVillagers}
                        disabled={isRunning()}
                        onChange={(e) => void hallAction('config', { maxVillagers: Number(e.currentTarget.value) })}
                      />
                    </label>
                    <label class="trade-check">
                      Pause Every
                      <input
                        class="trade-search"
                        style={{ width: '64px' }}
                        type="number"
                        value={h().config.pauseEvery}
                        disabled={isRunning()}
                        onChange={(e) => void hallAction('config', { pauseEvery: Number(e.currentTarget.value) })}
                      />
                    </label>
                  </div>

                  <div class="hall-books">
                    <For each={h().allBooks}>
                      {(book) => {
                        const done = () => !remSet().has(book)
                        return <span class={done() ? 'hall-book done' : 'hall-book'}>{book}</span>
                      }}
                    </For>
                  </div>

                  <Show when={h().locked.length > 0}>
                    <div class="trade-table-wrap short">
                      <table class="trade-table">
                        <thead>
                          <tr><th>Bay</th><th>Villager</th><th>Books</th><th>Locked Via</th><th>Rolls</th></tr>
                        </thead>
                        <tbody>
                          <For each={h().locked}>
                            {(row) => (
                              <tr>
                                <td class="mono">#{row.bayIndex}</td>
                                <td class="mono">{row.villagerId || '—'}</td>
                                <td>{row.books.map((b) => `${b.key} (${b.emeralds}em)`).join(', ')}</td>
                                <td class="muted">{row.lockTrade}</td>
                                <td class="mono">{row.attempts}</td>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </table>
                    </div>
                  </Show>
                </div>
              </md-filled-card>
            )
          }}
        </Show>

        <md-filled-card class="card trades-wide">
          <div class="card-body">
            <div class="trades-head">
              <CardTitle title="Trade Survey Analysis" />
              <md-filled-tonal-button onClick={() => void load()} disabled={loading()}>
                <NavIcon name="refresh" slot="icon" />
                {loading() ? 'Loading…' : 'Refresh'}
              </md-filled-tonal-button>
            </div>
            <Show when={error()}><p class="error">{error()}</p></Show>
            <Show when={data()} fallback={<p class="muted">Loading survey data…</p>}>
              {(d) => (
                <div class="kpi-row">
                  <div class="kpi"><span class="kpi-val">{d().totalRolls.toLocaleString()}</span><span class="kpi-lbl">Total Rolls</span></div>
                  <div class="kpi"><span class="kpi-val">{d().totalEnchOffers.toLocaleString()}</span><span class="kpi-lbl">Book Offers</span></div>
                  <div class="kpi"><span class="kpi-val">{d().avgEnchPerRoll}</span><span class="kpi-lbl">Books / Roll</span></div>
                  <div class="kpi"><span class="kpi-val">{d().rollsPerHour}/hr</span><span class="kpi-lbl">Roll Speed</span></div>
                  <div class="kpi"><span class="kpi-val">{formatDuration(d().durationMs)}</span><span class="kpi-lbl">Run Time</span></div>
                  <div class="kpi"><span class="kpi-val">{d().books.length}</span><span class="kpi-lbl">Unique Books</span></div>
                  <div class="kpi"><span class="kpi-val">{d().families.length}</span><span class="kpi-lbl">Enchant Types</span></div>
                </div>
              )}
            </Show>
          </div>
        </md-filled-card>

        <Show when={data() && data()!.totalRolls > 0}>
          <md-filled-card class="card">
            <div class="card-body">
              <CardTitle title="Trade Slots (Tier 1–5)" />
              <div class="slot-bars">
                <For each={data()!.slots}>
                  {(s) => (
                    <div class="slot-row">
                      <span class="mono slot-name">Slot {s.slot}</span>
                      <div class="bar-track">
                        <div class="bar-fill" style={{ width: `${s.enchPct}%` }} />
                      </div>
                      <span class="mono slot-pct">{s.enchPct}% book</span>
                      <span class="muted slot-top">
                        {s.topItems[0] ? s.topItems[0].label : 'Enchanted Book'}
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </md-filled-card>

          <md-filled-card class="card">
            <div class="card-body">
              <CardTitle title="Hall Planner (Selected Wishlist)" />
              <div class="kpi-row">
                <div class="kpi">
                  <span class="kpi-val">{planStats().combinedPct}%</span>
                  <span class="kpi-lbl">{slot1Only() ? 'Slot 1 Hit / Roll' : 'Any-Slot Hit / Roll'}</span>
                </div>
                <div class="kpi">
                  <span class="kpi-val">{planStats().expectedRolls || '—'}</span>
                  <span class="kpi-lbl">Avg Rolls / Bay</span>
                </div>
                <div class="kpi">
                  <span class="kpi-val">{planStats().estMinutes ? `${planStats().estMinutes}m` : '—'}</span>
                  <span class="kpi-lbl">Est. Time / Bay</span>
                </div>
              </div>
              <div class="plan-chips">
                <For each={planned()}>
                  {(key) => (
                    <button class="plan-chip" onClick={() => togglePlan(key)} title="Click to remove">
                      {key} ×
                    </button>
                  )}
                </For>
              </div>
            </div>
          </md-filled-card>

          <md-filled-card class="card trades-wide">
            <div class="card-body">
              <div class="trades-head">
                <CardTitle title={`Enchanted Books (${filteredBooks().length})`} />
                <div class="trades-filters">
                  <input
                    class="trade-search"
                    type="search"
                    placeholder="Filter enchantment…"
                    value={search()}
                    onInput={(e) => setSearch(e.currentTarget.value)}
                  />
                  <label class="trade-check">
                    <input type="checkbox" checked={slot1Only()} onChange={(e) => setSlot1Only(e.currentTarget.checked)} />
                    Slot 1 (Novice)
                  </label>
                  <label class="trade-check">
                    <input type="checkbox" checked={maxLvlOnly()} onChange={(e) => setMaxLvlOnly(e.currentTarget.checked)} />
                    Max Level
                  </label>
                  <select class="trade-select" value={sortBy()} onChange={(e) => setSortBy(e.currentTarget.value as SortKey)}>
                    <option value="prob">Sort: Roll %</option>
                    <option value="slot1">Sort: Slot 1 %</option>
                    <option value="minEm">Sort: Min Emeralds</option>
                    <option value="avgEm">Sort: Avg Emeralds</option>
                    <option value="name">Sort: Name</option>
                  </select>
                </div>
              </div>

              <div class="trade-table-wrap">
                <table class="trade-table">
                  <thead>
                    <tr>
                      <th>Book</th>
                      <th>Seen</th>
                      <th>Any-Slot %</th>
                      <th>1 in N</th>
                      <th>Slot 1 (Novice)</th>
                      <th>S3 / S5 / S7</th>
                      <th>Emeralds (Min–Med–Max)</th>
                      <th>Plan</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={filteredBooks()}>
                      {(b) => {
                        const inPlan = () => planned().includes(b.key)
                        return (
                          <tr>
                            <td><strong>{b.key}</strong></td>
                            <td class="mono">{b.rollsSeen}</td>
                            <td>
                              <div class="prob-cell">
                                <span class="mono">{b.rollProbPct}%</span>
                                <div class="mini-bar"><div class="mini-fill" style={{ width: `${Math.min(100, (b.rollProbPct / maxProb()) * 100)}%` }} /></div>
                              </div>
                            </td>
                            <td class="mono">{b.expectedRolls ?? '—'}</td>
                            <td class="mono">{b.slot1Count} ({b.slot1ProbPct}%)</td>
                            <td class="mono muted">{b.slot3Count} / {b.slot5Count} / {b.slot7Count}</td>
                            <td class="mono">
                              {b.minEmeralds != null ? `${b.minEmeralds}–${b.medianEmeralds}–${b.maxEmeralds} (avg ${b.avgEmeralds})` : '—'}
                            </td>
                            <td>
                              <button class={inPlan() ? 'plan-btn active' : 'plan-btn'} onClick={() => togglePlan(b.key)}>
                                {inPlan() ? 'Added' : '+ Plan'}
                              </button>
                            </td>
                          </tr>
                        )
                      }}
                    </For>
                  </tbody>
                </table>
              </div>
            </div>
          </md-filled-card>

          <md-filled-card class="card">
            <div class="card-body">
              <CardTitle title="Enchantment Families" />
              <div class="trade-table-wrap short">
                <table class="trade-table">
                  <thead>
                    <tr><th>Enchantment</th><th>Rolls</th><th>%</th><th>Level Breakdown</th></tr>
                  </thead>
                  <tbody>
                    <For each={data()!.families}>
                      {(f) => (
                        <tr>
                          <td><strong>{f.name}</strong></td>
                          <td class="mono">{f.rollsSeen}</td>
                          <td class="mono">{f.rollProbPct}%</td>
                          <td class="mono muted">
                            {f.levels.map((l) => `L${l.lvl}:${l.count}`).join('  ')}
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </div>
          </md-filled-card>

          <md-filled-card class="card">
            <div class="card-body">
              <CardTitle title="Other Trades" />
              <div class="trade-table-wrap short">
                <table class="trade-table">
                  <thead>
                    <tr><th>Trade</th><th>Count</th><th>% of Rolls</th></tr>
                  </thead>
                  <tbody>
                    <For each={data()!.otherTrades}>
                      {(t) => (
                        <tr>
                          <td>{t.label}</td>
                          <td class="mono">{t.count}</td>
                          <td class="mono">{t.pct}%</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </div>
          </md-filled-card>
        </Show>
      </div>
    </div>
  )
}
