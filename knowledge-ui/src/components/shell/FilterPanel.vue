<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEscapeLayer } from '../../composables/useEscapeLayer'
import { useLayout } from '../../composables/useLayout'
import { useUiStore } from '../../stores/ui'
import HmIcon from './HmIcon.vue'

/** The filters of a view: a column beside its results, or a drawer where that has no room. */
const props = defineProps<{
  docked: boolean
  /** Filters in use, shown on the reset button. */
  active: number
  resettable?: boolean
  /** The button that leaves the drawer and says what is behind it. */
  showLabel: string
}>()
const emit = defineEmits<{ (e: 'reset'): void }>()

const ui = useUiStore()
const { t } = useI18n()
const { isMobile } = useLayout()
const open = computed(() => !props.docked && ui.mobileDrawerOpen)
const close = () => ui.setDrawer(false)
useEscapeLayer(close, open)
</script>

<template>
  <!-- AppShell draws the backdrop on small screens. -->
  <div v-if="open && !isMobile" class="panel-scrim" @click="close" />
  <aside :class="['panel', { docked, open }]" :inert="!docked && !open" :aria-label="t('search.filter')">
    <header class="panel-head">
      <h2 class="panel-title">{{ t('search.filter') }}</h2>
      <button v-if="active || resettable" type="button" class="hm-btn quiet" data-test="panel-reset" @click="emit('reset')">
        {{ t('search.reset') }}<template v-if="active"> ({{ active }})</template>
      </button>
      <button v-if="!docked" type="button" class="panel-close" data-test="panel-close" :aria-label="t('search.closeFilter')" @click="close">
        <HmIcon name="close" :size="20" />
      </button>
    </header>
    <div class="panel-body"><slot /></div>
    <footer v-if="!docked" class="panel-foot">
      <button type="button" class="hm-btn primary" data-test="panel-show" @click="close">{{ showLabel }}</button>
    </footer>
  </aside>
</template>

<style scoped>
.panel { border:1px solid var(--glass-line); border-top-color:var(--glass-edge); background:var(--grad-panel) border-box var(--bg-1);
  display:flex; flex-direction:column; min-height:0; overflow:hidden; }
.panel.docked { grid-column:2; width:var(--panel-w); margin:var(--gap) 0 var(--gap) var(--gap); border-radius:var(--radius);
  box-shadow:var(--shadow-1); z-index:20; }
.panel:not(.docked) { position:fixed; inset:0 auto 0 0; width:min(88vw, 366px); z-index:50; visibility:hidden;
  border-width:1px 1px 1px 0; border-radius:0 var(--radius) var(--radius) 0;
  transform:translateX(-100%); transition:transform .2s ease, visibility .2s;
  padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom) env(safe-area-inset-left); }
.panel.open { transform:none; visibility:visible; box-shadow:var(--shadow-2); }
.panel-scrim { position:fixed; inset:0; z-index:46; background:rgba(4,7,24,.5); }
.panel-head { flex:none; display:flex; align-items:center; gap:4px; min-height:56px; padding:6px 10px 6px 18px; }
.panel-title { margin:0 auto 0 0; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; color:var(--text-0); }
.panel-body { flex:1; min-height:0; overflow-y:auto; padding:4px 10px 16px; }
.panel-close { flex:none; width:44px; height:44px; display:grid; place-items:center; border:none; border-radius:50%;
  background:none; color:var(--text-1); cursor:pointer; }
.panel-close:hover { background:var(--line); }
.panel-close:focus-visible { outline:2px solid var(--honey-text); outline-offset:-2px; }
.panel-foot { flex:none; padding:12px 16px; border-top:1px solid var(--line); }
.panel-foot .hm-btn { width:100%; min-height:48px; }
@media (prefers-reduced-motion:reduce) { .panel:not(.docked) { transition:none; } }
</style>
