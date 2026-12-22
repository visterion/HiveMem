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
    <button class="sort-btn" :aria-label="`${t('scans.sortBy')}: ${label}`" :aria-expanded="open" :disabled="!!fixed" @click="toggle">
      <HmIcon name="sort" :size="16" /> {{ compact && cur && !fixed ? t('scans.sortShort.' + cur[0]) : label }} <HmIcon v-if="!fixed" name="chevdown" :size="13" />
    </button>
    <div v-if="open" class="sort-pop" :class="`align-${props.align ?? 'right'}`">
      <button v-for="[k,lbl] in opts" :key="k" :class="{ on: sort===k }" :aria-pressed="sort===k" @click="pick(k)">
        <span>{{ lbl }}</span><HmIcon v-if="sort===k" name="check" :size="14" />
      </button>
    </div>
  </div>
</template>
<style scoped>
.sortmenu { position:relative; flex:none; }
.sort-btn { display:inline-flex; align-items:center; gap:7px; min-height:40px; white-space:nowrap; font-size:var(--fs-small); color:var(--text-1); padding:0 11px; border-radius:9px; border:1px solid var(--line-2); background:var(--bg-2); cursor:pointer; }
.sort-btn:disabled { cursor:default; background:none; border-color:var(--line); color:var(--text-2); }
.sort-btn:hover:not(:disabled) { color:var(--text-0); background:var(--bg-3); }
.sort-btn svg { flex:none; }
.sort-pop { position:absolute; top:calc(100% + 6px); background:var(--bg-2); border:1px solid var(--line-2); border-radius:11px; padding:5px; min-width:184px; box-shadow:var(--shadow-2); z-index:50; }
.sort-pop.align-right { right:0; }
.sort-pop.align-left { left:0; }
.sort-pop button { display:flex; align-items:center; justify-content:space-between; gap:12px; width:100%; min-height:36px; text-align:left; white-space:nowrap; padding:0 11px; border-radius:7px; font-size:var(--fs-small); color:var(--text-1); background:none; border:none; cursor:pointer; }
.sort-pop button:hover { background:var(--bg-3); color:var(--text-0); }
.sort-pop button.on { color:var(--text-0); font-weight:600; }
.sort-pop button.on svg { color:var(--honey-text); }
.sortmenu button:focus-visible { outline:2px solid var(--honey); outline-offset:-1px; }
@media (pointer:coarse) { .sort-btn, .sort-pop button { min-height:var(--tap); } }
</style>
