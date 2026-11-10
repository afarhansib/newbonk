import type { JSX } from 'solid-js'
import NavDestination from './NavDestination'
import type { IconName } from './NavIcon'

export interface BarDestination {
  id: string
  label: string
  icon: IconName
}

export default function NavigationBar (props: {
  destinations: BarDestination[]
  activeId: string | null
  onSelect: (id: string) => void
  'aria-label'?: string
}): JSX.Element {
  return (
    <nav class="md-nav-bar" aria-label={props['aria-label'] || 'Sections'}>
      {props.destinations.map((item) => (
        <NavDestination
          label={item.label}
          icon={item.icon}
          active={props.activeId === item.id}
          onSelect={() => props.onSelect(item.id)}
        />
      ))}
    </nav>
  )
}
