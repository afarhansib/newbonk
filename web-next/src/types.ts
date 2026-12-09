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
    home?: SavedPoint | null
    bed?: SavedPoint | null
  }
  chat: ChatLine[]
  control: { desired: string }
  logs: { text: string }[]
  glyphs?: GlyphPage[]
}
