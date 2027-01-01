// A generated world: amounts and names are made up, only the load is what matters. Builds the scene
// without the page around it: budget, memory and frames are its own matter.
import type { GraphCell, GraphData, GraphLinkRow } from '../../../src/api/types'
import { guestSpot, layoutHive } from '../../../src/graph/hive/layout'
import { rng } from '../../../src/graph/hive/rng'
import { createHiveScene, type HiveLabel, type HiveScene } from '../../../src/graph/hive/scene'
import { HIVE_TONES } from '../../../src/graph/hive/tones'

const PER_REALM = 169
const LINKS = 1040
const LINKS_ACROSS = 130
const REALMS: [name: string | null, total: number][] = [
  ['Moon cheese', 2417], ['Teapot island', 1350], ['Cloud harbour', 640], ['Sock galaxy', 415], ['Robot ballet', 230],
  ['Pirate bakery', 73], ['Yeti spa', 61], ['Goblin market', 53], ['Lantern whales', 39], ['Umbrella forest', 33],
  ['Marble volcano', 19], ['Snail railway', 16], ['Wizard laundry', 9], ['Penguin opera', 8], ['Jelly castle', 7],
  ['Paper comet', 6], [null, 3],
]

function world(): GraphData {
  const random = rng('world')
  const pick = (n: number) => Math.floor(random() * n)
  const data: GraphData = { realms: [], cells: [], tunnels: [] }
  const spans: [first: number, count: number][] = []
  for (const [name, total] of REALMS) {
    const shown = Math.min(PER_REALM, total)
    spans.push([data.cells.length, shown])
    data.realms.push({ name, cell_count: total, shown })
    for (let i = 0; i < shown; i++) {
      data.cells.push({
        id: `c${data.cells.length}`, realm: name, signal: null, topic: null, title: `${name} note ${i + 1}`,
        importance: i % 6 || null, degree: 0,
      })
    }
  }
  const seen = new Set<string>()
  const link = (a: number, b: number) => {
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`
    if (a === b || seen.has(key)) return
    seen.add(key)
    data.tunnels.push([a, b, random() < 0.03 ? 'contradicts' : 'related_to'] satisfies GraphLinkRow)
  }
  const inSpan = ([first, count]: [number, number]) => first + pick(count)
  while (data.tunnels.length < LINKS_ACROSS) {
    const [a, b] = [pick(REALMS.length), pick(REALMS.length)]
    if (a !== b) link(inSpan(spans[a]!), inSpan(spans[b]!))
  }
  while (data.tunnels.length < LINKS) {
    const span = spans[data.cells[pick(data.cells.length)]!.realm === null ? 0 : pick(8)]!
    link(inSpan(span), inSpan(span))
  }
  return data
}

export interface World {
  hive: HiveScene
  data: GraphData
  labels: HiveLabel[]
  /** Focuses a cell in the largest plate, with neighbours of the selection and guests. */
  focusWithGuests(): void
}

declare global {
  interface Window { hiveWorld?: World }
}

export function openWorld(): void {
  const data = world()
  const layout = layoutHive(data)
  const hive = createHiveScene(document.querySelector('canvas')!, {
    noRealm: 'No realm', others: 'Others', shownOf: (a, b) => `${a} of ${b}`,
  })
  const tone = (realm: string | null) => data.realms.findIndex(r => r.name === realm) % HIVE_TONES.length
  hive.setData({ data, layout, tones: HIVE_TONES, toneOf: tone })
  const opened: World = {
    hive, data, labels: [],
    focusWithGuests() {
      const guests = Array.from({ length: 7 }, (_, n): { cell: GraphCell; at: ReturnType<typeof guestSpot>; plate: number } => ({
        cell: { ...data.cells[n]!, id: `guest-${n}`, title: `Outside ${n}` }, at: guestSpot(layout, n % 3, n), plate: n % 3,
      }))
      hive.setGuests(guests)
      hive.focus('c0', [...[1, 2, 3, 4, 5, 200, 400].map(i => `c${i}`), ...guests.map(g => g.cell.id)]
        .map(id => ({ id, relation: 'related_to' })))
    },
  }
  hive.onLabels(l => { opened.labels = l })
  window.hiveWorld = opened
}
