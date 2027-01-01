<script setup lang="ts">
import { ref, computed, nextTick, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import PostalMime from 'postal-mime'
import { usePrefsStore } from '../../stores/prefs'
import { hasEmoji } from '../../composables/cellText'
import { hasRemoteImages, mailDocument } from './mailDocument'

const props = defineProps<{ url: string }>()
const parsed = ref<any>(null)
const err = ref('')
// For the open mail only and never stored.
const showImages = ref(false)
const frame = ref<HTMLIFrameElement>()
const { t, locale } = useI18n()
const prefs = usePrefsStore()

watchEffect(async () => {
  const url = props.url
  // Reset state on every attachment switch so a previous error/body never sticks.
  err.value = ''
  parsed.value = null
  showImages.value = false
  if (!url) return
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const raw = await res.text()
    const result = await new PostalMime({ attachmentEncoding: 'base64' }).parse(raw)
    if (url !== props.url) return // stale response — a newer attachment is loading
    parsed.value = result
  } catch (e: any) {
    if (url !== props.url) return
    err.value = e?.message ?? t('reader.eml.parseError')
  }
})

// Security: email HTML is attacker-controlled (stored XSS vector). It is rendered
// inside a sandboxed iframe WITHOUT allow-scripts / allow-same-origin, so injected
// markup can never execute JS or touch the app's cookie-authed origin. Links still
// open via allow-popups (escaping the sandbox into a normal tab).
const bodyDoc = computed(() => (parsed.value ? mailDocument(parsed.value, prefs.theme, showImages.value) : ''))
const imagesBlocked = computed(() => !showImages.value && hasRemoteImages(parsed.value?.html))

async function loadImages() {
  showImages.value = true
  await nextTick()
  frame.value?.focus() // the button is gone
}

const dateText = computed(() => {
  const raw = parsed.value?.date
  if (!raw) return ''
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' })
})
const recipients = computed(() => (parsed.value?.to ?? []).map((r: any) => r.address).filter(Boolean).join(', '))
</script>

<template>
  <article class="eml glass">
    <p v-if="err" class="eml-error" role="alert">{{ t('reader.eml.parseError') }}<small>{{ err }}</small></p>
    <div v-else-if="!parsed" class="eml-loading"><v-progress-circular indeterminate :aria-label="t('common.loading')" /></div>
    <template v-else>
      <header>
        <h1 :class="{ 'grad-title': !hasEmoji(parsed.subject ?? '') }">{{ parsed.subject || t('reader.eml.noSubject') }}</h1>
        <dl>
          <dt>{{ t('reader.eml.from') }}</dt><dd>{{ parsed.from?.address }}</dd>
          <template v-if="recipients"><dt>{{ t('reader.eml.to') }}</dt><dd>{{ recipients }}</dd></template>
          <template v-if="dateText"><dt>{{ t('reader.eml.date') }}</dt><dd>{{ dateText }}</dd></template>
        </dl>
      </header>
      <p v-if="imagesBlocked" class="eml-blocked" data-test="eml-blocked">
        <span>{{ t('reader.eml.imagesBlocked') }}</span>
        <button type="button" class="hm-btn tonal" data-test="eml-load-images" @click="loadImages">{{ t('reader.eml.loadImages') }}</button>
      </p>
      <iframe
        ref="frame"
        class="body-frame"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerpolicy="no-referrer"
        :srcdoc="bodyDoc"
        :title="parsed.subject || 'email'"
      ></iframe>
    </template>
  </article>
</template>

<style scoped>
.eml { max-width:828px; min-height:calc(100% - 2 * var(--gap)); margin:var(--gap) auto; padding:24px; display:flex; flex-direction:column; gap:16px; color:var(--text-0); }
h1 { font-family:var(--font-display); font-size:var(--fs-h2); line-height:1.25; margin:0 0 12px; overflow-wrap:anywhere; }
dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:4px 12px; margin:0; font-size:var(--fs-small); }
dt { color:var(--text-2); }
dd { margin:0; color:var(--text-1); overflow-wrap:anywhere; }
.eml-blocked { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 16px; margin:0; font-size:var(--fs-small); color:var(--text-1); }
.eml-blocked > span { flex:1 1 240px; }
.body-frame { width:100%; min-height:320px; flex:1; border:1px solid var(--line-2); border-radius:var(--radius-sm); background:var(--bg-2); }
@media (max-width: 599px) { .eml { padding:18px 14px 14px; } }
.eml-loading { flex:1; display:grid; place-items:center; color:var(--honey-text); }
.eml-error { margin:auto; text-align:center; color:var(--danger-text); }
.eml-error small { display:block; margin-top:4px; font-size:var(--fs-small); color:var(--text-2); }
</style>
