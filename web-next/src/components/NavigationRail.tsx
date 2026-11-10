import type { JSX } from 'solid-js'
import NavDestination from './NavDestination'
import type { IconName } from './NavIcon'

export interface RailDestination {
  id: string
  label: string
  icon: IconName
}

export default function NavigationRail (props: {
  destinations: RailDestination[]
  activeId: string | null
  onSelect: (id: string) => void
  'aria-label'?: string
}): JSX.Element {
  return (
    <nav class="md-nav-rail" aria-label={props['aria-label'] || 'Sections'}>
      <div class="md-nav-rail__destinations">
        {props.destinations.map((item) => (
          <NavDestination
            label={item.label}
            icon={item.icon}
            active={props.activeId === item.id}
            onSelect={() => props.onSelect(item.id)}
          />
        ))}
      </div>
    </nav>
  )
}
