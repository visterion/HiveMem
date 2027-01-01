<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import HmIcon from './HmIcon.vue'

const route = useRoute()
const { t } = useI18n()
const title = computed(() => t((route.meta?.title as string) || 'nav.search'))
</script>

<template>
  <div class="topbar">
    <div class="crumbs">
      <span class="root grad-title">HiveMem</span><span class="sep"><HmIcon name="chevron" :size="14" /></span><b class="grad-title">{{ title }}</b>
    </div>
  </div>
</template>

<style scoped>
.topbar { height:calc(56px + env(safe-area-inset-top)); flex:none; display:flex; align-items:center; gap:14px;
  padding:env(safe-area-inset-top) 20px 0; position:relative; z-index:10; overflow:hidden; }
/* The page scrolls away under a line that fades out to both sides. */
.topbar::after { content:''; position:absolute; inset:auto 0 0; height:1px;
  background:linear-gradient(90deg, transparent, var(--glass-line) 12% 88%, transparent); }
.crumbs { display:flex; align-items:center; gap:9px; font-size:var(--fs-small); color:var(--text-1);
  min-width:0; flex:1 1 auto; overflow:hidden; }
.crumbs .root, .crumbs .sep { flex:none; }
.crumbs .root { font-family:var(--font-display); font-size:20px; font-weight:600; line-height:1.3; letter-spacing:-.01em; }
.crumbs .sep { color:var(--text-3); display:inline-flex; }
.crumbs b { color:var(--text-0); font-weight:600; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
/* Wide screens have the title on the page itself, here it is only a crumb. */
@media (min-width: 960px) {
  .crumbs b { padding-bottom:0; background:none; -webkit-text-fill-color:currentColor; }
}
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
