<script setup lang="ts">
import { computed, onMounted } from 'vue'
import LoadError from '../components/shell/LoadError.vue'
import StateMessage from '../components/shell/StateMessage.vue'
import SphereCanvas from '../components/canvas/SphereCanvas.vue'
import { useCanvasStore } from '../stores/canvas'
import { useKeybindings } from '../composables/keybindings'
import { useI18n } from 'vue-i18n'

const canvas = useCanvasStore()
const { t } = useI18n()

// Until the first cells are here it is still open whether this load works out.
const waiting = computed(() => canvas.loading && !canvas.cells.length)

// The store keeps the failure in loadError, which the template shows.
function load() { canvas.loadTopLevel().catch(() => {}) }
onMounted(() => { if (!canvas.loaded || canvas.loadError) load() })
useKeybindings()
</script>
<template>
  <div class="hive-stage">
    <LoadError v-if="canvas.loadError" fill @retry="load" />
    <SphereCanvas v-else-if="canvas.loaded && canvas.realms.length && !waiting" />
    <StateMessage v-else fill v-bind="canvas.loaded && !canvas.loading ? { title: t('search.emptyTitle') } : { text: t('common.loading') }" />
  </div>
</template>
<style scoped>
.hive-stage { position:absolute; inset:0; }
</style>
