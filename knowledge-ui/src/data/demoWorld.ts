/**
 * The demo world: about 400 invented notes of one made-up person, for the film in the README and for
 * showing the app without real data. Chosen with localStorage `hivemem_mock_world=demo`, see api/useApi.ts.
 * A fixed seed: the same world on every call.
 */
import type { MockWorld } from '../api/mockClient'
import type { Cell, Fact, Realm, Relation, Tunnel } from '../api/types'
import { rng } from '../graph/hive/rng'
import { KINSHIP, REALMS } from './demoNotes'

const DAY = 86_400_000
/** The newest note is from this day. */
const TODAY = Date.parse('2026-09-20T18:00:00Z')
const day = (ago: number) => new Date(TODAY - Math.round(ago * DAY)).toISOString()

interface Scene {
  realm: string; topic: string; title: string; summary: string; points: string[]; insight: string
  facts: [predicate: string, object: string][]
  links: [title: string, relation: Relation, note?: string][]
}

/** The two cells the film flies to, and where their links lead. */
const STORY: Scene[] = [
  {
    realm: 'Backend', topic: 'Database', title: 'Database migration, step by step',
    summary: 'Copy the loans table in small batches while people keep borrowing. Nobody has to wait.',
    points: ['Write to both tables first', 'Copy 500 rows, then rest', 'Switch the readers last'],
    insight: 'A big move is many small ones, with room to breathe in between.',
    facts: [['took', 'two nights'], ['interruption', 'none']],
    links: [
      ['Swallows migrate in short hops', 'builds_on', 'Where the idea of resting came from'],
      ['Two writes beat one long lock', 'builds_on'],
      ['Rehearse the migration twice', 'refines'],
      ['Tell borrowers about the move', 'related_to'],
      ['Cook while the kitchen moves', 'related_to', 'Same rule: the old one stays until the new one works'],
      ['Small batches with pauses', 'builds_on'],
      ['A calm banner for big changes', 'related_to'],
    ],
  },
  {
    realm: 'Birds', topic: 'Migration', title: 'Swallows migrate in short hops',
    summary: 'They fly by day, feed on the way and rest in the reeds before the next stage.',
    points: ['A few hundred kilometres at a time', 'Food comes before distance', 'Bad weather means waiting, not failing'],
    insight: 'Small steps with rests get you further than one long push.',
    facts: [['leave', 'in September'], ['return', 'in April']],
    links: [
      ['Practise in short blocks', 'related_to', 'Works for fingers too'],
      ['They gather on the wire', 'builds_on'],
      ['Slowly you go far', 'related_to'],
      ['Leave some mud for swallows', 'related_to'],
      ['Flowers on the migration route', 'related_to'],
      ['First and last dates', 'refines'],
    ],
  },
]

/** Hits come in the order of the cells: these first. */
const FIRST = [
  ...STORY.map(s => s.title), 'Tell borrowers about the move', 'Icon migration, one shelf a day',
  'Night migration by ear', 'How words travel', 'Flowers on the migration route', 'Rehearse the migration twice',
]

function buildCells(): Cell[] {
  const cells: Cell[] = []
  const place = new Map(FIRST.map((title, i) => [title, i]))
  for (const realm of REALMS) {
    const random = rng(`demo/${realm.name}`)
    let n = 0
    const add = (c: Pick<Cell, 'signal' | 'topic' | 'title' | 'summary' | 'key_points' | 'insight' | 'tags' | 'importance'>, ago: number, text = '') => {
      const at = day(ago)
      cells.push({
        ...c, id: `demo-${realm.name.toLowerCase()}-${String(++n).padStart(2, '0')}`, realm: realm.name,
        content: `${c.summary}${text}\n\n${c.key_points.join('. ')}.`,
        status: 'committed', created_by: 'demo', created_at: at, valid_from: at, valid_until: null,
      })
    }
    for (const topic of realm.topics) {
      const { name, signal, tags, points, insight } = topic
      for (const s of STORY.filter(s => s.realm === realm.name && s.topic === name)) {
        add({
          signal, topic: name, title: s.title, summary: s.summary, key_points: s.points, insight: s.insight, tags, importance: 3,
        }, 30 + random() * 60, '\n\nNotes on a migration.')
      }
      topic.notes.forEach(([title, summary], i) => {
        const left = Math.floor(random() * points.length)
        add({
          signal, topic: name, title, summary, key_points: points.filter((_, p) => p !== left).slice(0, 3),
          insight: i % 2 ? null : insight, tags, importance: i === 0 ? 3 : random() < 0.5 ? 2 : 1,
        }, 5 + random() * 600)
      })
    }
    const { log } = realm
    for (let week = 1; log && week <= log.weeks; week++) {
      add({
        signal: 'events', topic: log.topic, title: `${log.title}, week ${week}`, summary: log.entries[(week - 1) % log.entries.length]!,
        key_points: ['Written on Friday', 'Read again at the end of the month'], insight: null, tags: ['log'], importance: 1,
      }, (log.weeks - week) * 7 + 1)
    }
  }
  const rank = (c: Cell) => place.get(c.title) ?? FIRST.length
  return cells.sort((a, b) => rank(a) - rank(b)) // stable: the rest keeps its order
}

function buildTunnels(cells: Cell[]): Tunnel[] {
  const random = rng('demo/links')
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!
  const byTitle = new Map(cells.map(c => [c.title, c]))
  const byTopic = new Map<string, Cell[]>()
  for (const c of cells) {
    const key = `${c.realm}/${c.topic}`
    byTopic.set(key, [...(byTopic.get(key) ?? []), c])
  }
  const tunnels: Tunnel[] = []
  const pairs = new Set<string>()
  const link = (from: Cell, to: Cell, relation: Relation, note: string | null = null) => {
    const pair = [from.id, to.id].sort().join()
    if (from === to || pairs.has(pair)) return
    pairs.add(pair)
    tunnels.push({
      id: `demo-link-${tunnels.length + 1}`, from_cell: from.id, to_cell: to.id, relation, note, status: 'committed',
      created_at: from.created_at > to.created_at ? from.created_at : to.created_at, valid_until: null,
    })
  }
  for (const s of STORY) {
    for (const [title, relation, note] of s.links) link(byTitle.get(s.title)!, byTitle.get(title)!, relation, note)
  }
  // The neighbours of the two are chosen by hand: no others.
  const free = (c: Cell) => !STORY.some(s => s.title === c.title)
  for (const all of byTopic.values()) {
    const list = all.filter(free)
    list.forEach((c, i) => {
      if (i) link(c, list[i - 1]!, 'builds_on')
      if (random() < 0.4) link(c, pick(list), 'refines')
    })
  }
  for (const [a, b] of KINSHIP) {
    for (let i = 0; i < 3; i++) link(pick(byTopic.get(a)!.filter(free)), pick(byTopic.get(b)!.filter(free)), 'related_to')
  }
  return tunnels
}

function buildRealms(cells: Cell[]): Realm[] {
  const realms: Realm[] = []
  const at = <T extends { name: string; cell_count: number }>(list: T[], name: string, fresh: () => T): T => {
    let found = list.find(x => x.name === name)
    if (!found) list.push((found = fresh()))
    found.cell_count++
    return found
  }
  for (const c of cells) {
    const realm = at(realms, c.realm!, () => ({ name: c.realm!, cell_count: 0, signals: [] }))
    const signal = at(realm.signals, c.signal!, () => ({ name: c.signal!, cell_count: 0, topics: [] }))
    at(signal.topics, c.topic!, () => ({ name: c.topic!, cell_count: 0 }))
  }
  return realms
}

export function demoWorld(): MockWorld {
  const cells = buildCells()
  const find = (title: string) => cells.find(c => c.title === title)!
  const facts = STORY.flatMap(s => s.facts.map(([predicate, object], i): Fact => {
    const { id, valid_from } = find(s.title)
    return { id: `${id}-fact-${i + 1}`, subject: s.summary, predicate, object, valid_from, valid_until: null }
  }))
  const [from, to] = [find('Recall before you look'), find('Cards that come back later')]
  const moved = find('Air the cellar in winter')
  return {
    cells, tunnels: buildTunnels(cells), realms: buildRealms(cells), facts,
    references: [
      { id: 'demo-ref-1', title: 'A field guide to garden birds', url: null, ref_type: 'book', status: 'reading' },
      { id: 'demo-ref-2', title: 'Changing a database while it runs', url: 'https://example.com/changing-a-database', ref_type: 'article', status: 'done' },
    ],
    media: [],
    pending: [{
      type: 'tunnel', id: 'demo-pending-1', title: 'Piano/Memory -[related_to]-> Languages/Vocabulary',
      description: 'Both notes say that trying to remember works better than reading again.',
      realm: 'Piano', signal: null, from_cell: from.id, to_cell: to.id, created_by: 'queen', created_at: day(1),
    }],
    archivistLog: [{
      op_type: 'reclassify_cell', at: day(2), cell_id: moved.id, reason: 'About damp air in the cellar.', agent_id: 'archivist',
      old_realm: null, old_topic: null, old_signal: null, new_realm: moved.realm, new_topic: moved.topic, new_signal: moved.signal,
    }],
  }
}
