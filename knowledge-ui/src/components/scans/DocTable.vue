<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DocumentRow, SearchDocumentRow } from '../../api/types'
import { docName } from '../../api/cellLabel'
import { docDate, tagLabel } from './docDisplay'
import Snippet from './Snippet.vue'
import HmIcon from '../shell/HmIcon.vue'

const props = defineProps<{
  rows: (DocumentRow | SearchDocumentRow)[]; q: string; selection: Set<string>
  /** Tags not worth showing because nearly every document has them. */
  hiddenTags?: Set<string>
}>()
const emit = defineEmits<{ (e: 'open', id: string): void; (e: 'select', id: string): void }>()
const { t, locale } = useI18n()

/** Many collections have no correspondents at all: no column of dashes then. */
const hasCorr = computed(() => props.rows.some(d => d.correspondent))
const MAX_TAGS = 2
const tagsOf = (d: DocumentRow | SearchDocumentRow) => (d.tags ?? []).filter(x => !props.hiddenTags?.has(x))
</script>

<template>
  <div :class="['doctable', { 'no-corr': !hasCorr }]">
    <div class="dtbl-head">
      <span />
      <span>{{ t('scans.titleCol') }}</span>
      <span v-if="hasCorr">{{ t('scans.correspondent') }}</span>
      <span>{{ t('scans.tags') }}</span>
      <span>{{ t('scans.date') }}</span>
      <span>{{ t('scans.status') }}</span>
    </div>
    <div v-for="d in rows" :key="d.id" :class="['dtbl-row', { sel: selection.has(d.id) }]">
      <button
        :class="['dc-check', { on: selection.has(d.id) }]"
        :aria-label="t('scans.select', { name: docName(d) })" :aria-pressed="selection.has(d.id)"
        @click.stop="emit('select', d.id)"
      >
        <span class="dc-ring"><HmIcon v-if="selection.has(d.id)" name="check" :size="13" /></span>
      </button>

      <button class="dtbl-title" @click="emit('open', d.id)">
        <span class="dtbl-name">{{ docName(d) }}</span>
        <!-- Narrow list only: there the columns are gone. -->
        <span class="dtbl-meta">
          <span v-if="d.correspondent" class="dtbl-corr">{{ d.correspondent }}</span>
          <span>{{ t('scans.date') }} {{ docDate(d.created_at, locale) }}</span>
        </span>
        <Snippet :text="d.summary || ''" :q="q" />
      </button>

      <span v-if="hasCorr" class="dtbl-col">{{ d.correspondent || '—' }}</span>

      <span class="dtbl-col dtbl-tags">
        <span v-for="tag in tagsOf(d).slice(0, MAX_TAGS)" :key="tag" class="mini-tag">{{ tagLabel(tag) }}</span>
        <span v-if="tagsOf(d).length > MAX_TAGS" class="tag-more" :title="tagsOf(d).map(tagLabel).join(', ')">
          +{{ tagsOf(d).length - MAX_TAGS }}
        </span>
      </span>

      <span class="dtbl-col">{{ docDate(d.created_at, locale) }}</span>

      <!-- A search under "all" can return rows without a known status: no badge then. -->
      <span v-if="d.status" :class="['sl-status', d.status]">{{ t('scans.' + d.status) }}</span>
      <span v-else class="dtbl-col">—</span>
    </div>
  </div>
</template>

<style scoped>
/* The list lives beside the filter panel, so its own width decides on columns, not the viewport's. */
.doctable { container-type: inline-size; width: 100%; }

.dtbl-head { display: none; }
.dtbl-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 4px;
  min-height: 64px;
  border-bottom: 1px solid var(--line);
  transition: background 0.1s;
}
.dtbl-row:hover { background: var(--bg-3); }
.dtbl-row.sel { background: linear-gradient(var(--honey-dim), var(--honey-dim)) var(--bg-0); } /* solid: the sky would cost contrast */
.dtbl-col { display: none; }

.dc-check, .dtbl-title {
  margin: 0;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dc-check { width: 44px; height: 44px; display: grid; place-items: center; }
.dc-check:focus-visible { outline: none; }
.dc-ring {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid var(--text-3);
  display: grid;
  place-items: center;
  color: var(--on-honey);
  transition: background 0.15s, border-color 0.15s;
}
.dc-check:hover .dc-ring { border-color: var(--text-0); }
.dc-check:focus-visible .dc-ring { outline: 2px solid var(--honey); outline-offset: 3px; }
.dc-check.on .dc-ring { background: var(--honey); border-color: var(--honey); }

.dtbl-title {
  align-self: stretch;
  min-width: 0;
  padding: 10px 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
}
.dtbl-title:focus-visible { outline: 2px solid var(--honey); outline-offset: -2px; border-radius: 6px; }
.dtbl-name {
  font-size: var(--fs-body);
  font-weight: 600;
  line-height: 1.35;
  color: var(--text-0);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.dtbl-meta { display: flex; min-width: 0; font-size: 13px; line-height: 1.4; color: var(--text-1); white-space: nowrap; }
.dtbl-corr { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.dtbl-corr + span::before { content: '·'; margin: 0 6px; }

.sl-status {
  justify-self: start;
  margin: 0 8px;
  font-size: var(--fs-label);
  line-height: 1.4;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 6px;
  white-space: nowrap;
}
/* Approved is the normal case: no badge, and in the narrow list no word either. */
.sl-status.committed { display: none; }
.sl-status.pending { background: color-mix(in srgb, var(--warn) 14%, transparent); color: var(--warn-text); }
.sl-status.rejected { background: color-mix(in srgb, var(--danger) 12%, transparent); color: var(--danger-text); }
/* A tinted badge is too faint on the honey tint of a selected row. */
.dtbl-row.sel .sl-status:not(.committed) { background: var(--bg-0); }

.mini-tag {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--fs-label);
  line-height: 1.4;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--bg-3);
  color: var(--text-1);
}
.dtbl-row:is(:hover, .sel) .mini-tag { background: var(--bg-0); }
.tag-more { flex: none; font-size: var(--fs-label); color: var(--text-1); }

@container (min-width: 860px) {
  .dtbl-head, .dtbl-row {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 160px 190px 100px 100px;
    column-gap: 14px;
  }
  .no-corr :is(.dtbl-head, .dtbl-row) { grid-template-columns: 44px minmax(0, 1fr) 240px 100px 100px; }
  .dtbl-head {
    padding: 0 0 8px;
    font-size: var(--fs-label);
    font-weight: 600;
    color: var(--text-2);
    border-bottom: 1px solid var(--line-2);
  }
  .dtbl-row { min-height: 52px; }
  .dtbl-title { padding: 8px 0; }
  .dtbl-meta { display: none; }
  .dtbl-col { display: block; font-size: 13px; color: var(--text-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dtbl-tags { display: flex; align-items: center; gap: 4px; }
  .sl-status { margin: 0; }
  .sl-status.committed { display: block; padding: 0; font-weight: 400; font-size: 13px; color: var(--text-1); background: none; }
}
</style>
