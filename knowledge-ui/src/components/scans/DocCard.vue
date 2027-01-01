<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DocumentRow, SearchDocumentRow } from '../../api/types'
import { docName } from '../../api/cellLabel'
import { docDate, tagLabel } from './docDisplay'
import DocThumb from './DocThumb.vue'
import Snippet from './Snippet.vue'
import HmIcon from '../shell/HmIcon.vue'

const props = defineProps<{
  d: DocumentRow | SearchDocumentRow; q: string; selected: boolean
  /** Tags not worth showing because nearly every document has them. */
  hiddenTags?: Set<string>
}>()
const emit = defineEmits<{ (e: 'open'): void; (e: 'openInfo'): void; (e: 'select'): void }>()
const { t, locale } = useI18n()
const name = computed(() => docName(props.d))
const tag = computed(() => (props.d.tags ?? []).find(x => !props.hiddenTags?.has(x)))
</script>

<template>
  <div :class="['doccard', { sel: selected, rejected: d.status === 'rejected' }]">
    <button class="dc-thumb" :aria-label="`${t('scans.openDoc')}: ${name}`" @click="emit('open')">
      <DocThumb :d="d" />
    </button>

    <button
      :class="['dc-check', { on: selected }]"
      :aria-label="t('scans.select', { name })" :aria-pressed="selected"
      @click.stop="emit('select')"
    >
      <span class="dc-ring"><HmIcon v-if="selected" name="check" :size="14" /></span>
    </button>

    <!-- The text opens the overview (summaries + raw text), the thumbnail the document. -->
    <button class="dc-body" @click="emit('openInfo')">
      <span class="dc-title">{{ name }}</span>
      <span v-if="d.correspondent" class="dc-meta">{{ d.correspondent }}</span>
      <span class="dc-meta">{{ t('scans.date') }} {{ docDate(d.created_at, locale) }}</span>
      <Snippet :text="d.summary || ''" :q="q" />
      <span v-if="tag || (d.status && d.status !== 'committed')" class="dc-foot">
        <span v-if="d.status && d.status !== 'committed'" :class="['dc-status', d.status]" data-test="dc-status">
          {{ t('scans.' + d.status) }}
        </span>
        <span v-if="tag" class="dc-tag">{{ tagLabel(tag) }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.doccard {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.doccard:hover { border-color: var(--line-2); box-shadow: var(--shadow-1); }
.doccard.sel { border-color: var(--honey); box-shadow: 0 0 0 1px var(--honey); }

.dc-thumb, .dc-body, .dc-check {
  margin: 0;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
/* The card clips its content, so the focus ring goes inside. */
.dc-thumb:focus-visible, .dc-body:focus-visible { outline: 2px solid var(--honey); outline-offset: -2px; }
.dc-thumb { display: block; flex: none; border-bottom: 1px solid var(--line); }
.doccard.rejected .dc-thumb { opacity: 0.55; }

/* 44px to hit, 24px to see. */
.dc-check {
  position: absolute;
  top: 0;
  left: 0;
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
}
.dc-check:focus-visible { outline: none; }
.dc-ring {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  /* the same in both themes: visible on a white scan and on the dark tile alike */
  background: rgba(255, 255, 255, 0.88);
  border: 2px solid #555B80;
  color: var(--on-honey);
  transition: background 0.15s;
}
.dc-check:hover .dc-ring { border-color: #070C29; }
.dc-check:focus-visible .dc-ring { outline: 2px solid var(--honey); outline-offset: 3px; }
.dc-check.on .dc-ring { background: var(--honey); border-color: var(--honey); }

.dc-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 2px;
  padding: 12px;
}
.dc-title {
  font-size: var(--fs-body);
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-0);
  margin-bottom: 2px;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.dc-meta {
  font-size: 13px;
  line-height: 1.4;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dc-foot { display: flex; align-items: center; gap: 6px; min-width: 0; margin-top: auto; padding-top: 8px; }
.dc-tag, .dc-status {
  font-size: var(--fs-label);
  line-height: 1.4;
  padding: 2px 8px;
  border-radius: 6px;
  white-space: nowrap;
}
.dc-tag { min-width: 0; overflow: hidden; text-overflow: ellipsis; background: var(--bg-3); color: var(--text-1); }
.dc-status { flex: none; font-weight: 600; }
.dc-status.pending { background: color-mix(in srgb, var(--warn) 14%, transparent); color: var(--warn-text); }
.dc-status.rejected { background: color-mix(in srgb, var(--danger) 12%, transparent); color: var(--danger-text); }

/* Phone, portrait or landscape: the page on the left, the text beside it. */
@media (max-width: 599px), (max-height: 500px) {
  .doccard { flex-direction: row; min-height: 112px; }
  .dc-thumb { width: 84px; border-bottom: none; border-right: 1px solid var(--line); }
  .dc-thumb :deep(.docthumb) { height: 100%; min-height: 112px; }
  .dc-body { padding: 10px 12px; }
  .dc-foot { padding-top: 4px; }
}
</style>
