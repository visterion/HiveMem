import { onScopeDispose, toValue, watch, type MaybeRefOrGetter } from 'vue'

type Layer = { onEscape: () => void }
const layers: Layer[] = []

// On document, so it runs before the window listeners (keybindings.ts, useHistoryClose.ts)
// and can keep the key from them: Escape closes only the top layer.
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  e.stopPropagation()
  // Already used further inside (e.g. the editor's search bar), or it ends an IME input.
  if (e.defaultPrevented || e.isComposing) return
  e.preventDefault()
  layers.at(-1)?.onEscape()
}

function push(layer: Layer) {
  if (!layers.length) document.addEventListener('keydown', onKeydown)
  layers.push(layer)
}
function remove(layer: Layer) {
  const i = layers.indexOf(layer)
  if (i < 0) return
  layers.splice(i, 1)
  if (!layers.length) document.removeEventListener('keydown', onKeydown)
}

/**
 * While the calling component lives and `active` holds, Escape goes to it, unless a layer
 * became active later. Pass `active` for something that stays mounted while closed.
 */
export function useEscapeLayer(onEscape: () => void, active: MaybeRefOrGetter<boolean> = true): void {
  const layer: Layer = { onEscape }
  // sync: the order of the stack is the order of opening
  watch(() => toValue(active), (on) => (on ? push(layer) : remove(layer)), { immediate: true, flush: 'sync' })
  onScopeDispose(() => remove(layer))
}
