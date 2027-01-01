<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useHistoryClose } from '../../composables/useHistoryClose'
import { useLayout } from '../../composables/useLayout'
import HmIcon from './HmIcon.vue'
import type { NavItem } from './navItems'

defineProps<{ items: NavItem[] }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const route = useRoute()
const router = useRouter()
const { t } = useI18n()

// Native modal dialog: focus trap, Escape and the inert page behind it come with it.
// Every way out goes through close(), which also hands the focus back to the opener.
const dialog = ref<HTMLDialogElement | null>(null)
function close() { dialog.value?.close() }

// The sheet has a history entry of its own, so the browser's back closes it.
const { arm, disarm } = useHistoryClose(close)
const { isMobile } = useLayout()
watch(isMobile, m => { if (!m) close() })
onMounted(() => { dialog.value?.showModal(); arm() })

let leaving = false
function onClose() {
  if (!leaving) disarm()
  emit('close')
}
function go(name: string) {
  if (route.name !== name) {
    // The new page takes over the sheet's history entry: back leads to the page before.
    leaving = true
    void router.replace({ name })
  }
  close()
}
</script>

<template>
  <dialog ref="dialog" class="more" data-test="nav-more-sheet" aria-labelledby="nav-more-title"
          @close="onClose" @click.self="close">
    <div class="more-body">
      <div class="more-head">
        <!-- Takes the initial focus, so no single entry looks preselected. -->
        <h2 id="nav-more-title" tabindex="-1" autofocus>{{ t('nav.more') }}</h2>
        <button class="more-close" data-test="nav-more-close" :aria-label="t('common.close')" @click="close">
          <HmIcon name="close" :size="20" />
        </button>
      </div>
      <nav class="more-grid" :aria-label="t('nav.more')">
        <button v-for="it in items" :key="it.name" class="more-item" :data-test="'more-' + it.name"
                :aria-current="route.name === it.name ? 'page' : undefined" @click="go(it.name)">
          <span class="more-ic"><HmIcon :name="it.icon" :size="22" /></span>
          <span class="more-txt">
            <span class="more-nm">{{ t('nav.' + it.name) }}</span>
            <span class="more-sub">{{ t('nav.sub.' + it.name) }}</span>
          </span>
        </button>
      </nav>
    </div>
  </dialog>
</template>

<style scoped>
.more { position:fixed; inset:auto 0 0; margin:0 auto; padding:0; width:100%; max-width:640px; max-height:85dvh;
  overflow-y:auto; overscroll-behavior:contain; border:1px solid var(--line-2); border-bottom:none;
  border-radius:18px 18px 0 0; background:var(--bg-1); color:var(--text-0); box-shadow:var(--shadow-2);
  animation:more-in .22s ease-out; }
.more::backdrop { background:rgba(4,7,24,0.55); animation:more-fade .22s ease-out; }
.more-body { padding:12px 12px calc(16px + env(safe-area-inset-bottom)); }
.more-head { display:flex; align-items:center; justify-content:space-between; padding:0 0 4px 12px; }
.more-head h2 { margin:0; font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; outline:none; }
.more-close { width:44px; height:44px; display:grid; place-items:center; border:none; border-radius:11px;
  background:none; color:var(--text-1); cursor:pointer; }
.more-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap:2px 8px; }
.more-item { display:flex; align-items:center; gap:14px; min-height:60px; padding:8px 12px; border:none; border-radius:12px;
  background:none; color:inherit; text-align:left; cursor:pointer; }
.more-ic { flex:none; width:42px; height:42px; display:grid; place-items:center; border-radius:11px;
  background:var(--bg-3); color:var(--text-1); }
.more-txt { display:flex; flex-direction:column; min-width:0; }
.more-nm { font-size:var(--fs-body); font-weight:600; line-height:1.35; }
.more-sub { font-size:var(--fs-small); color:var(--text-2); line-height:1.35; }
.more-item[aria-current] { background:var(--honey-dim); }
.more-item[aria-current] .more-ic { background:none; color:var(--honey-text); }
.more-item:active, .more-close:active { background:var(--bg-3); }
@media (hover:hover) { .more-item:not([aria-current]):hover, .more-close:hover { background:var(--bg-3); } }
.more-item:focus-visible, .more-close:focus-visible { outline:2px solid var(--honey); outline-offset:-2px; }
@keyframes more-in { from { transform:translateY(24px); opacity:0; } }
@keyframes more-fade { from { opacity:0; } }
@media (prefers-reduced-motion:reduce) { .more, .more::backdrop { animation:none; } }
</style>
