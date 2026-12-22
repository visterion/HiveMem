export interface NavItem { name: string; icon: string; role?: string }

const search: NavItem = { name: 'search', icon: 'search' }
const scans: NavItem = { name: 'scans', icon: 'scans' }
const photos: NavItem = { name: 'photos', icon: 'photos' }
const upload: NavItem = { name: 'upload', icon: 'upload' }
const realms: NavItem = { name: 'realms', icon: 'realms' }
const graph: NavItem = { name: 'graph', icon: 'graph' }
const hive: NavItem = { name: 'hive', icon: 'hive' }
const timemachine: NavItem = { name: 'timemachine', icon: 'history' }
const queen: NavItem = { name: 'queen', icon: 'queen', role: 'admin' }
const settings: NavItem = { name: 'settings', icon: 'settings' }

/** Desktop rail, top to bottom: find, explore, system. */
export const RAIL_GROUPS: { key: string; items: NavItem[] }[] = [
  { key: 'find', items: [search, scans, photos, upload] },
  { key: 'explore', items: [realms, graph, hive, timemachine] },
  { key: 'system', items: [queen, settings] },
]

/** Bottom bar on phones and portrait tablets; everything else is behind "More". */
export const BAR_ITEMS: NavItem[] = [search, scans, photos, upload]
export const MORE_ITEMS: NavItem[] = [realms, graph, hive, timemachine, queen, settings]

export function visibleFor(role: string | null) {
  return (it: NavItem) => !it.role || it.role === role
}
