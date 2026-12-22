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
watch([() => route.name, isMobile], () => { moreOpen.value = false })

function go(name: string) {
  if (isMobile.value && route.name === name && name === 'search') { ui.toggleDrawer(); return }
  void router.push({ name })
}
function isActive(name: string) { return route.name === name }
</script>

<template>
  <nav class="rail" :aria-label="t('nav.main')">
    <div class="logo" aria-hidden="true"><span class="hex" /><b>H</b></div>
    <div v-for="g in groups" :key="g.key" :class="['rail-group', g.key]">
      <button v-for="it in g.items" :key="it.name" :data-test="'nav-' + it.name"
              :class="['rail-btn', { active: isActive(it.name) }]"
              :aria-label="t('nav.' + it.name)" :aria-current="isActive(it.name) ? 'page' : undefined"
              @click="go(it.name)">
        <HmIcon :name="it.icon" :size="22" />
        <span class="rail-label">{{ t('nav.' + it.name) }}</span>
      </button>
      <button v-if="isMobile" :class="['rail-btn', { active: inMore }]" data-test="nav-more"
              :aria-label="t('nav.more')" aria-haspopup="dialog" :aria-expanded="moreOpen"
              @click="moreOpen = true">
        <HmIcon name="more" :size="22" />
        <span class="rail-label">{{ t('nav.more') }}</span>
      </button>
    </div>
    <NavMoreSheet v-if="isMobile && moreOpen" :items="moreItems" @close="moreOpen = false" />
  </nav>
</template>

<style scoped>
.rail { grid-column:1; background:var(--bg-1); border-right:1px solid var(--line); min-height:0;
  display:flex; flex-direction:column; align-items:stretch; z-index:30; overflow:hidden auto; scrollbar-width:none;
  padding:calc(14px + env(safe-area-inset-top)) 4px calc(10px + env(safe-area-inset-bottom)); }
.logo { width:40px; height:44px; margin:0 auto 14px; flex:none; display:grid; place-items:center; color:#1a1206; position:relative; }
.logo .hex { position:absolute; inset:0; background:linear-gradient(155deg,var(--honey-bright),var(--honey-deep));
  clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%); }
.logo b { position:relative; font-family:var(--font-display); font-weight:700; font-size:20px; }
.rail-group { flex:none; display:flex; flex-direction:column; gap:2px; }
.rail-group + .rail-group { margin-top:8px; padding-top:8px; border-top:1px solid var(--line); }
.rail-group.system { margin-top:auto; }
.rail-btn { flex:none; min-width:0; min-height:52px; padding:6px 0 5px; border:none; border-radius:11px; background:none;
  display:flex; flex-direction:column; align-items:center; justify-content:center; gap:3px;
  color:var(--text-1); position:relative; cursor:pointer; transition:color .15s, background .15s; }
.rail-label { max-width:100%; font-size:var(--fs-label); line-height:1.25; font-weight:500; letter-spacing:-.01em;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
@media (hover:hover) { .rail-btn:not(.active):hover { color:var(--text-0); background:var(--bg-3); } }
.rail-btn.active { color:var(--honey-text); background:var(--honey-dim); }
.rail-btn.active::before { content:''; position:absolute; left:-4px; top:50%; transform:translateY(-50%);
  width:3px; height:24px; border-radius:0 3px 3px 0; background:var(--honey); }
.rail-btn:focus-visible { outline:2px solid var(--honey); outline-offset:-2px; }

@media (max-width: 959px) {
  .rail {
    grid-column:1 / -1; position:fixed; inset:auto 0 0; z-index:40; overflow:visible;
    height:calc(var(--nav-h) + env(safe-area-inset-bottom));
    padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    border-right:none; border-top:1px solid var(--line);
  }
  .logo { display:none; }
  .rail-group { flex:1; min-height:0; width:100%; max-width:640px; margin:0 auto; padding:0 4px;
    display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:0; }
  .rail-btn { min-height:0; padding:0; }
  /* The bar marks the active item by colour only: the filled tile is for the vertical rail. */
  .rail-btn.active { background:none; }
  .rail-btn.active::before { content:none; }
}
/* Phone on its side: icon and label share one line, the bar gives height back to the page. */
@media (max-width: 959px) and (max-height: 500px) {
  .rail-btn { flex-direction:row; gap:8px; }
}
</style>
