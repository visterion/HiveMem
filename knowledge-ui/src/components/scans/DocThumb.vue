<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DocumentRow, SearchDocumentRow } from '../../api/types'
import HmIcon from '../shell/HmIcon.vue'
const props = defineProps<{ d: DocumentRow | SearchDocumentRow; big?: boolean }>()
const thumbUrl = computed(() =>
  props.d.has_thumbnail && props.d.attachment_id ? `/api/attachments/${props.d.attachment_id}/thumbnail` : null)
// A thumbnail that cannot be loaded falls back to the drawn page, not to the
// browser's broken-image icon.
const failed = ref(false)
watch(thumbUrl, () => { failed.value = false })
</script>
<template>
  <div :class="['docthumb', { big }]">
    <img v-if="thumbUrl && !failed" class="dt-img" :src="thumbUrl" alt="" loading="lazy" @error="failed = true" />
    <div v-else class="dt-paper">
      <span v-for="i in (big ? 14 : 8)" :key="i" :class="{ head: i === 1 }" :style="{ width: (i === 1 ? 46 : 94 - ((i * 7) % 40)) + '%' }" />
    </div>
    <span v-if="(d.page_count ?? 0) > 1" class="dt-pages"><HmIcon name="pages" :size="12" /> {{ d.page_count }}</span>
  </div>
</template>
<style scoped>
.docthumb { position:relative; height:124px; background:radial-gradient(75% 90% at 50% 100%, var(--honey-dim), transparent), var(--field); display:grid; place-items:center; overflow:hidden; }
/* The paper needs something darker behind it. */
:root[data-theme="light"] .docthumb { background:var(--bg-4); }
.docthumb.big { height:100%; }
/* Document-style preview: pin the page to the top of the tile at full width so the
   header/letterhead is what shows — not a centred, cropped, zoomed-in slice.
   Absolute (out of grid flow) so the fixed tile height controls the size; otherwise
   the image's intrinsic height grows the grid row and the page renders oversized. */
.dt-img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:center top; background:#f7f4ed; }
/* Paper is light in both themes, like the scans themselves. */
.dt-paper { position:absolute; top:14%; width:min(108px, 72%); height:100%; padding:12px 11px; background:#f7f4ed; border-radius:6px 6px 0 0;
  box-shadow:0 6px 18px -8px rgba(0,0,0,.45); display:flex; flex-direction:column; gap:7px; }
.dt-paper span { height:3px; flex:none; background:#d8d1c0; border-radius:2px; }
.dt-paper span.head { height:6px; margin-bottom:4px; background:#b9b09a; }
.dt-pages { position:absolute; bottom:6px; right:6px; display:inline-flex; align-items:center; gap:4px; font-size:var(--fs-label);
  line-height:1.4; background:rgba(0,0,0,.68); color:#fff; padding:2px 9px; border-radius:var(--pill); }
</style>
