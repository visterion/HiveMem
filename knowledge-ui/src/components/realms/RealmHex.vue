<script setup lang="ts">
withDefaults(defineProps<{ color: string; label: string; size?: number }>(), { size: 30 })
</script>

<template>
  <!-- Decorative: the realm's name always stands next to it. -->
  <div class="hex-av" aria-hidden="true" :style="{ '--s': size + 'px', '--c': color }">
    <span>{{ label }}</span>
  </div>
</template>

<style scoped>
.hex-av { --s:30px; width:var(--s); height:calc(var(--s) * 1.1); flex:none;
  display:grid; place-items:center; position:relative; color:var(--text-0); font-weight:600;
  font-family:var(--font-display); font-size:max(12px, calc(var(--s) * 0.4)); }
/* The realm colour is the rim and a tint inside it. Filled solid, no single letter colour
   would be readable on all of the realm hues. */
.hex-av::before, .hex-av::after { content:''; position:absolute; inset:0; background:var(--c, var(--honey));
  clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%); }
.hex-av::after { inset:2px; background:color-mix(in srgb, var(--c, var(--honey)) 22%, var(--bg-2)); }
.hex-av span { position:relative; z-index:1; }
</style>
