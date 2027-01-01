<script setup lang="ts">
import { computed, useId } from 'vue'
import { combCorners, combLayers, COMB_INK, COMB_LEAN } from '../../composables/comb'
import { colorForRealm } from '../../graph/colors'
import { usePrefsStore } from '../../stores/prefs'

/** Lit honeycomb in the tone of a realm; null: no realm. size: its width. */
const props = withDefaults(defineProps<{ realm: string | null; label: string; size?: number }>(), { size: 30 })
const prefs = usePrefsStore()
const id = useId()
const tone = computed(() => colorForRealm(props.realm, prefs.theme))
const layers = computed(() => combLayers('lit', tone.value, prefs.theme).map(({ radius, stops }) => ({
  radius, stops, points: combCorners(radius).map(p => p.map(v => v.toFixed(3)).join()).join(' '),
})))
</script>

<template>
  <!-- Decorative: the realm's name always stands next to it. -->
  <div class="realm-comb" aria-hidden="true" :style="{ '--s': `${size}px`, '--c': tone, color: COMB_INK }">
    <svg viewBox="-.867 -1 1.734 2">
      <template v-for="(l, i) in layers" :key="i">
        <linearGradient
          :id="`${id}-${i}`" gradientUnits="userSpaceOnUse"
          :x1="-COMB_LEAN * l.radius" :y1="-l.radius" :x2="COMB_LEAN * l.radius" :y2="l.radius"
        >
          <stop v-for="[offset, color] in l.stops" :key="offset" :offset="offset" :stop-color="color" />
        </linearGradient>
        <polygon :points="l.points" :fill="`url(#${id}-${i})`" />
      </template>
    </svg>
    <span>{{ label }}</span>
  </div>
</template>

<style scoped>
.realm-comb { position:relative; flex:none; display:grid; place-items:center; width:var(--s); height:calc(var(--s) * 1.154);
  font-family:var(--font-display); font-weight:700; font-size:max(12px, calc(var(--s) * .38)); line-height:1; }
/* The light it throws on what is around it. */
.realm-comb::before { content:''; position:absolute; inset:-42%; border-radius:50%; opacity:.55; pointer-events:none;
  background:radial-gradient(closest-side, color-mix(in srgb, var(--c) 62%, transparent) 30%, transparent); transition:opacity .16s; }
svg { position:absolute; inset:0; width:100%; height:100%; overflow:visible; }
span { position:relative; }
:global(:root[data-theme="light"] .realm-comb::before) { opacity:.3; }
@media (prefers-reduced-motion:reduce) { .realm-comb::before { transition:none; } }
@media (forced-colors:active) { .realm-comb { forced-color-adjust:none; } }
</style>
