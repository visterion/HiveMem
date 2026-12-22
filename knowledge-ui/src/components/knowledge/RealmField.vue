<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { useApi } from '../../api/useApi'
import type { ListEntry } from '../../api/types'

// Realms are free text on the backend; the ones in use are offered as suggestions.
const model = defineModel<string>({ required: true })
defineProps<{ label: string; test: string; error?: string | null; disabled?: boolean }>()

const { t } = useI18n()
const id = useId()
const input = ref<HTMLInputElement | null>(null)
const realms = ref<string[]>([])

onMounted(async () => {
  const rows = await useApi().call<Array<Partial<ListEntry> & { name?: string }>>('list').catch(() => [])
  realms.value = rows.map(r => r.value ?? r.name).filter((v): v is string => !!v)
})
// Unknown only if there is a list to compare with, so a failed load claims nothing.
const isNew = computed(() => {
  const v = model.value.trim()
  return !!v && realms.value.length > 0 && !realms.value.includes(v)
})

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <div class="rf">
    <label :for="id" class="rf-label">{{ label }}</label>
    <input
      :id="id" ref="input" v-model="model" :list="`${id}-list`" :data-test="test" class="rf-input" :disabled="disabled" autocomplete="off"
      autocapitalize="off" spellcheck="false" :placeholder="t('editor.realmPlaceholder')"
      :aria-invalid="error ? 'true' : undefined" :aria-describedby="error || isNew ? `${id}-hint` : undefined"
    />
    <datalist :id="`${id}-list`"><option v-for="r in realms" :key="r" :value="r" /></datalist>
    <p v-if="error" :id="`${id}-hint`" class="rf-hint error" role="alert" :data-test="`${test}-error`">{{ error }}</p>
    <p v-else-if="isNew" :id="`${id}-hint`" class="rf-hint" :data-test="`${test}-new`">{{ t('editor.realmNew') }}</p>
  </div>
</template>

<style scoped>
.rf { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.rf-label { font-size: var(--fs-small); font-weight: 500; color: var(--text-1); }
.rf-input { width: 100%; min-height: 40px; padding: 8px 12px; background: var(--bg-0); color: var(--text-0);
  border: 1px solid var(--line-2); border-radius: 8px; font-size: var(--fs-small); }
.rf-input:focus { outline: 2px solid var(--honey); outline-offset: -1px; }
.rf-input:disabled { opacity: .6; }
.rf-input::-webkit-calendar-picker-indicator { opacity: .6; }
.rf-input[aria-invalid] { border-color: var(--danger); }
.rf-hint { margin: 0; font-size: var(--fs-label); line-height: 1.4; color: var(--text-2); }
.rf-hint.error { color: var(--danger-text); }
@media (pointer:coarse) { .rf-input { min-height: var(--tap); } }
</style>
