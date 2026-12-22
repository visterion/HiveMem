<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import type { MediaItem } from '../../api/types'
import { useCanvasStore } from '../../stores/canvas'
import HmIcon from '../shell/HmIcon.vue'

const props = withDefaults(defineProps<{ item: MediaItem; hasPrev?: boolean; hasNext?: boolean }>(),
  { hasPrev: true, hasNext: true })
const emit = defineEmits<{ (e: 'close'): void; (e: 'next'): void; (e: 'prev'): void }>()

const { t, locale } = useI18n()
const router = useRouter()
const canvas = useCanvasStore()

const contentUrl = computed(() =>
  props.item.attachment_id ? `/api/attachments/${props.item.attachment_id}/content` : null)

// Keyed on attachment_id (row identity), not cell_id — a cell can have multiple
// gallery images, so cell_id alone doesn't change when navigating between two
// photos that share a cell, and the state would wrongly carry over.
const imgState = ref<'loading' | 'loaded' | 'failed'>('loading')
watch(() => props.item.attachment_id, (id) => { imgState.value = id ? 'loading' : 'failed' }, { immediate: true })

const title = computed(() => props.item.summary || t('photos.photo'))
const osmHref = computed(() => {
  const { gps_lat: lat, gps_lon: lon } = props.item
  return lat != null && lon != null
    ? `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=15/${lat}/${lon}`
    : null
})

/** Only what is known about this photo; a list of dashes helps nobody. */
const details = computed(() => {
  const i = props.item
  const date = i.taken_at ?? i.created_at
  const rows: { key: string; value: string | false; href?: string | null }[] = [
    { key: 'camera', value: [i.camera_make, i.camera_model].filter(Boolean).join(' ') },
    { key: 'resolution', value: !!(i.width && i.height) && `${i.width} × ${i.height}` },
    { key: 'location', value: i.place_name || (!!osmHref.value && `${i.gps_lat}, ${i.gps_lon}`), href: osmHref.value },
    { key: 'size', value: !!i.size_bytes && `${(i.size_bytes / 1_048_576).toLocaleString(locale.value, { maximumFractionDigits: 1 })} MB` },
    { key: i.taken_at ? 'takenAt' : 'addedAt', value: !!date && new Date(date).toLocaleDateString(locale.value) },
  ]
  return rows.filter(r => r.value)
})

function showInGraph() {
  canvas.setFocus(props.item.cell_id)
  // Takes the place of the history entry that PhotosRoute added for the lightbox,
  // so one step back leads to the photos.
  router.replace({ name: 'graph' })
}

const root = ref<HTMLElement>()
let opener: Element | null = null

/** Keeps Tab inside the dialog: the page behind it is covered. */
function trapTab(e: KeyboardEvent) {
  const items = [...(root.value?.querySelectorAll<HTMLElement>('button, a[href]') ?? [])]
  if (!items.length) return
  const active = document.activeElement
  const edge = e.shiftKey ? items[0] : items[items.length - 1]
  if (active !== edge && active !== root.value && root.value?.contains(active)) return
  e.preventDefault()
  ;(e.shiftKey ? items[items.length - 1] : items[0]).focus()
}

function onKey(e: KeyboardEvent) {
  // Escape belongs to the host: PhotosRoute closes through the browser history.
  if (e.key === 'ArrowRight' && props.hasNext) emit('next')
  else if (e.key === 'ArrowLeft' && props.hasPrev) emit('prev')
  else if (e.key === 'Tab') trapTab(e)
}
onMounted(() => {
  opener = document.activeElement
  root.value?.focus({ preventScroll: true })
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
})
</script>

<template>
  <div ref="root" class="lightbox" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1" @click="emit('close')">
    <div class="lb-stage" @click.stop>
      <div class="lb-img">
        <img
          v-if="contentUrl" :key="contentUrl" :src="contentUrl" alt="" :class="{ hidden: imgState === 'failed' }"
          @load="imgState = 'loaded'" @error="imgState = 'failed'"
        />
        <div v-if="imgState === 'loading'" class="lb-state" data-testid="lb-loading">
          <v-progress-circular indeterminate :size="36" :aria-label="t('photos.loading')" />
        </div>
        <div v-else-if="imgState === 'failed'" class="lb-state" data-testid="lb-failed" role="status">
          <HmIcon name="photos" :size="40" />
          <span>{{ t('photos.imageError') }}</span>
        </div>
        <button v-if="hasPrev" class="lb-nav lb-prev" data-testid="lb-prev" :aria-label="t('photos.prev')" @click="emit('prev')">
          <HmIcon name="chevron" :size="26" />
        </button>
        <button v-if="hasNext" class="lb-nav lb-next" data-testid="lb-next" :aria-label="t('photos.next')" @click="emit('next')">
          <HmIcon name="chevron" :size="26" />
        </button>
      </div>
      <div class="lb-meta">
        <h2 class="lb-title">{{ title }}</h2>
        <dl v-if="details.length" class="meta-grid">
          <template v-for="d in details" :key="d.key">
            <dt class="k">{{ t('photos.' + d.key) }}</dt>
            <dd class="v">
              <a v-if="d.href" class="osm-link" :href="d.href" target="_blank" rel="noopener">{{ d.value }}</a>
              <template v-else>{{ d.value }}</template>
            </dd>
          </template>
        </dl>
        <button class="lb-graph" data-testid="lb-graph" @click="showInGraph">
          <HmIcon name="graph" :size="18" /> {{ t('photos.showInGraph') }}
        </button>
      </div>
    </div>
    <button class="lb-close" data-testid="lb-close" :aria-label="t('photos.close')" @click.stop="emit('close')">
      <HmIcon name="close" />
    </button>
  </div>
</template>

<style scoped>
.lightbox { position:fixed; inset:0; z-index:200; background:rgba(5,6,9,.86); backdrop-filter:blur(14px); outline:none;
  display:flex; align-items:center; justify-content:center; padding:72px 40px 40px; animation:fadeIn .2s; }
.lb-stage { display:flex; width:100%; height:100%; max-width:1280px; max-height:860px; border-radius:16px;
  overflow:hidden; box-shadow:var(--shadow-2); background:var(--bg-2); border:1px solid var(--line-2); }

/* The photo area is black in both themes, so its controls keep fixed colours. */
.lb-img { position:relative; flex:1; min-width:0; min-height:0; background:#000; }
.lb-img img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }
.lb-img img.hidden { display:none; }
.lb-state { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px;
  padding:0 64px; text-align:center; color:#c9ced8; }

.lb-close, .lb-nav { position:absolute; display:grid; place-items:center; padding:0; border:none; cursor:pointer;
  color:#fff; background:rgba(34,36,42,.65); }
.lb-close { top:calc(14px + env(safe-area-inset-top)); right:calc(16px + env(safe-area-inset-right)); width:44px; height:44px; border-radius:50%; }
.lb-nav { top:50%; transform:translateY(-50%); width:44px; height:56px; border-radius:10px; }
.lb-prev { left:12px; }
.lb-prev svg { transform:rotate(180deg); }
.lb-next { right:12px; }
:is(.lb-close, .lb-nav):hover { background:rgba(70,70,70,.75); }
:is(.lb-close, .lb-nav):focus-visible { outline:2px solid #fff; outline-offset:2px; }

.lb-meta { flex:none; width:320px; padding:24px; overflow-y:auto; color:var(--text-0); }
.lb-title { margin:0 0 20px; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; line-height:1.35; overflow-wrap:anywhere; }
.meta-grid { display:grid; grid-template-columns:auto minmax(0,1fr); gap:10px 20px; margin:0; align-items:baseline; }
.k { font-size:var(--fs-label); color:var(--text-2); }
.v { margin:0; font-size:14px; overflow-wrap:anywhere; }
.osm-link { color:var(--honey-text); }
.lb-graph { display:inline-flex; align-items:center; gap:8px; min-height:44px; margin-top:24px; padding:0 16px; cursor:pointer;
  font:600 var(--fs-small)/1 var(--font-sans); color:var(--text-0); background:none; border:1px solid var(--line-2); border-radius:var(--radius-sm); }
.lb-graph:hover { background:var(--bg-3); }
.lb-graph:focus-visible { outline:2px solid var(--honey-text); outline-offset:2px; }

/* Phone and small tablet: edge to edge. */
@media (max-width: 959px) {
  .lightbox { padding:0; }
  .lb-stage { max-width:none; max-height:none; border:none; border-radius:0; }
  .lb-close { top:calc(10px + env(safe-area-inset-top)); right:calc(10px + env(safe-area-inset-right)); }
  .lb-meta { width:280px; padding:64px calc(16px + env(safe-area-inset-right)) 16px 16px; } /* 64px: below the close button */
}
/* Upright: photo on top, details below. */
@media (max-width: 959px) and (orientation: portrait) {
  .lb-stage { flex-direction:column; overflow-y:auto; }
  .lb-img { flex:none; height:60dvh; }
  .lb-meta { width:auto; overflow:visible; padding:20px 16px calc(24px + env(safe-area-inset-bottom)); }
}
@media (pointer:coarse) { .osm-link { display:inline-flex; align-items:center; min-height:var(--tap); } }
</style>
