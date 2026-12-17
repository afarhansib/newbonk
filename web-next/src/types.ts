export interface Pose {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  onGround: boolean
}

export interface Player {
  id: string
  name: string
  x: number
  y: number
  z: number
  yaw?: number
  pitch?: number
  color: string | null
  source: string
  hidden: boolean
  hasPosition: boolean
  distance: number | null
  master?: boolean
  self?: boolean
}

export type EntityCategory = 'hostile' | 'aquatic' | 'passive' | 'item' | 'other'

export interface WorldEntity {
  id: string
  type: string
  name: string
  category: EntityCategory
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  distance: number | null
  nametag?: string
  scale?: number
  bbWidth?: number
  bbHeight?: number
  variant?: number
  spawnedAt?: { x: number; y: number; z: number; t: number }
}

export interface ReplayStatus {
  recording: boolean
  sampleHz: number
  retentionHours: number
  segmentCount: number
  entityCount: number
  oldestT: number | null
  newestT: number | null
  dbBytes: number
}

export interface ReplayEntityMeta {
  eid: number
  id: string
  type: string
  name: string
  category: EntityCategory
  dim: string
  spawnT: number
  spawnX: number
  spawnY: number
  spawnZ: number
  endT: number | null
  endReason: string | null
  scale?: number
  bbWidth?: number
  variant?: number
  nametag?: string
}

export interface ReplayFrame {
  t: number
  /** [eid, x, y, z, yaw] */
  e: Array<[number, number, number, number, number]>
}

export interface ReplayRangePayload {
  from: number
  to: number
  anchor?: { x: number; y: number; z: number; dim: string } | null
  entities: Record<string, ReplayEntityMeta>
  frames: ReplayFrame[]
}

export interface ReplayCapHog extends ReplayEntityMeta {
  ageMs: number
  alive: boolean
}

export interface ReplayHotspot {
  bx: number
  by: number
  bz: number
  x: number
  y: number
  z: number
  count: number
  maxAgeMs: number
  lastSpawnT: number
  mobs: string
}

export interface ReplayStallCulprit {
  eid: number
  name: string
  type: string
  category: EntityCategory
  spawnT: number
  spawnX: number
  spawnY: number
  spawnZ: number
  ageMs: number
}

export interface ReplayStallIncident {
  startT: number
  endT: number
  durationMs: number
  spawnsDuring: number
  culprits: ReplayStallCulprit[]
}

export interface ReplayFarmHealth {
  recordedMinutes: number
  activeMinutes: number
  stallMinutes: number
  uptimePct: number
  activeRatePerHr: number
  overallRatePerHr: number
  byMob: Array<{
    name: string
    type: string
    category: EntityCategory
    count: number
    pct: number
    perHr: number
  }>
}

export interface ReplayAnalyzePayload {
  hours: number
  minAgeSec: number
  category: string
  totalSpawns: number
  capHogs: ReplayCapHog[]
  hotspots: ReplayHotspot[]
  health?: ReplayFarmHealth
  stalls?: ReplayStallIncident[]
  deaths?: CombatEvent[]
}

export interface ChatLine {
  id?: number
  at: string
  type?: string
  text: string
}

export interface GlyphPage {
  page: string
  columns?: number
  rows?: number
  url: string
}

export interface SavedPoint {
  x: number
  y: number
  z: number
  dimension: string
}

export interface InventorySlot {
  slot: number
  empty: boolean
  networkId?: number
  count?: number
  name?: string
  rawName?: string
}

export interface InventoryState {
  synced: boolean
  selectedSlot: number
  hotbar: InventorySlot[]
  inventory: InventorySlot[]
  armor: InventorySlot[]
  offhand: InventorySlot[]
}

export interface PathNode {
  x: number
  y: number
  z: number
}

export interface BotActionState {
  moving: boolean
  sneaking: boolean
  follow: boolean
  mining: { x: number; y: number; z: number } | null
  path: PathNode[]
  pathGoal: PathNode | null
  pathLabel: string
}

export interface RaidPhaseStat {
  phase: string
  label: string
  count: number
  totalMs: number
  rawTotalMs: number
  avgMs: number
  medianMs: number
  p90Ms: number
  minMs: number
  maxMs: number
  usualMs: number
  slowThresholdMs: number
  anomalyCount: number
  sharePct: number
}

export interface RaidPhaseAnomaly {
  id: number
  cycleId: number | null
  raidNum: number | null
  phase: string
  label: string
  startT: number
  endT: number
  durationMs: number
  usualMs: number
  ratio: number
  outcome: string
  detail: string | null
}

export interface RaidTimelineSegment {
  id: number
  cycleId: number | null
  raidNum: number | null
  phase: string
  label: string
  startT: number
  endT: number
  rawStartT: number
  rawEndT: number
  durationMs: number
  usualMs: number
  isCurrent: boolean
  isAnomaly: boolean
  outcome: string
  detail: string | null
}

export interface RaidCycleRecord {
  id: number
  raidNum: number | null
  startT: number
  endT: number | null
  durationMs: number
  status: string
  phases: Array<{
    phase: string
    label: string
    durationMs: number
    isAnomaly: boolean
  }>
}

export interface RaidHistoryPayload {
  from: number
  to: number
  bounds: {
    oldestT: number | null
    newestT: number | null
    totalRaids: number
  }
  summary: {
    raidsCompleted: number
    raidsPerHour: number
    avgCycleMs: number
    medianCycleMs: number
    minCycleMs: number
    maxCycleMs: number
    activeMs: number
    dutyPct: number
    anomalyCount: number
  }
  phaseStats: RaidPhaseStat[]
  anomalies: RaidPhaseAnomaly[]
  cycles: RaidCycleRecord[]
  segments: RaidTimelineSegment[]
}

export interface PlayerEffectState {
  id: number
  name: string
  category: 'beneficial' | 'harmful' | 'omen' | string
  amplifier: number
  durationTicks: number
  startedAt: number
  expiresAt: number | null
  infinite: boolean
}

export interface BossBarState {
  id: string
  title: string
  progress: number
  color: string
  overlay: number
}

export interface CombatEvent {
  id: number
  t: number
  kind: 'death' | 'hurt' | 'armor_hit' | 'respawn' | string
  damage: number | null
  hp: number | null
  maxHp: number | null
  cause: string | null
  dim: string | null
  x: number | null
  y: number | null
  z: number | null
  nearestMob: string | null
  nearestDist: number | null
  summary: string | null
}

export interface DashState {
  status: string
  username: string
  host: string
  port: number
  worldName: string
  dimension: string
  gamemode: string
  seed: string | null
  health: number | null
  maxHealth: number
  hunger?: number | null
  maxHunger?: number
  onlineSince: string | null
  lastDisconnect: string
  farm: { total: number; perMin?: number; perHour?: number; since?: string; mobs: { name?: string; type?: string; count: number }[] }
  terrainRev: number
  chunkRadius: number | null
  self: Pose | null
  players: Player[]
  entities?: WorldEntity[]
  inventory?: InventoryState | null
  botAction?: BotActionState | null
  settings: {
    master: string
    prefix: string
    linked: boolean
    chatName: boolean
    quietCommands?: boolean
    antiAfk?: boolean
    autoWalkHome?: boolean
    autoSleep?: boolean
    autoEat?: boolean
    autoFlush?: boolean
    flushStaleSec?: number
    flushMinMobs?: number
    flushCooldownMin?: number
    home?: SavedPoint | null
    bed?: SavedPoint | null
    flushPoint?: SavedPoint | null
  }
  chat: ChatLine[]
  control: { desired: string }
  logs: { at?: string; text: string }[]
  combat?: CombatEvent[]
  glyphs?: GlyphPage[]
  replay?: { recording: boolean }
  raid?: {
    running: boolean
    resuming?: boolean
    autoResume?: boolean
    phase: string
    phaseStartedAt?: number | null
    cycleStartedAt?: number | null
    raidsCompleted: number
    hasBadOmen: boolean
    hasRaidOmen: boolean
    raidBarVisible: boolean
    activeRaidTitle: string
    startLedge?: { x: number; y: number; z: number } | null
    vineCol?: { x: number; z: number; bottomY: number; topY: number; name?: string } | null
  } | null
  bossBars?: BossBarState[]
  effects?: PlayerEffectState[]
}
