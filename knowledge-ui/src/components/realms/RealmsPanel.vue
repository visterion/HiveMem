<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useRealmsStore } from '../../stores/realms'
import { useUiStore } from '../../stores/ui'
import { NO_REALM, realmKey } from '../../composables/realmMeta'
import RealmHex from './RealmHex.vue'

const store = useRealmsStore()
const ui = useUiStore()
const router = useRouter()
const { t, locale } = useI18n()

onMounted(() => store.loadRealms())
const num = (n: number) => n.toLocaleString(locale.value)
const label = (id: string) => (realmKey(id) === NO_REALM ? t('realms.none') : id)
function open(id: string) { router.push({ path: '/', query: { realm: realmKey(id) } }) }
</script>

<template>
  <div class="panel" :class="{ open: ui.mobileDrawerOpen }">
    <div class="panel-head">
      <div class="panel-title">{{ t('realms.title') }}</div>
      <div v-if="store.realms.length" class="panel-sub">
        {{ t('realms.subtitle', { realms: num(store.realms.length), cells: num(store.totalCells) }, store.realms.length) }}
      </div>
    </div>
    <div class="panel-body">
      <button v-for="r in store.realms" :key="realmKey(r.id)" type="button" class="realm-li" @click="open(r.id)">
        <RealmHex :color="r.color" :label="label(r.id).charAt(0).toUpperCase()" :size="28" />
        <span class="rl-main">
          <span class="nm">{{ label(r.id) }}</span>
          <span class="ct">{{ t('realms.cells', { n: num(r.count) }, r.count) }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.panel { grid-column:2; width:var(--panel-w); background:var(--bg-1); border-right:1px solid var(--line);
  display:flex; flex-direction:column; z-index:20; min-height:0; }
.panel-head { padding:20px 20px 12px; }
.panel-title { font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; letter-spacing:-.01em; }
.panel-sub { font-size:var(--fs-small); color:var(--text-2); margin-top:2px; }
.panel-body { flex:1; overflow-y:auto; padding:4px 8px 16px; min-height:0; }
.realm-li { display:flex; align-items:center; gap:12px; width:100%; min-height:52px; padding:8px 12px; border-radius:10px;
  cursor:pointer; background:none; border:1px solid transparent; text-align:left; }
.realm-li:hover { background:var(--bg-3); }
.realm-li:focus-visible { outline:2px solid var(--honey); outline-offset:-2px; }
.rl-main { flex:1; min-width:0; display:flex; align-items:baseline; gap:12px; }
.nm { flex:1; min-width:0; font-size:var(--fs-body); color:var(--text-0); font-weight:500; text-transform:capitalize; overflow-wrap:anywhere; }
.ct { flex:none; font-size:var(--fs-small); color:var(--text-2); font-variant-numeric:tabular-nums; }
@media (max-width: 959px) {
  .panel {
    grid-column: 1; width: min(88vw, 366px); position: fixed; top: 0; bottom: 0; left: 0;
    z-index: 50; transform: translateX(-100%); transition: transform .2s ease;
    box-shadow: var(--shadow-2); padding-bottom: calc(60px + env(safe-area-inset-bottom));
  }
  .panel.open { transform: translateX(0); }
}
</style>
