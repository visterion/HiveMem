<script setup lang="ts">
import HmIcon from './HmIcon.vue'

/** What a view says when it has nothing to list: empty, loading or failed. Actions go in the slot. */
defineProps<{ title?: string; text?: string; icon?: string; fill?: boolean }>()
</script>

<template>
  <div :class="['state', { fill }]">
    <HmIcon v-if="icon" :name="icon" :size="40" />
    <p v-if="title" class="state-title">{{ title }}</p>
    <p v-if="text" class="state-text">{{ text }}</p>
    <div v-if="$slots.default" class="state-actions"><slot /></div>
  </div>
</template>

<style scoped>
.state { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; padding:56px 20px; text-align:center; }
/* Takes the whole view. */
.state.fill { height:100%; min-height:240px; }
.state > svg { margin-bottom:4px; color:var(--text-3); opacity:.7; }
p { margin:0; overflow-wrap:anywhere; }
.state-title { font-family:var(--font-display); font-size:var(--fs-h3); font-weight:600; line-height:1.3; color:var(--text-0); }
.state-text { max-width:48ch; color:var(--text-1); }
.state-actions { margin-top:12px; }
</style>
