<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMediaStore } from '../stores/media'
import { useJustifiedRows } from '../composables/justified'
import { useHistoryClose } from '../composables/useHistoryClose'
import { useLayout } from '../composables/useLayout'
import PhotoTile from '../components/media/PhotoTile.vue'
import Lightbox from '../components/media/Lightbox.vue'
import HmIcon from '../components/shell/HmIcon.vue'

const { t, locale } = useI18n()
const media = useMediaStore()
const { isMobile } = useLayout()

// The element the rows sit in, without padding: its width is the width of a full row.
const gridEl = ref<HTMLElement | null>(null)
const sentinelEl = ref<HTMLElement | null>(null)
const containerWidth = ref(0)
let ro: ResizeObserver | null = null
let measureTimer: ReturnType<typeof setTimeout> | null = null
let sentinelObserver: IntersectionObserver | null = null

function measure() {
  if (gridEl.value) containerWidth.value = Math.floor(gridEl.value.getBoundingClientRect().width)
}

onMounted(() => {
  void media.load()
  media.startClock() // keeps Today/This week bucket boundaries rolling over live
  measure()
  if (typeof ResizeObserver !== 'undefined') {
    // Debounce width updates so a continuous resize doesn't re-pack every tick.
    ro = new ResizeObserver(() => {
      if (measureTimer) clearTimeout(measureTimer)
      measureTimer = setTimeout(() => { measureTimer = null; measure() }, 100)
    })
    if (gridEl.value) ro.observe(gridEl.value)
  }
  // Infinite scroll: the store already exposes loadMore()/hasMore (M57), but
  // nothing called it — the gallery was silently capped at PAGE_SIZE. Observe a
  // sentinel at the end of the scroll container (H8).
  if (typeof IntersectionObserver !== 'undefined') {
    sentinelObserver = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && media.hasMore && !media.loading) media.loadMore()
    })
    if (sentinelEl.value) sentinelObserver.observe(sentinelEl.value)
  }
})
onBeforeUnmount(() => {
  ro?.disconnect(); ro = null
  if (measureTimer) { clearTimeout(measureTimer); measureTimer = null }
  sentinelObserver?.disconnect(); sentinelObserver = null
  media.stopClock()
  media.closeLightbox() // the store outlives the page
})

function labelFor(key: string): string {
  if (key === 'today') return t('photos.today')
  if (key === 'week') return t('photos.thisWeek')
  if (key === 'month') return t('photos.thisMonth')
  // 'YYYY-MM' → localized "Month YYYY"
  const m = key.match(/^(\d{4})-(\d{2})$/)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleDateString(locale.value, { month: 'long', year: 'numeric' })
  if (key === 'older') return t('photos.older') // missing date (no taken_at/created_at); was rendering the raw key
  return key
}

// Pack rows once per (groups × containerWidth) change instead of re-packing every
// group on any reactive change during template render.
const packedGroups = computed(() =>
  media.groups.map(group => ({
    key: group.key,
    rows: useJustifiedRows(group.items, containerWidth.value || 800, isMobile.value ? 110 : 132, 4),
  })),
)
const countText = computed(() =>
  t('photos.count', { n: `${media.photos.length}${media.hasMore ? '+' : ''}` }, media.photos.length))

const lightboxIndex = computed(() => media.lightboxIndex ?? 0)
// An open lightbox is a history entry, so browser back (and Escape) closes it instead of
// leaving the page. Open or closed is what counts: paging adds no entries.
const { arm, requestClose, disarm } = useHistoryClose(() => media.closeLightbox())
watch(() => media.lightboxItem !== null, (open) => { if (open) arm(); else disarm() }, { immediate: true })

// Paging through the lightbox must not end at the last loaded page.
watch(() => media.lightboxIndex, (i) => {
  if (i != null && i >= media.photos.length - 5 && media.hasMore) void media.loadMore()
})

function retry() { void (media.photos.length ? media.loadMore() : media.load()) }
const isEmpty = computed(() => media.loaded && media.photos.length === 0 && !media.error)
</script>

<template>
  <div class="page">
    <div class="photos-wrap">
      <header class="photos-head">
        <h1>{{ t('nav.photos') }}</h1>
        <span v-if="media.photos.length" class="photos-count" data-test="photo-count">{{ countText }}</span>
      </header>

      <div v-if="isEmpty" class="empty">
        <HmIcon name="photos" :size="36" />
        <p>{{ t('photos.empty') }}</p>
        <p class="empty-hint">{{ t('photos.emptyHint') }}</p>
      </div>

      <div ref="gridEl" class="photo-grid">
        <section v-for="group in packedGroups" :key="group.key" class="photo-group">
          <h2 class="photo-date">{{ labelFor(group.key) }}</h2>
          <div class="photo-rows">
            <div v-for="(row, ri) in group.rows" :key="ri" class="photo-row" :style="{ height: row.height + 'px' }">
              <div v-for="cell in row.items" :key="cell.item.attachment_id" class="photo-slot"
                   :style="{ width: cell.width + 'px', height: cell.height + 'px' }">
                <PhotoTile :item="cell.item"
                           @open="media.openLightbox(media.photos.indexOf(cell.item))" />
              </div>
            </div>
          </div>
        </section>
      </div>

      <div v-if="media.error" class="notice" role="alert">
        <p>{{ t('photos.loadError') }}</p>
        <button data-test="photos-retry" @click="retry">{{ t('photos.retry') }}</button>
      </div>
      <div v-else-if="!isEmpty && (media.loading || !media.loaded)" class="notice" data-test="photos-loading">
        <v-progress-circular indeterminate :size="32" :aria-label="t('photos.loading')" />
      </div>
    </div>

    <div ref="sentinelEl" class="scroll-sentinel" />

    <Lightbox v-if="media.lightboxItem" :item="media.lightboxItem"
              :has-prev="lightboxIndex > 0" :has-next="lightboxIndex < media.photos.length - 1"
              @close="requestClose()" @next="media.next()" @prev="media.prev()" />
  </div>
</template>

<style scoped>
.page { height:100%; min-height:0; overflow-x:hidden; overflow-y:auto; }
.photos-wrap { padding:24px 32px 48px; }
.photos-head { display:flex; align-items:baseline; gap:12px; margin-bottom:20px; }
h1 { margin:0; font-family:var(--font-display); font-size:20px; font-weight:600; line-height:1.3; letter-spacing:-.01em; color:var(--text-0); }
.photos-count { font-size:var(--fs-small); color:var(--text-2); }
.photo-group { margin-bottom:28px; }
.photo-date { margin:0 0 10px; font-family:var(--font-display); font-size:var(--fs-body); font-weight:600; color:var(--text-1); }
.photo-rows { display:flex; flex-direction:column; gap:4px; }
.photo-row { display:flex; gap:4px; }
.photo-slot { flex:none; }
.empty, .notice { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; min-height:200px;
  color:var(--text-2); text-align:center; }
.empty p, .notice p { margin:0; }
.empty p:first-of-type { color:var(--text-0); font-weight:600; }
.empty-hint { max-width:44ch; font-size:var(--fs-small); }
.notice { min-height:120px; color:var(--text-1); }
.notice button { min-height:40px; padding:0 16px; cursor:pointer; font:600 var(--fs-small)/1 var(--font-sans); color:var(--text-0);
  background:var(--bg-2); border:1px solid var(--line-2); border-radius:var(--radius-sm); }
.notice button:focus-visible { outline:2px solid var(--honey-text); outline-offset:2px; }
.scroll-sentinel { height:1px; }
@media (max-width: 959px) {
  .photos-wrap { padding:16px 12px 24px; }
  .photos-head { margin-bottom:16px; }
  .photo-group { margin-bottom:20px; }
}
@media (pointer:coarse) { .notice button { min-height:var(--tap); } }
</style>
