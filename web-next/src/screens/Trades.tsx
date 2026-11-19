import { createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import '@material/web/dialog/dialog.js'
import '@material/web/button/text-button.js'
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

interface ProfessionCount {
  variant: number
  name: string
  rolls: number
}

interface GearTradeStat {
  item: string
  slot: number
  count: number
  pct: number
  minEmeralds: number | null
  medianEmeralds: number | null
  maxEmeralds: number | null
  avgEmeralds: number | null
  topEnchants: Array<{ name: string; count: number; pct: number }>
}

interface TradeSurveyResponse {
  selectedVariant: number | null
  professions: ProfessionCount[]
  totalRolls: number
  totalEnchOffers: number
  avgEnchPerRoll: number
  rollsPerHour: number
  durationMs: number
  firstT: string | null
  lastT: string | null
  villagers: string[]
  books: BookStat[]
  gearTrades: GearTradeStat[]
  families: FamilyStat[]
  slots: SlotStat[]
  otherTrades: OtherTrade[]
}

type TradeTab = 'packer' | 'survey' | 'planner'
type SortKey = 'prob' | 'slot1' | 'minEm' | 'avgEm' | 'name'

const STATUS_LABELS: Record<HallState['status'], string> = {
  idle: 'Idle',
  running: 'Running',
  paused_batch: 'Batch Complete',
  paused_user: 'Paused',
  paused_lock_failed: 'Needs Manual Lock',
  completed: 'Completed'
}

function formatDuration (ms: number) {
  if (!ms) return '0m'
  const mins = Math.floor(ms / 60000)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h ? `${h}h ${m}m` : `${m}m`
}

export default function TradesScreen () {
  const [tab, setTab] = createSignal<TradeTab>('packer')
  const [data, setData] = createSignal<TradeSurveyResponse | null>(null)
  const [selectedVariant, setSelectedVariant] = createSignal<number | null>(null)
  const [hall, setHall] = createSignal<HallState | null>(null)
  const [hallError, setHallError] = createSignal('')
  const [hallBusy, setHallBusy] = createSignal(false)
  const [cfgOpen, setCfgOpen] = createSignal(false)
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

  async function load (variantOverride: number | null | undefined = undefined) {
    const v = variantOverride === undefined ? selectedVariant() : variantOverride
    if (variantOverride !== undefined) setSelectedVariant(v)
    setLoading(true)
    setError('')
    try {
      const url = v != null ? `/api/trade-survey?variant=${encodeURIComponent(String(v))}` : '/api/trade-survey'
      const res = await api<TradeSurveyResponse>(token(), url)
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
    if (!d || !d.totalRolls) return { combinedPct: 0, expectedRolls: 0, estMinutes: 0 }
    const byKey = new Map(d.books.map((b) => [b.key, b]))
    const items = planned().map((k) => byKey.get(k)).filter(Boolean) as BookStat[]
    const combinedPct = items.reduce((sum, b) => sum + (slot1Only() ? b.slot1ProbPct : b.rollProbPct), 0)
    const expectedRolls = combinedPct > 0 ? 100 / combinedPct : 0
    const estMinutes = d.rollsPerHour > 0 && expectedRolls > 0 ? (expectedRolls / d.rollsPerHour) * 60 : 0
    return {
      combinedPct: Number(combinedPct.toFixed(2)),
      expectedRolls: Number(expectedRolls.toFixed(1)),
      estMinutes: Number(estMinutes.toFixed(1))
    }
  })

  function togglePlan (key: string) {
    setPlanned((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key])
  }

  return (
    <div class="trades-screen">
      <div class="trades-topbar">
        <div class="seg-group" role="tablist" aria-label="Trade views">
          <button type="button" role="tab" class={tab() === 'packer' ? 'seg-btn active' : 'seg-btn'} onClick={() => setTab('packer')}>
            Hall Packer
          </button>
          <button type="button" role="tab" class={tab() === 'survey' ? 'seg-btn active' : 'seg-btn'} onClick={() => setTab('survey')}>
            Survey ({data()?.totalRolls?.toLocaleString() || '0'})
          </button>
          <button type="button" role="tab" class={tab() === 'planner' ? 'seg-btn active' : 'seg-btn'} onClick={() => setTab('planner')}>
            Planner ({planned().length})
          </button>
        </div>
        <md-filled-tonal-button onClick={() => { void load(); void loadHall() }} disabled={loading()}>
          <NavIcon name="refresh" slot="icon" />
          {loading() ? 'Refreshing…' : 'Refresh'}
        </md-filled-tonal-button>
      </div>

      <Show when={tab() === 'packer'}>
        <Show when={hall()} fallback={<md-filled-card class="card"><p class="muted">Loading hall packer…</p></md-filled-card>}>
          {(h) => {
            const remSet = () => new Set(h().remaining)
            const isRunning = () => h().status === 'running'
            const packedCount = () => h().allBooks.length - h().remaining.length
            return (
              <>
                <md-filled-card class="card">
                  <div class="card-head">
                    <div class="hall-title-row">
                      <CardTitle title="Trading Hall Packer" />
                      <span class={`status-pill ${h().status}`}>{STATUS_LABELS[h().status]}</span>
                    </div>
                    <div class="card-head-actions">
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
                      <md-icon-button aria-label="Configure Hall" disabled={isRunning()} onClick={() => setCfgOpen(true)}>
                        <md-icon>tune</md-icon>
                      </md-icon-button>
                    </div>
                  </div>

                  <Show when={hallError()}><p class="error">{hallError()}</p></Show>
                  <Show when={h().lastError}><p class="error">{h().lastError}</p></Show>

                  <div class="hall-progress-grid">
                    <div class="hall-prog-block">
                      <div class="hall-prog-label">
                        <span>Books Packed</span>
                        <strong class="mono">{packedCount()} / {h().allBooks.length}</strong>
                      </div>
                      <md-linear-progress prop:value={packedCount()} prop:max={Math.max(1, h().allBooks.length)} />
                    </div>
                    <div class="hall-prog-block">
                      <div class="hall-prog-label">
                        <span>Villagers Locked</span>
                        <strong class="mono">{h().locked.length} / {h().config.maxVillagers}</strong>
                      </div>
                      <md-linear-progress prop:value={h().locked.length} prop:max={Math.max(1, h().config.maxVillagers)} />
                    </div>
                  </div>

                  <div class="metric-strip">
                    <div class="metric-tile">
                      <span class="metric-lbl">Batch Progress</span>
                      <span class="metric-val mono">{h().batchCount} / {h().config.pauseEvery || '∞'}</span>
                    </div>
                    <div class="metric-tile">
                      <span class="metric-lbl">Need Hits Now</span>
                      <span class="metric-val mono">{h().requiredNow}+ books</span>
                    </div>
                    <div class="metric-tile">
                      <span class="metric-lbl">Current Bay</span>
                      <span class="metric-val mono">{h().currentBayAttempts} rolls</span>
                    </div>
                    <div class="metric-tile">
                      <span class="metric-lbl">Total Rolls</span>
                      <span class="metric-val mono">{h().totalAttempts.toLocaleString()}</span>
                    </div>
                    <div class="metric-tile">
                      <span class="metric-lbl">Rule</span>
                      <span class="metric-val mono">≤{h().config.maxEmeralds}em · {h().config.direction} {h().config.stepBlocks}b</span>
                    </div>
                  </div>

                  <div class="row" style={{ 'margin-top': '12px' }}>
                    <md-filled-tonal-button onClick={() => void hallAction('skip')} disabled={hallBusy() || isRunning()}>
                      Skip Bay
                    </md-filled-tonal-button>
                    <md-text-button onClick={() => void hallAction('reset')} disabled={hallBusy() || isRunning()}>
                      Reset Progress
                    </md-text-button>
                  </div>
                </md-filled-card>

                <div class="trades-grid">
                  <md-filled-card class="card">
                    <CardTitle title="39 Max-Level Books" meta={`${packedCount()}/${h().allBooks.length}`} />
                    <div class="hall-books">
                      <For each={h().allBooks}>
                        {(book) => {
                          const done = () => !remSet().has(book)
                          return (
                            <span class={done() ? 'hall-book done' : 'hall-book'}>
                              <Show when={done()}><md-icon class="book-check">check</md-icon></Show>
                              {book}
                            </span>
                          )
                        }}
                      </For>
                    </div>
                  </md-filled-card>

                  <md-filled-card class="card">
                    <CardTitle title="Locked Villagers" meta={h().locked.length} />
                    <Show when={h().locked.length > 0} fallback={<p class="empty">No villagers locked yet.</p>}>
                      <div class="trade-table-wrap short">
                        <table class="trade-table">
                          <thead>
                            <tr><th>Bay</th><th>Books</th><th>Rolls</th></tr>
                          </thead>
                          <tbody>
                            <For each={[...h().locked].reverse()}>
                              {(row) => (
                                <tr>
                                  <td class="mono"><strong>#{row.bayIndex}</strong></td>
                                  <td class="wrap-cell">
                                    <div class="book-pill-row">
                                      <For each={row.books}>
                                        {(b) => <span class="em-pill">{b.key} <b>{b.emeralds}em</b></span>}
                                      </For>
                                    </div>
                                  </td>
                                  <td class="mono muted">{row.attempts}</td>
                                </tr>
                              )}
                            </For>
                          </tbody>
                        </table>
                      </div>
                    </Show>
                  </md-filled-card>
                </div>

                <md-dialog prop:open={cfgOpen()} on:closed={() => setCfgOpen(false)}>
                  <div slot="headline">Hall Configuration</div>
                  <div slot="content" class="profile-dialog-form">
                    <span class="profile-section-label">Walk Direction</span>
                    <div class="seg-group">
                      <button type="button" class={h().config.direction === 'right' ? 'seg-btn active' : 'seg-btn'} onClick={() => void hallAction('config', { direction: 'right' })}>Right</button>
                      <button type="button" class={h().config.direction === 'left' ? 'seg-btn active' : 'seg-btn'} onClick={() => void hallAction('config', { direction: 'left' })}>Left</button>
                    </div>
                    <span class="profile-section-label">Bay Spacing</span>
                    <div class="seg-group">
                      <button type="button" class={h().config.stepBlocks === 1 ? 'seg-btn active' : 'seg-btn'} onClick={() => void hallAction('config', { stepBlocks: 1 })}>1 Block</button>
                      <button type="button" class={h().config.stepBlocks === 2 ? 'seg-btn active' : 'seg-btn'} onClick={() => void hallAction('config', { stepBlocks: 2 })}>2 Blocks</button>
                    </div>
                    <md-outlined-text-field
                      label="Max Emeralds"
                      type="number"
                      value={String(h().config.maxEmeralds)}
                      onChange={(e: Event) => void hallAction('config', { maxEmeralds: Number((e.currentTarget as HTMLInputElement).value) })}
                    />
                    <md-outlined-text-field
                      label="Target Villagers"
                      type="number"
                      value={String(h().config.maxVillagers)}
                      onChange={(e: Event) => void hallAction('config', { maxVillagers: Number((e.currentTarget as HTMLInputElement).value) })}
                    />
                    <md-outlined-text-field
                      label="Pause Every N Villagers (0 = off)"
                      type="number"
                      value={String(h().config.pauseEvery)}
                      onChange={(e: Event) => void hallAction('config', { pauseEvery: Number((e.currentTarget as HTMLInputElement).value) })}
                    />
                  </div>
                  <div slot="actions">
                    <md-filled-button onClick={() => setCfgOpen(false)}>Done</md-filled-button>
                  </div>
                </md-dialog>
              </>
            )
          }}
        </Show>
      </Show>

      <Show when={tab() === 'survey'}>
        <Show when={error()}><p class="error">{error()}</p></Show>
        <Show when={data()} fallback={<md-filled-card class="card"><p class="muted">Loading survey data…</p></md-filled-card>}>
          {(d) => (
            <>
              <md-filled-card class="card">
                <div class="card-head">
                  <CardTitle title="Survey Overview" meta={formatDuration(d().durationMs)} />
                  <Show when={d().professions?.length > 0}>
                    <div class="seg-group">
                      <button
                        type="button"
                        class={selectedVariant() == null ? 'seg-btn active' : 'seg-btn'}
                        onClick={() => void load(null)}
                      >
                        All
                      </button>
                      <For each={d().professions}>
                        {(p) => (
                          <button
                            type="button"
                            class={selectedVariant() === p.variant ? 'seg-btn active' : 'seg-btn'}
                            onClick={() => void load(p.variant)}
                          >
                            {p.name} ({p.rolls.toLocaleString()})
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
                <div class="metric-strip">
                  <div class="metric-tile"><span class="metric-lbl">Total Rolls</span><span class="metric-val mono">{d().totalRolls.toLocaleString()}</span></div>
                  <div class="metric-tile"><span class="metric-lbl">Enchanted Offers</span><span class="metric-val mono">{d().totalEnchOffers.toLocaleString()}</span></div>
                  <div class="metric-tile"><span class="metric-lbl">Offers / Roll</span><span class="metric-val mono">{d().avgEnchPerRoll}</span></div>
                  <div class="metric-tile"><span class="metric-lbl">Roll Speed</span><span class="metric-val mono">{d().rollsPerHour}/hr</span></div>
                  <div class="metric-tile"><span class="metric-lbl">Unique Enchants</span><span class="metric-val mono">{d().books.length}</span></div>
                  <div class="metric-tile"><span class="metric-lbl">Families</span><span class="metric-val mono">{d().families.length}</span></div>
                </div>
              </md-filled-card>

              <Show when={d().gearTrades?.length > 0}>
                <md-filled-card class="card">
                  <CardTitle title="Enchanted Gear & Prices (Smiths)" meta={d().gearTrades.length} />
                  <div class="trade-table-wrap short">
                    <table class="trade-table">
                      <thead>
                        <tr>
                          <th>Item</th>
                          <th>Slot</th>
                          <th>Seen</th>
                          <th>Emeralds (Min–Med–Max)</th>
                          <th>Top Starter Enchants</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={d().gearTrades}>
                          {(g) => (
                            <tr>
                              <td><strong>{g.item}</strong></td>
                              <td class="mono muted">S{g.slot}</td>
                              <td class="mono">{g.count} ({g.pct}%)</td>
                              <td class="mono">{g.minEmeralds != null ? `${g.minEmeralds}–${g.medianEmeralds}–${g.maxEmeralds}` : '—'}</td>
                              <td class="wrap-cell">
                                <div class="book-pill-row">
                                  <For each={g.topEnchants}>
                                    {(e) => <span class="em-pill">{e.name} <b>{e.pct}%</b></span>}
                                  </For>
                                </div>
                              </td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </md-filled-card>
              </Show>

              <md-filled-card class="card">
                <div class="card-head">
                  <CardTitle title="Enchanted Books" meta={filteredBooks().length} />
                  <div class="seg-group">
                    <button type="button" class={!slot1Only() && !maxLvlOnly() ? 'seg-btn active' : 'seg-btn'} onClick={() => { setSlot1Only(false); setMaxLvlOnly(false) }}>All</button>
                    <button type="button" class={maxLvlOnly() ? 'seg-btn active' : 'seg-btn'} onClick={() => setMaxLvlOnly((v) => !v)}>Max Level</button>
                    <button type="button" class={slot1Only() ? 'seg-btn active' : 'seg-btn'} onClick={() => setSlot1Only((v) => !v)}>Slot 1</button>
                  </div>
                </div>
                <div class="survey-controls">
                  <md-outlined-text-field
                    label="Search enchantment"
                    value={search()}
                    onInput={(e: Event) => setSearch((e.currentTarget as HTMLInputElement).value)}
                  />
                  <div class="seg-group">
                    <button type="button" class={sortBy() === 'prob' ? 'seg-btn active' : 'seg-btn'} onClick={() => setSortBy('prob')}>Roll %</button>
                    <button type="button" class={sortBy() === 'slot1' ? 'seg-btn active' : 'seg-btn'} onClick={() => setSortBy('slot1')}>Slot 1</button>
                    <button type="button" class={sortBy() === 'minEm' ? 'seg-btn active' : 'seg-btn'} onClick={() => setSortBy('minEm')}>Min Em</button>
                    <button type="button" class={sortBy() === 'name' ? 'seg-btn active' : 'seg-btn'} onClick={() => setSortBy('name')}>A–Z</button>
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
                        <th>Slot 1</th>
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
                              <td class="mono">{b.minEmeralds != null ? `${b.minEmeralds}–${b.medianEmeralds}–${b.maxEmeralds}` : '—'}</td>
                              <td>
                                <button type="button" class={inPlan() ? 'plan-btn active' : 'plan-btn'} onClick={() => togglePlan(b.key)}>
                                  {inPlan() ? 'In Plan' : '+ Plan'}
                                </button>
                              </td>
                            </tr>
                          )
                        }}
                      </For>
                    </tbody>
                  </table>
                </div>
              </md-filled-card>

              <div class="trades-grid">
                <md-filled-card class="card">
                  <CardTitle title="Slot Book Rates (Tier 1–5)" />
                  <div class="slot-bars">
                    <For each={d().slots}>
                      {(s) => (
                        <div class="slot-row">
                          <span class="mono slot-name">Slot {s.slot}</span>
                          <div class="bar-track"><div class="bar-fill" style={{ width: `${s.enchPct}%` }} /></div>
                          <span class="mono slot-pct">{s.enchPct}%</span>
                          <span class="muted slot-top">{s.topItems[0] ? s.topItems[0].label : 'Enchanted Book'}</span>
                        </div>
                      )}
                    </For>
                  </div>
                </md-filled-card>

                <md-filled-card class="card">
                  <CardTitle title="Enchantment Families" meta={d().families.length} />
                  <div class="trade-table-wrap short">
                    <table class="trade-table">
                      <thead>
                        <tr><th>Enchantment</th><th>%</th><th>Levels</th></tr>
                      </thead>
                      <tbody>
                        <For each={d().families}>
                          {(f) => (
                            <tr>
                              <td><strong>{f.name}</strong></td>
                              <td class="mono">{f.rollProbPct}%</td>
                              <td class="mono muted">{f.levels.map((l) => `L${l.lvl}:${l.count}`).join('  ')}</td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </md-filled-card>
              </div>
            </>
          )}
        </Show>
      </Show>

      <Show when={tab() === 'planner'}>
        <md-filled-card class="card">
          <div class="card-head">
            <CardTitle title="Wishlist Hit-Rate Estimator" meta={`${planned().length} selected`} />
            <div class="seg-group">
              <button type="button" class={!slot1Only() ? 'seg-btn active' : 'seg-btn'} onClick={() => setSlot1Only(false)}>Any Slot</button>
              <button type="button" class={slot1Only() ? 'seg-btn active' : 'seg-btn'} onClick={() => setSlot1Only(true)}>Slot 1 Only</button>
            </div>
          </div>
          <div class="metric-strip">
            <div class="metric-tile">
              <span class="metric-lbl">{slot1Only() ? 'Slot 1 Hit / Roll' : 'Any-Slot Hit / Roll'}</span>
              <span class="metric-val mono">{planStats().combinedPct}%</span>
            </div>
            <div class="metric-tile">
              <span class="metric-lbl">Avg Rolls / Bay</span>
              <span class="metric-val mono">{planStats().expectedRolls || '—'}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-lbl">Est. Time / Bay</span>
              <span class="metric-val mono">{planStats().estMinutes ? `${planStats().estMinutes} min` : '—'}</span>
            </div>
          </div>
          <div class="plan-chips">
            <For each={planned()}>
              {(key) => (
                <button type="button" class="plan-chip" onClick={() => togglePlan(key)}>
                  {key} ×
                </button>
              )}
            </For>
          </div>
          <p class="empty" style={{ 'margin-top': '12px' }}>Switch to the Survey tab and click "+ Plan" on any book to add or remove it from this estimator.</p>
        </md-filled-card>
      </Show>
    </div>
  )
}
