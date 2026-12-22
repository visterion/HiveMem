<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useUiStore } from '../../stores/ui'
import HmIcon from './HmIcon.vue'

const route = useRoute()
const { t } = useI18n()
const ui = useUiStore()
const title = computed(() => t((route.meta?.title as string) || 'nav.search'))
defineProps<{ canFilter?: boolean }>()
defineEmits<{ (e: 'toggle-panel'): void }>()
</script>

<template>
  <div class="topbar">
    <div class="crumbs">
      <span class="root">HiveMem</span><span class="sep"><HmIcon name="chevron" :size="14" /></span><b>{{ title }}</b>
    </div>
    <button v-if="canFilter" class="tb-filter" data-test="mobile-filter" :aria-label="t('nav.filter')"
            :aria-expanded="ui.mobileDrawerOpen" @click="$emit('toggle-panel')">
      <HmIcon name="filter" :size="20" />
    </button>
  </div>
</template>

<style scoped>
.topbar { height:calc(56px + env(safe-area-inset-top)); flex:none; display:flex; align-items:center; gap:14px;
  padding:env(safe-area-inset-top) 20px 0; border-bottom:1px solid var(--line);
  background:color-mix(in srgb, var(--bg-0) 80%, transparent); backdrop-filter:blur(8px); z-index:10; overflow:hidden; }
.crumbs { display:flex; align-items:center; gap:9px; font-size:var(--fs-small); color:var(--text-1);
  min-width:0; flex:1 1 auto; overflow:hidden; }
.crumbs .root, .crumbs .sep { flex:none; }
.crumbs .sep { color:var(--text-3); display:inline-flex; }
.crumbs b { color:var(--text-0); font-weight:600; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.tb-filter { flex:none; width:44px; height:44px; margin-right:-10px; display:grid; place-items:center;
  border:none; border-radius:11px; background:none; color:var(--text-1); cursor:pointer; }
.tb-filter[aria-expanded="true"] { background:var(--honey-dim); color:var(--honey-text); }
.tb-filter:focus-visible { outline:2px solid var(--honey); outline-offset:-2px; }
@media (max-width: 959px) {
  /* AppShell keeps the stage clear of the notch; the bar itself runs edge to edge. */
  .topbar { margin:0 calc(-1 * env(safe-area-inset-right)) 0 calc(-1 * env(safe-area-inset-left));
    padding-left:calc(16px + env(safe-area-inset-left)); padding-right:calc(16px + env(safe-area-inset-right)); }
  /* Hide the root segment AND its separator so the page title gets the space.
     NOTE: `.sep:first-of-type` would NOT match here — :first-of-type is per tag
     name, and the first <span> sibling is the root segment, not the separator. */
  .crumbs > .root, .crumbs > .sep { display:none; }
  .crumbs b { font-family:var(--font-display); font-size:var(--fs-h3); }
}
@media (max-width: 959px) and (max-height: 500px) {
  .topbar { height:calc(48px + env(safe-area-inset-top)); }
}
</style>
