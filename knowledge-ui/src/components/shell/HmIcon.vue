<script setup lang="ts">
import { computed } from 'vue'
const props = withDefaults(defineProps<{ name: string; size?: number }>(), { size: 22 })
// Each entry is the inner markup of the 24x24 stroke icon.
const PATHS: Record<string, string> = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>',
  graph: '<circle cx="6" cy="7" r="2.2"/><circle cx="18" cy="6" r="2.2"/><circle cx="16" cy="18" r="2.2"/><circle cx="8" cy="16" r="2.2"/><path d="M8 8.5 14.5 16M8.2 7.6 16 6.4M7.7 14 15.8 7.2M9.8 16.6 14.2 17.6"/>',
  realms: '<path d="M12 2 21 7v10l-9 5-9-5V7z"/><path d="M12 2v20M3 7l9 5 9-5"/>',
  reader: '<path d="M3 5.5A2 2 0 0 1 5 4h6v15H5a2 2 0 0 0-2 2z"/><path d="M21 5.5A2 2 0 0 0 19 4h-6v15h6a2 2 0 0 1 2 2z"/>',
  photos: '<rect x="3" y="4" width="18" height="16" rx="2.2"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m4 17 4.5-4.5L12 16l3-3 5 5"/>',
  scans: '<path d="M7 3H5a2 2 0 0 0-2 2v2M17 3h2a2 2 0 0 1 2 2v2M7 21H5a2 2 0 0 1-2-2v-2M17 21h2a2 2 0 0 0 2-2v-2"/><path d="M7 12h10" stroke-dasharray="0.1 3.4"/><path d="M8 8h8M8 16h6"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 4v4h4"/><path d="M12 8v4l3 2"/>',
  queen: '<path d="M4 18h16M5 18l-1.5-8 4 3L12 6l4.5 7 4-3L19 18"/><circle cx="3.5" cy="9" r="1.1"/><circle cx="20.5" cy="9" r="1.1"/><circle cx="12" cy="4.5" r="1.1"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 12a7.4 7.4 0 0 0-.1-1.3l2-1.5-2-3.4-2.3 1a7.3 7.3 0 0 0-2.2-1.3L14.4 2H9.6l-.4 2.5a7.3 7.3 0 0 0-2.2 1.3l-2.3-1-2 3.4 2 1.5a7.4 7.4 0 0 0 0 2.6l-2 1.5 2 3.4 2.3-1a7.3 7.3 0 0 0 2.2 1.3l.4 2.5h4.8l.4-2.5a7.3 7.3 0 0 0 2.2-1.3l2.3 1 2-3.4-2-1.5c.1-.4.1-.8.1-1.3Z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  cinema: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M2.5 9h19M7 6v3M12 6v3M17 6v3"/>',
  pages: '<rect x="4" y="6" width="13" height="15" rx="2"/><path d="M7 3h11a2 2 0 0 1 2 2v13"/>',
  chevdown: '<path d="m6 9 6 6 6-6"/>',
  sort: '<path d="M4 6h16M4 12h10M4 18h6"/>',
  check: '<path d="M5 12l4.5 4.5L19 7"/>',
  upload: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  // a honeycomb cluster, not the single cube of `realms`
  hive: '<path d="M7.3 3.6L10.76 5.6L10.76 9.6L7.3 11.6L3.84 9.6L3.84 5.6zM16.7 3.6L20.16 5.6L20.16 9.6L16.7 11.6L13.24 9.6L13.24 5.6zM12 11.9L15.46 13.9L15.46 17.9L12 19.9L8.54 17.9L8.54 13.9z"/>',
  filter: '<path d="M4 5h16l-6.2 7.4v5.4L10.2 20v-7.6z"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.4"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.4"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.4"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.4"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="2.4"/>',
  bookmark: '<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4.2L6 20V5a1 1 0 0 1 1-1z"/>',
  more: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="2.8"/>',
  back: '<path d="M20 12H5M11 5.5 4.5 12l6.5 6.5"/>',
  forward: '<path d="M4 12h15M13 5.5l6.5 6.5-6.5 6.5"/>',
  fit: '<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/><path d="M12 8.2l3.3 1.9v3.8L12 15.8l-3.3-1.9v-3.8z"/>',
  expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
  shrink: '<path d="M19 11h-6V5M13 11l7-7M5 13h6v6M11 13l-7 7"/>',
  download: '<path d="M12 4v11M8 11.5l4 4 4-4"/><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4.8A.8.8 0 0 1 9.8 4h4.4a.8.8 0 0 1 .8.8V7"/><path d="m6 7 .9 11.6A1.5 1.5 0 0 0 8.4 20h7.2a1.5 1.5 0 0 0 1.5-1.4L18 7M10 11v5M14 11v5"/>',
  document: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
}
const inner = computed(() => PATHS[props.name] ?? '')
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="inner" />
</template>
