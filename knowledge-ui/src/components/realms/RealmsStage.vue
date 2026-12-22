<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useRealmsStore } from '../../stores/realms'
import { NO_REALM, hasRealmDescription, realmKey } from '../../composables/realmMeta'
import RealmHex from './RealmHex.vue'
import LoadError from '../shell/LoadError.vue'
import StateMessage from '../shell/StateMessage.vue'

const store = useRealmsStore()
const router = useRouter()
const { t, n } = useI18n()

onMounted(() => store.loadRealms())
const label = (id: string) => (realmKey(id) === NO_REALM ? t('knowledge.noRealm') : id)
function open(id: string) { router.push({ path: '/', query: { realm: realmKey(id) } }) }
function sparkWidth(count: number): string {
  const max = store.maxCount || 1
  return Math.round((count / max) * 100) + '%'
}
</script>

<template>
  <div class="realms-stage">
    <h1 class="page-title">{{ t('nav.realms') }}</h1>
    <p v-if="store.realms.length" class="page-sub realms-sub">
      {{ t('realms.subtitle', { realms: n(store.realmCount), cells: n(store.totalCells) }, store.realmCount) }}
    </p>

    <LoadError v-if="store.failed" @retry="store.loadRealms()" />
    <StateMessage
      v-else-if="!store.realms.length" role="status"
      v-bind="store.loaded ? { title: t('realms.emptyTitle'), text: t('realms.empty') } : { text: t('common.loading') }"
    />

    <div class="realm-grid">
      <button v-for="r in store.realms" :key="realmKey(r.id)" type="button" class="realm-card" @click="open(r.id)">
        <span class="rc-top">
          <RealmHex :color="r.color" :label="label(r.id).charAt(0).toUpperCase()" :size="40" />
          <span class="rc-text">
            <span class="rc-name">{{ label(r.id) }}</span>
            <span v-if="hasRealmDescription(realmKey(r.id))" class="rc-desc">{{ t(`realms.desc.${r.id}`) }}</span>
          </span>
        </span>
        <span class="rc-foot">
          <span class="rc-num"><span class="rc-count">{{ n(r.count) }}</span> {{ t('realms.cellsLabel', r.count) }}</span>
          <span class="rc-spark"><span :style="{ width: sparkWidth(r.count), background: r.color }" /></span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.realms-stage { position:relative; padding:32px 40px 56px; max-width:1100px; margin:0 auto; }
.realm-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(260px, 100%), 1fr)); gap:16px; margin-top:24px; }
.realm-card { display:flex; flex-direction:column; justify-content:space-between; gap:16px; min-height:128px; text-align:left;
  background:var(--bg-2); border:1px solid var(--line); border-radius:var(--radius); padding:16px;
  box-shadow:var(--shadow-1); transition:border-color .16s, background .16s; cursor:pointer; }
.realm-card:hover { border-color:var(--line-2); background:var(--bg-3); }
.realm-card:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
.rc-top { display:flex; align-items:center; gap:12px; min-width:0; }
.rc-text { display:flex; flex-direction:column; min-width:0; }
.rc-name { font-family:var(--font-display); font-size:var(--fs-h3); line-height:1.3; font-weight:600; color:var(--text-0); overflow-wrap:anywhere; }
.rc-desc { font-size:var(--fs-small); color:var(--text-2); }
.rc-foot { font-size:var(--fs-small); color:var(--text-2); display:flex; flex-direction:column; gap:8px; }
.rc-count { font-size:var(--fs-body); font-weight:600; color:var(--text-0); font-variant-numeric:tabular-nums; }
.rc-spark { height:4px; border-radius:4px; background:var(--bg-4); overflow:hidden; }
.rc-spark > span { display:block; height:100%; min-width:4px; border-radius:4px; }
@media (max-width: 959px) { .realms-stage { padding:16px 16px 32px; } }
@media (max-width: 599px) {
  .realm-grid { gap:8px; margin-top:16px; }
  /* One column: the count moves up beside the name, so a phone shows five realms instead of two. */
  .realm-card { position:relative; min-height:0; gap:12px; padding:12px 16px; }
  .rc-top { min-height:44px; padding-right:104px; }
  .rc-num { position:absolute; top:24px; right:16px; }
}
</style>
