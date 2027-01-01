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
import { vSegScroll } from '../composables/segScroll'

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
      <header class="glass">
        <v-btn icon="mdi-arrow-left" variant="text" :aria-label="t('reader.back')" @click="requestClose()" />
        <div v-seg-scroll="'.v-slide-group__container'" class="tabs">
          <v-tabs v-model="reader.activeTab" color="var(--on-honey)">
            <v-tab value="info">{{ t('reader.info') }}</v-tab>
            <v-tab v-for="(a, i) in attachments" :key="a.id" :value="a.id" :title="a.title"><span class="tab-label">{{ tabLabel(a, i) }}</span></v-tab>
          </v-tabs>
        </div>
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
        <div v-else-if="kindOf(reader.activeTab) === 'other'" class="download-fallback glass">
          <p>{{ filenameOf(reader.activeTab) }}</p>
          <a class="hm-btn primary download-btn" :href="urlOf(reader.activeTab)" download>{{ t('reader.download') }}</a>
        </div>
      </main>
    </div>
  </v-dialog>
</template>

<style scoped>
.reader-shell { position:fixed; inset:0; background:var(--dust), var(--sky); color:var(--text-0); display:flex; flex-direction:column;
  padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left); }
header { flex:none; display:flex; align-items:center; gap:4px; margin:var(--gap) var(--gap) 0; padding:4px 20px 4px 4px; border-radius:var(--pill); }
/* The tabs look like .hm-seg. */
.tabs { flex:0 1 auto; min-width:0; height:48px; padding:1px 3px; overflow:hidden; border:1px solid var(--glass-line); border-radius:var(--pill); background:var(--field); }
.v-tabs { height:44px; }
.tabs:has(:deep(.v-slide-group--has-affixes)) { -webkit-mask-image:none; mask-image:none; } /* on a desktop, arrows show that there is more */
.v-tab { height:44px; min-width:0; padding:0 18px; border-radius:var(--pill); color:var(--text-1); font-weight:600; letter-spacing:0; text-transform:none; }
.v-tab.v-tab--selected { background:var(--grad-action) border-box var(--honey); color:var(--on-honey); }
.v-tab :deep(.v-tab__slider) { display:none; }
.v-tab:focus-visible { outline:2px solid var(--honey-text); outline-offset:-3px; }
.v-tab--selected:focus-visible { outline-color:var(--on-honey); outline-offset:-5px; }
.tab-label { max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.reader-title { flex:1; min-width:0; margin-left:16px; text-align:right; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
  font-size:var(--fs-small); color:var(--text-1); }
/* position:relative makes this the containing block for DocumentViewer's absolutely-
   positioned .dv (inset:0). Without it, .dv resolves to the fixed .reader-shell and paints
   over the header, hiding the back button + tabs. */
.reader-body { position:relative; flex:1; min-height:0; overflow-x:hidden; overflow-y:auto; padding:0 20px env(safe-area-inset-bottom); }
.download-btn { margin-top:16px; }
.download-fallback { max-width:440px; margin:64px auto; padding:32px 24px; text-align:center; overflow-wrap:anywhere; }
@media (max-width: 959px) {
  .reader-title { display:none; }
  .reader-body { padding-inline:var(--gap); }
  header { padding-right:4px; }
}
@media (max-width: 599px) { .v-tab { padding:0 13px; } }
@media (forced-colors:active) { .reader-shell { background:Canvas; } .v-tab--selected { outline:2px solid Highlight; outline-offset:-3px; } }
</style>
