<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useDocumentVisibility, useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { isMockApi } from '../../api/useApi'
import type { GraphCell } from '../../api/types'
import { titleOrName } from '../../api/cellLabel'
import { realmTone } from '../../composables/realmMeta'
import { colorForRealm } from '../../graph/colors'
import { guestSpot, type HiveLayout, layoutHive } from '../../graph/hive/layout'
import { pickRing } from '../../graph/hive/ring'
import { HIVE_TONES } from '../../graph/hive/tones'
import type { HiveLabel, HiveScene, SceneLabels } from '../../graph/hive/scene'
import { placeLabels } from '../../graph/labels'
import { useCanvasStore } from '../../stores/canvas'
import { useCellStore } from '../../stores/cell'
import { useHiveGraphStore } from '../../stores/hiveGraph'
import { useReaderStore } from '../../stores/reader'

// The canvas, its labels and the input of the 3D hive. The scene itself is plain three.js and
// only loaded here, so that the rest of the app does not carry it.
/** failed: no 3D on this device. unloaded: its code could not be fetched, which may work later. */
const emit = defineEmits<{ failed: []; unloaded: [] }>()
/** CSS px that the panel of the page covers. */
const props = defineProps<{ inset?: { right: number; bottom: number } }>()

const hive = useHiveGraphStore()
const canvas = useCanvasStore()
const cell = useCellStore()
const reader = useReaderStore()
const { t, n } = useI18n()

const el = ref<HTMLCanvasElement | null>(null)
const labelBox = ref<HTMLElement | null>(null)
const scene = shallowRef<HiveScene | null>(null)
/** A lost context cannot be used again: the next try gets a new canvas. */
const attempt = ref(0)
/** A second loss within this time means that the device cannot hold the picture. */
const LOSS_APART_MS = 5 * 60_000
let lostAt = -Infinity
let alive = true

/* ---- what to show ---- */

// Tones of its own, the same in both themes; the last one is for cells without a realm.
const TONES = [...HIVE_TONES, colorForRealm(null, 'dark')]
const toneOf = (realm: string | null) => (realm ? realmTone(realm) : TONES.length - 1)

const layout = computed(() => (hive.data ? layoutHive(hive.data) : null))
const selected = computed(() => new Set(hive.data?.cells.map(c => c.id)))

const focusId = computed(() => cell.currentId ?? canvas.focusedId)
const links = computed(() => {
  const id = focusId.value
  const entry = cell.current
  if (!id || entry?.cell.id !== id) return []
  return entry.tunnels.map(l => ({ id: l.from_cell === id ? l.to_cell : l.from_cell, relation: l.relation }))
})
/** Cells the page needs at the moment, as a string so that only a change of them counts. */
const needed = computed(() => JSON.stringify(
  [...new Set([...(focusId.value ? [focusId.value] : []), ...links.value.map(l => l.id), ...(hive.hits ?? [])])]))
/** The `needed` whose fetch has been answered, or has failed. */
const asked = ref('')
watch([needed, () => hive.data], async ([ids]) => {
  if (!hive.data) return
  const wanted: string[] = JSON.parse(ids)
  if (hive.guests.some(g => !wanted.includes(g.id))) hive.releaseGuests(wanted)
  await hive.ensure(wanted, () => alive && needed.value === ids)
  if (needed.value === ids) asked.value = ids
}, { immediate: true })

const known = (id: string) => hive.byId.has(id)
/** What can be told about a cell that is not in the selection. */
function outsider(id: string): GraphCell | null {
  const found = hive.byId.get(id)
  if (found) return found
  if (asked.value !== needed.value || hive.missing.has(id)) return null
  // The title request failed: the focused cell is known from its panel, a neighbour stays nameless.
  const own = cell.current?.cell
  const source = own?.id === id ? own : null
  return {
    id, realm: source?.realm ?? own?.realm ?? null, signal: null, topic: null,
    title: source ? titleOrName(source) : '', importance: source?.importance ?? null, degree: 0,
  }
}

function plateFor(realm: string | null, { plates }: HiveLayout): number {
  const own = plates.findIndex(p => !p.others && p.name === realm)
  if (own >= 0) return own
  // A realm that came after the last load: with the others, or on the outermost plate.
  const others = plates.findIndex(p => p.others)
  return others >= 0 ? others : plates.length - 1
}

interface Shown { focus: string | null; ring: { id: string; relation: string }[]; guests: GraphCell[] }
const shown = computed<Shown>(before => {
  const id = focusId.value
  const done = asked.value === needed.value
  // Its data is still on the way: everything stays as it is instead of turning back to the overview.
  if (before && id && !known(id) && !hive.missing.has(id) && !done) return before
  // A neighbour that could not be fetched appears too, but only once that is certain.
  const focus = id && (known(id) || outsider(id)) ? id : null
  const ring = focus ? pickRing(focus, links.value.filter(l => known(l.id) || done), hive.byId, hive.missing) : []
  const ids = new Set([...(focus ? [focus] : []), ...ring.map(r => r.id), ...(hive.hits ?? [])])
  return { focus, ring, guests: [...ids].flatMap(i => (selected.value.has(i) ? [] : outsider(i) ?? [])) }
})

interface Dock { plate: number; place: number }
/** Where each docked cell sits, kept as long as it is docked: the others do not move up. */
let docks = new Map<string, Dock>()
function dock(cells: GraphCell[], plan: HiveLayout) {
  if (!plan.plates.length) return []
  const next = new Map<string, Dock>()
  for (const c of cells) {
    const old = docks.get(c.id)
    if (old?.plate === plateFor(c.realm, plan)) next.set(c.id, old)
  }
  for (const c of cells) {
    if (next.has(c.id)) continue
    const plate = plateFor(c.realm, plan)
    const taken = new Set([...next.values()].filter(d => d.plate === plate).map(d => d.place))
    let place = 0
    while (taken.has(place)) place++
    next.set(c.id, { plate, place })
  }
  docks = next
  return cells.map(c => {
    const { plate, place } = next.get(c.id)!
    return { cell: c, plate, at: guestSpot(plan, plate, place) }
  })
}

/* ---- the scene ---- */

const names: SceneLabels = {
  get noRealm() { return t('knowledge.noRealm') },
  get others() { return t('graph.others') },
  shownOf: (shown, total) => t('graph.shownOf', { shown: n(shown), total: n(total) }),
}

const calm = useMediaQuery('(prefers-reduced-motion: reduce)')
const visibility = useDocumentVisibility()
const watching = computed(() => !reader.open && visibility.value !== 'hidden')

async function build() {
  const module = await import('../../graph/hive/scene').catch(() => null)
  if (!alive || !el.value) return
  if (!module) {
    emit('unloaded')
    return
  }
  try {
    const made = module.createHiveScene(el.value, names)
    made.onLabels(showLabels)
    scene.value = made
    if (import.meta.env.DEV || isMockApi()) window.__hive = made
  } catch {
    emit('failed')
  }
}

function drop() {
  const old = scene.value
  scene.value = null
  if (old && window.__hive === old) delete window.__hive
  old?.dispose()
  clearLabels()
  // The fingers on the old canvas are never reported as lifted.
  fingers.clear()
  press = null
}

async function onContextLost(e: Event) {
  // Disposing of a scene gives its context back on purpose.
  if (!scene.value || e.target !== el.value) return
  drop()
  const before = lostAt
  lostAt = performance.now()
  if (lostAt - before < LOSS_APART_MS) {
    emit('failed')
    return
  }
  attempt.value++
  await nextTick()
  if (alive) await build()
}

watch([scene, () => props.inset], ([stage, inset]) => {
  if (inset) stage?.setInset(inset.right, inset.bottom)
})
defineExpose({
  zoom: (factor: number) => scene.value?.zoom(factor),
  home: () => scene.value?.home(),
})

// One watcher for all of it, because the order matters: cells before guests, guests before the
// focus. A scene that arrives late gets everything that happened before.
watch([scene, layout, shown, () => hive.hits, calm], (now, before) => {
  const [stage, plan, { focus, ring, guests }, hits] = now
  if (!stage) return
  const fresh = stage !== before[0]
  if (fresh || calm.value !== before[4]) stage.setMotion(calm.value)
  if (!plan || !hive.data) return
  const rebuilt = fresh || plan !== before[1]
  if (rebuilt) stage.setData({ data: hive.data, layout: plan, tones: TONES, toneOf })
  if (rebuilt || now[2] !== before[2]) {
    stage.setGuests(dock(guests, plan))
    stage.focus(focus, ring)
  }
  if (rebuilt || hits !== before[3]) stage.light(hits && [...hits])
})
watch([scene, watching], ([stage, on]) => {
  if (on) stage?.start()
  else stage?.stop()
})
watch(() => canvas.hoveredId, id => scene.value?.setHover(id))

onMounted(build)
onBeforeUnmount(() => {
  alive = false
  drop()
})

/* ---- input ---- */

/** Further than this, a press was a drag. */
const TAP_SLOP = 8
/** Longer than this, a press was a hold. */
const TAP_MS = 600
const fingers = new Set<number>()
let press: { id: number; x: number; y: number; at: number } | null = null

function onDown(e: PointerEvent) {
  fingers.add(e.pointerId)
  // A second finger makes it a pinch, until all are gone.
  press = fingers.size === 1 && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp } : null
}
function onMove(e: PointerEvent) {
  if (press?.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP) press = null
  if (e.pointerType === 'touch' || e.buttons) return
  const id = scene.value?.pick(e.offsetX, e.offsetY) ?? null
  if (id !== canvas.hoveredId) canvas.setHover(id)
}
function onUp(e: PointerEvent) {
  fingers.delete(e.pointerId)
  const tap = press?.id === e.pointerId && e.timeStamp - press.at <= TAP_MS
    && Math.hypot(e.clientX - press.x, e.clientY - press.y) <= TAP_SLOP
  press = null
  if (!tap || !scene.value) return
  const id = scene.value.pick(e.offsetX, e.offsetY)
  canvas.setHover(null)
  if (!id) hive.close()
  else if (id !== cell.currentId || cell.loading) void hive.open(id) // the last tap wins, also over a load
}
function onCancel(e: PointerEvent) {
  fingers.delete(e.pointerId)
  press = null
}
function onLeave() {
  if (canvas.hoveredId) canvas.setHover(null)
}

/* ---- labels ---- */

// Written straight to the page: they move with every frame, which is too often for Vue.
interface Placed { el: HTMLElement; text: string; /** When it was last asked for. */ seen: number }
/** Long enough to fade out. */
const LABEL_REST_MS = 400
const placed = new Map<string, Placed>()
/** Size per text, measured once. */
const sizes = new Map<string, { width: number; height: number }>()
const textKey = (l: HiveLabel) => [l.kind, l.text, l.sub ?? ''].join('\n')

function labelElement(label: HiveLabel, box: HTMLElement, now: number): HTMLElement {
  const text = textKey(label)
  const old = placed.get(label.id)
  if (old?.text === text) {
    old.seen = now
    return old.el
  }
  old?.el.remove()
  const span = document.createElement('span')
  span.className = label.kind
  span.textContent = label.text
  if (label.sub) {
    const sub = document.createElement('small')
    sub.textContent = label.sub
    span.append(sub)
  }
  box.append(span)
  placed.set(label.id, { el: span, text, seen: now })
  return span
}

function showLabels(labels: HiveLabel[]) {
  const box = labelBox.value
  const stage = scene.value
  if (!box || !stage) return
  const now = performance.now()
  const withElement = labels.map(label => ({ ...label, key: textKey(label), el: labelElement(label, box, now) }))
  const sized = withElement.map(l => {
    let size = sizes.get(l.key)
    if (!size) sizes.set(l.key, (size = { width: l.el.offsetWidth, height: l.el.offsetHeight }))
    return { ...l, ...size }
  })
  const { scale, width, height } = stage.stats
  const dpr = window.devicePixelRatio || 1
  const sharp = (v: number) => Math.round(v * dpr) / dpr
  const covered = props.inset ?? { right: 0, bottom: 0 }
  const visible = new Set<HTMLElement>()
  for (const l of placeLabels(sized, { width: width / scale - covered.right, height: height / scale - covered.bottom })) {
    l.el.style.transform = `translate(${sharp(l.x - l.width / 2)}px,${sharp(l.y)}px)`
    visible.add(l.el)
  }
  for (const [id, p] of placed) {
    p.el.style.opacity = visible.has(p.el) ? '1' : '0'
    if (now - p.seen > LABEL_REST_MS) {
      p.el.remove()
      placed.delete(id)
    }
  }
}

function clearLabels() {
  for (const p of placed.values()) p.el.remove()
  placed.clear()
}

// Sizes depend on the font, which may come late, and on the screen width.
const narrow = useMediaQuery('(max-width: 760px)')
watch(narrow, () => forgetSizes())
const forgetSizes = () => sizes.clear()
document.fonts?.addEventListener('loadingdone', forgetSizes)
onBeforeUnmount(() => document.fonts?.removeEventListener('loadingdone', forgetSizes))
</script>

<template>
  <div class="hive-stage" data-testid="hive-stage">
    <canvas :key="attempt" ref="el" role="img" :aria-label="t('graph.stage')" :class="{ over: canvas.hoveredId }"
      @webglcontextlost="onContextLost" @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp"
      @pointercancel="onCancel" @pointerleave="onLeave" />
    <div ref="labelBox" class="labels" aria-hidden="true" />
  </div>
</template>

<style scoped>
/* Always night, in both themes: light effects do not work on a bright ground. */
.hive-stage { position:absolute; inset:0; overflow:hidden; background:#070C29; color:#EFE7DA; }
canvas { position:absolute; inset:0; width:100%; height:100%; display:block; touch-action:none; cursor:grab; outline:none;
  -webkit-touch-callout:none; -webkit-user-select:none; user-select:none; }
canvas.over { cursor:pointer; }
canvas:active { cursor:grabbing; }
.labels { position:absolute; inset:0; overflow:hidden; pointer-events:none; user-select:none; }
.labels :deep(span) { position:absolute; left:0; top:0; white-space:nowrap; text-align:center; font-size:14px; line-height:1.5;
  font-weight:500; text-shadow:0 0 3px #070C29, 0 1px 2px #070C29; opacity:0; transition:opacity .35s; }
.labels :deep(.main) { font-size:17px; font-weight:600; }
.labels :deep(.realm) { font:600 22px/1.15 var(--font-display); }
.labels :deep(small) { display:block; font-size:16px; font-weight:500; }
@media (max-width:760px) {
  .labels :deep(span) { font-size:13px; }
  .labels :deep(.main) { font-size:16px; }
  .labels :deep(.realm) { font-size:18px; }
  .labels :deep(small) { font-size:14px; }
}
@media (prefers-reduced-motion:reduce) { .labels :deep(span) { transition:none; } }
</style>
