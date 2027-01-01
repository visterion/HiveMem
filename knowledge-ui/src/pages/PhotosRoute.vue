<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMediaStore } from '../stores/media'
import { useJustifiedRows } from '../composables/justified'
import { useHistoryClose } from '../composables/useHistoryClose'
import { useLayout } from '../composables/useLayout'
import PhotoTile from '../components/media/PhotoTile.vue'
import Lightbox from '../components/media/Lightbox.vue'
import LoadError from '../components/shell/LoadError.vue'
import StateMessage from '../components/shell/StateMessage.vue'

const { t, n, locale } = useI18n()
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

/** Between two photos, in px; also in the style below. */
const GAP = 8
// Pack rows once per (groups × containerWidth) change instead of re-packing every
// group on any reactive change during template render.
const packedGroups = computed(() =>
  media.groups.map(group => ({
    key: group.key,
    rows: useJustifiedRows(group.items, containerWidth.value || 800, isMobile.value ? 110 : 148, GAP),
  })),
)
const countText = computed(() =>
  t('photos.count', { n: `${n(media.photos.length)}${media.hasMore ? '+' : ''}` }, media.photos.length))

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
        <h1 class="page-title">{{ t('nav.photos') }}</h1>
        <p v-if="media.photos.length" class="page-sub" data-test="photo-count">{{ countText }}</p>
      </header>

      <StateMessage v-if="isEmpty" icon="photos" :title="t('photos.empty')" :text="t('photos.emptyHint')" />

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

      <LoadError v-if="media.error" :title="t('photos.loadError')" @retry="retry" />
      <StateMessage v-else-if="!isEmpty && (media.loading || !media.loaded)" role="status" :text="t('common.loading')" data-test="photos-loading" />
    </div>

    <div ref="sentinelEl" class="scroll-sentinel" />

    <Lightbox v-if="media.lightboxItem" :item="media.lightboxItem"
              :has-prev="lightboxIndex > 0" :has-next="lightboxIndex < media.photos.length - 1"
              @close="requestClose()" @next="media.next()" @prev="media.prev()" />
  </div>
</template>

<style scoped>
.page { height:100%; min-height:0; overflow-x:hidden; overflow-y:auto; }
.photos-wrap { padding:32px 40px 56px; }
.photos-head { margin-bottom:24px; }
.photo-group { margin-bottom:32px; }
.photo-date { margin:0 0 12px; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; color:var(--text-0); }
.photo-rows { display:flex; flex-direction:column; gap:8px; }
.photo-row { display:flex; gap:8px; }
.photo-slot { flex:none; }
.scroll-sentinel { height:1px; }
@media (max-width: 959px) {
  .photos-wrap { padding:16px 16px 32px; }
  .photos-head { margin-bottom:16px; }
  .photo-group { margin-bottom:20px; }
}
</style>
