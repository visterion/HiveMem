<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../../stores/auth'
import { useUiStore } from '../../stores/ui'
import { useLayout } from '../../composables/useLayout'
import HmIcon from './HmIcon.vue'
import NavMoreSheet from './NavMoreSheet.vue'
import { BAR_ITEMS, MORE_ITEMS, RAIL_GROUPS, visibleFor } from './navItems'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const auth = useAuthStore()
const ui = useUiStore()
const { isMobile } = useLayout()

const groups = computed(() => isMobile.value
  ? [{ key: 'bar', items: BAR_ITEMS }]
  : RAIL_GROUPS.map(g => ({ ...g, items: g.items.filter(visibleFor(auth.role)) })))
const moreItems = computed(() => MORE_ITEMS.filter(visibleFor(auth.role)))
const inMore = computed(() => moreItems.value.some(it => isActive(it.name)))

const moreOpen = ref(false)
watch(() => route.fullPath, () => { moreOpen.value = false })

function go(name: string) {
  if (isMobile.value && route.name === name && name === 'search') { ui.toggleDrawer(); return }
  void router.push({ name })
}
function isActive(name: string) { return route.name === name }
</script>

<template>
  <nav class="rail" :aria-label="t('nav.main')">
    <div class="logo hm-comb lit" aria-hidden="true"><b>H</b></div>
    <div v-for="g in groups" :key="g.key" :class="['rail-group', g.key]">
      <button v-for="it in g.items" :key="it.name" :data-test="'nav-' + it.name"
              :class="['rail-btn', { active: isActive(it.name) }]"
              :aria-label="t('nav.' + it.name)" :aria-current="isActive(it.name) ? 'page' : undefined"
              @click="go(it.name)">
        <span :class="['rail-ic', { 'hm-comb lit': isActive(it.name) }]"><HmIcon :name="it.icon" :size="20" /></span>
        <span class="rail-label">{{ t('nav.' + it.name) }}</span>
      </button>
      <button v-if="isMobile" :class="['rail-btn', { active: inMore }]" data-test="nav-more"
              :aria-label="t('nav.more')" aria-haspopup="dialog" :aria-expanded="moreOpen"
              @click="moreOpen = true">
        <span :class="['rail-ic', { 'hm-comb lit': inMore }]"><HmIcon name="more" :size="20" /></span>
        <span class="rail-label">{{ t('nav.more') }}</span>
      </button>
    </div>
    <NavMoreSheet v-if="moreOpen" :items="moreItems" @close="moreOpen = false" />
  </nav>
</template>

<style scoped>
.rail { grid-column:1; width:var(--rail-w); min-height:0; margin:var(--gap) 0 var(--gap) calc(var(--gap) + env(safe-area-inset-left));
  border:1px solid var(--glass-line); border-top-color:var(--glass-edge); border-radius:var(--radius);
  background:var(--glass) border-box; box-shadow:var(--shadow-1);
  display:flex; flex-direction:column; align-items:stretch; z-index:30; overflow:hidden auto; scrollbar-width:none;
  padding:calc(14px + env(safe-area-inset-top)) 4px calc(10px + env(safe-area-inset-bottom)); }
.logo { --comb:42px; margin:0 auto 12px; }
.logo b { font-family:var(--font-display); font-weight:700; font-size:20px; line-height:1; }
.rail-group { flex:none; display:flex; flex-direction:column; gap:2px; }
.rail-group + .rail-group { margin-top:6px; padding-top:6px; border-top:1px solid var(--line); }
.rail-group.system { margin-top:auto; }
.rail-btn { flex:none; min-width:0; min-height:54px; padding:2px 0 4px; border:none; border-radius:var(--radius-sm); background:none;
  display:flex; flex-direction:column; align-items:center; justify-content:center; gap:1px;
  color:var(--text-1); position:relative; cursor:pointer; transition:color .15s; }
.rail-ic { --comb:30px; flex:none; display:grid; place-items:center; width:30px; height:34px; }
.rail-label { max-width:100%; font-size:var(--fs-label); line-height:1.25; font-weight:500; letter-spacing:-.01em;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
@media (hover:hover) { .rail-btn:not(.active):hover { color:var(--text-0); background:var(--line); } }
.rail-btn.active { color:var(--honey-text); font-weight:600; }
/* Glow of the lit comb. */
.rail-btn.active::before { content:''; position:absolute; inset:-4px 0 4px; background:radial-gradient(closest-side, var(--honey-glow), transparent); }
.rail-btn > * { position:relative; }
.rail-btn:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }
@media (prefers-reduced-motion:reduce) { .rail-btn { transition:none; } }
@media (forced-colors:active) { .rail-btn.active { outline:2px solid Highlight; outline-offset:-2px; } }

@media (max-width: 959px) {
  .rail {
    grid-column:1 / -1; position:fixed; inset:auto 0 0; z-index:40; overflow:visible; width:auto; margin:0;
    height:calc(var(--nav-h) + env(safe-area-inset-bottom));
    padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    border-width:1px 0 0; border-radius:var(--radius) var(--radius) 0 0;
  }
  .logo { display:none; }
  .rail-group { flex:1; min-height:0; width:100%; max-width:640px; margin:0 auto; padding:0 4px;
    display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:0; }
  .rail-btn { min-height:0; padding:0; }
  /* No room for the glow: the lit comb alone marks the active item. */
  .rail-btn.active::before { content:none; }
}
/* Phone on its side: icon and label share one line, the bar gives height back to the page. */
@media (max-width: 959px) and (max-height: 500px) {
  .rail-btn { flex-direction:row; gap:8px; }
}
</style>
