import type { JSX } from 'solid-js'

const ICONS = {
  status: 'home',
  map: 'map',
  chat: 'chat',
  raids: 'shield',
  trades: 'menu_book',
  skins: 'checkroom',
  fleet: 'hub',
  more: 'more_horiz',
  list: 'format_list_bulleted',
  settings: 'settings',
  'zoom-in': 'zoom_in',
  'zoom-out': 'zoom_out',
  recenter: 'my_location',
  sim: 'diamond',
  'map-chat': 'forum',
  select: 'crop_free',
  arrow: 'arrow_forward',
  labels: 'straighten',
  structures: 'castle',
  'view-3d': 'view_in_ar',
  cull: 'flip_to_front',
  entities: 'pets',
  'entity-counter': 'format_list_numbered',
  replay: 'history',
  glass: 'grid_on',
  water: 'water_drop',
  pov: 'visibility',
  ortho: 'deployed_code',
  'spawn-area': 'track_changes',
  layers: 'layers',
  gamepad: 'sports_esports',
  raid: 'shield',
  home_pin: 'home_pin',
  follow: 'directions_walk',
  mine: 'hardware',
  bed: 'bed',
  refresh: 'refresh',
  stop: 'stop',
  copy: 'content_copy',
  check: 'check'
} as const

export type IconName = keyof typeof ICONS

export default function NavIcon (props: { name: IconName; slot?: string; filled?: boolean }): JSX.Element {
  return (
    <md-icon
      slot={props.slot}
      style={props.filled ? { 'font-variation-settings': "'FILL' 1" } : undefined}
    >
      {ICONS[props.name]}
    </md-icon>
  )
}
