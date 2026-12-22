<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../stores/auth'
import { ACCENTS, usePrefsStore, type Density, type Theme } from '../stores/prefs'
import { useLayout } from '../composables/useLayout'
import { setLocale, SUPPORTED, type Locale } from '../i18n'
import HmIcon from '../components/shell/HmIcon.vue'
import ObsidianImportDialog from '../components/knowledge/ObsidianImportDialog.vue'

const { t, locale } = useI18n()
const auth = useAuthStore()
const prefs = usePrefsStore()
const { isMobile } = useLayout()

const THEMES: { id: Theme; icon: string }[] = [{ id: 'dark', icon: 'moon' }, { id: 'light', icon: 'sun' }]
const LANGUAGES: Record<Locale, string> = { de: 'Deutsch', en: 'English' }
const ACCENT_NAMES: Record<string, string> = {
  '#F4B740': 'honey', '#46D6E0': 'teal', '#E0A434': 'amber', '#9BCB3C': 'green',
}
const DENSITIES: Density[] = ['compact', 'regular', 'comfy']

const importing = ref(false)

const mock = ref(localStorage.getItem('hivemem_mock') === 'true')
// Sample data replaces everything the user has stored. Offer it to developers only, but never
// hide the way out from someone who has it switched on.
const showMock = computed(() => import.meta.env.DEV || mock.value)
function toggleMock() {
  mock.value = !mock.value
  localStorage.setItem('hivemem_mock', String(mock.value))
  window.location.reload()
}
</script>

<template>
  <div class="page">
    <div class="set-wrap">
      <h1>{{ t('settings.title') }}</h1>

      <section class="set-section" aria-labelledby="set-account">
        <h2 id="set-account">{{ t('settings.account') }}</h2>
        <div class="set-card">
          <div class="set-row">
            <div class="set-txt">
              <div class="set-nm">{{ t('settings.signedInAs', { name: auth.identity ?? '—' }) }}</div>
              <div class="set-sub">{{ t('settings.role', { role: auth.role ?? '—' }) }}</div>
            </div>
            <button class="set-btn" data-test="logout" @click="auth.logout()">{{ t('settings.logout') }}</button>
          </div>
        </div>
      </section>

      <section class="set-section" aria-labelledby="set-look">
        <h2 id="set-look">{{ t('tweaks.appearance') }}</h2>
        <div class="set-card">
          <div class="set-row">
            <div id="set-theme" class="set-nm">{{ t('tweaks.theme') }}</div>
            <div class="seg" role="group" aria-labelledby="set-theme">
              <button v-for="th in THEMES" :key="th.id" :data-test="'theme-' + th.id"
                      :aria-pressed="prefs.theme === th.id" @click="prefs.setTheme(th.id)">
                <HmIcon :name="th.icon" :size="16" />{{ t('tweaks.themes.' + th.id) }}
              </button>
            </div>
          </div>
          <div class="set-row">
            <div id="set-lang" class="set-nm">{{ t('tweaks.language') }}</div>
            <div class="seg" role="group" aria-labelledby="set-lang">
              <button v-for="l in SUPPORTED" :key="l" :data-test="'lang-' + l" :lang="l"
                      :aria-pressed="locale === l" @click="setLocale(l)">{{ LANGUAGES[l] }}</button>
            </div>
          </div>
          <div class="set-row">
            <div id="set-accent" class="set-nm">{{ t('tweaks.accent') }}</div>
            <div class="swatches" role="group" aria-labelledby="set-accent">
              <button v-for="(_, a) in ACCENTS" :key="a" :data-test="'accent-' + a" class="swatch"
                      :aria-label="t('tweaks.accents.' + ACCENT_NAMES[a])" :title="t('tweaks.accents.' + ACCENT_NAMES[a])"
                      :aria-pressed="prefs.accent === a" @click="prefs.setAccent(a)">
                <span :style="{ background: a }"><HmIcon v-if="prefs.accent === a" name="check" :size="16" /></span>
              </button>
            </div>
          </div>
          <!-- Only sets the width of the side panel, which is a drawer in the mobile layout. -->
          <div v-if="!isMobile" class="set-row">
            <div class="set-txt">
              <div id="set-density" class="set-nm">{{ t('tweaks.density') }}</div>
              <div class="set-sub">{{ t('tweaks.densitySub') }}</div>
            </div>
            <div class="seg" role="group" aria-labelledby="set-density">
              <button v-for="d in DENSITIES" :key="d" :data-test="'density-' + d"
                      :aria-pressed="prefs.density === d" @click="prefs.setDensity(d)">{{ t('tweaks.densities.' + d) }}</button>
            </div>
          </div>
        </div>
      </section>

      <section class="set-section" aria-labelledby="set-data">
        <h2 id="set-data">{{ t('settings.data') }}</h2>
        <div class="set-card">
          <div class="set-row">
            <div class="set-txt">
              <div class="set-nm">{{ t('settings.import') }}</div>
              <div class="set-sub">{{ t('settings.importSub') }}</div>
            </div>
            <button class="set-btn" data-test="settings-import" @click="importing = true">{{ t('settings.importOpen') }}</button>
          </div>
        </div>
      </section>

      <section v-if="showMock" class="set-section" aria-labelledby="set-advanced" data-test="mock-section">
        <h2 id="set-advanced">{{ t('settings.advanced') }}</h2>
        <div class="set-card">
          <div class="set-row">
            <div class="set-txt">
              <div id="set-mock" class="set-nm">{{ mock ? t('settings.mockOn') : t('settings.mock') }}</div>
              <div id="set-mock-sub" class="set-sub">{{ mock ? t('settings.mockOnSub') : t('settings.mockSub') }}</div>
            </div>
            <button type="button" class="switch" role="switch" data-test="mock-switch" :aria-checked="mock"
                    :aria-label="t('settings.mock')" aria-describedby="set-mock-sub" @click="toggleMock"><span /></button>
          </div>
        </div>
      </section>
    </div>
    <ObsidianImportDialog v-if="importing" @close="importing = false" />
  </div>
</template>

<style scoped>
.page { height:100%; overflow-y:auto; }
.set-wrap { max-width:720px; margin:0 auto; padding:32px 24px 48px; }
h1 { margin:0 0 24px; font-family:var(--font-display); font-size:var(--fs-h1); font-weight:600; line-height:1.2; letter-spacing:-.02em; }
.set-section { margin-bottom:28px; }
h2 { margin:0 0 8px; font-size:var(--fs-small); font-weight:600; color:var(--text-2); }
.set-card { background:var(--bg-2); border:1px solid var(--line); border-radius:var(--radius); }
.set-row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px 20px; min-height:64px; padding:12px 16px; }
.set-row + .set-row { border-top:1px solid var(--line); }
.set-txt { flex:1 1 150px; min-width:0; }
.set-nm { font-size:var(--fs-body); font-weight:500; overflow-wrap:anywhere; }
.set-sub { margin-top:2px; font-size:var(--fs-small); color:var(--text-2); }

.set-btn { flex:none; min-height:36px; padding:0 16px; border-radius:var(--radius-sm); border:1px solid var(--line-2);
  background:var(--bg-3); color:var(--text-0); font-size:var(--fs-small); font-weight:600; cursor:pointer; }
.set-btn:hover { border-color:var(--text-3); }

.seg { flex:none; display:inline-flex; gap:2px; padding:2px; border-radius:11px; background:var(--bg-3); border:1px solid var(--line); }
.seg button { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:34px; padding:0 14px;
  border:none; border-radius:var(--radius-sm); background:none; color:var(--text-1); font-size:var(--fs-small); font-weight:500; cursor:pointer; }
.seg button:hover { color:var(--text-0); }
.seg button[aria-pressed="true"] { background:var(--honey-dim); color:var(--honey-text); box-shadow:inset 0 0 0 1px var(--line-honey); }

.swatches { flex:none; display:flex; margin-right:-6px; }
.swatch { width:40px; height:40px; padding:0; display:grid; place-items:center; border:none; border-radius:50%; background:none; cursor:pointer; }
.swatch span { width:28px; height:28px; display:grid; place-items:center; border-radius:50%; color:#1a1206; }
.swatch[aria-pressed="true"] span { box-shadow:0 0 0 2px var(--bg-2), 0 0 0 4px var(--text-0); }

.switch { flex:none; width:52px; height:44px; padding:0; border:none; background:none; display:grid; place-items:center; cursor:pointer; }
.switch span { width:44px; height:26px; border-radius:13px; background:var(--text-3); position:relative; transition:background .18s; }
.switch span::before { content:''; position:absolute; top:3px; left:3px; width:20px; height:20px; border-radius:50%; background:#fff; transition:transform .18s; }
.switch[aria-checked="true"] span { background:var(--honey); }
.switch[aria-checked="true"] span::before { transform:translateX(18px); }

button:focus-visible { outline:2px solid var(--honey); outline-offset:2px; }
@media (max-width: 959px) {
  .set-wrap { padding:20px 16px 32px; }
  /* the top bar already shows the page name */
  h1 { display:none; }
}
@media (pointer:coarse) { .set-btn, .seg button, .swatch { min-height:var(--tap); min-width:var(--tap); } }
</style>
