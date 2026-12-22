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
.photo { position:relative; display:block; width:100%; height:100%; min-width:0; padding:0; border:none; border-radius:6px;
  overflow:hidden; cursor:pointer; background:var(--bg-3); transition:filter .18s; }
.photo:hover { filter:brightness(1.08); }
.photo:focus-visible { outline:3px solid var(--honey-text); outline-offset:-3px; }
.photo img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:block; }
.photo-failed { position:absolute; inset:0; display:grid; place-items:center; color:var(--text-2);
  border:1px solid var(--line-2); border-radius:inherit; }
</style>
