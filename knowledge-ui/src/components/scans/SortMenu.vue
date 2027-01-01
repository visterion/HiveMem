<script setup lang="ts">
import { ref, computed, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import HmIcon from '../shell/HmIcon.vue'
const props = defineProps<{ sort: string; options?: [string, string][]; align?: 'left' | 'right'
  /** One-word button label for a tight toolbar; needs the sort keys newest, oldest, title. */
  compact?: boolean
  /** An order that cannot be changed right now: shown instead of the sort, button disabled. */
  fixed?: string }>()
const emit = defineEmits<{ (e:'change', v:string): void }>()
const { t } = useI18n()
const root = ref<HTMLElement | null>(null)
const open = ref(false)
const opts = computed<[string,string][]>(() => props.options ?? [
  ['newest', t('scans.newestFirst')], ['oldest', t('scans.oldestFirst')], ['title', t('scans.titleAZ')],
])
const cur = computed(() => opts.value.find(o => o[0] === props.sort))
const label = computed(() => props.fixed ?? (cur.value ? cur.value[1] : t('scans.sortBy')))
function pick(k:string){ emit('change', k); close() }

// Close on outside click / Escape — NOT on mouseleave. The popup is position:absolute
// and lies outside the container's box, so a mouseleave-to-close fired the moment the
// pointer moved down into the gap or the options, snapping the menu shut before a click
// could land.
function onDocPointer(e: PointerEvent) {
  if (root.value && !root.value.contains(e.target as Node)) close()
}
useEscapeLayer(close, open)
function toggle() { open.value ? close() : openMenu() }
function openMenu() {
  open.value = true
  document.addEventListener('pointerdown', onDocPointer, true)
}
function close() {
  open.value = false
  document.removeEventListener('pointerdown', onDocPointer, true)
}
watch(() => props.fixed, f => { if (f) close() })
onBeforeUnmount(close)
</script>
<template>
  <div ref="root" class="sortmenu">
    <button class="sort-btn hm-chip" :aria-label="`${t('scans.sortBy')}: ${label}`" :aria-expanded="open" :disabled="!!fixed" @click="toggle">
      <HmIcon name="sort" :size="16" /> {{ compact && cur && !fixed ? t('scans.sortShort.' + cur[0]) : label }} <HmIcon v-if="!fixed" name="chevdown" :size="13" />
    </button>
    <div v-if="open" class="sort-pop glass" :class="`align-${props.align ?? 'right'}`">
      <button v-for="[k,lbl] in opts" :key="k" :class="{ on: sort===k }" :aria-pressed="sort===k" @click="pick(k)">
        <span>{{ lbl }}</span><HmIcon v-if="sort===k" name="check" :size="14" />
      </button>
    </div>
  </div>
</template>
<style scoped>
.sortmenu { position:relative; flex:none; }
.sort-btn { min-height:40px; white-space:nowrap; color:var(--text-1); }
.sort-btn:disabled { cursor:default; background:none; border-color:var(--line); color:var(--text-2); }
.sort-btn:hover:not(:disabled), .sort-btn[aria-expanded="true"] { color:var(--text-0); border-color:var(--honey); }
.sort-btn svg { flex:none; }
.sort-pop { position:absolute; top:calc(100% + 8px); padding:6px; min-width:200px; box-shadow:var(--shadow-2); z-index:50; }
.sort-pop.align-right { right:0; }
.sort-pop.align-left { left:0; }
.sort-pop button { display:flex; align-items:center; justify-content:space-between; gap:12px; width:100%; min-height:38px; text-align:left; white-space:nowrap;
  padding:0 14px; border-radius:16px; font-size:var(--fs-small); color:var(--text-1); background:none; border:none; cursor:pointer; }
.sort-pop button:hover { background:var(--line); color:var(--text-0); }
.sort-pop button.on { background:var(--honey-dim); color:var(--text-0); font-weight:600; }
.sort-pop button.on svg { color:var(--honey-text); }
.sort-pop button:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }
@media (pointer:coarse) { .sort-btn, .sort-pop button { min-height:var(--tap); } }
</style>
