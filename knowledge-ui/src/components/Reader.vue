<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useReaderStore } from '../stores/reader'
import { useCellStore } from '../stores/cell'
import DocInfoTab from './readers/DocInfoTab.vue'
import EmlTab from './readers/EmlTab.vue'
import DocumentViewer from './readers/DocumentViewer.vue'
import { buildAttachmentTabs, type AttachmentTab } from './readers/attachmentTabs'
import { docName } from '../api/cellLabel'
import { useHistoryClose } from '../composables/useHistoryClose'
import { useEscapeLayer } from '../composables/useEscapeLayer'

const reader = useReaderStore()
const cellStore = useCellStore()
const { t } = useI18n()
// useRoute() returns undefined when no router is installed (some unit tests mount
// Reader standalone) — guard every access instead of assuming a route exists.
const route = useRoute()

const attachments = computed(() => buildAttachmentTabs(cellStore.current?.cell.attachments))

// The document's own name stands in the header, so its tab only says what it is.
// Extra attachments keep their file names.
function tabLabel(a: AttachmentTab, index: number): string {
  if (index > 0) return a.title
  return t(a.kind === 'eml' ? 'reader.mail' : 'reader.document')
}

function kindOf(tab: string) { return attachments.value.find(a => a.id === tab)?.kind }
function urlOf(tab: string) { return attachments.value.find(a => a.id === tab)?.url ?? '' }
function filenameOf(tab: string) { return attachments.value.find(a => a.id === tab)?.title ?? '' }

const { arm, requestClose, disarm } = useHistoryClose(() => reader.close())
// The reader can lie above an open edit, which listens for Escape too.
useEscapeLayer(requestClose, () => reader.open)

// Arm the history-close sentinel when the reader opens; clean it up if the reader
// is closed out-of-band (e.g. a route guard) without going through requestClose.
// The pushed URL carries a deep-link query param so the address bar is shareable —
// but ONLY on the two routes with a deep-link restore contract: ?doc=<id> on
// /scans, ?cell=<id> on / (search). The reader also opens from /graph (ScanPanel),
// /hive (SphereCanvas) and the Enter keybinding; those routes have no restore
// path, so they keep the plain sentinel (no URL rewrite).
watch(() => reader.open, (open) => {
  if (!open) { disarm(); return }
  const param = route?.name === 'scans' ? 'doc' : route?.name === 'search' ? 'cell' : null
  if (param && reader.cellId) {
    const u = new URL(location.href)
    u.searchParams.set(param, reader.cellId)
    arm(u.pathname + u.search)
  } else {
    arm()
  }
}, { immediate: true })

// When the reader opens for a cell, make sure its attachments are loaded.
watch(() => reader.open && cellStore.currentId, (id) => {
  if (reader.open && typeof id === 'string') cellStore.ensureAttachments(id)
}, { immediate: true })
</script>

<template>
  <v-dialog v-model="reader.open" fullscreen transition="dialog-bottom-transition" persistent>
    <div class="reader-shell" v-if="cellStore.current">
      <header>
        <v-btn icon="mdi-arrow-left" variant="text" :aria-label="t('reader.back')" @click="requestClose()" />
        <v-tabs v-model="reader.activeTab" color="var(--honey-text)">
          <v-tab value="info">{{ t('reader.info') }}</v-tab>
          <v-tab v-for="(a, i) in attachments" :key="a.id" :value="a.id" :title="a.title"><span class="tab-label">{{ tabLabel(a, i) }}</span></v-tab>
        </v-tabs>
        <span class="reader-title" data-test="reader-title">{{ docName(cellStore.current.cell) }}</span>
      </header>
      <main class="reader-body">
        <DocInfoTab v-if="reader.activeTab === 'info'" />
        <DocumentViewer
          v-else-if="kindOf(reader.activeTab) === 'pdf' || kindOf(reader.activeTab) === 'image'"
          :url="urlOf(reader.activeTab)"
          :kind="kindOf(reader.activeTab) as 'pdf' | 'image'"
          :filename="filenameOf(reader.activeTab)"
        />
        <EmlTab v-else-if="kindOf(reader.activeTab) === 'eml'" :url="urlOf(reader.activeTab)" />
        <div v-else-if="kindOf(reader.activeTab) === 'other'" class="download-fallback">
          <p>{{ filenameOf(reader.activeTab) }}</p>
          <a class="download-btn" :href="urlOf(reader.activeTab)" download>{{ t('reader.download') }}</a>
        </div>
      </main>
    </div>
  </v-dialog>
</template>

<style scoped>
.reader-shell { position:fixed; inset:0; background:var(--bg-1); color:var(--text-0); display:flex; flex-direction:column;
  padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left); }
header { display:flex; align-items:center; gap:4px; padding:2px 16px 2px 4px; background:var(--bg-2); border-bottom:1px solid var(--line); }
.v-tabs { flex:0 1 auto; min-width:0; }
.v-tab { color:var(--text-1); letter-spacing:0; text-transform:none; }
.tab-label { max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.reader-title { flex:1; min-width:0; margin-left:16px; text-align:right; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
  font-size:var(--fs-small); color:var(--text-2); }
/* position:relative makes this the containing block for DocumentViewer's absolutely-
   positioned .dv (inset:0). Without it, .dv resolves to the fixed .reader-shell and paints
   over the header, hiding the back button + tabs. */
.reader-body { position:relative; flex:1; min-height:0; overflow-x:hidden; overflow-y:auto; padding:0 20px env(safe-area-inset-bottom); }
.download-fallback { padding:64px 0; text-align:center; overflow-wrap:anywhere; }
.download-btn { display:inline-flex; align-items:center; min-height:44px; margin-top:16px; padding:0 20px; font-weight:600; text-decoration:none;
  color:#1a1206; background:var(--honey); border-radius:var(--radius-sm); }
@media (max-width: 959px) {
  .reader-title { display:none; }
  .reader-body { padding-inline:16px; }
}
</style>
