<script setup lang="ts">
import HmIcon from './HmIcon.vue'

/** Seven honeycombs, the middle one lit. unlit: something went wrong. */
withDefaults(defineProps<{ icon?: string; unlit?: boolean; size?: number }>(), { icon: undefined, size: 44 })
const ROWS = [2, 3, 2]
</script>

<template>
  <div :class="['combs', { unlit }]" :style="{ '--comb': `${size}px` }" aria-hidden="true">
    <div v-for="(n, r) in ROWS" :key="r" class="comb-row">
      <span v-for="c in n" :key="c" :class="['hm-comb', { lit: !unlit && r === 1 && c === 2 }]">
        <HmIcon v-if="icon && r === 1 && c === 2" :name="icon" :size="Math.round(size * .5)" />
      </span>
    </div>
  </div>
</template>

<style scoped>
.combs { position:relative; flex:none; padding:calc(var(--comb) * .14) 0; }
/* Light of the middle comb on the ones around it. */
.combs::before { content:''; position:absolute; inset:-28%; background:radial-gradient(closest-side, var(--honey-glow), transparent); }
.combs.unlit::before { content:none; }
.comb-row { display:flex; justify-content:center; gap:calc(var(--comb) * .06); margin:calc(var(--comb) * -.115) 0; }
.hm-comb:not(.lit) { opacity:.8; }
.comb-row:last-child .hm-comb:first-child, .comb-row:first-child .hm-comb:last-child { opacity:1; }
.comb-row:first-child .hm-comb:first-child, .comb-row:last-child .hm-comb:last-child { opacity:.5; }
</style>
