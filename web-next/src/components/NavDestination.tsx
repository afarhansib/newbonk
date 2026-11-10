import type { JSX } from 'solid-js'
import NavIcon, { type IconName } from './NavIcon'

/** Vertical M3 nav destination: full column hit target, state layer only on the icon pill. */
export default function NavDestination (props: {
  label: string
  icon: IconName
  active: boolean
  onSelect: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      class="md-nav-item"
      classList={{ 'md-nav-item--active': props.active }}
      aria-current={props.active ? 'page' : undefined}
      onClick={() => props.onSelect()}
    >
      <span class="md-nav-item__icon-box" aria-hidden="true">
        <span class="md-nav-item__indicator" />
        <span class="md-nav-item__state" />
        <NavIcon name={props.icon} filled={props.active} />
      </span>
      <span class="md-nav-item__label">{props.label}</span>
    </button>
  )
}
