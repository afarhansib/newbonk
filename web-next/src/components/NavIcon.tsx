import type { JSX } from 'solid-js'

const ICONS = {
  status: 'home',
  map: 'map',
  chat: 'chat',
  settings: 'settings',
  'zoom-in': 'zoom_in',
  'zoom-out': 'zoom_out',
  recenter: 'my_location',
  sim: 'diamond',
  'map-chat': 'forum'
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
