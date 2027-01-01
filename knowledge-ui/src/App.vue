<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTheme } from 'vuetify'
import { useAuthStore } from './stores/auth'
import { useUiStore } from './stores/ui'
import { usePrefsStore } from './stores/prefs'
import { loadAuthMode } from './api/authMode'
import { clearReauthGuard } from './api/reauth'
import AppShell from './components/shell/AppShell.vue'
import CombCluster from './components/shell/CombCluster.vue'
import HmIcon from './components/shell/HmIcon.vue'

const { t } = useI18n()
const auth = useAuthStore()
const ui = useUiStore()
const prefs = usePrefsStore()
const vTheme = useTheme()
watch(() => prefs.theme, (v) => {
  vTheme.change(v === 'light' ? 'hivememLight' : 'hivememDark')
}, { immediate: true })

// A 401 is handled by httpClient itself (redirects to /login and navigates away).
// Any other failure (500, network drop, timeout — e.g. a backend container
// restart wiping the session) used to be swallowed silently here, leaving the
// user stuck on the "connecting…" splash forever with no way out (E5).
const authError = ref(false)
async function initAuth(forced = false) {
  authError.value = false
  // A deliberate retry must not be swallowed by the 5-minute re-auth guard the way
  // the automatic startup path deliberately is (see api/reauth.ts). Dropping the stamp
  // is enough: the next triggerReauth from httpClient then navigates for real.
  if (forced) clearReauthGuard()
  try {
    // Load the auth mode BEFORE auth.init() fires wake_up: a 401 during startup must
    // resolve against a known mode, not a guessed default (see api/authMode.ts).
    await loadAuthMode()
    await auth.init()
  } catch { authError.value = true }
}
onMounted(() => initAuth())

function onToastAction() {
  const run = ui.toast?.action?.run
  ui.toast = null
  run?.()
}
</script>

<template>
  <v-app>
    <v-main>
      <AppShell v-if="auth.isAuthenticated" />
      <div v-else-if="authError" class="splash error" role="alert">
        <CombCluster unlit :size="64" />
        <span>{{ t('common.connectError') }}</span>
        <button type="button" class="hm-btn" data-test="auth-retry" @click="initAuth(true)">{{ t('common.retry') }}</button>
      </div>
      <div v-else class="splash" role="status">
        <CombCluster :size="64" />
        <b class="splash-name grad-title">HiveMem</b>
        <span>{{ t('common.connecting') }}</span>
      </div>
    </v-main>
    <v-snackbar
      v-if="ui.toast"
      :key="ui.toast.id"
      :class="['toast', ui.toast.kind]"
      :model-value="!!ui.toast"
      timeout="8000"
      @update:model-value="(v: boolean) => { if (!v) ui.toast = null }"
    >
      <div class="toast-body">
        <span class="toast-mark" aria-hidden="true"><HmIcon v-if="ui.toast.kind !== 'info'" :name="ui.toast.kind === 'success' ? 'check' : 'close'" :size="14" /></span>
        <span>{{ ui.toast.text }}</span>
      </div>
      <template #actions>
        <v-btn v-if="ui.toast.action" variant="text" data-test="toast-action" @click="onToastAction">{{ ui.toast.action.label }}</v-btn>
        <v-btn v-else variant="text" data-test="toast-close" @click="ui.toast = null">{{ t('common.close') }}</v-btn>
      </template>
    </v-snackbar>
  </v-app>
</template>

<style scoped>
.splash { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; height:100dvh; padding:24px;
  text-align:center; color:var(--text-1); }
.splash > .combs { margin-bottom:32px; }
.splash-name { font-family:var(--font-display); font-size:var(--fs-h1); font-weight:600; line-height:1.2; }
.splash.error { gap:16px; color:var(--text-0); }
</style>
