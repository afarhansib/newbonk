export type Screen = 'status' | 'map' | 'chat' | 'raids' | 'trades' | 'skins' | 'fleet' | 'settings'

export const MAIN: Array<Exclude<Screen, 'settings'>> = ['status', 'map', 'chat', 'raids', 'trades', 'skins', 'fleet']

export const DESTINATIONS = MAIN.map((id) => ({
  id,
  label: labelFor(id),
  icon: id,
  path: '/' + id
}))

export function labelFor (name: Exclude<Screen, 'settings'>) {
  if (name === 'status') return 'Status'
  if (name === 'map') return 'Map'
  if (name === 'raids') return 'Raids'
  if (name === 'trades') return 'Trades'
  if (name === 'skins') return 'Skins'
  if (name === 'fleet') return 'Fleet'
  return 'Chat'
}

export function screenFromPath (pathname: string): Screen | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/' || path === '/status') return 'status'
  if (path === '/map') return 'map'
  if (path === '/chat') return 'chat'
  if (path === '/raids') return 'raids'
  if (path === '/trades') return 'trades'
  if (path === '/skins') return 'skins'
  if (path === '/fleet') return 'fleet'
  if (path === '/settings' || path === '/about') return 'settings'
  return null
}

export function pathFor (screen: Screen) {
  return '/' + screen
}
