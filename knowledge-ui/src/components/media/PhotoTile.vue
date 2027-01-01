<script setup lang="ts">
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MediaItem } from '../../api/types'
import HmIcon from '../shell/HmIcon.vue'

const props = defineProps<{ item: MediaItem }>()
defineEmits<{ (e: 'open'): void }>()

const { t } = useI18n()
const imgFailed = ref(false)
const thumbUrl = computed(() =>
  props.item.attachment_id ? `/api/attachments/${props.item.attachment_id}/thumbnail` : null)
</script>

<template>
  <button class="photo" :aria-label="item.summary || t('photos.photo')" @click="$emit('open')">
    <img v-if="thumbUrl && !imgFailed" :src="thumbUrl" loading="lazy" alt="" @error="imgFailed = true" />
    <span v-else class="photo-failed" data-test="photo-failed"><HmIcon name="photos" :size="28" /></span>
  </button>
</template>

<style scoped>
.photo { --photo-light:0 0 26px 2px var(--honey-glow);
  position:relative; display:block; width:100%; height:100%; min-width:0; padding:0; border:none; border-radius:var(--radius-sm);
  overflow:hidden; cursor:pointer; background:var(--field); transition:box-shadow .16s; }
.photo:focus-visible { z-index:1; outline:none; box-shadow:0 0 0 3px var(--honey-text), var(--photo-light); }
@media (hover:hover) { .photo:hover:not(:focus-visible) { z-index:1; box-shadow:0 0 0 2px var(--honey), var(--photo-light); } }
.photo img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:block; }
.photo-failed { position:absolute; inset:0; display:grid; place-items:center; color:var(--text-2); background:var(--glass) border-box;
  border:1px solid var(--glass-line); border-radius:inherit; }
/* Shadows are dropped here. */
@media (forced-colors:active) { .photo:focus-visible { outline:3px solid Highlight; outline-offset:2px; } }
@media (prefers-reduced-motion:reduce) { .photo { transition:none; } }
</style>
