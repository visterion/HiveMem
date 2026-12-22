<script setup lang="ts">
import { computed, onMounted } from 'vue'
import LoadError from '../components/shell/LoadError.vue'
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
    <LoadError v-if="canvas.loadError" @retry="load" />
    <SphereCanvas v-else-if="canvas.loaded && canvas.realms.length && !waiting" />
    <div v-else class="splash">{{ canvas.loaded && !canvas.loading ? t('graph.empty') : t('common.loading') }}</div>
  </div>
</template>
<style scoped>
.hive-stage { position:absolute; inset:0; }
.splash { display:grid; place-items:center; height:100%; color:var(--text-1); }
</style>
